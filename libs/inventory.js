import mongoose from "mongoose";
import {
  formatInventoryBatchCode,
  parseInventoryBatchCode,
} from "@/libs/inventory-batch-codes";
import { addDaysToDateKey, getDateKeyInIndia, parseDateKeyToIstDate } from "@/libs/subscription-schedule";
import { needsOrderProductionDate } from "@/libs/order-production-date";
import InventoryBatch from "@/models/InventoryBatch";
import InventoryMovement from "@/models/InventoryMovement";
import OrderPlan from "@/models/OrderPlan";
import Sku from "@/models/Sku";

export const WEBSITE_INVENTORY_HOLD_MS = 30 * 60 * 1000;
export const LOW_STOCK_MAX = 3;
const LEGACY_BATCH_MAX_AGE_DAYS = 10;
const MAX_UNBATCHED_INVENTORY_AGE_DAYS = 10;
const DEFAULT_INVENTORY_DISCARD_DAYS = 14;

// Legacy batches were eligible through day ten. The discard date is exclusive.
const getBatchDiscardDate = (batch) =>
  batch.discardDate || addDaysToDateKey(batch.productionDate, LEGACY_BATCH_MAX_AGE_DAYS + 1);

const isBatchEligible = (batch, today, fulfillmentDate = today) => {
  const { productionDate } = batch;
  const discardDate = getBatchDiscardDate(batch);
  return Boolean(parseDateKeyToIstDate(productionDate) && productionDate <= today &&
    parseDateKeyToIstDate(discardDate) && discardDate > productionDate && fulfillmentDate < discardDate);
};

const inventoryDates = (order = {}) => {
  const today = getDateKeyInIndia();
  const scheduled = order.nextDeliveryDate || order.firstDeliveryDate || order.startDate || "";
  return { today, fulfillmentDate: scheduled > today && parseDateKeyToIstDate(scheduled) ? scheduled : today };
};

const ACTIVE_ALLOCATION_STATUSES = new Set([
  "held",
  "allocated",
  "partially_committed",
  "shortfall",
]);

export class InventoryError extends Error {
  constructor(message, code = "INVENTORY_ERROR", details = []) {
    super(message);
    this.name = "InventoryError";
    this.code = code;
    this.details = details;
  }
}

const integer = (value, minimum = 0) => {
  const normalized = Math.round(Number(value || 0));
  return Number.isFinite(normalized) ? Math.max(minimum, normalized) : minimum;
};

const normalizeSku = (value = "") => String(value || "").trim().toUpperCase();

const normalizeActor = (actor = {}) => ({
  actorType: ["system", "customer", "admin", "webhook"].includes(actor.actorType)
    ? actor.actorType
    : "system",
  actorEmail: String(actor.actorEmail || "").trim().toLowerCase(),
});

export const getSkuInventorySummary = (sku = {}, eligibleOnHand = sku.inventoryEligibleOnHand) => {
  const tracked = sku.inventoryTrackingEnabled === true;
  const onHand = integer(sku.inventoryOnHand);
  const reserved = integer(sku.inventoryReserved);
  const eligible = Math.min(onHand, integer(eligibleOnHand));
  const rawAvailable = eligible - reserved;
  const available = tracked ? Math.max(0, rawAvailable) : null;
  const shortfall = tracked ? Math.max(0, -rawAvailable) : 0;
  const availability = !tracked
    ? "made_to_order"
    : available === 0
      ? "sold_out"
      : available <= LOW_STOCK_MAX
        ? "low_stock"
        : "available";

  return {
    inventoryTrackingEnabled: tracked,
    inventoryOnly: sku.inventoryOnly === true,
    inventoryOnHand: onHand,
    inventoryEligibleOnHand: eligible,
    inventoryReserved: reserved,
    inventoryAvailable: available,
    inventoryShortfall: shortfall,
    inventoryAvailability: availability,
  };
};

// Holds are still counted at SKU level. Subtract all outstanding holds from
// eligible batches so undated/expired stock can never fund new reservations.
const getEligibleOnHandBySku = async (skuDocs, { session, today, fulfillmentDate }) => {
  const ids = skuDocs.filter((sku) => sku.inventoryTrackingEnabled).map((sku) => sku._id);
  const totals = new Map();
  if (!ids.length) return totals;
  const query = InventoryBatch.find({
    sku: { $in: ids },
    quantityRemaining: { $gt: 0 },
    productionDate: { $lte: today },
    $or: [
      { discardDate: { $gt: fulfillmentDate } },
      {
        discardDate: { $in: [null, ""] },
        productionDate: { $gte: addDaysToDateKey(fulfillmentDate, -LEGACY_BATCH_MAX_AGE_DAYS) },
      },
    ],
  });
  const batches = session ? await query.session(session) : await query;
  for (const batch of batches) {
    if (!isBatchEligible(batch, today, fulfillmentDate)) continue;
    const id = String(batch.sku);
    totals.set(id, (totals.get(id) || 0) + integer(batch.quantityRemaining));
  }
  return totals;
};

export const getSkuInventorySummaries = async (skuDocs = []) => {
  const totals = await getEligibleOnHandBySku(skuDocs, inventoryDates());
  return new Map(skuDocs.map((sku) => [String(sku._id),
    getSkuInventorySummary(sku, totals.get(String(sku._id)) ?? 0)]));
};

export const getOrderInventorySummary = (order = {}) => {
  const inventory = order.inventory?.toObject?.() || order.inventory || {};
  const items = Array.isArray(inventory.items) ? inventory.items : [];

  return {
    fulfillmentPolicy: inventory.fulfillmentPolicy || "",
    status: inventory.status || "not_tracked",
    channel: inventory.channel || "",
    expiresAt: inventory.expiresAt || null,
    totalCycles: integer(inventory.totalCycles, 1),
    committedCycles: integer(inventory.committedCycles),
    reservedQuantity: items.reduce(
      (sum, item) => sum + integer(item.reservedQuantity),
      0
    ),
    committedQuantity: items.reduce(
      (sum, item) => sum + integer(item.committedQuantity),
      0
    ),
    items,
    shortfalls: Array.isArray(inventory.shortfalls) ? inventory.shortfalls : [],
  };
};

const runTransaction = async (handler) => {
  const session = await mongoose.startSession();
  let result;

  try {
    await session.withTransaction(async () => {
      result = await handler(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
};

const writeMovement = async ({
  session,
  sku,
  type,
  onHandDelta = 0,
  reservedDelta = 0,
  skuAfter,
  orderPlan,
  orderNumber = "",
  actor,
  note = "",
  idempotencyKey = "",
  batchAllocations = [],
}) => {
  const normalizedActor = normalizeActor(actor);

  await InventoryMovement.create(
    [
      {
        sku: normalizeSku(sku),
        type,
        onHandDelta,
        reservedDelta,
        onHandAfter: integer(skuAfter?.inventoryOnHand),
        reservedAfter: integer(skuAfter?.inventoryReserved),
        batchAllocations,
        orderPlan: orderPlan || null,
        orderNumber,
        ...normalizedActor,
        note: String(note || "").trim().slice(0, 500),
        idempotencyKey: String(idempotencyKey || "").trim(),
      },
    ],
    { session }
  );
};

const buildQuantityMap = (items = [], multiplier = 1) => {
  const quantities = new Map();

  for (const item of Array.isArray(items) ? items : []) {
    const sku = normalizeSku(item?.sku);
    const quantity = integer(item?.quantity);

    if (!sku || quantity < 1) {
      continue;
    }

    quantities.set(sku, (quantities.get(sku) || 0) + quantity * multiplier);
  }

  return quantities;
};

const getTrackedRequirements = async ({ items, totalCycles = 1, session }) => {
  const cycles = integer(totalCycles, 1);
  const perCycle = buildQuantityMap(items, 1);
  const skuCodes = [...perCycle.keys()];

  if (!skuCodes.length) {
    return [];
  }

  const skuDocs = await Sku.find({ sku: { $in: skuCodes } }).session(session);
  const skuMap = new Map(skuDocs.map((sku) => [sku.sku, sku]));

  return skuCodes
    .sort()
    .map((sku) => {
      const skuDoc = skuMap.get(sku);
      if (!skuDoc?.inventoryTrackingEnabled && !skuDoc?.inventoryOnly) {
        return null;
      }

      const quantityPerCycle = integer(perCycle.get(sku), 1);
      return {
        sku,
        skuDoc,
        quantityPerCycle,
        requiredQuantity: quantityPerCycle * cycles,
      };
    })
    .filter(Boolean);
};

const availableExpression = {
  $subtract: [
    { $ifNull: ["$inventoryOnHand", 0] },
    { $ifNull: ["$inventoryReserved", 0] },
  ],
};

const reserveRequirement = async ({ requirement, session }) =>
  Sku.findOneAndUpdate(
    {
      _id: requirement.skuDoc._id,
      inventoryTrackingEnabled: true,
      $expr: { $gte: [availableExpression, requirement.requiredQuantity] },
    },
    { $inc: { inventoryReserved: requirement.requiredQuantity } },
    { new: true, runValidators: true, session }
  );

const mergeCommittedBatchAllocations = (item, allocations = []) => {
  if (!Array.isArray(item.committedBatches)) {
    item.committedBatches = [];
  }

  for (const allocation of allocations) {
    const batchCode = String(allocation?.batchCode || "");
    const existing = item.committedBatches.find(
      (entry) => String(entry.batch || "") === String(allocation?.batch || "") &&
        String(entry.batchCode || "") === batchCode
    );
    if (existing) {
      existing.quantity = integer(existing.quantity) + integer(allocation.quantity);
    } else {
      item.committedBatches.push(allocation);
    }
  }
};

const consumeInventoryBatchesInSession = async ({ skuDoc, quantity, session, dates = inventoryDates(), stocktake = false }) => {
  let remaining = integer(quantity);
  if (!remaining) {
    return [];
  }

  const batches = await InventoryBatch.find({
    sku: skuDoc._id,
    quantityRemaining: { $gt: 0 },
  })
    .sort({ year: 1, month: 1, sequence: 1, createdAt: 1 })
    .session(session);
  const batchedOnHand = batches.reduce(
    (total, batch) => total + integer(batch.quantityRemaining),
    0
  );
  const legacyUnbatched = Math.max(0, integer(skuDoc.inventoryOnHand) - batchedOnHand);
  const allocations = [];
  const legacyQuantity = stocktake ? Math.min(remaining, legacyUnbatched) : 0;

  if (legacyQuantity > 0) {
    allocations.push({ batch: null, batchCode: "", quantity: legacyQuantity });
    remaining -= legacyQuantity;
  }

  const ordered = stocktake ? batches : batches
    .filter((batch) => isBatchEligible(batch, dates.today, dates.fulfillmentDate))
    .sort((left, right) => left.productionDate.localeCompare(right.productionDate));
  for (const batch of ordered) {
    if (!remaining) break;
    const batchQuantity = Math.min(remaining, integer(batch.quantityRemaining));
    if (!batchQuantity) continue;

    const quantityAfter = integer(batch.quantityRemaining) - batchQuantity;
    const updatedBatch = await InventoryBatch.findOneAndUpdate(
      { _id: batch._id, quantityRemaining: { $gte: batchQuantity } },
      {
        $inc: { quantityRemaining: -batchQuantity },
        $set: { status: quantityAfter === 0 ? "depleted" : "active" },
      },
      { new: true, runValidators: true, session }
    );
    if (!updatedBatch) {
      throw new InventoryError(
        `Batch ${formatInventoryBatchCode(batch.batchCode)} changed during inventory commitment.`,
        "INVENTORY_STATE_CONFLICT"
      );
    }

    allocations.push({
      batch: updatedBatch._id,
      batchCode: updatedBatch.batchCode,
      quantity: batchQuantity,
    });
    remaining -= batchQuantity;
  }

  if (remaining > 0) {
    throw new InventoryError(
      `Batch balances for ${skuDoc.sku} do not match its on-hand inventory.`,
      "INVENTORY_STATE_CONFLICT"
    );
  }

  return allocations;
};

const consumeAvailableRequirement = async ({ requirement, session, dates }) => {
  const updatedSku = await Sku.findOneAndUpdate(
    {
      _id: requirement.skuDoc._id,
      inventoryTrackingEnabled: true,
      $expr: { $gte: [availableExpression, requirement.requiredQuantity] },
    },
    { $inc: { inventoryOnHand: -requirement.requiredQuantity } },
    { new: true, runValidators: true, session }
  );

  if (!updatedSku) {
    return null;
  }

  const batchAllocations = await consumeInventoryBatchesInSession({
    skuDoc: requirement.skuDoc,
    quantity: requirement.requiredQuantity,
    session,
    dates,
  });
  return { skuDoc: updatedSku, batchAllocations };
};

const calculateAllocationRequirements = async ({ requirements, session, dates, currentHolds = new Map() }) => {
  const totals = await getEligibleOnHandBySku(requirements.map(({ skuDoc }) => skuDoc), { session, ...dates });
  return requirements.map((item) => {
    const summary = getSkuInventorySummary(item.skuDoc, totals.get(String(item.skuDoc._id)) ?? 0);
    const otherHolds = Math.max(0, summary.inventoryReserved - integer(currentHolds.get(item.sku)));
    const available = Math.max(0, summary.inventoryEligibleOnHand - otherHolds);
    if (item.skuDoc.inventoryOnly && available < item.requiredQuantity) throwInsufficientInventory([item]);
    return { ...item, requiredQuantity: Math.min(item.requiredQuantity, available) };
  }).filter((item) => item.requiredQuantity > 0);
};

const throwInsufficientInventory = (requirements = []) => {
  throw new InventoryError(
    "One or more selected products no longer have enough stock. Please update the order and try again.",
    "INSUFFICIENT_INVENTORY",
    requirements.map((item) => ({ sku: item.sku, requiredQuantity: item.requiredQuantity }))
  );
};

export const createOrderPlanWithInventory = async ({
  orderPayload,
  channel = "website",
  totalCycles = 1,
  expiresAt = null,
  commitImmediately = false,
  actor = {},
}) => {
  await cleanupExpiredInventoryHolds();
  return runTransaction(async (session) => {
    const cycles = integer(totalCycles, 1);
    const orderPlanId = new mongoose.Types.ObjectId();
    // Every subscription delivery is freshly produced, including a one-week trial.
    // One-time orders use whatever is available and put the remainder in production.
    const isFreshBatch = orderPayload.mode === "recurring";
    const trackedRequirements = await getTrackedRequirements({
      items: orderPayload.items,
      totalCycles: 1,
      session,
    });
    const dates = inventoryDates(orderPayload);
    if (isFreshBatch && trackedRequirements.some(({ skuDoc }) => skuDoc.inventoryOnly)) {
      throw new InventoryError("Inventory-only products are available for one-time orders only.", "INSUFFICIENT_INVENTORY");
    }
    const requirements = isFreshBatch ? [] : await calculateAllocationRequirements({ requirements: trackedRequirements, session, dates });
    const allocationItems = [];

    for (const requirement of requirements) {
      const consumption = commitImmediately
        ? await consumeAvailableRequirement({ requirement, session, dates })
        : null;
      const updatedSku = commitImmediately
        ? consumption?.skuDoc
        : await reserveRequirement({ requirement, session });
      const batchAllocations = consumption?.batchAllocations || [];

      if (!updatedSku) {
        if (requirement.skuDoc.inventoryOnly) throwInsufficientInventory([requirement]);
        // Any stock that could not be assigned remains fresh production demand.
        continue;
      }

      allocationItems.push({
        sku: requirement.sku,
        quantityPerCycle: requirement.requiredQuantity,
        reservedQuantity: commitImmediately ? 0 : requirement.requiredQuantity,
        inventoryOnly: requirement.skuDoc.inventoryOnly === true,
        committedQuantity: commitImmediately ? requirement.requiredQuantity : 0,
        committedBatches: commitImmediately ? batchAllocations : [],
      });

      await writeMovement({
        session,
        sku: requirement.sku,
        type: commitImmediately ? "sale_committed" : "reservation_created",
        onHandDelta: commitImmediately ? -requirement.requiredQuantity : 0,
        reservedDelta: commitImmediately ? 0 : requirement.requiredQuantity,
        skuAfter: updatedSku,
        orderPlan: orderPlanId,
        orderNumber: orderPayload.orderNumber || "",
        actor,
        note: commitImmediately ? "Order committed when created" : "Order stock held",
        batchAllocations,
      });
    }

    const inventory = allocationItems.length
      ? {
          fulfillmentPolicy: "inventory_first",
          status: commitImmediately ? "committed" : "held",
          channel,
          expiresAt: commitImmediately ? null : expiresAt,
          totalCycles: cycles,
          committedCycles: commitImmediately ? cycles : 0,
          items: allocationItems,
          shortfalls: [],
          lastTransitionAt: new Date(),
        }
      : {
          fulfillmentPolicy: isFreshBatch ? "fresh_batch" : "inventory_first",
          status: "not_tracked",
          channel,
          expiresAt: null,
          totalCycles: cycles,
          committedCycles: 0,
          items: [],
          shortfalls: [],
          lastTransitionAt: new Date(),
        };

    const [orderPlan] = await OrderPlan.create(
      [{ ...orderPayload, _id: orderPlanId, inventory }],
      { session }
    );

    return orderPlan;
  });
};

const releaseAllocationInSession = async ({
  orderPlan,
  session,
  expired = false,
  actor = {},
  note = "",
  setOrderStatus = "",
  setPaymentStatus = "",
}) => {
  const inventory = orderPlan.inventory;
  const currentStatus = inventory?.status || "not_tracked";

  if (!ACTIVE_ALLOCATION_STATUSES.has(currentStatus)) {
    if (setOrderStatus || setPaymentStatus) {
      if (setOrderStatus) orderPlan.status = setOrderStatus;
      if (setPaymentStatus) orderPlan.payment.status = setPaymentStatus;
      await orderPlan.save({ session });
    }
    return orderPlan;
  }

  for (const item of inventory.items || []) {
    const quantity = integer(item.reservedQuantity);
    if (!quantity) {
      continue;
    }

    const updatedSku = await Sku.findOneAndUpdate(
      {
        sku: normalizeSku(item.sku),
        inventoryReserved: { $gte: quantity },
      },
      { $inc: { inventoryReserved: -quantity } },
      { new: true, runValidators: true, session }
    );

    if (!updatedSku) {
      throw new InventoryError(
        `Inventory reservation for ${item.sku} is inconsistent.`,
        "INVENTORY_STATE_CONFLICT"
      );
    }

    item.reservedQuantity = 0;
    await writeMovement({
      session,
      sku: item.sku,
      type: expired ? "reservation_expired" : "reservation_released",
      reservedDelta: -quantity,
      skuAfter: updatedSku,
      orderPlan: orderPlan._id,
      orderNumber: orderPlan.orderNumber || "",
      actor,
      note: note || (expired ? "Website hold expired" : "Order allocation released"),
    });
  }

  inventory.status = expired ? "expired" : "released";
  inventory.expiresAt = null;
  inventory.shortfalls = [];
  inventory.lastTransitionAt = new Date();
  if (setOrderStatus) {
    orderPlan.status = setOrderStatus;
  }
  if (setPaymentStatus) {
    orderPlan.payment.status = setPaymentStatus;
  }
  await orderPlan.save({ session });
  return orderPlan;
};

export const releaseOrderInventory = async ({
  orderPlanId,
  expired = false,
  actor = {},
  note = "",
  setOrderStatus = "",
  setPaymentStatus = "",
}) =>
  runTransaction(async (session) => {
    const orderPlan = await OrderPlan.findById(orderPlanId).session(session);
    if (!orderPlan) {
      return null;
    }
    return releaseAllocationInSession({
      orderPlan,
      session,
      expired,
      actor,
      note,
      setOrderStatus,
      setPaymentStatus,
    });
  });

export const deleteOrderPlanWithInventory = async ({ orderPlanId, actor = {} }) =>
  runTransaction(async (session) => {
    const orderPlan = await OrderPlan.findById(orderPlanId).session(session);
    if (!orderPlan) {
      return null;
    }

    await releaseAllocationInSession({
      orderPlan,
      session,
      actor,
      note: "Order deleted by admin",
    });
    await OrderPlan.deleteOne({ _id: orderPlan._id }, { session });
    return orderPlan;
  });

const buildShortfalls = async ({ orderPlan, quantities, session }) => {
  const skuCodes = [...quantities.keys()];
  const skus = await Sku.find({ sku: { $in: skuCodes } }).session(session);
  const skuMap = new Map(skus.map((sku) => [sku.sku, sku]));
  const totals = await getEligibleOnHandBySku(skus, { session, ...inventoryDates(orderPlan) });

  return skuCodes
    .map((sku) => {
      const requiredQuantity = integer(quantities.get(sku));
      const skuDoc = skuMap.get(sku);
      const summary = getSkuInventorySummary(skuDoc, totals.get(String(skuDoc?._id)) ?? 0);
      const allocationItem = (orderPlan.inventory?.items || []).find(
        (item) => item.sku === sku
      );
      const heldForOrder = integer(allocationItem?.reservedQuantity);
      const usable = Math.max(0, summary.inventoryEligibleOnHand - Math.max(0, summary.inventoryReserved - heldForOrder));

      return usable < requiredQuantity
        ? {
            sku,
            requiredQuantity,
            availableQuantity: Math.max(0, usable),
          }
        : null;
    })
    .filter(Boolean);
};

const markShortfall = async ({ orderPlan, shortfalls, session, actor, note }) => {
  const wasShortfall = orderPlan.inventory?.status === "shortfall";
  orderPlan.inventory.status = "shortfall";
  orderPlan.inventory.shortfalls = shortfalls;
  orderPlan.inventory.expiresAt = null;
  orderPlan.inventory.lastTransitionAt = new Date();
  await orderPlan.save({ session });

  if (!wasShortfall) {
    for (const shortfall of shortfalls) {
      const skuDoc = await Sku.findOne({ sku: shortfall.sku }).session(session);
      if (skuDoc) {
        await writeMovement({
          session,
          sku: shortfall.sku,
          type: "shortfall_recorded",
          skuAfter: skuDoc,
          orderPlan: orderPlan._id,
          orderNumber: orderPlan.orderNumber || "",
          actor,
          note: note || "Paid order needs inventory attention",
        });
      }
    }
  }

  return orderPlan;
};

const recordShortfallAfterRollback = async ({
  orderPlanId,
  details = [],
  actor = {},
  note = "",
  markManualPaid = false,
}) =>
  runTransaction(async (session) => {
    const orderPlan = await OrderPlan.findById(orderPlanId).session(session);
    if (!orderPlan) {
      return null;
    }

    if (markManualPaid) {
      orderPlan.payment.status = "paid";
      orderPlan.payment.paymentId = orderPlan.payment.paymentId || `manual_${Date.now()}`;
      orderPlan.payment.paidAt = orderPlan.payment.paidAt || new Date();
      orderPlan.status = orderPlan.mode === "recurring" ? "active" : "confirmed";
    }

    const quantities = new Map(
      details
        .map((item) => [normalizeSku(item?.sku), integer(item?.requiredQuantity)])
        .filter(([sku, quantity]) => sku && quantity > 0)
    );
    const calculated = quantities.size
      ? await buildShortfalls({ orderPlan, quantities, session })
      : [];
    const shortfalls = calculated.length
      ? calculated
      : [...quantities].map(([sku, requiredQuantity]) => ({
          sku,
          requiredQuantity,
          availableQuantity: 0,
        }));

    return markShortfall({
      orderPlan,
      shortfalls,
      session,
      actor,
      note,
    });
  });

const commitInventoryFirstInSession = async ({ orderPlan, session, actor, note }) => {
  const dates = inventoryDates(orderPlan);
  for (const item of orderPlan.inventory.items || []) {
    const remaining = Math.max(0, integer(item.quantityPerCycle) - integer(item.committedQuantity));
    const heldQuantity = integer(item.reservedQuantity);
    if (!remaining && !heldQuantity) continue;

    const skuDoc = await Sku.findOne({ sku: item.sku }).session(session);
    if (!skuDoc || !skuDoc.inventoryTrackingEnabled) {
      if (item.inventoryOnly && remaining) {
        throw new InventoryError("Inventory-only stock cannot be assigned.", "INVENTORY_COMMIT_SHORTFALL",
          [{ sku: item.sku, requiredQuantity: remaining }]);
      }
      if (heldQuantity) {
        throw new InventoryError(`Inventory reservation for ${item.sku} is inconsistent.`, "INVENTORY_STATE_CONFLICT");
      }
      item.quantityPerCycle = integer(item.committedQuantity);
      continue;
    }

    // A paid order may arrive after its hold expired, or after a stocktake.
    // Consume only usable stock; all unassigned bottles become production demand.
    const otherReservations = Math.max(0, integer(skuDoc.inventoryReserved) - heldQuantity);
    const totals = await getEligibleOnHandBySku([skuDoc], { session, ...dates });
    const eligible = getSkuInventorySummary(skuDoc, totals.get(String(skuDoc._id)) ?? 0).inventoryEligibleOnHand;
    const usable = Math.max(0, eligible - otherReservations);
    if (item.inventoryOnly && usable < remaining) {
      throw new InventoryError("Inventory-only stock cannot be assigned.", "INVENTORY_COMMIT_SHORTFALL",
        [{ sku: item.sku, requiredQuantity: remaining }]);
    }
    const quantity = Math.min(remaining, usable);
    const directQuantity = Math.max(0, quantity - heldQuantity);
    if (!quantity && !heldQuantity) {
      item.quantityPerCycle = integer(item.committedQuantity);
      continue;
    }

    const updatedSku = await Sku.findOneAndUpdate(
      {
        _id: skuDoc._id,
        inventoryTrackingEnabled: true,
        inventoryOnHand: { $gte: quantity },
        inventoryReserved: { $gte: heldQuantity },
        ...(directQuantity ? { $expr: { $gte: [availableExpression, directQuantity] } } : {}),
      },
      { $inc: { inventoryOnHand: -quantity, inventoryReserved: -heldQuantity } },
      { new: true, runValidators: true, session }
    );
    if (!updatedSku) {
      throw new InventoryError("Inventory changed while confirming this order. Please retry.", "INVENTORY_STATE_CONFLICT");
    }

    const batchAllocations = await consumeInventoryBatchesInSession({ skuDoc, quantity, session, dates });
    item.committedQuantity = integer(item.committedQuantity) + quantity;
    item.quantityPerCycle = item.committedQuantity;
    item.reservedQuantity = 0;
    mergeCommittedBatchAllocations(item, batchAllocations);
    await writeMovement({
      session, sku: item.sku, type: quantity ? "sale_committed" : "reservation_released",
      onHandDelta: -quantity, reservedDelta: -heldQuantity, skuAfter: updatedSku,
      orderPlan: orderPlan._id, orderNumber: orderPlan.orderNumber || "", actor,
      note: note || "Available stock committed; remainder scheduled for fresh production",
      batchAllocations,
    });
  }

  orderPlan.inventory.items = orderPlan.inventory.items.filter((item) => integer(item.committedQuantity) > 0);
  orderPlan.inventory.status = orderPlan.inventory.items.length ? "committed" : "not_tracked";
  orderPlan.inventory.committedCycles = 1;
  orderPlan.inventory.shortfalls = [];
  orderPlan.inventory.expiresAt = null;
  orderPlan.inventory.lastTransitionAt = new Date();
  await orderPlan.save({ session });
  return orderPlan;
};

const commitOneTimeInSession = async ({ orderPlan, session, actor = {}, note = "" }) => {
  if (orderPlan.mode !== "one_time") {
    return orderPlan;
  }
  const status = orderPlan.inventory?.status || "not_tracked";
  if (["not_tracked", "committed"].includes(status)) {
    return orderPlan;
  }

  if (orderPlan.inventory.fulfillmentPolicy === "inventory_first") {
    return commitInventoryFirstInSession({ orderPlan, session, actor, note });
  }

  const quantities = new Map();
  for (const item of orderPlan.inventory.items || []) {
    const remaining = Math.max(
      0,
      integer(item.quantityPerCycle) - integer(item.committedQuantity)
    );
    if (remaining) {
      quantities.set(item.sku, remaining);
    }
  }

  const shortfalls = await buildShortfalls({ orderPlan, quantities, session });
  if (shortfalls.length) {
    return markShortfall({ orderPlan, shortfalls, session, actor, note });
  }

  for (const item of orderPlan.inventory.items || []) {
    const requiredQuantity = integer(quantities.get(item.sku));
    if (!requiredQuantity) {
      continue;
    }

    const skuDoc = await Sku.findOne({ sku: item.sku }).session(session);
    if (!skuDoc?.inventoryTrackingEnabled) {
      item.committedQuantity += requiredQuantity;
      item.reservedQuantity = 0;
      continue;
    }

    const heldQuantity = Math.min(requiredQuantity, integer(item.reservedQuantity));
    const directQuantity = requiredQuantity - heldQuantity;
    const updatedSku = await Sku.findOneAndUpdate(
      {
        _id: skuDoc._id,
        inventoryOnHand: { $gte: requiredQuantity },
        inventoryReserved: { $gte: heldQuantity },
        ...(directQuantity
          ? { $expr: { $gte: [availableExpression, directQuantity] } }
          : {}),
      },
      {
        $inc: {
          inventoryOnHand: -requiredQuantity,
          inventoryReserved: -heldQuantity,
        },
      },
      { new: true, runValidators: true, session }
    );

    if (!updatedSku) {
      throw new InventoryError(
        "The paid order could not be committed because inventory changed.",
        "INVENTORY_COMMIT_SHORTFALL",
        [{ sku: item.sku, requiredQuantity }]
      );
    }

    const batchAllocations = await consumeInventoryBatchesInSession({
      skuDoc,
      quantity: requiredQuantity,
      session,
      dates: inventoryDates(orderPlan),
    });
    item.committedQuantity += requiredQuantity;
    item.reservedQuantity = Math.max(0, integer(item.reservedQuantity) - heldQuantity);
    mergeCommittedBatchAllocations(item, batchAllocations);
    await writeMovement({
      session,
      sku: item.sku,
      type: "sale_committed",
      onHandDelta: -requiredQuantity,
      reservedDelta: -heldQuantity,
      skuAfter: updatedSku,
      orderPlan: orderPlan._id,
      orderNumber: orderPlan.orderNumber || "",
      actor,
      note: note || "One-time order committed",
      batchAllocations,
    });
  }

  orderPlan.inventory.status = "committed";
  orderPlan.inventory.committedCycles = 1;
  orderPlan.inventory.shortfalls = [];
  orderPlan.inventory.expiresAt = null;
  orderPlan.inventory.lastTransitionAt = new Date();
  await orderPlan.save({ session });
  return orderPlan;
};

export const commitOneTimeOrderInventory = async ({
  orderPlanId,
  actor = {},
  note = "",
}) => {
  try {
    return await runTransaction(async (session) => {
      const orderPlan = await OrderPlan.findById(orderPlanId).session(session);
      if (!orderPlan) {
        return null;
      }
      return commitOneTimeInSession({ orderPlan, session, actor, note });
    });
  } catch (error) {
    if (error.code !== "INVENTORY_COMMIT_SHORTFALL") {
      throw error;
    }
    return recordShortfallAfterRollback({
      orderPlanId,
      details: error.details,
      actor,
      note: note || "Paid order needs inventory attention",
    });
  }
};

export const markManualOrderPaid = async ({ orderPlanId, actor = {} }) => {
  try {
    const paidOrder = await runTransaction(async (session) => {
      const orderPlan = await OrderPlan.findById(orderPlanId).session(session);
      if (!orderPlan) {
        return null;
      }
      if (
        !["one_time", "recurring"].includes(orderPlan.mode) ||
        (orderPlan.mode === "recurring" && orderPlan.paymentType !== "one_time") ||
        orderPlan.source !== "admin" ||
        orderPlan.payment?.provider !== "manual" ||
        orderPlan.payment?.status !== "pending"
      ) {
        throw new InventoryError(
          "Only unpaid admin orders can be marked paid here.",
          "INVALID_INVENTORY_ACTION"
        );
      }

      orderPlan.payment.status = "paid";
      orderPlan.payment.paymentId = orderPlan.payment.paymentId || `manual_${Date.now()}`;
      orderPlan.payment.paidAt = new Date();
      orderPlan.status = orderPlan.mode === "recurring" ? "active" : "confirmed";
      if (orderPlan.mode === "recurring") {
        orderPlan.payment.totalCount = orderPlan.durationWeeks;
        orderPlan.payment.paidCount = orderPlan.durationWeeks;
        orderPlan.payment.remainingCount = 0;
      }
      await orderPlan.save({ session });
      if (orderPlan.mode === "recurring") return orderPlan;
      return commitOneTimeInSession({
        orderPlan,
        session,
        actor,
        note: "External payment confirmed by admin",
      });
    });
    if (paidOrder?.mode === "recurring") {
      return syncRecurringOrderInventory({
        orderPlanId,
        paidCycles: paidOrder.durationWeeks,
        actor,
      });
    }
    return paidOrder;
  } catch (error) {
    if (error.code !== "INVENTORY_COMMIT_SHORTFALL") {
      throw error;
    }
    return recordShortfallAfterRollback({
      orderPlanId,
      details: error.details,
      actor,
      note: "External payment confirmed but inventory needs attention",
      markManualPaid: true,
    });
  }
};

const ensureRecurringAllocationInSession = async ({ orderPlan, session, actor = {} }) => {
  if (orderPlan.mode !== "recurring") return orderPlan;

  // Retire remaining legacy stock holds when a subscription is next processed.
  // Already-consumed batches stay on the record for the audit trail.
  await releaseAllocationInSession({
    orderPlan, session, actor, note: "Subscription moved to fresh-batch production",
  });
  orderPlan.inventory.fulfillmentPolicy = "fresh_batch";
  orderPlan.inventory.status = "not_tracked";
  orderPlan.inventory.expiresAt = null;
  orderPlan.inventory.shortfalls = [];
  orderPlan.inventory.lastTransitionAt = new Date();
  await orderPlan.save({ session });
  return orderPlan;
};

export const activateRecurringOrderInventory = async ({ orderPlanId, actor = {} }) =>
  runTransaction(async (session) => {
    const orderPlan = await OrderPlan.findById(orderPlanId).session(session);
    if (!orderPlan) return null;
    return ensureRecurringAllocationInSession({ orderPlan, session, actor });
  });

// Payment cycles affect delivery scheduling only. Subscriptions never consume shelf stock.
export const syncRecurringOrderInventory = async ({ orderPlanId, actor = {} }) =>
  activateRecurringOrderInventory({ orderPlanId, actor });

export const replaceManualOrderItems = async ({
  orderPlanId,
  items,
  pricing = {},
  actor = {},
}) =>
  runTransaction(async (session) => {
    const orderPlan = await OrderPlan.findById(orderPlanId).session(session);
    if (!orderPlan) {
      return null;
    }
    if (
      orderPlan.mode !== "one_time" ||
      orderPlan.source !== "admin" ||
      orderPlan.payment?.provider !== "manual" ||
      orderPlan.payment?.status !== "pending"
    ) {
      throw new InventoryError(
        "Only unpaid admin orders can be edited.",
        "INVALID_INVENTORY_ACTION"
      );
    }

    const trackedRequirements = await getTrackedRequirements({
      items,
      totalCycles: 1,
      session,
    });
    const currentMap = new Map(
      (orderPlan.inventory?.items || []).map((item) => [
        item.sku,
        integer(item.reservedQuantity),
      ])
    );
    const nextRequirements = await calculateAllocationRequirements({
      requirements: trackedRequirements, session, dates: inventoryDates(orderPlan), currentHolds: currentMap,
    });
    const nextMap = new Map(nextRequirements.map((item) => [item.sku, item]));
    const skuCodes = [...new Set([...nextMap.keys(), ...currentMap.keys()])].sort();

    for (const sku of skuCodes) {
      const nextQuantity = integer(nextMap.get(sku)?.requiredQuantity);
      const currentQuantity = integer(currentMap.get(sku));
      const delta = nextQuantity - currentQuantity;
      if (!delta) {
        continue;
      }

      let updatedSku;
      if (delta > 0) {
        const requirement = nextMap.get(sku);
        updatedSku = await reserveRequirement({
          requirement: { ...requirement, requiredQuantity: delta },
          session,
        });
        if (!updatedSku) {
          throwInsufficientInventory([{ ...requirement, requiredQuantity: delta }]);
        }
      } else {
        updatedSku = await Sku.findOneAndUpdate(
          { sku, inventoryReserved: { $gte: Math.abs(delta) } },
          { $inc: { inventoryReserved: delta } },
          { new: true, runValidators: true, session }
        );
        if (!updatedSku) {
          throw new InventoryError(
            `Inventory reservation for ${sku} is inconsistent.`,
            "INVENTORY_STATE_CONFLICT"
          );
        }
      }

      await writeMovement({
        session,
        sku,
        type: "reservation_adjusted",
        reservedDelta: delta,
        skuAfter: updatedSku,
        orderPlan: orderPlan._id,
        orderNumber: orderPlan.orderNumber || "",
        actor,
        note: "Unpaid admin order edited",
      });
    }

    orderPlan.items = items;
    orderPlan.totalQuantity = pricing.totalQuantity;
    orderPlan.subtotal = pricing.subtotal;
    orderPlan.smallCartFee = pricing.smallCartFee;
    orderPlan.discount = pricing.discount;
    orderPlan.total = pricing.total;
    orderPlan.payment.amount = pricing.total;
    orderPlan.inventory = nextRequirements.length
      ? {
          fulfillmentPolicy: "inventory_first",
          status: "held",
          channel: "admin",
          expiresAt: null,
          totalCycles: 1,
          committedCycles: 0,
          items: nextRequirements.map((item) => ({
            sku: item.sku,
            quantityPerCycle: item.requiredQuantity,
            inventoryOnly: item.skuDoc.inventoryOnly === true,
            reservedQuantity: item.requiredQuantity,
            committedQuantity: 0,
          })),
          shortfalls: [],
          lastTransitionAt: new Date(),
        }
      : {
          fulfillmentPolicy: "inventory_first",
          status: "not_tracked",
          channel: "admin",
          expiresAt: null,
          totalCycles: 1,
          committedCycles: 0,
          items: [],
          shortfalls: [],
          lastTransitionAt: new Date(),
        };
    await orderPlan.save({ session });
    return orderPlan;
  });

const isUnusedInventoryBatch = (batch) =>
  integer(batch.quantityReceived) > 0 && batch.quantityReceived === batch.quantityRemaining;

const renameInventoryBatch = async ({ batch, batchCode, sku, session, actor }) => {
  const enteredCode = typeof batchCode === "string" ? batchCode.trim().toUpperCase() : "";
  const parsed = parseInventoryBatchCode(enteredCode);
  if (!parsed || (enteredCode !== parsed.canonical && enteredCode !== formatInventoryBatchCode(parsed.canonical))) {
    throw new InventoryError("Enter a batch number in the format SSSS-YY-MM-NN.", "INVALID_BATCH_CODE");
  }

  if (parsed.canonical === batch.batchCode) return;
  const previousCode = formatInventoryBatchCode(batch.batchCode);
  Object.assign(batch, {
    batchCode: parsed.canonical,
    prefix: parsed.prefix,
    year: parsed.year,
    month: parsed.month,
    sequence: parsed.sequence,
  });
  try {
    await batch.save({ session });
  } catch (error) {
    if (error?.code === 11000) {
      throw new InventoryError(`Batch ${formatInventoryBatchCode(batch.batchCode)} already exists.`, "DUPLICATE_BATCH_CODE");
    }
    throw error;
  }
  await writeMovement({
    session, sku: sku.sku, type: "batch_renamed", skuAfter: sku, actor,
    note: `Renamed batch ${previousCode} to ${formatInventoryBatchCode(batch.batchCode)}`,
    batchAllocations: [{ batch: batch._id, batchCode: batch.batchCode, quantity: 0 }],
  });
};

const ensureBatchChangePreservesReservations = async ({ sku, batch, nextOnHand, nextDiscardDate, session }) => {
  const reserved = integer(sku.inventoryReserved);
  const reservationConflict = () => new InventoryError(
    nextDiscardDate
      ? "Changing this discard date would leave too little stock for existing reservations."
      : "Deleting this batch would leave too little stock for existing reservations.",
    "BATCH_STOCK_RESERVED"
  );
  if (nextOnHand !== undefined && nextOnHand < reserved) throw reservationConflict();

  const today = getDateKeyInIndia();
  if (!reserved || !batch.quantityRemaining || !isBatchEligible(batch, today) ||
      (nextDiscardDate && nextDiscardDate >= getBatchDiscardDate(batch))) return;

  const orders = await OrderPlan.find({
    "inventory.items": { $elemMatch: { sku: sku.sku, reservedQuantity: { $gt: 0 } } },
  }).select("inventory.items nextDeliveryDate firstDeliveryDate startDate").session(session);
  let lastAffectedDelivery = "";
  let recordedHolds = 0;
  for (const order of orders) {
    const { fulfillmentDate } = inventoryDates(order);
    recordedHolds += order.inventory.items.reduce((sum, item) =>
      item.sku === sku.sku ? sum + integer(item.reservedQuantity) : sum, 0);
    if (fulfillmentDate > lastAffectedDelivery && isBatchEligible(batch, today, fulfillmentDate) &&
        (!nextDiscardDate || fulfillmentDate >= nextDiscardDate)) {
      lastAffectedDelivery = fulfillmentDate;
    }
  }
  if (recordedHolds !== reserved) {
    throw new InventoryError("Inventory reservations do not match the SKU stock counter.", "INVENTORY_STATE_CONFLICT");
  }

  if (!lastAffectedDelivery) return;
  // Checkout counts all SKU reservations at each delivery-date cutoff.
  const totals = await getEligibleOnHandBySku([sku], { session, today, fulfillmentDate: lastAffectedDelivery });
  const eligibleAfter = (totals.get(String(sku._id)) || 0) - batch.quantityRemaining;
  if (eligibleAfter < reserved) throw reservationConflict();
};

const validateBatchDiscardDate = (value, productionDate) => {
  const discardDate = typeof value === "string" ? value.trim() : "";
  if (!parseDateKeyToIstDate(discardDate) || discardDate <= productionDate) {
    throw new InventoryError("Enter a valid discard date after the production date.", "INVALID_DISCARD_DATE");
  }
  return discardDate;
};

const updateBatchDiscardDate = async ({ sku, batch, discardDate, session, actor }) => {
  if (!parseDateKeyToIstDate(batch.productionDate)) {
    throw new InventoryError("Verify the production date before editing the discard date.", "INVALID_PRODUCTION_DATE");
  }
  const nextDiscardDate = validateBatchDiscardDate(discardDate, batch.productionDate);
  if (nextDiscardDate === batch.discardDate) return;

  const previousDate = getBatchDiscardDate(batch);
  await ensureBatchChangePreservesReservations({ sku, batch, nextDiscardDate, session });
  // Serialize eligibility edits with concurrent reservations, which also write the SKU.
  sku.markModified("inventoryOnHand");
  await sku.save({ session });
  batch.discardDate = nextDiscardDate;
  await batch.save({ session });
  await writeMovement({
    session, sku: sku.sku, type: "batch_discard_date_updated", skuAfter: sku, actor,
    note: `Changed discard date from ${previousDate} to ${nextDiscardDate} for ${formatInventoryBatchCode(batch.batchCode)}`,
    batchAllocations: [{ batch: batch._id, batchCode: batch.batchCode, quantity: 0 }],
  });
};

const deleteInventoryBatch = async ({ sku, batch, session, actor }) => {
  if (!isUnusedInventoryBatch(batch) || await OrderPlan.exists({
    "inventory.items.committedBatches.batch": batch._id,
  }).session(session)) {
    throw new InventoryError("Only unused inventory batches can be deleted.", "BATCH_ALREADY_USED");
  }

  const quantity = batch.quantityRemaining;
  const nextOnHand = integer(sku.inventoryOnHand) - quantity;
  if (nextOnHand < 0) {
    throw new InventoryError("Batch balances do not match on-hand inventory.", "INVENTORY_STATE_CONFLICT");
  }
  await ensureBatchChangePreservesReservations({ sku, batch, nextOnHand, session });

  // Reservations and stock updates also write the SKU, so a concurrent change retries the transaction.
  sku.inventoryOnHand = nextOnHand;
  await sku.save({ session });
  const { deletedCount } = await InventoryBatch.deleteOne({ _id: batch._id, sku: sku._id }, { session });
  if (deletedCount !== 1) throw new InventoryError("Inventory batch not found.", "BATCH_NOT_FOUND");
  await writeMovement({
    session, sku: sku.sku, type: "batch_deleted", onHandDelta: -quantity, skuAfter: sku, actor,
    note: `Deleted batch ${formatInventoryBatchCode(batch.batchCode)}`,
    batchAllocations: [{ batch: batch._id, batchCode: batch.batchCode, quantity }],
  });
};

export const updateSkuInventory = async ({
  skuId,
  action,
  onHand,
  batchId,
  batchCode,
  productionDate,
  discardDate,
  quantity,
  note = "",
  actor = {},
}) =>
  runTransaction(async (session) => {
    const sku = await Sku.findById(skuId).session(session);
    if (!sku) {
      return null;
    }

    if (["rename_batch", "delete_batch", "update_discard_date"].includes(action)) {
      if (typeof batchId !== "string" || !/^[a-f\d]{24}$/i.test(batchId)) {
        throw new InventoryError("Select a valid inventory batch.", "INVALID_BATCH_ID");
      }
      const batch = await InventoryBatch.findOne({ _id: batchId, sku: sku._id }).session(session);
      if (!batch) throw new InventoryError("Inventory batch not found.", "BATCH_NOT_FOUND");

      if (action === "rename_batch") {
        await renameInventoryBatch({ batch, batchCode, sku, session, actor });
      } else if (action === "delete_batch") {
        await deleteInventoryBatch({ batch, sku, session, actor });
      } else {
        await updateBatchDiscardDate({ sku, batch, discardDate, session, actor });
      }
      return sku;
    }

    if (action === "disable") {
      if (integer(sku.inventoryReserved) > 0) {
        throw new InventoryError(
          "Release or commit every active allocation before disabling inventory tracking.",
          "ACTIVE_INVENTORY_ALLOCATIONS"
        );
      }
      sku.inventoryTrackingEnabled = false;
      sku.inventoryOnly = false;
      await sku.save({ session });
      await writeMovement({
        session,
        sku: sku.sku,
        type: "tracking_disabled",
        skuAfter: sku,
        actor,
        note: note || "Inventory tracking disabled",
      });
      return sku;
    }

    if (["enable_inventory_only", "disable_inventory_only"].includes(action)) {
      if (!sku.inventoryTrackingEnabled) {
        throw new InventoryError("Enable inventory tracking before limiting orders to stock.", "INVENTORY_NOT_ENABLED");
      }
      sku.inventoryOnly = action === "enable_inventory_only";
      await sku.save({ session });
      return sku;
    }

    if (["add_batch", "date_batch", "batch_existing_stock"].includes(action)) {
      if (!sku.inventoryTrackingEnabled) {
        throw new InventoryError(
          "Enable inventory tracking before adding a batch.",
          "INVENTORY_NOT_ENABLED"
        );
      }

      const parsedBatch = parseInventoryBatchCode(batchCode);
      if (!parsedBatch) {
        throw new InventoryError(
          "Enter a batch number in the format SSSS-YY-MM-NN.",
          "INVALID_BATCH_CODE"
        );
      }
      const verifiedDate = String(productionDate || "").trim();
      if (!parseDateKeyToIstDate(verifiedDate) || verifiedDate > getDateKeyInIndia()) {
        throw new InventoryError("Enter a valid production date on or before today.", "INVALID_PRODUCTION_DATE");
      }
      const verifiedDiscardDate = validateBatchDiscardDate(
        discardDate === undefined ? addDaysToDateKey(verifiedDate, DEFAULT_INVENTORY_DISCARD_DAYS) : discardDate,
        verifiedDate
      );

      if (action === "date_batch") {
        const batch = await InventoryBatch.findOneAndUpdate(
          { sku: sku._id, batchCode: parsedBatch.canonical, productionDate: { $in: [null, ""] } },
          { $set: { productionDate: verifiedDate, discardDate: verifiedDiscardDate } },
          { new: true, runValidators: true, session }
        );
        if (!batch) throw new InventoryError("This batch no longer needs a production date.", "BATCH_NOT_UNDATED");
        await writeMovement({
          session, sku: sku.sku, type: "batch_date_verified", skuAfter: sku, actor,
          note: `Verified production date ${verifiedDate} and discard date ${verifiedDiscardDate} for ${formatInventoryBatchCode(batch.batchCode)}`,
          batchAllocations: [{ batch: batch._id, batchCode: batch.batchCode, quantity: 0 }],
        });
        return sku;
      }

      const batchQuantity = Number(quantity);
      if (!Number.isInteger(batchQuantity) || batchQuantity < 1) {
        throw new InventoryError(
          "Batch quantity must be a whole number greater than zero.",
          "INVALID_BATCH_QUANTITY"
        );
      }
      if (
        sku.inventoryBatchPrefix &&
        sku.inventoryBatchPrefix !== parsedBatch.prefix
      ) {
        throw new InventoryError(
          `This SKU uses the ${sku.inventoryBatchPrefix} batch prefix.`,
          "BATCH_PREFIX_MISMATCH"
        );
      }
      const duplicateBatch = await InventoryBatch.exists({
        batchCode: parsedBatch.canonical,
      }).session(session);
      if (duplicateBatch) {
        throw new InventoryError(
          `Batch ${formatInventoryBatchCode(parsedBatch.canonical)} already exists.`,
          "DUPLICATE_BATCH_CODE"
        );
      }

      const isExistingStock = action === "batch_existing_stock";
      if (isExistingStock) {
        const { legacyUnbatchedOnHand } = await getSkuInventoryBatchSummary({ sku, session });
        if (batchQuantity > legacyUnbatchedOnHand) {
          throw new InventoryError("Batch quantity exceeds existing unbatched stock.", "BATCH_QUANTITY_EXCEEDS_UNBATCHED");
        }
      }
      let batch;
      try {
        [batch] = await InventoryBatch.create(
          [
            {
              sku: sku._id,
              skuCode: sku.sku,
              batchCode: parsedBatch.canonical,
              prefix: parsedBatch.prefix,
              year: parsedBatch.year,
              month: parsedBatch.month,
              sequence: parsedBatch.sequence,
              productionDate: verifiedDate,
              discardDate: verifiedDiscardDate,
              quantityReceived: batchQuantity,
              quantityRemaining: batchQuantity,
              status: "active",
              note: String(note || "").trim(),
              createdByAdmin: normalizeActor(actor).actorEmail,
            },
          ],
          { session }
        );
      } catch (error) {
        if (error?.code === 11000) {
          throw new InventoryError(
            `Batch ${formatInventoryBatchCode(parsedBatch.canonical)} already exists.`,
            "DUPLICATE_BATCH_CODE"
          );
        }
        throw error;
      }
      sku.inventoryBatchPrefix = sku.inventoryBatchPrefix || parsedBatch.prefix;
      sku.inventoryOnHand = integer(sku.inventoryOnHand) + (isExistingStock ? 0 : batchQuantity);
      // Updating the SKU document also serializes concurrent stock conversions.
      sku.markModified("inventoryOnHand");
      await sku.save({ session });
      await writeMovement({
        session,
        sku: sku.sku,
        type: "batch_added",
        onHandDelta: isExistingStock ? 0 : batchQuantity,
        skuAfter: sku,
        actor,
        note: note || `${isExistingStock ? "Recorded existing stock as batch" : "Added batch"} ${formatInventoryBatchCode(batch.batchCode)}`,
        batchAllocations: [
          { batch: batch._id, batchCode: batch.batchCode, quantity: batchQuantity },
        ],
      });
      return sku;
    }

    if (!["enable", "set_on_hand"].includes(action)) {
      throw new InventoryError("Unsupported inventory action.", "INVALID_INVENTORY_ACTION");
    }

    const previousOnHand = integer(sku.inventoryOnHand);
    if (action === "set_on_hand" && !sku.inventoryTrackingEnabled) {
      throw new InventoryError(
        "Enable inventory tracking before adjusting stock.",
        "INVENTORY_NOT_ENABLED"
      );
    }

    sku.inventoryTrackingEnabled = true;
    if (action === "enable") {
      await sku.save({ session });
      await writeMovement({
        session,
        sku: sku.sku,
        type: "opening_balance",
        skuAfter: sku,
        actor,
        note: note || "Inventory tracking enabled",
      });
      return sku;
    }

    const nextOnHand = integer(onHand);
    if (nextOnHand > previousOnHand) {
      throw new InventoryError(
        "Add new stock as a batch instead of increasing physical on-hand directly.",
        "BATCH_REQUIRED_FOR_INCREASE"
      );
    }
    const reduction = previousOnHand - nextOnHand;
    const batchAllocations = reduction
      ? await consumeInventoryBatchesInSession({ skuDoc: sku, quantity: reduction, session, stocktake: true })
      : [];
    sku.inventoryOnHand = nextOnHand;
    await sku.save({ session });
    await writeMovement({
      session,
      sku: sku.sku,
      type: batchAllocations.some((item) => item.batchCode)
        ? "batch_adjusted"
        : "manual_adjustment",
      onHandDelta: nextOnHand - previousOnHand,
      skuAfter: sku,
      actor,
      note: note || "Admin stocktake",
      batchAllocations,
    });
    return sku;
  });

export const listSkuInventoryBatches = async ({ skuId, limit = 100 }) => {
  const batches = await InventoryBatch.find({ sku: skuId })
    .sort({ year: -1, month: -1, sequence: -1, createdAt: -1 })
    .limit(Math.min(250, Math.max(1, integer(limit, 1))));

  const today = getDateKeyInIndia();
  return batches.map((batch) => ({
    ...(batch.toJSON?.() || batch.toObject?.() || batch),
    displayBatchCode: formatInventoryBatchCode(batch.batchCode),
    discardDate: getBatchDiscardDate(batch),
    discardDateIsLegacy: !batch.discardDate && Boolean(parseDateKeyToIstDate(batch.productionDate)),
    ageEligible: isBatchEligible(batch, today),
    canDelete: isUnusedInventoryBatch(batch),
  }));
};

export const getSkuInventoryBatchSummary = async ({ sku, session }) => {
  const query = InventoryBatch.aggregate([
    { $match: { sku: sku._id } },
    { $group: { _id: null, batchedOnHand: { $sum: "$quantityRemaining" } } },
  ]);
  const [totals] = session ? await query.session(session) : await query;
  const batchedOnHand = integer(totals?.batchedOnHand);
  return {
    batchedOnHand,
    legacyUnbatchedOnHand: Math.max(0, integer(sku?.inventoryOnHand) - batchedOnHand),
  };
};

export const listSkuInventoryMovements = async ({ sku, limit = 50 }) =>
  InventoryMovement.find({ sku: normalizeSku(sku) })
    .sort({ createdAt: -1 })
    .limit(Math.min(100, Math.max(1, integer(limit, 1))));

export const cleanupExpiredInventoryHolds = async ({ limit = 100 } = {}) => {
  const expiredOrders = await OrderPlan.find({
    "inventory.status": "held",
    "inventory.expiresAt": { $ne: null, $lte: new Date() },
  })
    .select("_id")
    .sort({ "inventory.expiresAt": 1 })
    .limit(Math.min(500, Math.max(1, integer(limit, 1))))
    .lean();

  let released = 0;
  for (const order of expiredOrders) {
    try {
      const result = await releaseOrderInventory({
        orderPlanId: order._id,
        expired: true,
        actor: { actorType: "system" },
        note: "Thirty-minute website inventory hold expired",
      });
      if (result) {
        released += 1;
      }
    } catch (error) {
      console.error("Failed to release expired inventory hold", order._id, error);
    }
  }

  return released;
};

export const canFulfillOrderInventory = (orderPlan = {}) =>
  !["held", "shortfall"].includes(orderPlan.inventory?.status || "not_tracked") &&
  !(orderPlan.inventory?.items || []).some((item) =>
    item.reservedQuantity > 0 || (item.inventoryOnly && item.committedQuantity < item.quantityPerCycle)
  );

const getUnavailableCommittedStock = async (orderPlan, dates, session) => {
  const items = orderPlan.inventory?.items || [];
  const commits = items.flatMap((item) => item.committedBatches || []).filter((commit) => commit.quantity > 0);
  if (!items.some((item) => item.committedQuantity > 0) && !commits.length) return [];
  const batchIds = commits.map(({ batch }) => batch).filter(Boolean);
  const query = batchIds.length ? InventoryBatch.find({ _id: { $in: batchIds } }) : null;
  const batches = query ? (session ? await query.session(session) : await query) : [];
  const byId = new Map(batches.map((batch) => [String(batch._id), batch]));
  return items.flatMap((item) => {
    const allocations = (item.committedBatches || []).filter(({ quantity }) => quantity > 0);
    const valid = allocations.filter((allocation) => {
      const batch = byId.get(String(allocation.batch));
      return batch?.skuCode === item.sku &&
        isBatchEligible(batch, dates.today, dates.fulfillmentDate);
    });
    const total = Math.max(integer(item.committedQuantity),
      allocations.reduce((sum, allocation) => sum + integer(allocation.quantity), 0));
    const missingQuantity = total - valid.reduce((sum, allocation) => sum + integer(allocation.quantity), 0);
    return missingQuantity > 0 ? [{ item, valid, missingQuantity }] : [];
  });
};

export const replaceUnavailableCommittedStock = async ({ orderPlanId, actor = {} }) =>
  runTransaction(async (session) => {
    const order = await OrderPlan.findById(orderPlanId).session(session);
    if (!order || order.mode !== "one_time" || order.status !== "confirmed" || order.inventory?.status !== "committed") {
      throw new InventoryError("Only confirmed one-time orders with committed stock can replace batches.", "INVALID_INVENTORY_ACTION");
    }
    const dates = inventoryDates(order);
    const replacements = await getUnavailableCommittedStock(order, dates, session);
    for (const { item, valid, missingQuantity } of replacements) {
      const skuDoc = await Sku.findOne({ sku: item.sku }).session(session);
      const shortage = { sku: item.sku, requiredQuantity: missingQuantity };
      if (!skuDoc?.inventoryTrackingEnabled) throwInsufficientInventory([shortage]);
      const totals = await getEligibleOnHandBySku([skuDoc], { session, ...dates });
      const summary = getSkuInventorySummary(skuDoc, totals.get(String(skuDoc._id)) ?? 0);
      if (summary.inventoryAvailable < missingQuantity) throwInsufficientInventory([shortage]);
      const consumption = await consumeAvailableRequirement({
        requirement: { ...shortage, skuDoc }, session, dates,
      });
      if (!consumption) throwInsufficientInventory([shortage]);
      const previousCodes = (item.committedBatches || []).map(({ batchCode }) => batchCode || "undated");
      item.committedBatches = valid;
      mergeCommittedBatchAllocations(item, consumption.batchAllocations);
      await writeMovement({
        session, sku: item.sku, skuAfter: consumption.skuDoc, actor,
        type: "batch_replaced", onHandDelta: -missingQuantity, orderPlan: order._id,
        orderNumber: order.orderNumber,
        note: `Replaced ineligible order stock (previous batches: ${previousCodes.join(", ") || "unbatched"}).`,
        batchAllocations: consumption.batchAllocations,
      });
    }
    if (replacements.length) await order.save({ session });
    return order;
  });

export const assertOrderInventoryCanFulfill = async (orderPlan, dispatchDate = new Date(), oldestProductionDate = "") => {
  if (!canFulfillOrderInventory(orderPlan)) {
    throw new InventoryError("Commit or resolve this order’s inventory before fulfillment.", "INVENTORY_NOT_READY");
  }
  const dateKey = getDateKeyInIndia(dispatchDate);
  const needsProductionDate = needsOrderProductionDate(orderPlan);
  const verified = needsProductionDate ? String(oldestProductionDate || "").trim() : "";
  if (needsProductionDate && (!parseDateKeyToIstDate(verified) || verified > dateKey ||
      verified < addDaysToDateKey(dateKey, -MAX_UNBATCHED_INVENTORY_AGE_DAYS))) {
    throw new InventoryError(
      "Enter the oldest actual production date of the items without recorded batches. It must be within 10 days of dispatch.",
      "ORDER_PRODUCTION_DATE_REQUIRED"
    );
  }
  // Fresh-production subscriptions may retain old shelf allocations for audit.
  if (orderPlan.mode === "recurring" && orderPlan.inventory?.fulfillmentPolicy === "fresh_batch") return verified;
  if ((await getUnavailableCommittedStock(orderPlan, { today: dateKey })).length) {
    throw new InventoryError(
      "This order has stock at or beyond its discard date, or without a verified production date. Resolve its batches before dispatch.",
      "INVENTORY_BATCH_TOO_OLD"
    );
  }
  return verified;
};

// Prepaid subscriptions pay for all delivery cycles in a single transaction.
export const commitPaidOrderInventory = async ({ orderPlanId, actor = {}, note = "" }) => {
  const order = await OrderPlan.findById(orderPlanId);
  if (order?.mode === "recurring" && order.paymentType === "one_time") {
    if (order.payment?.status !== "paid") return order;
    return syncRecurringOrderInventory({ orderPlanId, paidCycles: order.durationWeeks, actor });
  }
  return commitOneTimeOrderInventory({ orderPlanId, actor, note });
};

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const load = (path, dependencies, exports) => {
  const source = readFileSync(new URL(path, import.meta.url), "utf8")
    .replace(/import\s+[\s\S]*?from\s+["'][^"']+["'];/g, "")
    .replace(/export\s+(?=(const|async function|function|class)\b)/g, "");
  return new Function(...Object.keys(dependencies), `${source}\nreturn { ${exports.join(", ")} };`)(...Object.values(dependencies));
};

const batchCodeHelpers = load("../libs/inventory-batch-codes.js", {}, ["parseInventoryBatchCode", "formatInventoryBatchCode"]);
const schedule = load("../libs/subscription-schedule.js", {}, ["addDaysToDateKey", "parseDateKeyToIstDate"]);
const skuId = "100000000000000000000000";
const batchId = "200000000000000000000000";
const otherId = "300000000000000000000000";
const freshId = "400000000000000000000000";
const today = "2026-11-20";

const createBatch = (fields = {}) => ({
  _id: batchId, sku: skuId, skuCode: "SPARKLE", batchCode: "PPSP261104", prefix: "PPSP",
  year: 26, month: 11, sequence: 4, productionDate: "2026-11-16", quantityReceived: 4,
  quantityRemaining: 4, status: "active", note: "Opening stock", ...fields,
});

function fixture({ batches = [createBatch()], orders = [], reserved = 0 } = {}) {
  const sku = {
    _id: skuId, sku: "SPARKLE", inventoryTrackingEnabled: true, inventoryBatchPrefix: "PPSP",
    inventoryOnHand: batches.reduce((sum, batch) => sum + batch.quantityRemaining, 0), inventoryReserved: reserved,
  };
  const movements = [];
  const session = { withTransaction: async (run) => run(), endSession: async () => {} };
  const inSession = (value) => ({ session: async (activeSession) => {
    assert.equal(activeSession, session);
    return value;
  } });
  const { updateSkuInventory, listSkuInventoryBatches } = load("../libs/inventory.js", {
    ...batchCodeHelpers,
    ...schedule,
    getDateKeyInIndia: () => today,
    mongoose: { startSession: async () => session },
    Sku: { findById: (id) => inSession(id === skuId ? {
      ...sku,
      markModified: (field) => assert.equal(field, "inventoryOnHand"),
      async save({ session: activeSession }) {
        assert.equal(activeSession, session);
        sku.inventoryOnHand = this.inventoryOnHand;
      },
    } : null) },
    InventoryBatch: {
      findOne: (filter) => {
        const batch = batches.find((item) => item._id === filter._id && item.sku === filter.sku);
        return inSession(batch ? {
          ...batch,
          async save({ session: activeSession }) {
            assert.equal(activeSession, session);
            if (batches.some((item) => item._id !== this._id && item.batchCode === this.batchCode)) {
              throw Object.assign(new Error("Duplicate batch number"), { code: 11000 });
            }
            const { save, ...fields } = this;
            Object.assign(batch, fields);
          },
        } : null);
      },
      find: (filter) => {
        if (filter.sku === skuId) return { sort: () => ({ limit: async () => batches }) };
        return inSession(batches.filter((batch) =>
          filter.sku.$in.includes(batch.sku) && batch.quantityRemaining > 0 &&
          batch.productionDate <= filter.productionDate.$lte &&
          filter.$or.some(({ discardDate, productionDate }) => productionDate
            ? discardDate.$in.includes(batch.discardDate ?? null) && batch.productionDate >= productionDate.$gte
            : batch.discardDate > discardDate.$gt)));
      },
      deleteOne: async (filter, { session: activeSession }) => {
        assert.equal(activeSession, session);
        const index = batches.findIndex((batch) => batch._id === filter._id && batch.sku === filter.sku);
        if (index < 0) return { deletedCount: 0 };
        batches.splice(index, 1);
        return { deletedCount: 1 };
      },
    },
    OrderPlan: {
      exists: (filter) => inSession(orders.some(({ inventory }) => inventory.items.some((item) =>
        item.committedBatches?.some((allocation) => allocation.batch === filter["inventory.items.committedBatches.batch"])))),
      find: () => ({ select: () => inSession(orders) }),
    },
    InventoryMovement: { create: async ([movement], { session: activeSession }) => {
      assert.equal(activeSession, session);
      movements.push(movement);
    } },
  }, ["updateSkuInventory", "listSkuInventoryBatches"]);

  return {
    sku, batches, movements,
    list: () => listSkuInventoryBatches({ skuId }),
    rename: (batchCode, id = batchId) => updateSkuInventory({ skuId, action: "rename_batch", batchId: id, batchCode }),
    setDiscardDate: (discardDate, id = batchId) => updateSkuInventory({
      skuId, action: "update_discard_date", batchId: id, discardDate,
    }),
    remove: (id = batchId) => updateSkuInventory({ skuId, action: "delete_batch", batchId: id }),
  };
}

test("batch renaming changes only the code and records the previous label", async () => {
  const allocation = { batch: batchId, batchCode: "PPSP261104", quantity: 1 };
  const f = fixture({
    batches: [createBatch({ quantityRemaining: 3 })],
    orders: [{ inventory: { items: [{ sku: "SPARKLE", committedBatches: [allocation] }] } }],
  });

  await f.rename(" ppfs-26-10-21 ");
  assert.deepEqual(f.batches[0], createBatch({
    batchCode: "PPFS261021", prefix: "PPFS", month: 10, sequence: 21, quantityRemaining: 3,
  }));
  assert.equal(f.sku.inventoryOnHand, 3);
  assert.equal(f.sku.inventoryBatchPrefix, "PPSP");
  assert.equal(allocation.batchCode, "PPSP261104");
  assert.equal(f.movements[0].type, "batch_renamed");
  assert.equal(f.movements[0].note, "Renamed batch PPSP-26-11-04 to PPFS-26-10-21");
  assert.equal(f.movements[0].onHandDelta, 0);
  await f.rename("PPFS261021");
  assert.equal(f.movements.length, 1);
  assert.equal((await f.list())[0].canDelete, false);
});

test("invalid, duplicate, and other-SKU batch numbers cannot overwrite a batch", async () => {
  const f = fixture({ batches: [createBatch(), createBatch({
    _id: otherId, sku: "400000000000000000000000", batchCode: "PPSP261105", sequence: 5,
  })] });
  await assert.rejects(f.rename("PPSP-26-11-049"), { code: "INVALID_BATCH_CODE" });
  await assert.rejects(f.rename("PPSP-26-11-05"), { code: "DUPLICATE_BATCH_CODE" });
  await assert.rejects(f.rename("PPSP-26-11-06", otherId), { code: "BATCH_NOT_FOUND" });
  assert.equal(f.batches[0].batchCode, "PPSP261104");
  assert.equal(f.movements.length, 0);
});

test("deleting unused stock updates physical inventory and leaves an audit entry", async () => {
  const f = fixture({ batches: [createBatch(), createBatch({
    _id: otherId, batchCode: "PPSP261105", sequence: 5, quantityRemaining: 3,
  })] });
  await assert.rejects(f.remove(otherId), { code: "BATCH_ALREADY_USED" });
  await f.remove();
  assert.equal(f.sku.inventoryOnHand, 3);
  assert.deepEqual(f.batches.map(({ _id }) => _id), [otherId]);
  assert.deepEqual(f.movements.map(({ type, onHandDelta, batchAllocations }) => [type, onHandDelta, batchAllocations]), [
    ["batch_deleted", -4, [{ batch: batchId, batchCode: "PPSP261104", quantity: 4 }]],
  ]);
});

test("deleting stock preserves existing holds at their delivery dates", async () => {
  const hold = (date, quantity) => ({ nextDeliveryDate: date, inventory: { items: [{ sku: "SPARKLE", reservedQuantity: quantity }] } });
  const lateHold = hold("2026-11-25", 4);
  const earlyHold = hold(today, 4);
  const f = fixture({
    reserved: 8, orders: [earlyHold, lateHold],
    batches: [createBatch({ productionDate: "2026-11-15" }), createBatch({
      _id: otherId, batchCode: "PPSP261105", sequence: 5, productionDate: "2026-11-11",
    }), createBatch({
      _id: freshId, batchCode: "PPSP261106", sequence: 6, productionDate: "2026-11-19", quantityReceived: 5, quantityRemaining: 5,
    })],
  });
  await assert.rejects(f.remove(), { code: "BATCH_STOCK_RESERVED" });
  assert.equal(f.sku.inventoryOnHand, 13);
  assert.equal(f.movements.length, 0);

  const covered = fixture({
    reserved: 8, orders: [earlyHold, lateHold],
    batches: [createBatch({ productionDate: "2026-11-12" }), createBatch({
      _id: otherId, batchCode: "PPSP261105", sequence: 5, quantityReceived: 8, quantityRemaining: 8,
    })],
  });
  await covered.remove();
  assert.equal(covered.sku.inventoryOnHand, 8);
  assert.equal(covered.sku.inventoryReserved, 8);
});

test("admins can save a custom discard date and invalid dates leave the batch untouched", async () => {
  const f = fixture();
  for (const date of ["", "2026-11-15", "2026-11-31"]) {
    await assert.rejects(f.setDiscardDate(date), { code: "INVALID_DISCARD_DATE" });
  }
  assert.equal(f.batches[0].discardDate, undefined);
  assert.equal(f.movements.length, 0);

  await f.setDiscardDate("2026-11-29");
  assert.equal(f.batches[0].discardDate, "2026-11-29");
  assert.equal((await f.list())[0].discardDate, "2026-11-29");
  assert.equal(f.sku.inventoryOnHand, 4);
  assert.equal(f.movements[0].type, "batch_discard_date_updated");
  await f.setDiscardDate("2026-11-29");
  assert.equal(f.movements.length, 1);
});

test("shortening a discard date respects existing reservations at their delivery dates", async () => {
  const f = fixture({
    reserved: 4,
    orders: [{ nextDeliveryDate: "2026-11-25", inventory: { items: [{ sku: "SPARKLE", reservedQuantity: 4 }] } }],
    batches: [createBatch({ discardDate: "2026-11-30" }), createBatch({
      _id: otherId, batchCode: "PPSP261105", sequence: 5, discardDate: "2026-11-24",
    })],
  });

  await assert.rejects(f.setDiscardDate("2026-11-25"), { code: "BATCH_STOCK_RESERVED" });
  assert.equal(f.batches[0].discardDate, "2026-11-30");
  assert.equal(f.movements.length, 0);

  await f.setDiscardDate("2026-11-26");
  assert.equal(f.batches[0].discardDate, "2026-11-26");
  assert.equal(f.sku.inventoryReserved, 4);
});

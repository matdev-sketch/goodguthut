import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const load = (path, dependencies, names) => {
  const source = readFileSync(new URL(path, import.meta.url), "utf8")
    .replace(/import\s+[\s\S]*?from\s+["'][^"']+["'];/g, "")
    .replace(/export\s+(?=(const|async function|function|class)\b)/g, "");
  return new Function(...Object.keys(dependencies), `${source}\nreturn { ${names.join(", ")} };`)(...Object.values(dependencies));
};
const production = load("../libs/order-production.js", {}, ["getMadeToOrderItems", "getMadeToOrderQuantity"]);
const copy = value => structuredClone(value);

function fixture(initialStock = []) {
  const state = { stock: new Map(initialStock.map(item => [item.sku, { _id: item.sku, inventoryTrackingEnabled: true, inventoryReserved: 0, ...item }])), movements: [], orders: new Map(), stockWrites: 0 };
  const session = { withTransaction: async fn => fn(), endSession: async () => {} };
  const query = value => ({ session: async () => value, then: resolve => resolve(value) });
  let nextId = 0;
  const deps = {
    mongoose: { startSession: async () => session, Types: { ObjectId: class { constructor() { this.value = `order-${++nextId}`; } } } },
    formatInventoryBatchCode: value => value, parseInventoryBatchCode: value => value,
    InventoryBatch: { find: () => ({ sort: () => ({ session: async () => [] }) }) },
    InventoryMovement: { create: async values => { state.movements.push(...copy(values)); } },
    Sku: {
      find: filter => query([...state.stock.values()].filter(item => filter.sku.$in.includes(item.sku)).map(copy)),
      findOne: filter => query(copy(state.stock.get(filter.sku) || null)),
      findOneAndUpdate: async (filter, update) => {
        const item = state.stock.get(filter.sku || filter._id);
        if (!item || (filter.inventoryTrackingEnabled && !item.inventoryTrackingEnabled)) return null;
        for (const key of ["inventoryOnHand", "inventoryReserved"]) {
          if (filter[key]?.$gte > item[key]) return null;
        }
        if (filter.$expr && item.inventoryOnHand - item.inventoryReserved < filter.$expr.$gte[1]) return null;
        for (const [key, delta] of Object.entries(update.$inc || {})) item[key] += delta;
        state.stockWrites++;
        return copy(item);
      },
    },
    OrderPlan: {
      find: () => ({ select: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }) }),
      create: async ([payload]) => {
        const order = { ...payload, payment: {}, save: async () => {} };
        state.orders.set(payload._id.value, order);
        return [order];
      },
      findById: id => query(state.orders.get(typeof id === "string" ? id : id.value)),
    },
  };
  return { state, ...load("../libs/inventory.js", deps, ["createOrderPlanWithInventory", "commitOneTimeOrderInventory", "releaseOrderInventory", "syncRecurringOrderInventory", "replaceManualOrderItems"]) };
}

const item = (sku, quantity) => ({ sku, quantity, productName: sku, unitPrice: 100, lineTotal: quantity * 100 });
const orderPayload = (mode, items) => ({ mode, items, orderNumber: "GGH-TEST", source: "landing", status: "new" });

for (const weeks of [1, 4]) {
  test(`${weeks}-week subscription never reserves or consumes existing inventory`, async () => {
    const f = fixture([{ sku: "KANJI", inventoryOnHand: 100 }]);
    const order = await f.createOrderPlanWithInventory({ orderPayload: orderPayload("recurring", [item("KANJI", 6)]), totalCycles: weeks, commitImmediately: true });
    assert.equal(order.inventory.fulfillmentPolicy, "fresh_batch");
    assert.deepEqual(order.inventory.items, []);
    assert.equal(production.getMadeToOrderQuantity(order), 6);
    await f.syncRecurringOrderInventory({ orderPlanId: order._id, paidCycles: weeks });
    assert.equal(f.state.stockWrites, 0);
    assert.equal(f.state.stock.get("KANJI").inventoryOnHand, 100);
    assert.equal(f.state.movements.length, 0);
  });
}

test("one-time partial stock reserves and commits only available bottles, producing the remainder", async () => {
  const f = fixture([{ sku: "KANJI", inventoryOnHand: 3, inventoryReserved: 1 }]);
  const order = await f.createOrderPlanWithInventory({ orderPayload: orderPayload("one_time", [item("KANJI", 6)]) });
  assert.equal(order.inventory.fulfillmentPolicy, "inventory_first");
  assert.equal(order.inventory.items[0].reservedQuantity, 2);
  assert.equal(production.getMadeToOrderQuantity(order), 4);
  assert.equal(production.getMadeToOrderItems(order)[0].lineTotal, 400);
  await f.commitOneTimeOrderInventory({ orderPlanId: order._id });
  await f.commitOneTimeOrderInventory({ orderPlanId: order._id });
  assert.equal(order.inventory.items[0].committedQuantity, 2);
  assert.equal(f.state.stock.get("KANJI").inventoryOnHand, 1);
  assert.equal(f.state.stock.get("KANJI").inventoryReserved, 1);
  assert.equal(production.getMadeToOrderQuantity(order), 4);
  assert.equal(f.state.movements.filter(m => m.type === "sale_committed").length, 1);
});

test("sold-out and untracked one-time products become fresh production without rejecting checkout", async () => {
  const f = fixture([{ sku: "SOLD-OUT", inventoryOnHand: 0 }, { sku: "FRESH", inventoryTrackingEnabled: false, inventoryOnHand: 10 }]);
  const order = await f.createOrderPlanWithInventory({ orderPayload: orderPayload("one_time", [item("SOLD-OUT", 2), item("FRESH", 3)]) });
  assert.equal(order.inventory.status, "not_tracked");
  assert.equal(production.getMadeToOrderQuantity(order), 5);
  assert.equal(f.state.stockWrites, 0);
});

test("fully stocked products stay out of production while a different SKU can need a fresh batch", async () => {
  const f = fixture([{ sku: "READY", inventoryOnHand: 10 }, { sku: "PARTIAL", inventoryOnHand: 1 }]);
  const order = await f.createOrderPlanWithInventory({ orderPayload: orderPayload("one_time", [item("READY", 2), item("PARTIAL", 3)]) });
  assert.deepEqual(production.getMadeToOrderItems(order).map(row => [row.sku, row.quantity]), [["PARTIAL", 2]]);
  await f.commitOneTimeOrderInventory({ orderPlanId: order._id });
  assert.equal(f.state.stock.get("READY").inventoryOnHand, 8);
  assert.equal(f.state.stock.get("PARTIAL").inventoryOnHand, 0);
  assert.equal(production.getMadeToOrderQuantity(order), 2);
});

test("production rows preserve Mongoose subdocument fields when adjusting quantity", () => {
  const fields = item("KANJI", 6);
  const subdocument = Object.create(fields);
  subdocument.toObject = () => fields;
  const rows = production.getMadeToOrderItems({ mode: "one_time", items: [subdocument], inventory: { status: "held", items: [{ sku: "KANJI", reservedQuantity: 2 }] } });
  assert.equal(rows[0].sku, "KANJI");
  assert.equal(rows[0].productName, "KANJI");
  assert.equal(rows[0].quantity, 4);
  assert.equal(rows[0].lineTotal, 400);
});

test("immediate manual order consumes available stock and schedules missing units for production", async () => {
  const f = fixture([{ sku: "KANJI", inventoryOnHand: 2 }]);
  const order = await f.createOrderPlanWithInventory({ orderPayload: orderPayload("one_time", [item("KANJI", 6)]), commitImmediately: true, channel: "admin" });
  assert.equal(order.inventory.items[0].committedQuantity, 2);
  assert.equal(f.state.stock.get("KANJI").inventoryOnHand, 0);
  assert.equal(production.getMadeToOrderQuantity(order), 4);
});

test("payment after an expired hold safely falls back to production if stock was sold", async () => {
  const f = fixture([{ sku: "KANJI", inventoryOnHand: 6 }]);
  const order = await f.createOrderPlanWithInventory({ orderPayload: orderPayload("one_time", [item("KANJI", 6)]) });
  await f.releaseOrderInventory({ orderPlanId: order._id, expired: true });
  assert.equal(production.getMadeToOrderQuantity(order), 6);
  f.state.stock.get("KANJI").inventoryOnHand = 1;
  await f.commitOneTimeOrderInventory({ orderPlanId: order._id });
  assert.equal(order.inventory.status, "committed");
  assert.equal(order.inventory.items[0].committedQuantity, 1);
  assert.equal(production.getMadeToOrderQuantity(order), 5);
  assert.equal(f.state.stock.get("KANJI").inventoryReserved, 0);
});

test("a stocktake below a live hold releases missing units to production", async () => {
  const f = fixture([{ sku: "KANJI", inventoryOnHand: 6 }]);
  const order = await f.createOrderPlanWithInventory({ orderPayload: orderPayload("one_time", [item("KANJI", 6)]) });
  f.state.stock.get("KANJI").inventoryOnHand = 2;
  await f.commitOneTimeOrderInventory({ orderPlanId: order._id });
  assert.equal(order.inventory.items[0].committedQuantity, 2);
  assert.equal(f.state.stock.get("KANJI").inventoryReserved, 0);
  assert.equal(production.getMadeToOrderQuantity(order), 4);
});

test("legacy subscription holds are released without consuming stock", async () => {
  const f = fixture([{ sku: "KANJI", inventoryOnHand: 30, inventoryReserved: 18 }]);
  const order = { _id: { value: "legacy" }, mode: "recurring", items: [item("KANJI", 6)], inventory: { status: "allocated", items: [{ sku: "KANJI", quantityPerCycle: 6, reservedQuantity: 18, committedQuantity: 6 }] }, save: async () => {} };
  f.state.orders.set("legacy", order);
  await f.syncRecurringOrderInventory({ orderPlanId: "legacy", paidCycles: 4 });
  assert.equal(f.state.stock.get("KANJI").inventoryOnHand, 30);
  assert.equal(f.state.stock.get("KANJI").inventoryReserved, 0);
  assert.equal(order.inventory.fulfillmentPolicy, "fresh_batch");
  assert.equal(production.getMadeToOrderQuantity(order), 6);
});

test("editing an unpaid manual order keeps available stock and adds the rest to production", async () => {
  const f = fixture([{ sku: "KANJI", inventoryOnHand: 3 }]);
  const order = await f.createOrderPlanWithInventory({ orderPayload: { ...orderPayload("one_time", [item("KANJI", 2)]), source: "admin" } });
  order.payment = { provider: "manual", status: "pending" };
  await f.replaceManualOrderItems({ orderPlanId: order._id, items: [item("KANJI", 6)], pricing: { totalQuantity: 6, subtotal: 600, total: 600 } });
  assert.equal(order.inventory.items[0].reservedQuantity, 3);
  assert.equal(f.state.stock.get("KANJI").inventoryReserved, 3);
  assert.equal(production.getMadeToOrderQuantity(order), 3);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const load = (path, dependencies, exports) => {
  const source = readFileSync(new URL(path, import.meta.url), "utf8")
    .replace(/import\s+[\s\S]*?from\s+["'][^"']+["'];/g, "")
    .replace(/export\s+(?=(const|async function|function|class)\b)/g, "");
  return new Function(...Object.keys(dependencies), `${source}\nreturn { ${exports.join(", ")} };`)(...Object.values(dependencies));
};

const { MAX_SKU_ORDER_QUANTITY } = load("../libs/order-quantity.js", {}, ["MAX_SKU_ORDER_QUANTITY"]);
const normalizers = load("../libs/sku-catalog.js", { MAX_SKU_ORDER_QUANTITY }, [
  "normalizeSkuMaximumOrderQuantity",
  "normalizeSkuPublicMetadata",
]);
const { normalizeSkuEditorNumbers } = load("../libs/sku-editor-numbers.js", {}, ["normalizeSkuEditorNumbers"]);

const fixture = (initialFields = {}) => {
  const sku = { id: "sku-test", name: "Pickle", unitPrice: 199, inventoryOnHand: 14, ...initialFields };
  const updates = [];
  const { PATCH } = load("../app/api/admin/skus/[id]/route.js", {
    NextResponse: { json: Response.json },
    getServerSession: async () => ({ user: { email: "admin@example.test" } }),
    authOptions: {},
    isAdminEmail: () => true,
    connectMongo: async () => {},
    Sku: {
      findByIdAndUpdate: async (id, patch, options) => {
        assert.equal(id, sku.id);
        assert.equal(options.runValidators, true);
        updates.push(patch);
        return Object.assign(sku, patch);
      },
    },
    syncCollatoKnowledgeDocument: async () => {},
    normalizeSkuEditorNumbers,
    ...normalizers,
  }, ["PATCH"]);

  return { sku, updates, patch: (body) => PATCH({ json: async () => body }, { params: { id: sku.id } }) };
};

test("SKU autosave updates only provided editable fields", async () => {
  const { patch, updates } = fixture();
  const response = await patch({ maximumOrderQuantity: "3", inventoryOnHand: "0" });
  assert.equal(response.status, 200);
  assert.deepEqual(updates, [{ maximumOrderQuantity: 3 }]);
  assert.deepEqual((await response.json()).sku, {
    id: "sku-test", name: "Pickle", unitPrice: 199, inventoryOnHand: 14, maximumOrderQuantity: 3,
  });

  assert.equal((await patch({ isSeasonal: true, recurringCutoffDate: "2026-12-27" })).status, 200);
  assert.deepEqual(updates[1], { skuType: "seasonal", recurringCutoffDate: "2026-12-27" });
});

test("SKU symbol can be changed or cleared and is validated on save", async () => {
  const { patch, updates } = fixture({ inventoryBatchPrefix: "PPSP" });

  for (const inventoryBatchPrefix of ["PPS", "PPSP1", "PP-P", 1234]) {
    const response = await patch({ inventoryBatchPrefix });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /SKU symbol/);
  }
  assert.deepEqual(updates, []);

  const changed = await patch({ inventoryBatchPrefix: " ppfs " });
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).sku.inventoryBatchPrefix, "PPFS");
  assert.equal((await patch({ inventoryBatchPrefix: "" })).status, 200);
  assert.deepEqual(updates, [{ inventoryBatchPrefix: "PPFS" }, { inventoryBatchPrefix: "" }]);
});

test("new batches use the updated SKU symbol and persist their discard dates", async () => {
  const { sku, patch } = fixture({
    _id: "sku-test",
    sku: "PINEAPPLE-SPARKLE",
    inventoryTrackingEnabled: true,
    inventoryBatchPrefix: "PPSP",
    markModified: () => {},
    save: async () => {},
  });
  const existingBatch = { _id: "previous-batch", sku: sku._id, batchCode: "PPSP261121", prefix: "PPSP" };
  const batches = [existingBatch];
  const session = { withTransaction: async (run) => run(), endSession: async () => {} };
  const batchCodes = load("../libs/inventory-batch-codes.js", {}, ["formatInventoryBatchCode", "parseInventoryBatchCode"]);
  const schedule = load("../libs/subscription-schedule.js", {}, ["addDaysToDateKey", "parseDateKeyToIstDate"]);
  const { updateSkuInventory } = load("../libs/inventory.js", {
    ...batchCodes,
    getDateKeyInIndia: () => "2026-11-20",
    ...schedule,
    mongoose: { startSession: async () => session },
    Sku: { findById: () => ({ session: async () => sku }) },
    InventoryBatch: {
      exists: ({ batchCode }) => ({ session: async () => batches.some((batch) => batch.batchCode === batchCode) }),
      create: async ([payload]) => {
        const batch = { _id: "next-batch", ...payload };
        batches.push(batch);
        return [batch];
      },
    },
    InventoryMovement: { create: async () => {} },
  }, ["updateSkuInventory"]);
  const nextBatch = (batchCode, discardDate) => updateSkuInventory({
    skuId: sku._id, action: "add_batch", batchCode, productionDate: "2026-11-20", discardDate, quantity: 2,
  });

  assert.equal((await patch({ inventoryBatchPrefix: "PPFS" })).status, 200);
  await assert.rejects(nextBatch("PPSP-26-11-22"), { code: "BATCH_PREFIX_MISMATCH" });
  await nextBatch("PPFS-26-11-22");
  assert.deepEqual(batches.map(({ sku, batchCode }) => [sku, batchCode]), [
    ["sku-test", "PPSP261121"],
    ["sku-test", "PPFS261122"],
  ]);
  assert.equal(batches[1].discardDate, "2026-12-04");
  assert.equal(sku.inventoryOnHand, 16);
  await assert.rejects(nextBatch("PPFS-26-11-22"), { code: "DUPLICATE_BATCH_CODE" });

  await assert.rejects(nextBatch("PPFS-26-11-23", ""), { code: "INVALID_DISCARD_DATE" });
  await nextBatch("PPFS-26-11-23", "2026-11-27");
  assert.equal(batches[2].discardDate, "2026-11-27");
  assert.equal(sku.inventoryOnHand, 18);
});

test("SKU autosave validates numeric drafts before writing and preserves optional defaults", async () => {
  const { patch, updates } = fixture();
  for (const invalid of [
    { unitPrice: "-" }, { unitPrice: "-1" }, { unitPrice: "19.999" },
    { gstRate: "100.01" }, { gstRate: "abc" }, { gstRate: true },
    { displayOrder: "1.5" }, { displayOrder: "9007199254740992" },
    { leadTimeDays: "-2" }, { leadTimeDays: "1.5" },
    { maximumOrderQuantity: "0" }, { maximumOrderQuantity: "1000" }, { maximumOrderQuantity: "1.5" },
  ]) {
    const response = await patch(invalid);
    assert.equal(response.status, 400, JSON.stringify(invalid));
    assert.match((await response.json()).error, /must be/);
  }
  assert.deepEqual(updates, []);

  assert.equal((await patch({
    unitPrice: "199.50", gstRate: "0.25", displayOrder: "-2", leadTimeDays: "", maximumOrderQuantity: "",
  })).status, 200);
  assert.deepEqual(updates, [{
    unitPrice: 199.5, gstRate: 0.25, displayOrder: -2, leadTimeDays: 0, maximumOrderQuantity: null,
  }]);
});

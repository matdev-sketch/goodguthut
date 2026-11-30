import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const load = (path, dependencies, exports) => {
  const source = readFileSync(new URL(path, import.meta.url), "utf8")
    .replace(/import\s+[\s\S]*?from\s+["'][^"']+["'];/g, "")
    .replace(/export\s+(?=(const|async function|function)\b)/g, "");
  return new Function(...Object.keys(dependencies), `${source}\nreturn { ${exports.join(", ")} };`)(...Object.values(dependencies));
};
const { getOrderMinimumLeadDays } = load("../libs/order-delivery.js", {}, ["getOrderMinimumLeadDays"]);
const deliveryDays = load("../libs/subscription-delivery-days.js", {}, ["DEFAULT_DELIVERY_DAYS_OF_WEEK", "sanitizeDeliveryDaysOfWeek"]);
const schedule = load("../libs/subscription-schedule.js", deliveryDays, ["getDefaultSubscriptionStartDate", "isValidSubscriptionStartDate", "listAvailableSubscriptionStartDates", "parseDateKeyToIstDate"]);
const quantities = load("../libs/order-quantity.js", {}, ["getSkuMaximumOrderQuantity", "getSkuOrderQuantityLimit"]);
const { sanitizeSubscriptionItems } = load("../libs/subscription-request.js", {}, ["sanitizeSubscriptionItems"]);
const { calculateSmallCartFee } = load("../libs/cart-fee.js", {}, ["calculateSmallCartFee"]);
const now = new Date("2026-11-13T04:30:00Z");
const catalog = [{ sku: "PICKLE", name: "Pickle", status: "active", unitPrice: 200,
  effectiveLeadTimeDays: 7, inventoryTrackingEnabled: true, inventoryAvailable: 10 }];

test("both purchase modes allow production time even when stock is available", () => {
  const params = { items: [{ sku: "PICKLE", quantity: 2 }], catalogItems: catalog, minimumLeadDays: 3 };
  assert.equal(getOrderMinimumLeadDays({ ...params, mode: "one_time" }), 7);
  assert.equal(getOrderMinimumLeadDays({ ...params, mode: "recurring" }), 7);
  assert.equal(getOrderMinimumLeadDays({ ...params, items: [] }), 3);
});

test("products requiring more than the booking window have no premature delivery dates", () => {
  assert.deepEqual(schedule.listAvailableSubscriptionStartDates({ deliveryDaysOfWeek: ["friday"], minimumLeadDays: 45, now }), []);
  assert.equal(schedule.isValidSubscriptionStartDate({ startDate: "2026-12-11", deliveryDaysOfWeek: ["friday"], minimumLeadDays: 45, now }), false);
  assert.equal(schedule.parseDateKeyToIstDate("2026-11-31"), null);
});

const requestFixture = (skuCatalog = catalog) => {
  const deps = {
    getOrderMinimumLeadDays,
    getDefaultSubscriptionStartDate: (params) => schedule.getDefaultSubscriptionStartDate({ ...params, now }),
    isValidSubscriptionStartDate: (params) => schedule.isValidSubscriptionStartDate({ ...params, now }),
    getSubscriptionSetupContext: async () => ({ skuCatalog, comboCatalog: [], pickupAddress: "", deliveryBands: [], deliveryDaysOfWeek: deliveryDays.DEFAULT_DELIVERY_DAYS_OF_WEEK, minimumLeadDays: 3, currency: "INR" }),
    getSkuMap: (items) => new Map(items.map((item) => [item.sku, item])),
    sanitizeSubscriptionItems,
    buildSubscriptionRequest: async () => { throw new Error("Unexpected subscription request"); },
    resolveDiscountCode: async ({ subtotal }) => ({ discount: { subtotalAfterDiscount: subtotal } }),
    calculateSmallCartFee, ...quantities,
    ...Object.fromEntries(["Address", "Email", "Name", "Phone", "SessionToken"].flatMap((key) => [[`normalize${key}`, (value) => value], [`isValid${key}`, () => true]])),
    isValidPlaceId: () => true, isValidEmail: (value) => Boolean(value),
  };
  return load("../libs/order-plan-request.js", deps, ["buildOrderPlanRequest"]);
};
const body = { mode: "one_time", name: "Customer", email: "customer@example.com", phone: "9999999999", address: "Customer address", items: [{ sku: "PICKLE", quantity: 2, unitPrice: 1 }] };

test("one-time orders use trusted prices and automatically select the earliest eligible run", async () => {
  const { buildOrderPlanRequest } = requestFixture();
  const result = await buildOrderPlanRequest({ ...body, startDate: "2026-11-27", minimumLeadDays: 0 });
  assert.equal(result.startDate, "2026-11-23");
  assert.equal(result.firstDeliveryDate, "2026-11-23");
  assert.equal(result.nextDeliveryDate, "2026-11-23");
  assert.equal(result.minimumLeadDays, 7);
  assert.equal(result.subtotal, 400);
});

test("admin orders accept any eligible weekday and reject weekends, missed cutoffs and invalid dates", async () => {
  const { buildOrderPlanRequest } = requestFixture();
  for (const startDate of ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"]) {
    const order = await buildOrderPlanRequest({ ...body, startDate }, { allowRequestedDeliveryDate: true });
    assert.equal(order.startDate, startDate);
  }
  for (const startDate of ["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-31", "2026-12-18", "yesterday"]) {
    await assert.rejects(buildOrderPlanRequest({ ...body, startDate }, { allowRequestedDeliveryDate: true }), /Choose a valid delivery date/);
  }
});


test("per-SKU totals permit a large bag, enforce individual limits and reject duplicate lines", async () => {
  const { buildOrderPlanRequest } = requestFixture([
    { ...catalog[0], maximumOrderQuantity: 16 },
    { ...catalog[0], sku: "KANJI", maximumOrderQuantity: 20 },
  ]);
  const bigBag = await buildOrderPlanRequest({ ...body, items: [{ sku: "PICKLE", quantity: 16 }, { sku: "KANJI", quantity: 20 }] });
  assert.equal(bigBag.totalQuantity, 36);
  await assert.rejects(buildOrderPlanRequest({ ...body, items: [{ sku: "PICKLE", quantity: 17 }] }), /maximum quantity per order is 16/);
  await assert.rejects(buildOrderPlanRequest({ ...body, items: [{ sku: "PICKLE", quantity: 9 }, { sku: "pickle", quantity: 9 }] }), /only once/);
  await assert.rejects(buildOrderPlanRequest({ ...body, items: [{ sku: "PICKLE", quantity: 1.5 }] }), /positive whole quantity/);
});

test("one-time checkout requires an email, charges the small-order fee below four and honors stock-only availability", async () => {
  const { buildOrderPlanRequest } = requestFixture([{ ...catalog[0], inventoryOnly: true, inventoryAvailable: 4 }]);
  await assert.rejects(buildOrderPlanRequest({ ...body, email: "" }, { allowRequestedDeliveryDate: true }), /email address/);
  assert.ok((await buildOrderPlanRequest({ ...body, items: [{ sku: "PICKLE", quantity: 3 }] })).smallCartFee > 0);
  assert.equal((await buildOrderPlanRequest({ ...body, items: [{ sku: "PICKLE", quantity: 4 }] })).smallCartFee, 0);
  await assert.rejects(buildOrderPlanRequest({ ...body, items: [{ sku: "PICKLE", quantity: 5 }] }), /only 4 available/);
});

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
const schedule = load("../libs/subscription-schedule.js", { sanitizeDeliveryDaysOfWeek: (days) => days }, ["getDefaultSubscriptionStartDate", "isValidSubscriptionStartDate", "listAvailableSubscriptionStartDates", "parseDateKeyToIstDate"]);
const now = new Date("2026-11-12T04:30:00Z");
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

const requestFixture = () => {
  const deps = {
    getOrderMinimumLeadDays,
    getDefaultSubscriptionStartDate: (params) => schedule.getDefaultSubscriptionStartDate({ ...params, now }),
    isValidSubscriptionStartDate: (params) => schedule.isValidSubscriptionStartDate({ ...params, now }),
    getSubscriptionSetupContext: async () => ({ skuCatalog: catalog, comboCatalog: [], pickupAddress: "", deliveryBands: [], deliveryDaysOfWeek: ["friday"], minimumLeadDays: 3, currency: "INR" }),
    getSkuMap: (items) => new Map(items.map((item) => [item.sku, item])),
    sanitizeSubscriptionItems: (items) => items,
    buildSubscriptionRequest: async () => { throw new Error("Unexpected subscription request"); },
    resolveDiscountCode: async ({ subtotal }) => ({ discount: { subtotalAfterDiscount: subtotal } }),
    calculateSmallCartFee: () => 0,
    MAX_PER_ORDER_LIMIT: 10, MAX_TOTAL_QTY: 30, ONE_TIME_MIN_TOTAL_QTY: 1,
    ...Object.fromEntries(["Address", "Email", "Name", "Phone", "SessionToken"].flatMap((key) => [[`normalize${key}`, (value) => value], [`isValid${key}`, () => true]])),
    isValidPlaceId: () => true,
  };
  return load("../libs/order-plan-request.js", deps, ["buildOrderPlanRequest"]);
};
const body = { mode: "one_time", name: "Customer", email: "customer@example.com", phone: "9999999999", address: "Customer address", items: [{ sku: "PICKLE", quantity: 2, unitPrice: 1 }] };

test("one-time orders retain the chosen shared delivery date using trusted production lead and prices", async () => {
  const { buildOrderPlanRequest } = requestFixture();
  const result = await buildOrderPlanRequest({ ...body, startDate: "2026-11-27", minimumLeadDays: 0 });
  assert.equal(result.startDate, "2026-11-27");
  assert.equal(result.firstDeliveryDate, "2026-11-27");
  assert.equal(result.nextDeliveryDate, "2026-11-27");
  assert.equal(result.minimumLeadDays, 7);
  assert.equal(result.subtotal, 400);
  const fallback = await buildOrderPlanRequest(body);
  assert.equal(fallback.startDate, "2026-11-20");
});

test("one-time requests reject too-early, unconfigured, invalid and distant delivery dates", async () => {
  const { buildOrderPlanRequest } = requestFixture();
  for (const startDate of ["2026-11-13", "2026-11-21", "2026-11-31", "2026-12-18", "yesterday"]) {
    await assert.rejects(buildOrderPlanRequest({ ...body, startDate }), /Choose a valid delivery date/);
  }
});

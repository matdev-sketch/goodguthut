import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const load = (path, dependencies, exports) => {
  const source = readFileSync(new URL(path, import.meta.url), "utf8")
    .replace(/import\s+[\s\S]*?from\s+["'][^"']+["'];/g, "")
    .replace(/export\s+(?=(const|async function|function)\b)/g, "");
  return new Function(...Object.keys(dependencies), `${source}\nreturn { ${exports.join(", ")} };`)(...Object.values(dependencies));
};
const orderPlans = load("../libs/order-plans.js", {}, ["isRecurringOrderPlanConfirmed", "normalizeOneTimeOrderPlanStatus"]);

const order = (id, mode, date, extra = {}) => ({
  id, mode, nextDeliveryDate: date, status: mode === "recurring" ? "active" : "confirmed",
  payment: { status: "paid" }, name: id, phone: "9999999999", address: `Address ${id}`,
  totalQuantity: 6, total: 600, items: [{ sku: "KANJI", productName: "Kanji", quantity: 6 }], ...extra,
});

const fixture = ({ orders = [], subscriptions = [] } = {}) => {
  const calls = [];
  const deps = {
    ...orderPlans, connectMongo: async () => {},
    OrderPlan: { find: () => ({ sort: async () => orders }) },
    Subscription: { find: () => ({ sort: async () => subscriptions }) },
    PreorderWindow: { findOne: () => ({ sort: async () => ({ pickupAddress: "Kitchen", driverPayoutPerKm: 10 }) }) },
    formatPickupAddress: ({ pickupAddress }) => pickupAddress,
    getActiveWindowFilter: () => ({}), getSubscriptionSettings: async () => ({}),
    buildDeliveryRoutePlan: async ({ preorders, pickupAddress, driverPayoutPerKm }) => {
      calls.push(preorders);
      return { originAddress: pickupAddress, payoutPerKm: driverPayoutPerKm,
        totalStops: preorders.length, totalDistanceKm: 0, returnDistanceKm: 0, driverPayout: 0,
        stops: preorders.map((input, index) => ({ ...input, preorderId: input.id, stopNumber: index + 1, address: input.normalizedDeliveryAddress })),
      };
    },
  };
  return { calls, ...load("../libs/subscription-route-planner.js", deps, ["buildSubscriptionRouteSnapshots"]) };
};

test("inventory, fresh one-time, trial and subscription orders share the same dated delivery run", async () => {
  const orders = [
    order("stock", "one_time", "2026-11-20", { inventory: { status: "committed" } }),
    order("production", "one_time", "2026-11-20", { inventory: { status: "not_tracked" } }),
    order("trial", "recurring", "2026-11-20", { durationWeeks: 1, paymentType: "one_time" }),
    order("subscription", "recurring", "2026-11-20", { durationWeeks: 4, paymentType: "one_time" }),
  ];
  const { calls, buildSubscriptionRouteSnapshots } = fixture({ orders });
  const snapshots = await buildSubscriptionRouteSnapshots();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].map((input) => input.id), orders.map((input) => input.id));
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].deliveryDate, "2026-11-20");
  assert.equal(snapshots[0].totalStops, 4);
  assert.deepEqual(snapshots[0].stops.map((stop) => stop.orderPlanId), orders.map((input) => input.id));
});

test("runs stay separated by delivery date and exclude unpaid or inactive subscriptions", async () => {
  const { buildSubscriptionRouteSnapshots } = fixture({ orders: [
    order("later", "one_time", "2026-11-27"),
    order("earlier", "recurring", "2026-11-20"),
    order("unpaid", "recurring", "2026-11-20", { payment: { status: "pending" } }),
    order("paused", "recurring", "2026-11-20", { status: "paused" }),
    order("cancelled", "one_time", "2026-11-20", { status: "cancelled" }),
    order("fulfilled", "recurring", "2026-11-20", { status: "fulfilled" }),
  ] });
  const snapshots = await buildSubscriptionRouteSnapshots();
  assert.deepEqual(snapshots.map((run) => run.deliveryDate), ["2026-11-20", "2026-11-27"]);
  assert.deepEqual(snapshots.flatMap((run) => run.stops.map((stop) => stop.orderPlanId)), ["earlier", "later"]);
});

test("legacy subscriptions join the same date and preview filters other delivery runs", async () => {
  const { buildSubscriptionRouteSnapshots } = fixture({
    orders: [order("stock", "one_time", "2026-11-20"), order("later", "one_time", "2026-11-27")],
    subscriptions: [{ ...order("legacy", "recurring", "2026-11-20"), billing: { status: "active" } }],
  });
  const [run] = await buildSubscriptionRouteSnapshots({ deliveryDate: "2026-11-20" });
  assert.equal(run.totalStops, 2);
  assert.equal(run.stops[0].subscriptionId, "legacy");
  assert.equal(run.stops[1].orderPlanId, "stock");
});

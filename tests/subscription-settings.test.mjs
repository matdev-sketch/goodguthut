import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const load = (path, dependencies, exports) => {
  const source = readFileSync(new URL(path, import.meta.url), "utf8")
    .replace(/(?:import|export\s*\{)[\s\S]*?from\s+["'][^"']+["'];/g, "")
    .replace(/export\s+(?=(const|async function)\b)/g, "");
  return new Function(...Object.keys(dependencies), `${source}\nreturn { ${exports.join(", ")} };`)(...Object.values(dependencies));
};

const { DEFAULT_DELIVERY_DAYS_OF_WEEK, sanitizeDeliveryDaysOfWeek } = load(
  "../libs/subscription-delivery-days.js",
  {},
  ["DEFAULT_DELIVERY_DAYS_OF_WEEK", "sanitizeDeliveryDaysOfWeek"]
);
const legacyDays = ["friday", "tuesday"];

const fixture = (initialSettings = null) => {
  let persisted = initialSettings && { _id: "settings", ...initialSettings };
  let migrationWrites = 0;
  const document = () => persisted && {
    ...structuredClone(persisted),
    id: persisted._id,
    async save() {
      const { save, toJSON, id, ...settings } = this;
      persisted = structuredClone(settings);
    },
    toJSON() {
      const { save, toJSON, weekdayDeliveryScheduleMigrated, ...settings } = this;
      return settings;
    },
  };
  const SubscriptionSettings = {
    findOne: () => ({ sort: async () => document() }),
    create: async (settings) => {
      persisted = { _id: "settings", ...settings };
      return document();
    },
    findOneAndUpdate: async (filter, update) => {
      assert.deepEqual(filter.weekdayDeliveryScheduleMigrated, { $ne: true });
      if (
        persisted._id !== filter._id ||
        persisted.weekdayDeliveryScheduleMigrated ||
        !isDeepStrictEqual(persisted.deliveryDaysOfWeek, filter.deliveryDaysOfWeek.$eq)
      ) {
        return null;
      }
      migrationWrites += 1;
      persisted = { ...persisted, ...update.$set };
      return document();
    },
  };
  const sanitizeRecurringMinTotalQuantity = (value) => value ?? 6;
  const sanitizeCategoryLeadTimes = (value) => value ?? {};
  const settings = load("../libs/subscription-settings.js", {
    SubscriptionSettings,
    DEFAULT_DELIVERY_DAYS_OF_WEEK,
    DEFAULT_CATEGORY_LEAD_TIMES: {},
    DEFAULT_SUBSCRIPTION_MINIMUM_LEAD_DAYS: 3,
    DEFAULT_RECURRING_MIN_TOTAL_QTY: 6,
    sanitizeRecurringMinTotalQuantity,
    sanitizeCategoryLeadTimes,
  }, ["getSubscriptionSettings", "getSettingsCategoryLeadTimes"]);
  const { PUT } = load("../app/api/admin/subscription-settings/route.js", {
    ...settings,
    authOptions: {},
    getServerSession: async () => ({ user: { email: "admin@example.test" } }),
    isAdminEmail: () => true,
    connectMongo: async () => {},
    NextResponse: { json: (body) => body },
    sanitizeDeliveryDaysOfWeek,
    sanitizeRecurringMinTotalQuantity,
    sanitizeCategoryLeadTimes,
    sanitizeMinimumLeadDays: (value) => value,
    recalculateSubscriptionRouteSnapshots: async () => {},
    syncCollatoKnowledgeDocument: async () => {},
  }, ["PUT"]);
  return { ...settings, PUT, getMigrationWrites: () => migrationWrites };
};

test("new settings open Monday through Friday delivery", async () => {
  const { getSubscriptionSettings } = fixture();
  assert.deepEqual((await getSubscriptionSettings()).deliveryDaysOfWeek, [
    "monday", "tuesday", "wednesday", "thursday", "friday",
  ]);
});

test("concurrent reads upgrade legacy Tuesday and Friday settings once", async () => {
  const existing = {
    deliveryDaysOfWeek: legacyDays,
    minimumLeadDays: 7,
    recurringMinTotalQuantity: 8,
    categoryLeadTimes: { pickle: 14 },
    deliveryRouteSnapshots: [{ deliveryDate: "2026-11-27" }],
  };
  const { getSubscriptionSettings, getMigrationWrites } = fixture(existing);
  const results = await Promise.all([getSubscriptionSettings(), getSubscriptionSettings()]);
  for (const result of results) {
    assert.deepEqual(result.deliveryDaysOfWeek, DEFAULT_DELIVERY_DAYS_OF_WEEK);
    assert.equal(result.minimumLeadDays, existing.minimumLeadDays);
    assert.equal(result.recurringMinTotalQuantity, existing.recurringMinTotalQuantity);
    assert.deepEqual(result.categoryLeadTimes, existing.categoryLeadTimes);
    assert.deepEqual(result.deliveryRouteSnapshots, existing.deliveryRouteSnapshots);
  }
  assert.equal(getMigrationWrites(), 1);
});

test("existing custom schedules and subsequent Tuesday and Friday admin saves are retained", async () => {
  const customDays = ["monday", "thursday"];
  const { getSubscriptionSettings, getMigrationWrites, PUT } = fixture({ deliveryDaysOfWeek: customDays });
  assert.deepEqual((await getSubscriptionSettings()).deliveryDaysOfWeek, customDays);

  const response = await PUT({ json: async () => ({ deliveryDaysOfWeek: legacyDays }) });
  assert.deepEqual(response.settings.deliveryDaysOfWeek, legacyDays);
  assert.deepEqual((await getSubscriptionSettings()).deliveryDaysOfWeek, legacyDays);
  assert.equal(getMigrationWrites(), 0);
});

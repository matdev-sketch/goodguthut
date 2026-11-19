import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const loadSource = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const quantitySource = loadSource("../libs/order-quantity.js");
const comboSource = loadSource("../libs/subscription-combos.js")
  .replace(/^import .*;\r?\n/gm, "");
const { validateSubscriptionComboItems, getSkuMaximumOrderQuantity } = new Function(
  `${quantitySource.replace(/^export /gm, "")}
   ${comboSource.replace(/^export /gm, "")}
   return { validateSubscriptionComboItems, getSkuMaximumOrderQuantity };`
)();

const catalog = new Map([
  ["KANJI-A", { status: "active", maximumOrderQuantity: 12 }],
  ["KANJI-B", { status: "active", maximumOrderQuantity: 24 }],
]);

test("an admin can create a three-bottle set and larger sets within each SKU limit", () => {
  for (const items of [
    [{ sku: "KANJI-A", quantity: 3 }],
    [{ sku: "KANJI-A", quantity: 12 }, { sku: "KANJI-B", quantity: 24 }],
  ]) {
    assert.deepEqual(validateSubscriptionComboItems(items, catalog), items);
  }
});

test("a set cannot contain fractional units or exceed a SKU's configured limit", () => {
  assert.equal(getSkuMaximumOrderQuantity({}), 10);
  for (const quantity of [3.5, 13]) {
    assert.throws(
      () => validateSubscriptionComboItems([{ sku: "KANJI-A", quantity }], catalog),
      /whole quantity between 1 and 12/
    );
  }
});

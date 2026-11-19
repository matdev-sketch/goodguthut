import SubscriptionCombo from "@/models/SubscriptionCombo";
import { getSkuMaximumOrderQuantity } from "@/libs/order-quantity";

export const sanitizeSubscriptionComboItems = (items = []) => {
  const seenSkus = new Set();

  return items
    .map((item) => ({
      sku: (item?.sku || "").trim().toUpperCase(),
      quantity: Math.max(0, Number(item?.quantity || 0)),
    }))
    .filter((item) => item.sku && item.quantity > 0)
    .filter((item) => {
      if (seenSkus.has(item.sku)) {
        return false;
      }

      seenSkus.add(item.sku);
      return true;
    });
};

export const getSubscriptionComboTotalQuantity = (items = []) =>
  sanitizeSubscriptionComboItems(items).reduce(
    (sum, item) => sum + Number(item.quantity || 0),
    0
  );

export const validateSubscriptionComboItems = (items = [], skuMap = new Map()) => {
  const normalizedItems = sanitizeSubscriptionComboItems(items);

  if (normalizedItems.length === 0 || normalizedItems.length > 12) {
    throw new Error("Add between 1 and 12 distinct SKUs to the combo.");
  }

  normalizedItems.forEach((item) => {
    const sku = skuMap.get(item.sku);

    if (!sku || sku.status !== "active") {
      throw new Error(`SKU ${item.sku} is not currently available`);
    }
    const maximum = getSkuMaximumOrderQuantity(sku);
    if (!Number.isInteger(item.quantity) || item.quantity > maximum) {
      throw new Error(`SKU ${item.sku} needs a whole quantity between 1 and ${maximum}.`);
    }
  });

  return normalizedItems;
};

export const hydrateSubscriptionCombo = (combo, skuMap = new Map()) => {
  if (!combo) {
    return null;
  }

  const serialized = JSON.parse(JSON.stringify(combo));
  const items = sanitizeSubscriptionComboItems(serialized.items || []).map((item) => {
    const sku = skuMap.get(item.sku);
    const unitPrice = Math.max(0, Number(sku?.unitPrice || 0));

    return {
      sku: item.sku,
      quantity: Number(item.quantity || 0),
      productName: sku?.name || item.sku,
      imageUrl: String(sku?.imageUrl || "").trim(),
      note: sku?.notes || "",
      categoryLabel: sku?.categoryLabel || "",
      shortDescription: sku?.shortDescription || "",
      packLabel: sku?.packLabel || "",
      leadTimeDays: Number(sku?.effectiveLeadTimeDays || sku?.leadTimeDays || 0),
      unitPrice,
      lineTotal: Number(item.quantity || 0) * unitPrice,
      status: sku?.status || "archived",
      skuType: sku?.skuType || "perennial",
      recurringCutoffDate: String(sku?.recurringCutoffDate || ""),
      inventoryTrackingEnabled: sku?.inventoryTrackingEnabled === true,
      inventoryAvailable:
        sku?.inventoryAvailable === null || sku?.inventoryAvailable === undefined
          ? null
          : Number(sku.inventoryAvailable || 0),
      inventoryAvailability: sku?.inventoryAvailability || "made_to_order",
    };
  });

  const totalQuantity = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const subtotal = items.reduce((sum, item) => sum + Number(item.lineTotal || 0), 0);
  const isRecurringEligible =
    items.length > 0 &&
    items.every(
      (item) =>
        item.status === "active" &&
        ((item.skuType || "perennial") === "perennial" ||
          String(item.recurringCutoffDate || "").trim())
    );

  return {
    ...serialized,
    items,
    totalQuantity,
    subtotal,
    isRecurringEligible,
  };
};

export const listSubscriptionCombos = async ({
  includeArchived = true,
} = {}) => {
  const filter = includeArchived ? {} : { status: { $ne: "archived" } };
  return SubscriptionCombo.find(filter).sort({
    sortOrder: 1,
    isFeatured: -1,
    status: 1,
    name: 1,
    createdAt: -1,
  });
};

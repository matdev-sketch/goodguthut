export const ONE_TIME_MIN_TOTAL_QTY = 1;
export const DEFAULT_RECURRING_MIN_TOTAL_QTY = 6;
export const DEFAULT_SKU_MAX_ORDER_QUANTITY = 10;
export const MAX_SKU_ORDER_QUANTITY = 999;
export const MAX_SUBSCRIPTION_MIN_TOTAL_QTY = MAX_SKU_ORDER_QUANTITY;

export const getSkuMaximumOrderQuantity = (sku = {}) => {
  const quantity = Number(sku.maximumOrderQuantity);
  return Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= MAX_SKU_ORDER_QUANTITY
    ? quantity
    : DEFAULT_SKU_MAX_ORDER_QUANTITY;
};

export const getSkuOrderQuantityLimit = (sku, { isSubscription = false } = {}) => {
  if (sku?.status !== "active") return 0;
  if (isSubscription && sku.inventoryOnly) return 0;
  const maximum = getSkuMaximumOrderQuantity(sku);
  return sku.inventoryOnly
    ? Math.min(maximum, Math.max(0, Math.floor(Number(sku.inventoryAvailable) || 0)))
    : maximum;
};

export const sanitizeRecurringMinTotalQuantity = (value) => {
  const normalized = Number(value);

  if (value === undefined || value === null || value === "" || !Number.isFinite(normalized)) {
    return DEFAULT_RECURRING_MIN_TOTAL_QTY;
  }

  return Math.max(
    ONE_TIME_MIN_TOTAL_QTY,
    Math.min(MAX_SUBSCRIPTION_MIN_TOTAL_QTY, Math.round(normalized))
  );
};

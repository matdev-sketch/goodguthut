// Both purchase options use the same delivery runs. Allow time to make the
// selected products even when a stock hold expires before payment completes.
export const getOrderMinimumLeadDays = ({
  items = [],
  catalogItems = [],
  minimumLeadDays = 0,
} = {}) => {
  const normalizeSku = (sku) => String(sku || "").trim().toUpperCase();
  const selectedSkus = new Set(
    (Array.isArray(items) ? items : [])
      .filter((item) => Number(item?.quantity || 0) > 0)
      .map((item) => normalizeSku(item.sku))
  );
  const leadDays = [minimumLeadDays, ...(Array.isArray(catalogItems) ? catalogItems : [])
    .filter((item) => selectedSkus.has(normalizeSku(item?.sku)))
    .map((item) => item.effectiveLeadTimeDays ?? item.leadTimeDays ?? 0)];

  return Math.max(0, ...leadDays.map((value) => {
    const days = Number(value);
    return Number.isFinite(days) ? Math.max(0, Math.ceil(days)) : 0;
  }));
};

const normalizeSku = (value = "") => String(value || "").trim().toUpperCase();

const quantity = (value) => Math.max(0, Number(value) || 0);
const RESERVED_STATUSES = new Set(["held", "allocated", "partially_committed", "shortfall"]);

const getInventoryQuantities = (order = {}) => {
  const quantities = new Map();
  if (order.mode === "recurring") return quantities;
  const includeReserved = RESERVED_STATUSES.has(order.inventory?.status);
  for (const item of Array.isArray(order.inventory?.items) ? order.inventory.items : []) {
    const sku = normalizeSku(item?.sku);
    const assigned = quantity(item.committedQuantity) + (includeReserved ? quantity(item.reservedQuantity) : 0);
    if (sku) quantities.set(sku, (quantities.get(sku) || 0) + assigned);
  }
  return quantities;
};

export const getInventoryFulfilledSkuSet = (order = {}) => {
  const inventory = getInventoryQuantities(order);
  const ordered = new Map();
  for (const item of Array.isArray(order.items) ? order.items : []) {
    const sku = normalizeSku(item.sku);
    ordered.set(sku, (ordered.get(sku) || 0) + quantity(item.quantity));
  }
  return new Set([...ordered]
    .filter(([sku, total]) => total > 0 && (inventory.get(sku) || 0) >= total)
    .map(([sku]) => sku));
};

export const getMadeToOrderItems = (order = {}) => {
  const inventory = getInventoryQuantities(order);
  const inventoryOnlySkus = new Set((order.inventory?.items || [])
    .filter((item) => item.inventoryOnly)
    .map((item) => normalizeSku(item.sku)));
  return (Array.isArray(order.items) ? order.items : []).flatMap((item) => {
    const sku = normalizeSku(item?.sku);
    if (inventoryOnlySkus.has(sku)) return [];
    const ordered = quantity(item?.quantity);
    const fromInventory = Math.min(ordered, inventory.get(sku) || 0);
    inventory.set(sku, Math.max(0, (inventory.get(sku) || 0) - fromInventory));
    const remaining = ordered - fromInventory;
    const source = item.toObject?.() || item;
    return remaining > 0 ? [{ ...source, quantity: remaining, lineTotal: remaining * quantity(item.unitPrice) }] : [];
  });
};

export const getMadeToOrderQuantity = (order = {}) =>
  getMadeToOrderItems(order).reduce(
    (total, item) => total + Math.max(0, Number(item?.quantity || 0)),
    0
  );

export const hasMadeToOrderDemand = (order = {}) => getMadeToOrderQuantity(order) > 0;

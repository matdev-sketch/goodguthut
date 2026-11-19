export const needsOrderProductionDate = (order = {}) => {
  const committed = new Map((order.inventory?.items || []).map((item) => [item.sku, item.committedQuantity || 0]));
  const usesFreshProduction = order.mode === "recurring" && order.inventory?.fulfillmentPolicy === "fresh_batch";
  return (order.items || []).some((item) =>
    Number(item.quantity || 0) > (usesFreshProduction ? 0 : committed.get(item.sku) || 0)
  );
};

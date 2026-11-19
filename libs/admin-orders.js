import { getOrderPlanDisplayStatus } from "@/libs/order-plans";

const getLegacyPreorderPaymentBadgeLabel = (preorder = {}) => {
  if (preorder.payment?.provider === "razorpay") {
    return preorder.payment?.status === "paid"
      ? "payment: paid via Razorpay"
      : "payment: Razorpay";
  }

  return "payment: manual";
};

export const getOrderPlanPaymentBadgeLabel = (plan = {}) => {
  const status = String(plan.payment?.status || "").trim();
  const provider = String(plan.payment?.provider || "").trim();

  if (provider === "manual") {
    if (status === "not_required") {
      return "payment: never collect";
    }

    if (status === "pending") {
      return "payment: collect later";
    }

    if (status === "paid") {
      return "payment: manually paid";
    }
  }

  if (plan.mode === "recurring" && plan.paymentType !== "one_time") {
    if (status === "created") {
      return "mandate setup pending";
    }

    if (status === "authenticated") {
      return "mandate authenticated";
    }

    if (status === "active") {
      return "mandate active";
    }

    if (status === "not_required") {
      return "payment not required";
    }
  }

  return `payment: ${status || "-"}`;
};

export const getLegacyPreorderConfirmationLabel = (preorder = {}) => {
  const isPickup = preorder.fulfillmentMethod === "pickup";

  if (preorder.payment?.provider === "razorpay") {
    if (preorder.status === "fulfilled") {
      return isPickup ? "Paid and picked up" : "Paid and delivered";
    }

    if (preorder.status === "shipped") {
      return isPickup ? "Paid and ready for pickup" : "Paid and shipped";
    }

    return "Paid and confirmed";
  }

  if (preorder.status === "fulfilled") {
    return isPickup ? "Picked up" : "Delivered";
  }

  if (preorder.status === "shipped") {
    return isPickup ? "Ready for pickup" : "Shipped";
  }

  return preorder.status === "confirmed" ? "Confirmed" : "Awaiting contact";
};

export const getOrderPlanSelectionSummary = (plan = {}) => {
  const items = Array.isArray(plan.items) ? plan.items : [];

  if (items.length > 0) {
    return items.map((item) => `${item.productName} x ${item.quantity}`).join(", ");
  }

  if (plan.selectionMode === "combo") {
    return plan.comboName || "Combo";
  }

  return "Custom lineup";
};

export const normalizeAdminOrderFromOrderPlan = (plan = {}) => {
  const status = getOrderPlanDisplayStatus({
    mode: plan.mode,
    status: plan.status,
  });

  return {
    id: plan.id,
    orderNumber: plan.orderNumber || "",
    adminOrderKind: plan.adminOrderKind || "",
    createdByAdmin: plan.createdByAdmin || "",
    sourceType: "order_plan",
    sourceLabel: "unified order",
    customerName: plan.name || "",
    email: plan.email || "",
    phone: plan.phone || "",
    createdAt: plan.createdAt || null,
    status,
    currency: plan.currency || "INR",
    items: Array.isArray(plan.items) ? plan.items : [],
    totalQuantity: Number(plan.totalQuantity || 0),
    subtotal: Number(plan.subtotal || 0),
    smallCartFee: Number(plan.smallCartFee || 0),
    deliveryFee: Number(plan.deliveryFee || 0),
    deliveryFeeBeforePerks: Number(plan.deliveryFeeBeforePerks || 0),
    appliedPerks: Array.isArray(plan.appliedPerks) ? plan.appliedPerks : [],
    deliveryDistanceKm: Number(plan.deliveryDistanceKm || 0),
    total: Number(plan.total || 0),
    address: plan.address || "",
    normalizedDeliveryAddress: plan.normalizedDeliveryAddress || "",
    deliveredAt: plan.deliveredAt || null,
    shippedAt: plan.shipment?.shippedAt || null,
    oldestProductionDate: plan.shipment?.oldestProductionDate || "",
    trackingLink: plan.shipment?.trackingLink || "",
    estimatedArrivalAt: plan.shipment?.estimatedArrivalAt || null,
    payment: plan.payment || {},
    paymentBadgeLabel: getOrderPlanPaymentBadgeLabel(plan),
    mode: plan.mode || "one_time",
    paymentType: plan.paymentType || "",
    processingFee: Number(plan.processingFee || 0),
    subscriptionEndDate: plan.subscriptionEndDate || "",
    cadence: plan.cadence || "",
    durationWeeks: Number(plan.durationWeeks || 0),
    firstDeliveryDate: plan.firstDeliveryDate || plan.startDate || "",
    nextDeliveryDate: plan.nextDeliveryDate || "",
    startDate: plan.startDate || "",
    selectionSummary: getOrderPlanSelectionSummary(plan),
    fulfillmentMethod: "delivery",
    pickupAddressSnapshot: "",
    preorderWindowLabel: "",
    discount: plan.discount || null,
    confirmationLabel: "",
    inventory: plan.inventory || { status: "not_tracked", items: [], shortfalls: [] },
  };
};

export const normalizeAdminOrderFromLegacyPreorder = (preorder = {}) => ({
  id: preorder.id,
  orderNumber: preorder.orderNumber || "",
  adminOrderKind: "",
  createdByAdmin: "",
  sourceType: "legacy_preorder",
  sourceLabel: "legacy preorder",
  customerName: preorder.customerName || "",
  email: preorder.email || "",
  phone: preorder.phone || "",
  createdAt: preorder.createdAt || null,
  status: String(preorder.status || "").trim(),
  currency: preorder.currency || "INR",
  items: Array.isArray(preorder.items) ? preorder.items : [],
  totalQuantity: Number(preorder.totalQuantity || 0),
  subtotal: Number(preorder.subtotal || 0),
  smallCartFee: Number(preorder.smallCartFee || 0),
  deliveryFee: Number(preorder.deliveryFee || 0),
  deliveryFeeBeforePerks: Number(preorder.deliveryFeeBeforePerks || 0),
  appliedPerks: Array.isArray(preorder.appliedPerks) ? preorder.appliedPerks : [],
  deliveryDistanceKm: Number(preorder.deliveryDistanceKm || 0),
  total: Number(preorder.total || preorder.subtotal || 0),
  address: preorder.address || "",
  normalizedDeliveryAddress: preorder.normalizedDeliveryAddress || "",
  deliveredAt: preorder.deliveredAt || null,
  shippedAt: preorder.shipment?.shippedAt || null,
  oldestProductionDate: preorder.shipment?.oldestProductionDate || "",
  trackingLink: preorder.shipment?.trackingLink || "",
  estimatedArrivalAt: preorder.shipment?.estimatedArrivalAt || null,
  payment: preorder.payment || {},
  paymentBadgeLabel: getLegacyPreorderPaymentBadgeLabel(preorder),
  mode: "one_time",
  cadence: "",
  durationWeeks: 0,
  firstDeliveryDate: preorder.deliveryDate || null,
  nextDeliveryDate: preorder.deliveryDate || null,
  startDate: "",
  selectionSummary: preorder.preorderWindowLabel || "Legacy preorder",
  fulfillmentMethod: preorder.fulfillmentMethod || "delivery",
  pickupAddressSnapshot: preorder.pickupAddressSnapshot || "",
  preorderWindowLabel: preorder.preorderWindowLabel || "",
  discount: preorder.discount || {},
  confirmationLabel: getLegacyPreorderConfirmationLabel(preorder),
  inventory: { status: "not_tracked", items: [], shortfalls: [] },
});

export const sortAdminOrdersByCreatedAtDesc = (orders = []) =>
  [...orders].sort(
    (left, right) =>
      new Date(right.createdAt || 0).getTime() -
      new Date(left.createdAt || 0).getTime()
  );

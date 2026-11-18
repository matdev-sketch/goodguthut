import { calculateDeliveryQuote } from "@/libs/delivery";
import { applyDeliveryFeePerksToQuote } from "@/libs/geo-perks";
import { resolveDiscountCode } from "@/libs/discount-codes";
import { getPlaceDetails } from "@/libs/places";
import { MAX_PER_ORDER_LIMIT } from "@/libs/preorder-windows";
import {
  isValidAddress,
  isValidEmail,
  isValidName,
  isValidPhone,
  isValidPlaceId,
  isValidSessionToken,
  normalizeAddress,
  normalizeEmail,
  normalizeName,
  normalizePhone,
  normalizeSessionToken,
} from "@/libs/request-protection";
import {
  buildSubscriptionRequest,
  getSubscriptionSetupContext,
  sanitizeSubscriptionItems,
} from "@/libs/subscription-request";
import { getSkuMap } from "@/libs/sku-catalog";
import {
  getDefaultSubscriptionStartDate,
  isValidSubscriptionStartDate,
} from "@/libs/subscription-schedule";
import { getOrderMinimumLeadDays } from "@/libs/order-delivery";
import { MAX_TOTAL_QTY, ONE_TIME_MIN_TOTAL_QTY } from "@/libs/order-quantity";
import { calculateSmallCartFee } from "@/libs/cart-fee";

const buildOneTimeRequest = async (body = {}, { allowMissingEmail = false } = {}) => {
  const name = normalizeName(body.name || "");
  const email = normalizeEmail(body.email || "");
  const phone = normalizePhone(body.phone || "");
  const address = normalizeAddress(body.address || "");
  const placeId = (body.deliveryPlaceId || "").trim();
  const sessionToken = normalizeSessionToken(body.addressSessionToken || "");
  const selectionMode = body.selectionMode === "combo" ? "combo" : "custom";
  const comboId = String(body.comboId || "").trim();
  const requestItems = sanitizeSubscriptionItems(body.items);
  const requestedStartDate = String(body.startDate || "").trim();

  if (!name || !isValidName(name)) {
    throw new Error("Enter a valid name.");
  }

  if ((!allowMissingEmail || email) && !isValidEmail(email)) {
    throw new Error("Enter a valid email address.");
  }

  if (!isValidPhone(phone)) {
    throw new Error("Enter a valid phone number.");
  }

  if (!isValidAddress(address)) {
    throw new Error("Enter a valid delivery address.");
  }

  if (placeId && !isValidPlaceId(placeId)) {
    throw new Error("Invalid delivery placeId.");
  }

  if (!isValidSessionToken(sessionToken)) {
    throw new Error("Invalid delivery lookup session.");
  }

  if (selectionMode === "custom" && requestItems.length === 0) {
    throw new Error("Add at least one product quantity (SKU + quantity) before placing your order.");
  }

  if (requestItems.length > 12) {
    throw new Error("Too many distinct products in one order.");
  }

  const {
    skuCatalog,
    comboCatalog,
    pickupAddress,
    deliveryBands,
    freeDeliveryThreshold,
    deliveryDaysOfWeek,
    minimumLeadDays: configuredMinimumLeadDays,
    currency,
  } = await getSubscriptionSetupContext();
  const skuMap = getSkuMap(skuCatalog);
  const selectedCombo =
    selectionMode === "combo" ? comboCatalog.find((combo) => combo.id === comboId) : null;

  if (selectionMode === "combo" && !selectedCombo) {
    throw new Error("Select one of the available sets.");
  }

  const sourceItems =
    selectionMode === "combo"
      ? (selectedCombo?.items || []).map((item) => ({
          sku: item.sku,
          productName: item.productName,
          quantity: Number(item.quantity || 0),
          unitPrice: Number(item.unitPrice || 0),
        }))
      : requestItems;

  const items = sourceItems.map((item) => {
    const catalogItem = skuMap.get(item.sku);

    if (!catalogItem || catalogItem.status !== "active") {
      throw new Error(`SKU ${item.sku} is not currently available`);
    }

    if (item.quantity > MAX_PER_ORDER_LIMIT) {
      throw new Error(`SKU ${item.sku} maximum quantity per order is ${MAX_PER_ORDER_LIMIT}`);
    }

    const unitPrice = Math.max(0, Number(catalogItem.unitPrice ?? item.unitPrice ?? 0));

    return {
      sku: item.sku,
      productName: catalogItem.name || item.productName,
      quantity: item.quantity,
      unitPrice,
      lineTotal: item.quantity * unitPrice,
    };
  });

  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const smallCartFee = calculateSmallCartFee(totalQuantity);
  const { discount } = await resolveDiscountCode({
    code: body.discountCode || "",
    subtotal,
    phone,
  });

  if (totalQuantity < ONE_TIME_MIN_TOTAL_QTY) {
    throw new Error(
      `Orders must include at least ${ONE_TIME_MIN_TOTAL_QTY} bottle${ONE_TIME_MIN_TOTAL_QTY === 1 ? "" : "s"}.`
    );
  }

  if (totalQuantity > MAX_TOTAL_QTY) {
    throw new Error(`Orders cannot include more than ${MAX_TOTAL_QTY} bottles.`);
  }

  if (deliveryDaysOfWeek.length === 0) {
    throw new Error("Orders are not available until delivery days are configured.");
  }

  const minimumLeadDays = getOrderMinimumLeadDays({
    items,
    catalogItems: skuCatalog,
    minimumLeadDays: configuredMinimumLeadDays,
  });
  const startDate = requestedStartDate || getDefaultSubscriptionStartDate({
    deliveryDaysOfWeek,
    minimumLeadDays,
  });

  if (!startDate) {
    throw new Error("There are no delivery dates available in the next 30 days.");
  }

  if (!isValidSubscriptionStartDate({ startDate, deliveryDaysOfWeek, minimumLeadDays })) {
    throw new Error("Choose a valid delivery date within the next 30 days that allows time for your selected products.");
  }

  let deliveryFee = 0;
  let deliveryFeeBeforePerks = 0;
  let deliveryDistanceKm = 0;
  let normalizedDeliveryAddress = address;
  let appliedPerks = [];

  if (pickupAddress && deliveryBands.length > 0) {
    if (!placeId) {
      throw new Error("Please select a delivery address from the suggestions.");
    }

    const placeDetails = await getPlaceDetails({ placeId, sessionToken });
    const baseDeliveryQuote = await calculateDeliveryQuote({
      pickupAddress,
      deliveryBands,
      address,
      placeDetails,
      orderSubtotal: subtotal,
      freeDeliveryThreshold,
    });
    const deliveryQuote = await applyDeliveryFeePerksToQuote({
      quote: baseDeliveryQuote,
      address,
      placeDetails,
    });

    if (!deliveryQuote.isDeliverable) {
      throw new Error(deliveryQuote.reason || "We do not deliver there yet.");
    }

    deliveryFee = deliveryQuote.deliveryFee;
    deliveryFeeBeforePerks = deliveryQuote.deliveryFeeBeforePerks;
    deliveryDistanceKm = deliveryQuote.distanceKm;
    normalizedDeliveryAddress = deliveryQuote.normalizedAddress;
    appliedPerks = deliveryQuote.appliedPerks || [];
  }

  return {
    mode: "one_time",
    paymentType: "one_time",
    name,
    email,
    phone,
    address,
    normalizedDeliveryAddress,
    cadence: "",
    durationWeeks: 0,
    selectionMode,
    comboId: selectedCombo?.id || "",
    comboName: selectedCombo?.name || "",
    deliveryDaysOfWeek,
    minimumLeadDays,
    startDate,
    firstDeliveryDate: startDate,
    nextDeliveryDate: startDate,
    currency,
    items,
    totalQuantity,
    subtotal,
    discount,
    smallCartFee,
    deliveryFee,
    deliveryFeeBeforePerks,
    appliedPerks,
    deliveryDistanceKm,
    total: discount.subtotalAfterDiscount + deliveryFee + smallCartFee,
    addressSessionToken: sessionToken,
    deliveryPlaceId: placeId,
  };
};

export const buildOrderPlanRequest = async (body = {}, options = {}) => {
  const mode = String(body.mode || "one_time").trim().toLowerCase();

  if (["recurring", "subscription"].includes(mode)) {
    const recurringRequest = await buildSubscriptionRequest(body, {
      prepaid: true,
      allowMissingEmail: options.allowMissingEmail === true,
    });
    return {
      ...recurringRequest,
      mode: "recurring",
      paymentType: "one_time",
    };
  }

  if (mode !== "one_time") {
    throw new Error("Select a valid order mode.");
  }

  return buildOneTimeRequest(body, options);
};

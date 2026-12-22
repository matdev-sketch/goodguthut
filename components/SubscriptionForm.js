"use client";

import { assertSubscriptionBox, calculatePrepaidSubscriptionPrice, getEligiblePrepaidSubscriptionCombos, PREPAID_SUBSCRIPTION_WEEKS, SUBSCRIPTION_PROCESSING_FEE } from "@/libs/prepaid-subscriptions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import AdminOrderQrPayment from "@/components/AdminOrderQrPayment";
import OrderShop from "@/components/OrderShop";
import { getOrderMinimumLeadDays } from "@/libs/order-delivery";
import { getProductSetImage } from "@/libs/product-set-images";
import {
  canEditSubscriptionBilling,
  getSubscriptionDurationConfig,
  formatSubscriptionDuration,
  SUBSCRIPTION_CADENCES,
  getSubscriptionDurationOptions,
} from "@/libs/subscriptions";
import { useRazorpayCheckout } from "@/components/RazorpayCheckout";
import {
  formatSubscriptionDate,
  getDefaultSubscriptionStartDate,
  getNextSubscriptionDeliveryDate,
  listPlannedSubscriptionDeliveryDates,
  listAvailableSubscriptionStartDates,
} from "@/libs/subscription-schedule";
import { getSkuOrderQuantityLimit, ONE_TIME_MIN_TOTAL_QTY } from "@/libs/order-quantity";
import { calculateSmallCartFee, SMALL_CART_FEE_MAX_QTY } from "@/libs/cart-fee";

const STOREFRONT_BAG_KEY = "ggh-storefront-bag";
const LOCKED_SUBSCRIPTION_CADENCE = "weekly";
const ONE_TIME_DELIVERY_ESTIMATE = "1–2 working days";
const getScrollBehavior = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
const normalizeDiscountCode = (value = "") => String(value).trim().toUpperCase().replace(/\s+/g, "");

const buildRecurringEligibility = ({
  selectedItems = [],
  cadence = "",
  durationWeeks = 0,
  startDate = "",
  recurringMinTotalQuantity = 6,
}) => {
  if (selectedItems.length === 0) {
    return { isEligible: false, reason: "" };
  }

  const totalQuantity = selectedItems.reduce(
    (sum, item) => sum + Number(item.quantity || 0),
    0
  );

  if (totalQuantity < recurringMinTotalQuantity) {
    return {
      isEligible: false,
      reason: `Subscriptions include at least ${recurringMinTotalQuantity} ${recurringMinTotalQuantity === 1 ? "bottle" : "bottles"} per week.`,
    };
  }

  let totalCount = 0;

  try {
    totalCount = getSubscriptionDurationConfig(cadence, durationWeeks).totalCount;
  } catch (_error) {
    return {
      isEligible: false,
      reason: "Select a valid subscription duration.",
    };
  }

  const plannedDeliveryDates = listPlannedSubscriptionDeliveryDates({
    startDate,
    cadence,
    totalCount,
  });

  if (!plannedDeliveryDates.length) {
    return {
      isEligible: false,
      reason: "There are no delivery dates available for these items.",
    };
  }

  const invalidSeasonalItem = selectedItems.find((item) => {
    if ((item.skuType || "perennial") !== "seasonal") {
      return false;
    }

    const cutoffDate = String(item.recurringCutoffDate || "").trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoffDate)) {
      return true;
    }

    return plannedDeliveryDates.some((deliveryDate) => deliveryDate >= cutoffDate);
  });

  if (invalidSeasonalItem) {
    if (!invalidSeasonalItem.recurringCutoffDate) {
      return {
        isEligible: false,
        reason:
          "Subscriptions are only available when every selected item is available for the full plan duration.",
      };
    }

    return {
      isEligible: false,
      reason: `Subscriptions require full-plan item availability. One or more seasonal items are only available before ${invalidSeasonalItem.recurringCutoffDate}.`,
    };
  }

  return { isEligible: true, reason: "" };
};

const initialCustomer = {
  name: "",
  email: "",
  phone: "",
  addressLine2: "",
  address: "",
};

function OrderSummaryItems({ items, label, currency }) {
  return (
    <div className="min-w-0">
      <dl className="space-y-3 sm:hidden" aria-label={label}>
        {items.map((item) => (
          <div key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-[#e4d8c6] pb-3 text-sm">
            <dt className="min-w-0">
              <span className="block font-medium">{item.name}</span>
              <span className="mt-1 block text-xs text-[#6b7d74]">Qty: {item.quantity}</span>
            </dt>
            <dd className="text-right">{currency} {item.total.toFixed(2)}</dd>
          </div>
        ))}
      </dl>
      <table className="table table-sm hidden w-full table-fixed sm:table" aria-label={label}>
        <thead>
          <tr>
            <th className="w-1/2">{label}</th>
            <th className="w-[15%]">Qty</th>
            <th className="w-[35%] text-right">Line total</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>{item.name}</td>
              <td>{item.quantity}</td>
              <td className="text-right">{currency} {item.total.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OrderPaymentConfirmation({ order, confirmationEmailSent, headingRef, onContinue }) {
  const isSubscription = order.mode === "recurring";
  const hasInventoryShortfall = order.inventory?.status === "shortfall";
  const isCancelled = order.status === "cancelled";
  const firstDelivery = formatSubscriptionDate(order.firstDeliveryDate || order.startDate);
  const paymentCurrency = order.payment?.currency || order.currency || "INR";
  const amountPaid = Number(order.payment?.amount ?? order.total);

  return (
    <section aria-labelledby="order-confirmation-title" className="mx-auto max-w-xl space-y-5 rounded-2xl border border-[#d6c6ae] bg-[#fbf7f0] p-5 text-[#29483b] shadow-xl sm:rounded-[28px] sm:p-8">
      <div>
        <h2 id="order-confirmation-title" ref={headingRef} tabIndex={-1} className="scroll-mt-24 text-2xl font-semibold">
          {hasInventoryShortfall || isCancelled ? "Payment received" : isSubscription ? "Your subscription is confirmed" : "Your order is confirmed"}
        </h2>
        {order.orderNumber && <p className="mt-1 text-sm text-[#53675d]">Order {order.orderNumber}</p>}
      </div>

      <div className="rounded-xl border border-[#cfe2d0] bg-[#eef7ef] px-4 py-3 text-sm">
        {isCancelled ? (
          <p>This order was cancelled. Please contact us for help with your payment.</p>
        ) : hasInventoryShortfall ? (
          <p>We’ll confirm item availability with you shortly.</p>
        ) : (
          <dl className="flex flex-wrap justify-between gap-x-4 gap-y-1">
            <dt>{isSubscription ? "First delivery" : "Estimated delivery"}</dt>
            <dd className="font-semibold">{isSubscription ? firstDelivery || "To be confirmed" : ONE_TIME_DELIVERY_ESTIMATE}</dd>
          </dl>
        )}
      </div>

      <div className="rounded-xl border border-[#ddcfb6] bg-[#fffdf8] px-4 py-3">
        <h3 className="text-sm font-semibold">{isSubscription ? "Items per weekly delivery" : "Items ordered"}</h3>
        <ul className="mt-2 divide-y divide-[#e4d8c6] text-sm">
          {(order.items || []).map((item) => (
            <li key={item.sku} className="flex justify-between gap-4 py-2">
              <span>{item.productName || item.sku}</span>
              <span className="shrink-0">Qty {item.quantity}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-2 border-t border-[#ddcfb6] pt-3">
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 font-semibold">
            <dt>Total paid</dt>
            <dd>{paymentCurrency} {amountPaid.toFixed(2)}</dd>
          </div>
        </dl>
      </div>

      {confirmationEmailSent && (
        <p className="break-words text-sm text-[#53675d]">
          {order.email ? <>We sent a confirmation email to <strong>{order.email}</strong>.</> : "We sent a confirmation email."}
        </p>
      )}
      <button type="button" onClick={onContinue} className="btn btn-outline w-full sm:w-auto">
        Continue shopping
      </button>
    </section>
  );
}

const createSessionToken = () => {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

const getApiErrorMessage = async (response, fallbackMessage) => {
  try {
    const data = await response.json();
    return data?.error || data?.message || fallbackMessage;
  } catch (_error) {
    return fallbackMessage;
  }
};

const buildCartFromCatalog = (catalogItems = [], initialItems = []) => {
  const initialMap = new Map(
    (initialItems || []).map((item) => [String(item.sku || "").toUpperCase(), Number(item.quantity || 0)])
  );

  return Object.fromEntries(
    catalogItems.map((item) => [item.sku, Number(initialMap.get(item.sku) || 0)])
  );
};

const buildInitialComboCart = ({ initialValues, comboOptions }) => {
  const initialComboId = String(initialValues?.comboId || "").trim();

  if (
    initialValues?.selectionMode === "combo" &&
    initialComboId &&
    comboOptions.some((combo) => combo.id === initialComboId)
  ) {
    return { [initialComboId]: 1 };
  }

  return {};
};

const getInitialSelectionMode = ({
  initialValues,
  initialSelectionMode,
  comboOptions,
}) => {
  if (initialValues?.selectionMode === "combo" && comboOptions.length > 0) {
    return "combo";
  }

  if (initialSelectionMode === "combo" && comboOptions.length > 0) {
    return "combo";
  }

  return "custom";
};

const buildFullAddress = (addressLine2, address) => {
  const unit = String(addressLine2 || "").trim();
  const baseAddress = String(address || "").trim();

  if (!unit) {
    return baseAddress;
  }

  if (!baseAddress) {
    return unit;
  }

  return `${unit}, ${baseAddress}`;
};

const serializeRazorpaySubscriptionResult = (paymentResult = {}) => {
  const rawPaymentResult =
    paymentResult && typeof paymentResult === "object" ? paymentResult : {};

  return {
    razorpay_subscription_id:
      rawPaymentResult.razorpay_subscription_id ||
      rawPaymentResult.subscriptionId ||
      rawPaymentResult.subscription_id ||
      "",
    razorpay_payment_id:
      rawPaymentResult.razorpay_payment_id ||
      rawPaymentResult.paymentId ||
      rawPaymentResult.payment_id ||
      "",
    razorpay_signature:
      rawPaymentResult.razorpay_signature ||
      rawPaymentResult.signature ||
      rawPaymentResult.paymentSignature ||
      "",
    paymentResult: {
      razorpay_subscription_id:
        rawPaymentResult.razorpay_subscription_id ||
        rawPaymentResult.subscriptionId ||
        rawPaymentResult.subscription_id ||
        "",
      razorpay_payment_id:
        rawPaymentResult.razorpay_payment_id ||
        rawPaymentResult.paymentId ||
        rawPaymentResult.payment_id ||
        "",
      razorpay_signature:
        rawPaymentResult.razorpay_signature ||
        rawPaymentResult.signature ||
        rawPaymentResult.paymentSignature ||
        "",
    },
  };
};

const serializeRazorpayPaymentResult = (paymentResult = {}) => {
  const rawPaymentResult =
    paymentResult && typeof paymentResult === "object" ? paymentResult : {};

  return {
    razorpay_order_id:
      rawPaymentResult.razorpay_order_id ||
      rawPaymentResult.orderId ||
      rawPaymentResult.order_id ||
      "",
    razorpay_payment_id:
      rawPaymentResult.razorpay_payment_id ||
      rawPaymentResult.paymentId ||
      rawPaymentResult.payment_id ||
      "",
    razorpay_signature:
      rawPaymentResult.razorpay_signature ||
      rawPaymentResult.signature ||
      rawPaymentResult.paymentSignature ||
      "",
    paymentResult: {
      razorpay_order_id:
        rawPaymentResult.razorpay_order_id ||
        rawPaymentResult.orderId ||
        rawPaymentResult.order_id ||
        "",
      razorpay_payment_id:
        rawPaymentResult.razorpay_payment_id ||
        rawPaymentResult.paymentId ||
        rawPaymentResult.payment_id ||
        "",
      razorpay_signature:
        rawPaymentResult.razorpay_signature ||
        rawPaymentResult.signature ||
        rawPaymentResult.paymentSignature ||
        "",
    },
  };
};

export default function SubscriptionForm({
  catalogItems = [],
  comboOptions = [],
  deliveryWindowId = "",
  pickupAddress = "",
  deliveryBands = [],
  deliveryDaysOfWeek = [],
  minimumLeadDays = 3,
  recurringMinTotalQuantity = 6,
  freeDeliveryThreshold = null,
  defaultStartDate = "",
  currency = "INR",
  initialValues,
  initialSelectionMode = "combo",
  mode = "create",
  token = "",
  enableAdminManualOrders = false,
  enableAdminPaymentOptions = false,
  onOrderSaved,
}) {
  const [wantsRecurring, setWantsRecurring] = useState(mode === "edit");
  const isShopFlow = mode === "create" && !enableAdminManualOrders;
  const [showCheckoutDetails, setShowCheckoutDetails] = useState(false);
  const [bagLoaded, setBagLoaded] = useState(false);
  const canChooseDeliveryDate = mode === "create" && enableAdminManualOrders;
  const checkoutDetailsRef = useRef(null);
  const checkoutHeadingRef = useRef(null);
  const orderBasketRef = useRef(null);
  useEffect(() => {
    if (!enableAdminManualOrders && mode === "create" && new URLSearchParams(window.location.search).get("subscription") === "1") {
      setWantsRecurring(true);
    }
  }, [mode, catalogItems, enableAdminManualOrders]);
  const isRecurringMode = mode === "edit" || wantsRecurring;
  const isOneTimeMode = !isRecurringMode;
  const isPrepaidMode = mode === "create" && isRecurringMode;
  const [customer, setCustomer] = useState(() => ({
    ...initialCustomer,
    ...(initialValues
      ? {
          name: initialValues.name || "",
          email: initialValues.email || "",
          phone: initialValues.phone || "",
          address: initialValues.address || "",
        }
      : {}),
  }));
  const [cadence, setCadence] = useState(LOCKED_SUBSCRIPTION_CADENCE);
  const [durationWeeks, setDurationWeeks] = useState(
    Number(initialValues?.durationWeeks || 1)
  );
  const [showStartDateOptions, setShowStartDateOptions] = useState(false);
  const [selectionMode, setSelectionMode] = useState(() =>
    mode === "create" && !enableAdminManualOrders
      ? "custom"
      : getInitialSelectionMode({ initialValues, initialSelectionMode, comboOptions })
  );
  const [comboCart, setComboCart] = useState(() =>
    buildInitialComboCart({
      initialValues,
      comboOptions,
    })
  );
  const [cart, setCart] = useState(() =>
    buildCartFromCatalog(catalogItems, initialValues?.items || [])
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeSubmitAction, setActiveSubmitAction] = useState("checkout");
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [paymentConfirmation, setPaymentConfirmation] = useState(null);
  const [didEmailChange, setDidEmailChange] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [addressLookupError, setAddressLookupError] = useState("");
  const [addressSuggestions, setAddressSuggestions] = useState([]);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);
  const [selectedPlace, setSelectedPlace] = useState(null);
  const [storedPlaceId, setStoredPlaceId] = useState(initialValues?.deliveryPlaceId || "");
  const [addressSessionToken, setAddressSessionToken] = useState(() => createSessionToken());
  const [deliveryQuote, setDeliveryQuote] = useState(
    initialValues
      ? {
          isDeliverable: true,
          deliveryFee: Number(initialValues.deliveryFee || 0),
          deliveryFeeBeforePerks: Number(initialValues.deliveryFeeBeforePerks || initialValues.deliveryFee || 0),
          appliedPerks: initialValues.appliedPerks || [],
          distanceKm: Number(initialValues.deliveryDistanceKm || 0),
          normalizedAddress: initialValues.normalizedDeliveryAddress || initialValues.address || "",
        }
      : null
  );
  const [deliveryError, setDeliveryError] = useState("");
  const [isQuotingDelivery, setIsQuotingDelivery] = useState(false);
  const [hasVerifiedAddress, setHasVerifiedAddress] = useState(
    Boolean(initialValues?.deliveryPlaceId || initialValues?.normalizedDeliveryAddress)
  );
  const [billingLocked, setBillingLocked] = useState(
    Boolean(mode === "edit" && !canEditSubscriptionBilling(initialValues?.billing || {}))
  );
  const [isCancelled, setIsCancelled] = useState(
    Boolean(
      initialValues?.status === "cancelled" ||
        initialValues?.billing?.status === "cancelled"
    )
  );
  const [fieldErrors, setFieldErrors] = useState({});
  const [discountCodeInput, setDiscountCodeInput] = useState("");
  const [appliedDiscount, setAppliedDiscount] = useState(null);
  const [discountError, setDiscountError] = useState("");
  const [isApplyingDiscount, setIsApplyingDiscount] = useState(false);
  const [adminManualPaymentAction, setAdminManualPaymentAction] = useState(
    enableAdminManualOrders ? "mark_paid" : "collect_later"
  );
  const [qrOrder, setQrOrder] = useState(null);
  const isCompletingPaymentRef = useRef(false);
  const selectionSectionRef = useRef(null);
  const comboSelectionRef = useRef(null);
  const customSelectionRef = useRef(null);
  const durationRef = useRef(null);
  const deliveryDateRef = useRef(null);
  const nameInputRef = useRef(null);
  const emailInputRef = useRef(null);
  const phoneInputRef = useRef(null);
  const addressInputRef = useRef(null);
  const orderSummaryRef = useRef(null);
  const confirmationHeadingRef = useRef(null);
  const loadRazorpay = useRazorpayCheckout();
  const fallbackStartDate = useMemo(
    () =>
      defaultStartDate ||
      getDefaultSubscriptionStartDate({
        deliveryDaysOfWeek,
        minimumLeadDays,
      }),
    [defaultStartDate, deliveryDaysOfWeek, minimumLeadDays]
  );
  const [startDate, setStartDate] = useState(initialValues?.startDate || fallbackStartDate);

  useEffect(() => {
    if (!paymentConfirmation) return;
    confirmationHeadingRef.current?.focus({ preventScroll: true });
    confirmationHeadingRef.current?.scrollIntoView({ block: "start" });
  }, [paymentConfirmation]);

  useEffect(() => {
    if (!initialValues) {
      return;
    }

    setCustomer({
      ...initialCustomer,
      name: initialValues.name || "",
      email: initialValues.email || "",
      phone: initialValues.phone || "",
      address: initialValues.address || "",
    });
    setCadence(LOCKED_SUBSCRIPTION_CADENCE);
    setDurationWeeks(Number(initialValues.durationWeeks || 4));
    setSelectionMode(
      getInitialSelectionMode({
        initialValues,
        initialSelectionMode,
        comboOptions,
      })
    );
    setComboCart(
      buildInitialComboCart({
        initialValues,
        comboOptions,
      })
    );
    setCart(buildCartFromCatalog(catalogItems, initialValues.items || []));
    setStoredPlaceId(initialValues.deliveryPlaceId || "");
    setDeliveryQuote({
      isDeliverable: true,
      deliveryFee: Number(initialValues.deliveryFee || 0),
      deliveryFeeBeforePerks: Number(initialValues.deliveryFeeBeforePerks || initialValues.deliveryFee || 0),
      appliedPerks: initialValues.appliedPerks || [],
      distanceKm: Number(initialValues.deliveryDistanceKm || 0),
      normalizedAddress: initialValues.normalizedDeliveryAddress || initialValues.address || "",
    });
    setHasVerifiedAddress(
      Boolean(initialValues.deliveryPlaceId || initialValues.normalizedDeliveryAddress)
    );
    setBillingLocked(
      Boolean(mode === "edit" && !canEditSubscriptionBilling(initialValues?.billing || {}))
    );
    setIsCancelled(
      Boolean(
        initialValues?.status === "cancelled" ||
          initialValues?.billing?.status === "cancelled"
      )
    );
    setStartDate(initialValues.startDate || fallbackStartDate);
  }, [catalogItems, comboOptions, fallbackStartDate, initialSelectionMode, initialValues, mode]);

  const lineup = useMemo(
    () =>
      catalogItems
        .filter((item) => item?.sku && item.status !== "archived")
        .map((item) => ({
          sku: item.sku,
          name: item.name,
          category: item.category || "other",
          status: item.status || "active",
          imageUrl: item.imageUrl || "",
          note: item.shortDescription || item.notes || "",
          categoryLabel: item.categoryLabel || "",
          benefits: item.benefits || "",
          leadTimeDays: Number(item.effectiveLeadTimeDays || item.leadTimeDays || 0),
          packLabel: item.packLabel || "",
          unitPrice: Number(item.unitPrice || 0),
          skuType: item.skuType || "perennial",
          recurringCutoffDate: String(item.recurringCutoffDate || "").trim(),
          inventoryTrackingEnabled: item.inventoryTrackingEnabled === true,
          inventoryOnly: item.inventoryOnly === true,
          maximumOrderQuantity: item.maximumOrderQuantity,
          inventoryAvailable:
            item.inventoryAvailable === null || item.inventoryAvailable === undefined
              ? null
              : Number(item.inventoryAvailable || 0),
          inventoryAvailability: item.inventoryAvailability || "made_to_order",
        })),
    [catalogItems]
  );

  useEffect(() => {
    if (!isShopFlow || bagLoaded || !lineup.length) return;
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(STOREFRONT_BAG_KEY) || "null");
      if (saved) {
        const restored = lineup.flatMap((product) => {
          const quantity = Number(saved.cart?.[product.sku]);
          return product.status === "active" && Number.isSafeInteger(quantity) && quantity > 0
            ? [[product.sku, quantity]] : [];
        });
        setCart(Object.fromEntries(restored));
        if (saved.isSubscription) setWantsRecurring(true);
        if (PREPAID_SUBSCRIPTION_WEEKS.includes(saved.durationWeeks)) setDurationWeeks(saved.durationWeeks);
      }
    } catch {
      // Checkout still works when the browser blocks storage.
    }
    setBagLoaded(true);
  }, [bagLoaded, isShopFlow, lineup]);

  useEffect(() => {
    if (!isShopFlow || !bagLoaded) return;
    try {
      window.sessionStorage.setItem(STOREFRONT_BAG_KEY, JSON.stringify({ cart, isSubscription: isRecurringMode, durationWeeks }));
    } catch {
      // The in-memory bag remains available on this page.
    }
  }, [bagLoaded, cart, durationWeeks, isRecurringMode, isShopFlow]);

  const selectedComboBreakdown = useMemo(
    () =>
      comboOptions
        .map((combo) => ({
          ...combo,
          quantity: Math.max(0, Number(comboCart[combo.id] || 0)),
        }))
        .filter((combo) => combo.quantity > 0),
    [comboCart, comboOptions]
  );

  const customSelectedItems = useMemo(
    () =>
      lineup
        .filter((product) => Number(cart[product.sku] || 0) > 0)
        .map((product) => ({
          sku: product.sku,
          productName: product.name,
          quantity: Number(cart[product.sku] || 0),
          unitPrice: product.unitPrice,
          lineTotal: Number(cart[product.sku] || 0) * product.unitPrice,
          skuType: product.skuType || "perennial",
          recurringCutoffDate: String(product.recurringCutoffDate || "").trim(),
        })),
    [cart, lineup]
  );

  const comboSelectedItems = useMemo(() => {
    const itemsBySku = new Map();

    selectedComboBreakdown.forEach((combo) => {
      const comboQuantity = Math.max(0, Number(combo.quantity || 0));

      (combo.items || []).forEach((item) => {
        const sku = item.sku;
        const itemQty = Math.max(0, Number(item.quantity || 0));
        const totalItemQty = comboQuantity * itemQty;

        if (!sku || totalItemQty <= 0) {
          return;
        }

        const unitPrice = Math.max(0, Number(item.unitPrice || 0));
        const existing = itemsBySku.get(sku);

        if (existing) {
          existing.quantity += totalItemQty;
          existing.lineTotal = existing.quantity * existing.unitPrice;
          return;
        }

        itemsBySku.set(sku, {
          sku,
          productName: item.productName,
          quantity: totalItemQty,
          unitPrice,
          lineTotal: totalItemQty * unitPrice,
          skuType: item.skuType || "perennial",
          recurringCutoffDate: String(item.recurringCutoffDate || "").trim(),
        });
      });
    });

    return Array.from(itemsBySku.values());
  }, [selectedComboBreakdown]);

  const effectiveSelectionMode = selectionMode === "combo" ? "combo" : "custom";
  const selectedItems =
    effectiveSelectionMode === "combo" ? comboSelectedItems : customSelectedItems;

  const orderMinimumLeadDays = getOrderMinimumLeadDays({ items: selectedItems, catalogItems, minimumLeadDays });
  const effectiveStartDateOptions = useMemo(() => listAvailableSubscriptionStartDates({
    deliveryDaysOfWeek,
    minimumLeadDays: orderMinimumLeadDays,
  }), [deliveryDaysOfWeek, orderMinimumLeadDays]);
  const effectiveStartDate = mode === "edit" && initialValues?.startDate
    ? initialValues.startDate
    : canChooseDeliveryDate && effectiveStartDateOptions.some((option) => option.value === startDate)
      ? startDate : effectiveStartDateOptions[0]?.value || "";

  const totalQuantity = useMemo(
    () => selectedItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
    [selectedItems]
  );

  const weeklySubtotal = useMemo(
    () =>
      selectedItems.reduce(
        (sum, item) => sum + Number(item.quantity || 0) * Number(item.unitPrice || 0),
        0
      ),
    [selectedItems]
  );

  const deliveryConfigured = Boolean(pickupAddress && deliveryBands.length > 0);
  const fullAddress = buildFullAddress(customer.addressLine2, customer.address);
  const subtotal = weeklySubtotal * (isPrepaidMode ? durationWeeks : 1);
  const eligibleSubscriptionCombos = useMemo(
    () => getEligiblePrepaidSubscriptionCombos(comboOptions, catalogItems, recurringMinTotalQuantity),
    [catalogItems, comboOptions, recurringMinTotalQuantity]
  );
  const subscriptionDiscount = isPrepaidMode && appliedDiscount?.code === "TRAYA" && durationWeeks !== 1
    ? calculatePrepaidSubscriptionPrice({ weeklySubtotal, durationWeeks, code: "TRAYA" }).discount : null;
  const discountAmount = isPrepaidMode ? Number(subscriptionDiscount?.discountAmount || 0) : Number(appliedDiscount?.discountAmount || 0);
  const discountedSubtotal = Math.max(0, subtotal - discountAmount);
  const hasDeliveryQuote = Boolean(deliveryQuote && deliveryQuote.isDeliverable !== false);
  const effectiveDeliveryFee = isRecurringMode || !hasDeliveryQuote ? 0 : Number(deliveryQuote.deliveryFee || 0);
  const smallCartFee = isOneTimeMode ? calculateSmallCartFee(totalQuantity) : 0;
  const bottlesToWaiveSmallCartFee = Math.max(0, SMALL_CART_FEE_MAX_QTY + 1 - totalQuantity);
  const processingFee = isPrepaidMode ? SUBSCRIPTION_PROCESSING_FEE : 0;
  const total = discountedSubtotal + effectiveDeliveryFee + smallCartFee + processingFee;
  const needsAddressSelection =
    deliveryConfigured && customer.address.trim() && !selectedPlace && !hasVerifiedAddress;
  const durationOptions = mode === "create" ? PREPAID_SUBSCRIPTION_WEEKS : getSubscriptionDurationOptions(cadence).filter((weeks) => weeks !== 1);
  const durationIsValid = isOneTimeMode
    ? true
    : durationOptions.includes(Number(durationWeeks || 0));
  const lineupBySku = useMemo(
    () => new Map(lineup.map((item) => [item.sku, item])),
    [lineup]
  );
  const getSkuMaxSelectable = (sku) => {
    const item = lineupBySku.get(sku);
    if (isPrepaidMode && item?.category !== "kanji") return 0;
    return getSkuOrderQuantityLimit(item, { isSubscription: isRecurringMode });
  };
  const getComboMaxSelectable = (combo) => combo?.items?.length
    ? Math.min(...combo.items.map((item) => Math.floor(getSkuMaxSelectable(item.sku) / item.quantity)))
    : 0;
  const recurringEligibility = useMemo(
    () =>
      buildRecurringEligibility({
        selectedItems,
        cadence,
        durationWeeks,
        startDate: effectiveStartDate,
        recurringMinTotalQuantity,
      }),
    [
      cadence,
      durationWeeks,
      recurringMinTotalQuantity,
      selectedItems,
      effectiveStartDate,
    ]
  );
  const canUseAdminPaymentOptions = mode === "create" && (enableAdminManualOrders || (enableAdminPaymentOptions && isOneTimeMode));
  const selectedStartDateOption = effectiveStartDateOptions.find(
    (option) => option.value === effectiveStartDate
  );
  const minimumQuantityForMode = isRecurringMode
    ? recurringMinTotalQuantity
    : ONE_TIME_MIN_TOTAL_QTY;
  const nextDeliveryDate = useMemo(
    () =>
      getNextSubscriptionDeliveryDate({
        startDate: effectiveStartDate,
        cadence,
      }),
    [cadence, effectiveStartDate]
  );
  const recurringPlannedDeliveryDates = useMemo(() => {
    if (!durationIsValid) {
      return [];
    }

    try {
      const { totalCount } = getSubscriptionDurationConfig(cadence, durationWeeks);
      return listPlannedSubscriptionDeliveryDates({
        startDate: effectiveStartDate,
        cadence,
        totalCount,
      });
    } catch (_error) {
      return [];
    }
  }, [cadence, durationIsValid, durationWeeks, effectiveStartDate]);
  const canAttemptSubmit = !billingLocked && !isCancelled && !isSubmitting;
  const fieldErrorClass = "mt-2 text-sm font-medium text-error";
  const inputErrorClass = "border-error focus:border-error";

  const clearFieldErrors = (...keys) => {
    setFieldErrors((current) => {
      const next = { ...current };
      let changed = false;

      keys.forEach((key) => {
        if (next[key]) {
          delete next[key];
          changed = true;
        }
      });

      return changed ? next : current;
    });
  };

  const scrollToCheckoutIssue = (target) => {
    const targetMap = {
      selection: isShopFlow ? orderBasketRef : selectionSectionRef,
      quantity: isShopFlow ? orderBasketRef : effectiveSelectionMode === "custom" ? customSelectionRef : selectionSectionRef,
      duration: durationRef,
      deliveryDate: deliveryDateRef,
      name: nameInputRef,
      email: emailInputRef,
      phone: phoneInputRef,
      address: addressInputRef,
      addressSelection: addressInputRef,
      delivery: addressInputRef,
    };
    const ref = targetMap[target] || orderSummaryRef;
    const node = ref?.current;

    if (!node) {
      return;
    }

    if (!["INPUT", "SELECT", "TEXTAREA", "BUTTON", "A"].includes(node.tagName)) node.tabIndex = -1;
    node.focus?.({ preventScroll: true });
    node.scrollIntoView({ behavior: getScrollBehavior(), block: "center" });
  };

  const selectCustomOrders = () => {
    setSelectionMode("custom");
    clearFieldErrors("selection", "quantity");
    window.setTimeout(() => {
      customSelectionRef.current?.scrollIntoView({
        behavior: getScrollBehavior(),
        block: "start",
      });
    }, 0);
  };

  const selectReadyToGoSets = () => {
    setSelectionMode("combo");
    clearFieldErrors("selection", "quantity");
    window.setTimeout(() => {
      comboSelectionRef.current?.scrollIntoView({
        behavior: getScrollBehavior(),
        block: "start",
      });
    }, 0);
  };

  const selectSubscriptionCombo = (combo) => {
    setSelectionMode("combo");
    setComboCart({ [combo.id]: 1 });
    setCart(buildCartFromCatalog(catalogItems, []));
    setError("");
    clearFieldErrors("selection", "quantity");
  };

  const validateCheckoutBeforeSubmit = () => {
    const nextErrors = {};
    let firstTarget = "";

    const addError = (target, message) => {
      nextErrors[target] = message;
      if (!firstTarget) {
        firstTarget = target;
      }
    };

    if (effectiveSelectionMode === "combo" && selectedComboBreakdown.length === 0) {
      addError("selection", "Please add at least one product.");
    } else if (selectedItems.length === 0) {
      addError("selection", isRecurringMode
        ? "Choose kanji for your weekly delivery."
        : "Choose a set or add a few bottles before continuing.");
    }

    if (selectedItems.length > 0 && totalQuantity < minimumQuantityForMode) {
      addError(
        "quantity",
        `Please choose at least ${minimumQuantityForMode} bottle${minimumQuantityForMode === 1 ? "" : "s"}.`
      );
    } else if (selectedItems.length > 12) {
      addError("quantity", "Choose up to 12 different products.");
    }

    const unavailableItem = selectedItems.find(
      (item) => Number(item.quantity || 0) > getSkuMaxSelectable(item.sku)
    );
    if (unavailableItem) {
      addError(
        "quantity",
        `${unavailableItem.productName || unavailableItem.sku} is unavailable at that quantity. Check its order limit and available stock.`
      );
    }

    if (isRecurringMode && !recurringEligibility.isEligible) {
      addError(
        "quantity",
        recurringEligibility.reason || "This selection is not eligible for a subscription."
      );
    }

    if (!isOneTimeMode && !durationIsValid) {
      addError("duration", "Please choose how long you'd like this plan to run.");
    }

    if (!effectiveStartDate) {
      addError("deliveryDate", "We don't have a delivery date available in the next 30 days yet.");
    }

    if (!customer.name.trim()) {
      addError("name", "Please enter your name.");
    }

    if (!customer.email.trim()) {
      addError("email", "Please enter your email address.");
    }

    if (!customer.phone.trim()) {
      addError("phone", "Please enter your phone number.");
    }

    if (!customer.address.trim()) {
      addError("address", "Please enter your delivery address.");
    } else if (isQuotingDelivery) {
      addError("delivery", "Please wait while we confirm delivery.");
    } else if (deliveryError) {
      addError("delivery", deliveryError);
    } else if (deliveryConfigured && !storedPlaceId && !selectedPlace?.placeId) {
      addError(
        "addressSelection",
        "Please choose your address from the suggestions so we can confirm delivery."
      );
    } else if (needsAddressSelection) {
      addError("addressSelection", "Please choose one of the suggested addresses to continue.");
    }

    return { errors: nextErrors, firstTarget };
  };

  const applyDiscountCode = useCallback(
    async (codeValue = discountCodeInput, { silent = false } = {}) => {
      const normalizedCode = normalizeDiscountCode(codeValue);

      if (!normalizedCode) {
        setAppliedDiscount(null);
        setDiscountError("");
        return true;
      }

      if (!isOneTimeMode) {
        try {
          const pricing = calculatePrepaidSubscriptionPrice({ weeklySubtotal, durationWeeks, code: normalizedCode });
          setAppliedDiscount(pricing.discount);
          setDiscountCodeInput(pricing.discount.code);
          setDiscountError("");
          return true;
        } catch (error) {
          setAppliedDiscount(null);
          setDiscountError(error.message);
          return false;
        }
      }

      if (selectedItems.length === 0) {
        setAppliedDiscount(null);
        setDiscountError("Add at least one item before applying a discount code.");
        return false;
      }

      if (!silent) {
        setIsApplyingDiscount(true);
      }
      setDiscountError("");

      try {
        const response = await fetch("/api/preorder/discount", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            items: selectedItems,
            discountCode: normalizedCode,
            phone: customer.phone,
          }),
        });
        const data = await response.json();

        if (!response.ok) {
          throw new Error(data?.error || "Could not apply discount code.");
        }

        setAppliedDiscount(data.discount || null);
        setDiscountCodeInput(data.discount?.code || normalizedCode);
        return true;
      } catch (applyError) {
        setAppliedDiscount(null);
        setDiscountError(applyError.message || "Could not apply discount code.");
        return false;
      } finally {
        if (!silent) {
          setIsApplyingDiscount(false);
        }
      }
    },
    [customer.phone, discountCodeInput, isOneTimeMode, selectedItems, weeklySubtotal, durationWeeks]
  );


  useEffect(() => {
    if (!appliedDiscount?.code || selectedItems.length === 0) {
      if (selectedItems.length === 0) {
        setAppliedDiscount(null);
      }
      return;
    }

    applyDiscountCode(appliedDiscount.code, { silent: true });
  }, [appliedDiscount?.code, applyDiscountCode, isOneTimeMode, selectedItems]);

  useEffect(() => {
    setFieldErrors((current) => {
      const next = { ...current };
      let changed = false;
      const remove = (key, shouldRemove) => {
        if (shouldRemove && next[key]) {
          delete next[key];
          changed = true;
        }
      };

      remove("selection", selectedItems.length > 0);
      remove(
        "quantity",
        totalQuantity >= minimumQuantityForMode &&
          selectedItems.length <= 12 &&
          (!isRecurringMode || recurringEligibility.isEligible)
      );
      remove("duration", isOneTimeMode || durationIsValid);
      remove("deliveryDate", Boolean(effectiveStartDate));
      remove("name", Boolean(customer.name.trim()));
      remove("email", Boolean(customer.email.trim()));
      remove("phone", Boolean(customer.phone.trim()));
      remove("address", Boolean(customer.address.trim()));
      remove(
        "addressSelection",
        !deliveryConfigured || Boolean(storedPlaceId || selectedPlace?.placeId)
      );
      remove("delivery", !isQuotingDelivery && !deliveryError);

      return changed ? next : current;
    });
  }, [
    customer.address,
    customer.email,
    customer.name,
    customer.phone,
    deliveryConfigured,
    deliveryError,
    durationIsValid,
    effectiveStartDate,
    isOneTimeMode,
    isQuotingDelivery,
    isRecurringMode,
    minimumQuantityForMode,
    recurringEligibility.isEligible,
    selectedItems.length,
    selectedPlace,
    storedPlaceId,
    totalQuantity,
  ]);

  useEffect(() => {
    if (isOneTimeMode) {
      return;
    }

    if (!durationOptions.includes(Number(durationWeeks || 0))) {
      setDurationWeeks(durationOptions[0] || 4);
    }
  }, [cadence, durationOptions, durationWeeks, isOneTimeMode]);

  useEffect(() => {
    if (!effectiveStartDateOptions.length) {
      setStartDate("");
      return;
    }

    if (!effectiveStartDateOptions.some((option) => option.value === startDate)) {
      setStartDate(effectiveStartDateOptions[0].value);
    }
  }, [effectiveStartDateOptions, startDate]);

  useEffect(() => {
    const input = customer.address.trim();

    if (input.length < 3) {
      setAddressSuggestions([]);
      setIsLoadingSuggestions(false);
      setAddressLookupError("");
      return undefined;
    }

    if (selectedPlace && selectedPlace.formattedAddress === customer.address) {
      setAddressSuggestions([]);
      return undefined;
    }

    const timeoutId = setTimeout(async () => {
      setIsLoadingSuggestions(true);
      setAddressLookupError("");

      try {
        const response = await fetch("/api/preorder/address-autocomplete", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            input,
            sessionToken: addressSessionToken,
          }),
        });
        const data = await response.json();

        if (!response.ok) {
          throw new Error(data?.error || "Could not load address suggestions.");
        }

        setAddressSuggestions(data.suggestions || []);
      } catch (autocompleteError) {
        setAddressSuggestions([]);
        setAddressLookupError(
          autocompleteError.message || "Could not load address suggestions."
        );
      } finally {
        setIsLoadingSuggestions(false);
      }
    }, 250);

    return () => clearTimeout(timeoutId);
  }, [addressSessionToken, customer.address, selectedPlace]);

  useEffect(() => {
    setDeliveryError("");

    if (!deliveryConfigured) {
      setDeliveryQuote(null);
      setIsQuotingDelivery(false);
      return undefined;
    }

    if (!selectedPlace) {
      if (!hasVerifiedAddress) {
        setDeliveryQuote(null);
      }
      setIsQuotingDelivery(false);
      return undefined;
    }

    setDeliveryQuote(null);
    setIsQuotingDelivery(true);

    const timeoutId = setTimeout(async () => {
      try {
        const response = await fetch("/api/preorder/delivery-quote", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            preorderWindowId: deliveryWindowId,
            address: fullAddress,
            placeId: selectedPlace.placeId,
            sessionToken: addressSessionToken,
            orderSubtotal: subtotal,
            totalQuantity,
          }),
        });
        const data = await response.json();

        if (!response.ok) {
          throw new Error(data?.error || "Could not calculate delivery fee.");
        }

        setDeliveryQuote(data);
        setDeliveryError(
          data.isDeliverable === false ? data.reason || "We do not deliver there yet." : ""
        );
        setHasVerifiedAddress(true);
        setStoredPlaceId(selectedPlace.placeId);
      } catch (quoteError) {
        setDeliveryQuote(null);
        setDeliveryError(quoteError.message || "Could not calculate delivery fee.");
      } finally {
        setIsQuotingDelivery(false);
      }
    }, 200);

    return () => clearTimeout(timeoutId);
  }, [
    addressSessionToken,
    deliveryConfigured,
    deliveryWindowId,
    fullAddress,
    hasVerifiedAddress,
    selectedPlace,
    subtotal,
    totalQuantity,
  ]);

  const updateQty = (sku, nextQty) => {
    if (billingLocked) {
      return;
    }

    const boundedQty = Math.max(0, Math.min(getSkuMaxSelectable(sku), nextQty));
    setCart((prev) => ({ ...prev, [sku]: boundedQty }));
    clearFieldErrors("selection", "quantity");
  };

  const updateComboQty = (comboId, nextQty) => {
    if (billingLocked) {
      return;
    }

    const combo = comboOptions.find((item) => item.id === comboId);
    const normalizedQty = Math.max(
      0,
      Math.min(getComboMaxSelectable(combo), Number(nextQty || 0))
    );

    setComboCart((current) => {
      if (normalizedQty <= 0) {
        const rest = { ...current };
        delete rest[comboId];
        return rest;
      }

      return {
        ...current,
        [comboId]: normalizedQty,
      };
    });
    clearFieldErrors("selection", "quantity");
  };

  const handleAddressInputChange = (value) => {
    setCustomer((prev) => ({ ...prev, address: value }));
    if (selectedPlace || hasVerifiedAddress) {
      setAddressSessionToken(createSessionToken());
    }
    setSelectedPlace(null);
    setStoredPlaceId("");
    setHasVerifiedAddress(false);
    setDeliveryQuote(null);
    setDeliveryError("");
    setAddressLookupError("");
  };

  const handleSuggestionSelect = async (suggestion) => {
    setIsLoadingSuggestions(true);
    setDeliveryError("");
    setAddressLookupError("");

    try {
      const response = await fetch("/api/preorder/address-place", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          placeId: suggestion.placeId,
          sessionToken: addressSessionToken,
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data?.error || "Could not verify that address.");
      }

      setSelectedPlace(data.place);
      setStoredPlaceId(data.place.placeId || suggestion.placeId);
      setHasVerifiedAddress(true);
      setCustomer((prev) => ({ ...prev, address: data.place.formattedAddress }));
      setAddressSuggestions([]);
      clearFieldErrors("address", "addressSelection", "delivery");
    } catch (selectionError) {
      setAddressLookupError(selectionError.message || "Could not verify that address.");
    } finally {
      setIsLoadingSuggestions(false);
    }
  };

  const resetForCreate = () => {
    setCustomer(initialCustomer);
    setCadence(LOCKED_SUBSCRIPTION_CADENCE);
    setDurationWeeks(1);
    setSelectionMode(
      isShopFlow ? "custom" : wantsRecurring ? "combo" : getInitialSelectionMode({ initialSelectionMode, comboOptions })
    );
    setComboCart({});
    setCart(buildCartFromCatalog(catalogItems, []));
    setSelectedPlace(null);
    setStoredPlaceId("");
    setHasVerifiedAddress(false);
    setAddressSuggestions([]);
    setAddressSessionToken(createSessionToken());
    setDeliveryQuote(null);
    setDeliveryError("");
    setAddressLookupError("");
    setStartDate(fallbackStartDate);
    setShowStartDateOptions(false);
    setFieldErrors({});
    setDiscountCodeInput("");
    setAppliedDiscount(null);
    setDiscountError("");
  };

  const applySubscriptionState = (nextSubscription) => {
    if (!nextSubscription) {
      return;
    }

    setCustomer({
      ...initialCustomer,
      name: nextSubscription.name || "",
      email: nextSubscription.email || "",
      phone: nextSubscription.phone || "",
      address: nextSubscription.address || "",
    });
    setCadence(LOCKED_SUBSCRIPTION_CADENCE);
    setDurationWeeks(Number(nextSubscription.durationWeeks || 4));
    const hasValidComboId =
      nextSubscription.selectionMode === "combo" &&
      String(nextSubscription.comboId || "").trim() &&
      comboOptions.some((combo) => combo.id === String(nextSubscription.comboId || "").trim());
    setSelectionMode(hasValidComboId ? "combo" : "custom");
    setComboCart(
      hasValidComboId ? { [String(nextSubscription.comboId || "").trim()]: 1 } : {}
    );
    setCart(buildCartFromCatalog(catalogItems, nextSubscription.items || []));
    setStoredPlaceId(nextSubscription.deliveryPlaceId || "");
    setHasVerifiedAddress(
      Boolean(nextSubscription.deliveryPlaceId || nextSubscription.normalizedDeliveryAddress)
    );
    setDeliveryQuote({
      isDeliverable: true,
      deliveryFee: Number(nextSubscription.deliveryFee || 0),
      deliveryFeeBeforePerks: Number(nextSubscription.deliveryFeeBeforePerks || nextSubscription.deliveryFee || 0),
      appliedPerks: nextSubscription.appliedPerks || [],
      distanceKm: Number(nextSubscription.deliveryDistanceKm || 0),
      normalizedAddress:
        nextSubscription.normalizedDeliveryAddress || nextSubscription.address || "",
    });
    setBillingLocked(
      Boolean(!canEditSubscriptionBilling(nextSubscription.billing || {}))
    );
    setIsCancelled(
      Boolean(
        nextSubscription.status === "cancelled" ||
          nextSubscription.billing?.status === "cancelled"
      )
    );
    setStartDate(nextSubscription.startDate || fallbackStartDate);
    setShowStartDateOptions(false);
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setSuccessMessage("");
    setDidEmailChange(false);
    const nextSubmitAction =
      event?.nativeEvent?.submitter?.value === "manual_without_payment"
        ? "manual_without_payment"
        : canUseAdminPaymentOptions ? "qr" : "checkout";
    setActiveSubmitAction(nextSubmitAction);

    if (isPrepaidMode) {
      if (selectedItems.length === 0) {
        setFieldErrors((current) => ({ ...current, selection: "Choose kanji for your weekly delivery." }));
        window.setTimeout(() => scrollToCheckoutIssue("selection"), 0);
        return;
      }
      try { assertSubscriptionBox(selectedItems, catalogItems, recurringMinTotalQuantity); }
      catch (boxError) {
        setFieldErrors((current) => ({ ...current, selection: boxError.message }));
        window.setTimeout(() => scrollToCheckoutIssue("selection"), 0);
        return;
      }
    }
    const validation = validateCheckoutBeforeSubmit();

    if (validation.firstTarget) {
      setFieldErrors(validation.errors);
      window.setTimeout(() => scrollToCheckoutIssue(validation.firstTarget), 0);
      return;
    }

    setFieldErrors({});

    const normalizedDiscountCode = normalizeDiscountCode(discountCodeInput);

    if (
      normalizedDiscountCode &&
      normalizedDiscountCode !== appliedDiscount?.code
    ) {
      const didApplyDiscount = await applyDiscountCode(normalizedDiscountCode);

      if (!didApplyDiscount) {
        return;
      }
    }

    const singleComboSelection =
      effectiveSelectionMode === "combo" &&
      selectedComboBreakdown.length === 1 &&
      Number(selectedComboBreakdown[0]?.quantity || 0) === 1;

    const submissionSelectionMode = singleComboSelection ? "combo" : "custom";
    const submissionComboId = singleComboSelection ? selectedComboBreakdown[0].id : "";

    setIsSubmitting(true);

    try {
      const response = await fetch(
        mode === "edit" ? "/api/subscription/edit" : "/api/order-plan",
        {
          method: mode === "edit" ? "PATCH" : "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            name: customer.name,
            email: customer.email,
            phone: customer.phone,
            address: fullAddress,
            deliveryPlaceId: selectedPlace?.placeId || storedPlaceId,
            addressSessionToken,
            cadence,
            durationWeeks: isOneTimeMode ? 0 : durationWeeks,
            startDate: canChooseDeliveryDate ? effectiveStartDate : undefined,
            selectionMode: submissionSelectionMode,
            comboId: submissionComboId,
            items: selectedItems,
            mode: isOneTimeMode ? "one_time" : "subscription",
            discountCode: normalizedDiscountCode,
            ...(nextSubmitAction === "qr" ? { paymentMethod: "qr" } : {}),
            manualWithoutPayment:
              nextSubmitAction === "manual_without_payment" && canUseAdminPaymentOptions,
            manualPaymentAction:
              nextSubmitAction === "manual_without_payment" && canUseAdminPaymentOptions
                ? adminManualPaymentAction
                : "",
            token,
          }),
        }
      );

      if (!response.ok) {
        throw new Error(
          await getApiErrorMessage(
            response,
            mode === "edit"
              ? "Could not update subscription."
              : nextSubmitAction === "manual_without_payment"
                ? "Could not add order without payment."
                : "Could not create order."
          )
        );
      }

      const data = await response.json();
      setDidEmailChange(Boolean(customer.email.trim() && data.emailChanged && data.editLinkEmailSent));

      if (nextSubmitAction === "qr") {
        if (!data.qrPayment || !data.orderPlan?.payment?.qrCodeId) throw new Error("Razorpay QR payment is unavailable for this order.");
        setQrOrder(data.orderPlan);
        onOrderSaved?.(data.orderPlan);
        resetForCreate();
        return;
      }

      if (data.razorpay?.isConfigured && data.checkoutToken) {
        await openRazorpayCheckout({
          checkoutToken: data.checkoutToken,
          razorpay: data.razorpay,
        });
        return;
      }

      setSuccessMessage(data.message || "Order saved.");
      onOrderSaved?.(data.orderPlan || data.subscription || null);

      if (mode === "create") {
        resetForCreate();
      } else if (data.subscription) {
        applySubscriptionState(data.subscription);
      }


    } catch (submitError) {
      setError(submitError.message || "Something went wrong.");
    } finally {
      setIsSubmitting(false);
      setActiveSubmitAction("checkout");
    }
  };

  const openRazorpayCheckout = async (checkoutData) => {
    if (!checkoutData?.checkoutToken || !checkoutData?.razorpay) {
      return;
    }

    const Razorpay = await loadRazorpay();

    if (!Razorpay) {
      throw new Error("Razorpay checkout is unavailable right now.");
    }

    const checkout = new Razorpay({
      ...checkoutData.razorpay,
      handler: async (paymentResult) => {
        isCompletingPaymentRef.current = true;
        setIsSubmitting(true);

        try {
          const serializedPaymentResult = checkoutData.razorpay.order_id
            ? serializeRazorpayPaymentResult(paymentResult)
            : serializeRazorpaySubscriptionResult(paymentResult);
          const verifyResponse = await fetch(
            mode === "edit" ? "/api/subscription/payment" : "/api/order-plan/payment",
            {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              ...serializedPaymentResult,
              checkoutToken: checkoutData.checkoutToken,
            }),
          });
          const verifyData = await verifyResponse.json();

          if (!verifyResponse.ok) {
            throw new Error(
              verifyData?.error || "Payment verification failed."
            );
          }

          setError("");
          if (isShopFlow && verifyData.orderPlan?.payment?.status === "paid") {
            setPaymentConfirmation({
              order: verifyData.orderPlan,
              confirmationEmailSent: verifyData.confirmationEmailSent,
            });
            setShowCheckoutDetails(false);
            resetForCreate();
            return;
          }

          setSuccessMessage(
            verifyData.confirmationMessage ||
              (isOneTimeMode
                ? "Payment received and your one-time order is confirmed."
                : "Auto-pay is confirmed and your subscription is ready.")
          );
          if (verifyData.subscription && mode === "edit") {
            applySubscriptionState(verifyData.subscription);
          }

          if (mode === "create") {
            resetForCreate();
          }
        } catch (verificationError) {
          setError(
            verificationError.message ||
              "Payment setup was completed, but confirmation has not synced yet."
          );
        } finally {
          isCompletingPaymentRef.current = false;
          setIsSubmitting(false);
        }
      },
      modal: {
        ondismiss: () => {
          if (isCompletingPaymentRef.current) {
            return;
          }

          setError(
            isOneTimeMode
              ? "Payment was not completed, so your order is still waiting for confirmation."
              : "Payment setup was not completed, so the subscription is still waiting for confirmation."
          );
          setIsSubmitting(false);
        },
      },
    });

    checkout.open();
  };

  const cancelSubscription = async () => {
    const shouldCancel = window.confirm("Cancel this subscription and stop its Razorpay mandate?");

    if (!shouldCancel) {
      return;
    }

    setIsCancelling(true);
    setError("");
    setSuccessMessage("");

    try {
      const response = await fetch("/api/subscription/edit", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token }),
      });

      if (!response.ok) {
        throw new Error(await getApiErrorMessage(response, "Could not cancel subscription."));
      }

      const data = await response.json();
      setSuccessMessage(data.message || "Your plan has been cancelled.");
      setBillingLocked(true);
      setIsCancelled(true);
    } catch (cancelError) {
      setError(cancelError.message || "Could not cancel subscription.");
    } finally {
      setIsCancelling(false);
    }
  };

  if (paymentConfirmation) {
    return (
      <OrderPaymentConfirmation
        {...paymentConfirmation}
        headingRef={confirmationHeadingRef}
        onContinue={() => setPaymentConfirmation(null)}
      />
    );
  }

  return (
    <div className="checkout-flow min-w-0 space-y-4 sm:space-y-6">
      {qrOrder && <AdminOrderQrPayment initialOrder={qrOrder} onOrderUpdated={onOrderSaved} onClose={() => setQrOrder(null)} />}
      {isShopFlow && <OrderShop
        products={lineup}
        items={selectedItems}
        cart={cart}
        isSubscription={isRecurringMode}
        onModeChange={(recurring) => {
          setWantsRecurring(recurring);
          setAppliedDiscount(null);
          setDiscountCodeInput("");
          setDiscountError("");
          clearFieldErrors("selection", "quantity", "duration");
        }}
        onQuantityChange={updateQty}
        durationWeeks={durationWeeks}
        onDurationChange={(weeks) => { setDurationWeeks(weeks); setAppliedDiscount(null); setDiscountCodeInput(""); clearFieldErrors("duration"); }}
        currency={currency}
        weeklySubtotal={weeklySubtotal}
        total={total}
        processingFee={processingFee}
        smallCartFee={smallCartFee}
        discountAmount={discountAmount}
        deliveryFee={effectiveDeliveryFee}
        hasDeliveryQuote={hasDeliveryQuote}
        eligibility={recurringEligibility}
        recurringMinTotalQuantity={recurringMinTotalQuantity}
        getSkuMaxSelectable={getSkuMaxSelectable}
        deliveryDaysOfWeek={deliveryDaysOfWeek}
        basketRef={orderBasketRef}
        validationMessage={fieldErrors.selection || fieldErrors.quantity || ""}
        onContinue={() => {
          setShowCheckoutDetails(true);
          requestAnimationFrame(() => {
            checkoutHeadingRef.current?.focus({ preventScroll: true });
            checkoutDetailsRef.current?.scrollIntoView({ behavior: getScrollBehavior(), block: "start" });
          });
        }}
      />}
      {mode === "create" && !isShopFlow && (
        <section ref={isRecurringMode ? selectionSectionRef : null} id="subscription-checkout" className="scroll-mt-24 rounded-2xl border border-[#d6c6ae] bg-[#fbf7f0] p-4 sm:rounded-[28px] sm:p-6 md:p-8">
          <h2 className="text-xl font-semibold text-[#2f4a3e]">{enableAdminManualOrders ? "Order type" : "Choose your subscription set"}</h2>
          {enableAdminManualOrders ? (
            <p className="mt-2 text-sm text-[#53675d]">Choose a one-time order or a prepaid weekly kanji subscription for this customer.</p>
          ) : (
            <>
              <p className="mt-2 text-sm text-[#53675d]">Choose a ready-to-go bag or build a mix for each weekly delivery.</p>
              <p className="mt-2 text-sm text-[#53675d]">Choose Trial, 2 weeks, or 4 weeks and pay once upfront, with a single ₹50 processing fee and delivery included. No automatic renewal.</p>
            </>
          )}
          {enableAdminManualOrders && <div className="mt-4 grid grid-cols-1 gap-3 sm:flex sm:flex-wrap">
            <button type="button" aria-pressed={isOneTimeMode} className="btn btn-outline" onClick={() => {
                if (isOneTimeMode) return;
                setWantsRecurring(false);
                setSelectionMode("custom");
                setComboCart({});
                setCart(buildCartFromCatalog(catalogItems, [])); setAppliedDiscount(null); setDiscountCodeInput("");
              }}>One-time order</button>
            <button
              type="button"
              aria-pressed={isRecurringMode}
              className="btn btn-outline"
              disabled={!lineup.some((item) => item.category === "kanji" && item.status === "active" && !item.inventoryOnly)}
              onClick={() => {
                if (!isRecurringMode) {
                  setWantsRecurring(true); setSelectionMode("custom"); setComboCart({});
                  setCart(buildCartFromCatalog(catalogItems, []));
                  setAppliedDiscount(null); setDiscountCodeInput("");
                }
                window.setTimeout(() => {
                  document.getElementById("subscription-sets")?.scrollIntoView({ behavior: "smooth", block: "start" });
                }, 0);
              }}
            >
              Subscription
            </button>
          </div>}
          {enableAdminManualOrders && isRecurringMode && (
            <p className="mt-4 text-sm text-[#53675d]">Choose at least {recurringMinTotalQuantity} kanji {recurringMinTotalQuantity === 1 ? "bottle" : "bottles"} per week for a trial, 2 weeks, or 4 weeks. Pay once, including the ₹50 processing fee and delivery.</p>
          )}
          {isRecurringMode && (
            <div id="subscription-sets" className="mt-6 scroll-mt-24">
              <h3 className="text-lg font-semibold text-[#2f4a3e]">Ready-to-go sets</h3>
              <p className="mt-1 text-sm text-[#53675d]">Pick a ready-to-go bag below, or build your own mix.</p>
              <button type="button" className="btn btn-sm btn-outline mt-3" onClick={selectCustomOrders}>Build a custom bag</button>
              {eligibleSubscriptionCombos.length > 0 ? (
                <div ref={comboSelectionRef} className="mt-4 grid grid-cols-1 gap-4 scroll-mt-24 md:grid-cols-2 xl:grid-cols-3">
                  {eligibleSubscriptionCombos.map((combo) => {
                    const isSelected = effectiveSelectionMode === "combo" && Number(comboCart[combo.id] || 0) === 1;
                    const setImage = getProductSetImage(combo);
                    const seasonalIneligibility = (combo.items || []).find((item) => {
                      if ((item.skuType || "perennial") !== "seasonal") return false;
                      const cutoffDate = String(item.recurringCutoffDate || "").trim();
                      return !/^\d{4}-\d{2}-\d{2}$/.test(cutoffDate) ||
                        recurringPlannedDeliveryDates.some((deliveryDate) => deliveryDate >= cutoffDate);
                    });
                    const isAvailable = getComboMaxSelectable(combo) >= 1 && !seasonalIneligibility;

                    return (
                      <button
                        key={combo.id}
                        type="button"
                        aria-pressed={isSelected}
                        disabled={billingLocked || !isAvailable}
                        className={`flex h-full flex-col rounded-2xl border p-4 text-left transition ${isSelected ? "border-[#2f5d49] bg-[#eef4ee] shadow-md" : "border-[#d8cdbb] bg-[#fffaf1] hover:border-[#a98f6f]"} disabled:cursor-not-allowed disabled:opacity-60`}
                        onClick={() => selectSubscriptionCombo(combo)}
                      >
                        <span className="relative mb-4 flex aspect-[8/5] w-full items-center justify-center gap-2 overflow-hidden rounded-xl bg-[#f1e8d8] p-3">
                          {setImage ? (
                            <Image src={setImage} alt={combo.name} fill sizes="(min-width: 1280px) 33vw, (min-width: 768px) 50vw, 100vw" className="object-contain" />
                          ) : (combo.items || []).map((item) => (
                            <Image
                              key={`${combo.id}-${item.sku}-subscription-image`}
                              src={item.imageUrl || catalogItems.find((product) => product.sku === item.sku)?.imageUrl || "/images/logo.jpg"}
                              alt={item.productName || item.sku}
                              width={160}
                              height={160}
                              unoptimized
                              className="h-full min-w-0 max-w-full flex-1 object-contain"
                              onError={(event) => { if (!event.currentTarget.src.endsWith("/images/logo.jpg")) event.currentTarget.src = "/images/logo.jpg"; }}
                            />
                          ))}
                        </span>
                        <span className="flex w-full items-start justify-between gap-3 font-semibold text-[#2f4a3e]">
                          <span>{combo.name}</span>
                          {isSelected && <span className="text-sm text-[#2f5d49]">Selected</span>}
                        </span>
                        {combo.description && <span className="mt-2 block text-sm leading-6 text-[#53675d]">{combo.description}</span>}
                        <span className="mt-3 block text-xs leading-5 text-[#5f7068]">
                          {(combo.items || []).map((item) => `${item.productName || item.sku} × ${item.quantity}`).join(" · ")}
                        </span>
                        <span className="mt-auto block pt-4 text-sm font-semibold text-[#2f4a3e]">{currency} {Number(combo.subtotal || 0).toFixed(2)} per week</span>
                        <span className="mt-2 block text-sm font-medium text-[#2f5d49]">
                          {isSelected ? "Selected for your plan" : isAvailable ? "Select this set" : seasonalIneligibility ? "Unavailable for these delivery dates" : "Sold out"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-3 text-sm text-[#53675d]">No ready-to-go sets are available for this plan right now.</p>
              )}
            </div>
          )}
          {isRecurringMode && fieldErrors.selection && <p className={fieldErrorClass}>{fieldErrors.selection}</p>}
        </section>
      )}
      {!isShopFlow && (!isRecurringMode || mode === "edit") && <section
        ref={selectionSectionRef}
        className="min-w-0 rounded-2xl border border-[#d6c6ae] bg-[#fbf7f0]/96 p-4 shadow-xl sm:rounded-[28px] sm:p-6 md:p-8"
      >
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.24em] text-[#6b7d74]">
              Our products
            </div>
            <p className="mt-2 max-w-2xl text-sm leading-7 text-[#53675d]">
              Mix and match from our current selection.
            </p>
          </div>
          <div className="badge border-[#d1c4b0] bg-[#f7f1e6] text-[#2f5d49]">
            {isRecurringMode ? `${recurringMinTotalQuantity}+ bottles per delivery` : "Choose your quantities"}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4">
          <button
            type="button"
            className={`rounded-2xl border p-5 text-left transition ${
              effectiveSelectionMode === "custom"
                ? "border-[#2f5d49] bg-[#eef4ee]"
                : "border-[#d8cdbb] bg-[#fffaf1]"
            }`}
            disabled={billingLocked}
            onClick={selectCustomOrders}
          >
            <div className="text-lg font-semibold text-[#2f4a3e]">Add your drinks</div>
            <p className="mt-2 text-sm leading-7 text-[#53675d]">
              {`Choose 4 of more bottles from our selection below`}
            </p>
          </button>
          <button
            type="button"
            className={`rounded-2xl border p-5 text-left transition ${
              effectiveSelectionMode === "combo"
                ? "border-[#2f5d49] bg-[#eef4ee]"
                : "border-[#d8cdbb] bg-[#fffaf1]"
            }`}
            disabled={billingLocked || comboOptions.length === 0}
            onClick={selectReadyToGoSets}
          >
            <div className="text-lg font-semibold text-[#2f4a3e]">Ready-to-go sets</div>
            <p className="mt-2 text-sm leading-7 text-[#53675d]">
              Easy picks put together by us if you want the quickest way to get started.
            </p>
          </button>
        </div>

        {fieldErrors.selection && (
          <div className={fieldErrorClass}>{fieldErrors.selection}</div>
        )}

        {effectiveSelectionMode === "combo" && comboOptions.length > 0 && (
          <div
            ref={comboSelectionRef}
            className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
          >
            {comboOptions.map((combo) => {
              const comboQty = Math.max(0, Number(comboCart[combo.id] || 0));
              const seasonalIneligibility = (combo.items || []).find((item) => {
                if ((item.skuType || "perennial") !== "seasonal") {
                  return false;
                }

                const cutoffDate = String(item.recurringCutoffDate || "").trim();

                if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoffDate)) {
                  return true;
                }

                return recurringPlannedDeliveryDates.some(
                  (deliveryDate) => deliveryDate >= cutoffDate
                );
              });
              const canUseComboInCurrentMode = !(isRecurringMode && seasonalIneligibility);
              const comboInventoryMaximum = getComboMaxSelectable(combo);
              const hasInventoryForNextCombo = (combo.items || []).every((item) => {
                const selectedQuantity = Number(
                  selectedItems.find((selected) => selected.sku === item.sku)?.quantity || 0
                );
                return (
                  selectedQuantity + Number(item.quantity || 0) <=
                  getSkuMaxSelectable(item.sku)
                );
              });
              const canIncrementCombo =
                !billingLocked &&
                canUseComboInCurrentMode &&
                comboQty < comboInventoryMaximum &&
                hasInventoryForNextCombo;

              return (
                <article
                  key={combo.id}
                  className={`flex h-full flex-col rounded-2xl border p-5 text-left transition ${
                    comboQty > 0
                      ? "border-[#2f5d49] bg-[#eef4ee] shadow-md"
                      : "border-[#d8cdbb] bg-[#fffaf1]"
                  }`}
                >
                  <div className={`relative mb-5 flex aspect-[8/5] items-center justify-center gap-3 overflow-hidden rounded-xl bg-[#f1e8d8] ${getProductSetImage(combo) ? "" : "p-4"}`}>
                    {getProductSetImage(combo) ? (
                      <Image
                        src={getProductSetImage(combo)}
                        alt={`Six bottles of ${combo.items[0].productName || combo.name}`}
                        fill
                        sizes="(min-width: 1280px) 33vw, (min-width: 768px) 50vw, 100vw"
                        className="object-contain"
                      />
                    ) : (combo.items || []).map((item) => (
                      <Image
                        key={`${combo.id}-${item.sku}-image`}
                        src={item.imageUrl || catalogItems.find((product) => product.sku === item.sku)?.imageUrl || "/images/logo.jpg"}
                        alt={item.productName || item.sku}
                        width={192}
                        height={192}
                        unoptimized
                        className="h-full min-w-0 max-w-full flex-1 rounded-lg object-contain"
                        onError={(event) => { if (!event.currentTarget.src.endsWith("/images/logo.jpg")) event.currentTarget.src = "/images/logo.jpg"; }}
                      />
                    ))}
                    {combo.isFeatured && (
                      <span className="badge absolute right-3 top-3 border-[#c3b190] bg-[#fff1ce] text-[#6a5422]">Featured</span>
                    )}
                  </div>
                  <h3 className="h-14 line-clamp-2 text-lg font-semibold leading-7 text-[#2f4a3e]" title={combo.name}>{combo.name}</h3>
                  <p className="mt-2 h-[84px] line-clamp-3 text-sm leading-7 text-[#53675d]" title={combo.description || "A handpicked selection from Good Gut Hut."}>
                    {combo.description || "A handpicked selection from Good Gut Hut."}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2 text-xs text-[#5f7068]">
                    <span className="rounded-full bg-[#f1e8d8] px-3 py-1">{combo.totalQuantity} bottles</span>
                    <span className="rounded-full bg-[#f1e8d8] px-3 py-1">{currency} {Number(combo.subtotal || 0).toFixed(2)}</span>
                  </div>
                  <ul className="mt-4 flex-1 space-y-2 text-sm text-[#456154]">
                    {(combo.items || []).map((item) => (
                      <li key={`${combo.id}-${item.sku}`}>{item.productName} x {item.quantity}</li>
                    ))}
                  </ul>
                  <div className="mt-2 min-h-5">
                  {!canUseComboInCurrentMode && (
                    <div className="mt-2 text-xs text-[#7a5a2e]">
                      {!seasonalIneligibility?.recurringCutoffDate
                        ? "This set includes seasonal items that are not configured for subscription deliveries yet."
                        : `This set includes seasonal items that must be delivered before ${seasonalIneligibility.recurringCutoffDate}.`}
                    </div>
                  )}
                  {canUseComboInCurrentMode && comboInventoryMaximum === 0 && (
                    <div className="mt-2 text-xs font-medium text-error">Sold out</div>
                  )}
                  {canUseComboInCurrentMode &&
                    comboInventoryMaximum > 0 &&
                    comboInventoryMaximum <= 3 && (
                      <div className="mt-2 text-xs font-medium text-[#8a5a20]">Low stock</div>
                    )}
                  </div>
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#e4d8c6] pt-4">
                    <span className="text-xs text-[#5f7068]">
                      {comboQty > 0 ? `${comboQty} set${comboQty === 1 ? "" : "s"} selected` : "Not added yet"}
                    </span>
                    {comboQty > 0 ? (
                      <div className="inline-flex min-w-[128px] items-center justify-between rounded-lg border border-[#cdbb9e] bg-[#fffaf1] px-2 py-1">
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost h-11 min-h-11 min-w-11 px-2 sm:h-7 sm:min-h-0 sm:min-w-0"
                          disabled={billingLocked}
                          onClick={() => updateComboQty(combo.id, comboQty - 1)}
                        >
                          -
                        </button>
                        <span className="min-w-[2ch] text-center text-sm font-semibold text-[#2f4a3e]">
                          {comboQty}
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost h-11 min-h-11 min-w-11 px-2 sm:h-7 sm:min-h-0 sm:min-w-0"
                          disabled={!canIncrementCombo}
                          onClick={() => updateComboQty(combo.id, comboQty + 1)}
                        >
                          +
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline min-w-[128px]"
                        disabled={!canIncrementCombo}
                        onClick={() => updateComboQty(combo.id, 1)}
                      >
                        Add to cart
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {selectionMode === "combo" && comboOptions.length === 0 && (
          <div className="mt-6 rounded-2xl border border-[#d8cdbb] bg-[#fffaf1] p-4 text-sm text-[#53675d]">
            We don’t have any ready-to-go sets live right now, so you can build your own below.
          </div>
        )}
        {effectiveSelectionMode === "combo" && fieldErrors.quantity && (
          <div className={fieldErrorClass}>{fieldErrors.quantity}</div>
        )}
      </section>}

      {effectiveSelectionMode === "custom" && !isShopFlow && (
        <section
          ref={customSelectionRef}
          className="min-w-0 rounded-2xl border border-[#d6c6ae] bg-[#fbf7f0]/96 p-4 shadow-xl sm:rounded-[28px] sm:p-6 md:p-8"
        >
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold uppercase tracking-[0.24em] text-[#6b7d74]">
                Custom Orders
              </div>
              <p className="mt-2 max-w-2xl text-sm leading-7 text-[#53675d]">
                {isRecurringMode ? `Choose at least ${recurringMinTotalQuantity} kanji ${recurringMinTotalQuantity === 1 ? "bottle" : "bottles"} per week.` : "Choose a mix from the menu. One-time orders of 3 bottles or fewer include a small cart fee."}
              </p>
            </div>
            <div className="badge border-[#d1c4b0] bg-[#f7f1e6] text-[#2f5d49]">
              {currency} pricing
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {lineup.map((drink) => {
              const qty = Number(cart[drink.sku] || 0);
              const inventoryMaximum = getSkuMaxSelectable(drink.sku);

              return (
                <article
                  key={drink.sku}
                  className="rounded-2xl border border-[#d8cdbb] bg-[#fffaf1] p-5 shadow-sm"
                >
                  <div className="flex h-full flex-col">
                    <div className="flex-1">
                      <div className="mb-2 flex flex-wrap gap-2">
                        {drink.categoryLabel && (
                          <span className="rounded-full bg-[#f1e8d8] px-3 py-1 text-xs font-semibold text-[#5f7068]">
                            {drink.categoryLabel}
                          </span>
                        )}
                        {drink.packLabel && (
                          <span className="rounded-full bg-[#eef4ee] px-3 py-1 text-xs font-semibold text-[#2f5d49]">
                            {drink.packLabel}
                          </span>
                        )}
                        {drink.inventoryTrackingEnabled && (
                          <span
                            className={`rounded-full px-3 py-1 text-xs font-semibold ${
                              inventoryMaximum === 0
                                ? "bg-error/15 text-error"
                                : inventoryMaximum <= 3
                                  ? "bg-warning/20 text-[#7a5a2e]"
                                  : "bg-success/15 text-success"
                            }`}
                          >
                            {inventoryMaximum === 0
                              ? "Sold out"
                              : inventoryMaximum <= 3
                                ? "Low stock"
                                : "Available"}
                          </span>
                        )}
                      </div>
                      <h3 className="text-lg font-semibold text-[#2f4a3e]">{drink.name}</h3>
                      <p className="mt-2 text-sm leading-7 text-[#53675d]">
                        {drink.note || "Fresh small-batch ferment from the GGH kitchen."}
                      </p>
                      {drink.benefits && (
                        <p className="mt-2 text-xs leading-6 text-[#5f7068]">
                          {drink.benefits}
                        </p>
                      )}
                      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm font-medium text-[#5f7068]">
                        <span>{currency} {drink.unitPrice.toFixed(2)}</span>
                        {Number(drink.leadTimeDays || 0) > 0 && (
                          <span className="rounded-full border border-[#d8cdbb] px-3 py-1 text-xs">
                            {Number(drink.leadTimeDays || 0)} day lead
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-5 flex justify-end">
                      {qty === 0 ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={billingLocked || inventoryMaximum === 0}
                          onClick={() => updateQty(drink.sku, 1)}
                        >
                          Add
                        </button>
                      ) : (
                        <div className="join">
                          <button
                            type="button"
                            className="btn btn-sm join-item"
                            disabled={billingLocked}
                            onClick={() => updateQty(drink.sku, qty - 1)}
                          >
                            -
                          </button>
                          <button type="button" className="btn btn-sm join-item" disabled>
                            {qty}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm join-item"
                            disabled={billingLocked || qty >= inventoryMaximum}
                            onClick={() => updateQty(drink.sku, qty + 1)}
                          >
                            +
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          {fieldErrors.quantity && (
            <div className={fieldErrorClass}>{fieldErrors.quantity}</div>
          )}
        </section>
      )}


      <form
        id="delivery-checkout"
        ref={checkoutDetailsRef}
        aria-labelledby={isShopFlow ? "delivery-checkout-title" : undefined}
        hidden={isShopFlow && !showCheckoutDetails}
        onSubmit={onSubmit}
        noValidate
        className={`min-w-0 rounded-2xl border border-[#d6c6ae] bg-[#fbf7f0]/96 p-4 shadow-xl sm:rounded-[28px] sm:p-6 md:p-8 ${isShopFlow && showCheckoutDetails ? "shop-details-enter" : ""}`}
      >
        {isShopFlow && <div className="mb-6"><p className="shop-eyebrow">THE LAST LITTLE STEP</p><h2 id="delivery-checkout-title" ref={checkoutHeadingRef} tabIndex={-1} className="mt-2 text-2xl font-semibold">Where should we bring the good?</h2><p className="mt-2 text-sm text-[#53675d]">Add your address and contact details.</p></div>}
        <div className="grid min-w-0 grid-cols-1 gap-6">
          <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
            {isRecurringMode && !isShopFlow && (
              <div>
                <div className="label">
                  <span className="label-text text-[#365244]">How Often</span>
                </div>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    className="cursor-not-allowed rounded-full border border-[#2f5d49] bg-[#355a45]/85 px-4 py-2 text-sm font-medium text-[#f7f1e6] opacity-70 shadow-md"
                  >
                    {SUBSCRIPTION_CADENCES.find((item) => item.value === LOCKED_SUBSCRIPTION_CADENCE)
                      ?.label || "Weekly"}
                  </button>
                </div>
                <div className="mt-2 text-xs text-[#6b7d74]">
                  Your selected bottles are delivered each week.
                </div>
              </div>
            )}
            {isRecurringMode && !isShopFlow && (
              <div ref={durationRef}>
                <div className="label">
                  <span className="label-text text-[#365244]">How Long</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:flex sm:flex-wrap">
                  {durationOptions.map((option) => {
                    const isActive = Number(durationWeeks) === option;

                    return (
                      <button
                        key={`${cadence}-${option}`}
                        type="button"
                        disabled={billingLocked}
                        aria-pressed={isActive}
                        className={`rounded-full border px-4 py-2 text-sm font-medium transition ${
                          isActive
                            ? "border-[#2f5d49] bg-[#355a45] text-[#f7f1e6] shadow-md"
                            : "border-[#d1c4b0] bg-[#fffaf1] text-[#365244] hover:border-[#a98f6f]"
                        }`}
                        onClick={() => {
                          setDurationWeeks(option);
                          const selectedCombo = effectiveSelectionMode === "combo" ? selectedComboBreakdown[0] : null;
                          if (
                            mode === "create" &&
                            selectedCombo &&
                            !getEligiblePrepaidSubscriptionCombos([selectedCombo], catalogItems, recurringMinTotalQuantity).length
                          ) {
                            setComboCart({});
                            setSelectionMode("combo");
                            setCart(buildCartFromCatalog(catalogItems, []));
                            setFieldErrors((current) => ({
                              ...current,
                              selection: "That set is not available for this duration. Choose another ready-to-go set.",
                            }));
                          } else {
                            clearFieldErrors("duration", "selection");
                          }
                        }}
                      >
                        {formatSubscriptionDuration(option)}
                        {mode === "create" && <span className="mt-1 block text-xs">{option * totalQuantity} bottles · {currency} {calculatePrepaidSubscriptionPrice({ weeklySubtotal, durationWeeks: option }).total.toFixed(2)}</span>}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 text-xs text-[#6b7d74]">
                  Pay the full amount upfront. We will email you near the end to invite you to renew.
                </div>
                {fieldErrors.duration && (
                  <div className={fieldErrorClass}>{fieldErrors.duration}</div>
                )}
                {isRecurringMode && fieldErrors.selection && (
                  <div className={fieldErrorClass}>{fieldErrors.selection}</div>
                )}
              </div>
            )}
            {canChooseDeliveryDate && <div
              ref={deliveryDateRef}
              className="md:col-span-2 rounded-2xl border border-[#ddcfb6] bg-[#fffdf8] p-4 text-sm text-[#365244]"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                  <div className="font-medium text-[#2f4a3e]">
                    {selectedStartDateOption
                      ? isOneTimeMode
                        ? `Your delivery date is ${selectedStartDateOption.label}.`
                        : `Your first delivery is set for ${selectedStartDateOption.label}.`
                      : "We don't have a delivery date available in the next 30 days yet."}
                  </div>
                  {isRecurringMode &&
                    nextDeliveryDate &&
                    nextDeliveryDate !== effectiveStartDate && (
                    <div className="mt-2 text-xs text-[#6b7d74]">
                      After that, your next delivery will be {formatSubscriptionDate(nextDeliveryDate)}.
                    </div>
                  )}
                </div>
                {!billingLocked && effectiveStartDateOptions.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm w-full text-[#2f5d49] sm:w-auto"
                    onClick={() => setShowStartDateOptions((current) => !current)}
                  >
                    {showStartDateOptions ? "Keep this date" : "Change delivery date"}
                  </button>
                )}
              </div>

              {showStartDateOptions && !billingLocked && effectiveStartDateOptions.length > 0 && (
                <label className="form-control mt-4 max-w-md">
                  <div className="label">
                    <span className="label-text text-[#365244]">{isOneTimeMode ? "Choose your delivery date" : "Choose your first delivery"}</span>
                  </div>
                  <select
                    className="select select-bordered bg-[#fffdf8]"
                    value={effectiveStartDate}
                    onChange={(event) => {
                      setStartDate(event.target.value);
                      clearFieldErrors("deliveryDate");
                    }}
                  >
                    {effectiveStartDateOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {fieldErrors.deliveryDate && (
                <div className={fieldErrorClass}>{fieldErrors.deliveryDate}</div>
              )}
            </div>}
            <label className="form-control">
              <div className="label">
                <span className="label-text text-[#365244]">Name *</span>
              </div>
              <input
                ref={nameInputRef}
                autoComplete="name"
                className={`input input-bordered bg-[#fffdf8] ${fieldErrors.name ? inputErrorClass : ""}`}
                value={customer.name}
                onChange={(event) => {
                  setCustomer((prev) => ({ ...prev, name: event.target.value }));
                  clearFieldErrors("name");
                }}
                required
                disabled={billingLocked}
              />
              {fieldErrors.name && (
                <div className={fieldErrorClass}>{fieldErrors.name}</div>
              )}
            </label>
            <label className="form-control">
              <div className="label">
                <span className="label-text text-[#365244]">
                  Email *
                </span>
              </div>
              <input
                ref={emailInputRef}
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                className={`input input-bordered bg-[#fffdf8] ${fieldErrors.email ? inputErrorClass : ""}`}
                value={customer.email}
                onChange={(event) => {
                  setCustomer((prev) => ({ ...prev, email: event.target.value }));
                  clearFieldErrors("email");
                }}
                required
                disabled={billingLocked}
              />
              {fieldErrors.email && (
                <div className={fieldErrorClass}>{fieldErrors.email}</div>
              )}
            </label>
            <label className="form-control">
              <div className="label">
                <span className="label-text text-[#365244]">Phone number *</span>
              </div>
              <input
                ref={phoneInputRef}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                className={`input input-bordered bg-[#fffdf8] ${fieldErrors.phone ? inputErrorClass : ""}`}
                value={customer.phone}
                onChange={(event) => {
                  setCustomer((prev) => ({ ...prev, phone: event.target.value }));
                  clearFieldErrors("phone");
                }}
                required
                disabled={billingLocked}
              />
              {fieldErrors.phone && (
                <div className={fieldErrorClass}>{fieldErrors.phone}</div>
              )}
            </label>
            <label className="form-control">
              <div className="label">
                <span className="label-text text-[#365244]">Apartment / Door No.</span>
              </div>
              <input
                className="input input-bordered bg-[#fffdf8]"
                autoComplete="address-line2"
                value={customer.addressLine2}
                onChange={(event) =>
                  setCustomer((prev) => ({ ...prev, addressLine2: event.target.value }))
                }
                placeholder="F202, A-304, Villa 4"
                disabled={billingLocked}
              />
            </label>
            <div className="form-control md:col-span-2">
              <div className="label">
                <span className="label-text text-[#365244]">
                  Address *{" "}
                  <span className="text-xs italic text-[#6b7d74]">
                    (select from the dropdown)
                  </span>
                </span>
              </div>
              <input
                ref={addressInputRef}
                className={`input input-bordered bg-[#fffdf8] ${
                  fieldErrors.address || fieldErrors.addressSelection || fieldErrors.delivery
                    ? inputErrorClass
                    : ""
                }`}
                value={customer.address}
                onChange={(event) => {
                  handleAddressInputChange(event.target.value);
                  clearFieldErrors("address", "addressSelection", "delivery");
                }}
                placeholder="Start typing your address and choose the best match"
                autoComplete="off"
                required
                disabled={billingLocked}
              />
              {addressSuggestions.length > 0 && !billingLocked && (
                <div className="mt-2 rounded-2xl border border-base-300 bg-base-100 shadow-lg">
                  <ul className="max-h-72 overflow-y-auto py-2">
                    {addressSuggestions.map((suggestion) => (
                      <li key={suggestion.placeId}>
                        <button
                          type="button"
                          className="w-full px-4 py-3 text-left hover:bg-base-200"
                          onClick={() => handleSuggestionSelect(suggestion)}
                        >
                          <div className="font-medium">{suggestion.primaryText}</div>
                          {suggestion.secondaryText && (
                            <div className="text-sm opacity-70">{suggestion.secondaryText}</div>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {isLoadingSuggestions && customer.address.trim().length >= 3 && (
                <div className="mt-2 text-xs opacity-70">Looking up addresses...</div>
              )}
              {addressLookupError && (
                <div className="mt-2 text-sm text-error">{addressLookupError}</div>
              )}
              {fieldErrors.address && (
                <div className={fieldErrorClass}>{fieldErrors.address}</div>
              )}
              {fieldErrors.addressSelection && (
                <div className={fieldErrorClass}>{fieldErrors.addressSelection}</div>
              )}
              {fieldErrors.delivery && (
                <div className={fieldErrorClass}>{fieldErrors.delivery}</div>
              )}
            </div>
            {hasVerifiedAddress && fullAddress && (
              <div className="md:col-span-2 rounded-2xl border border-base-300 bg-base-200 p-4 text-sm">
                <div className="font-medium">Delivery address confirmed</div>
                <div className="mt-1 opacity-80">
                  {deliveryQuote?.normalizedAddress || fullAddress}
                </div>
                <div className="mt-3 overflow-hidden rounded-xl border border-base-300 bg-base-100">
                  <iframe
                    title="Matched delivery location"
                    className="h-56 w-full"
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                    src={`https://www.google.com/maps?q=${encodeURIComponent(
                      deliveryQuote?.normalizedAddress || fullAddress
                    )}&z=15&output=embed`}
                  />
                </div>
              </div>
            )}
          </div>

          <div
            ref={orderSummaryRef}
            className="min-w-0 rounded-2xl border border-[#ddcfb6] bg-[#fffdf8] p-3 sm:p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-sm font-semibold uppercase tracking-[0.2em] text-[#5f7068]">
                  {isOneTimeMode ? "Your Order" : "Your Plan"}
                </div>
                <p className="mt-2 text-sm leading-7 text-[#53675d]">
                  {effectiveSelectionMode === "combo"
                    ? selectedComboBreakdown.length > 0
                      ? `You have selected ${selectedComboBreakdown.length} ready-to-go set${selectedComboBreakdown.length === 1 ? "" : "s"}.`
                      : "Choose one or more ready-to-go sets to continue."
                    : isRecurringMode ? "These items are included in each weekly delivery." : "These items are included in this delivery."}
                </p>
              </div>
              <div className="badge border-[#d1c4b0] bg-[#f7f1e6] text-[#2f5d49]">
                {totalQuantity} bottle{totalQuantity === 1 ? "" : "s"}{isRecurringMode ? " per week" : " selected"}
              </div>
            </div>

            {selectedItems.length === 0 ? (
              <p className="mt-4 text-sm opacity-70">
                {isRecurringMode ? "Add kanji to continue." : "Add an item to continue."}
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                <OrderSummaryItems
                  label="Item"
                  currency={currency}
                  items={selectedItems.map((item) => ({
                    id: item.sku,
                    name: item.productName,
                    quantity: item.quantity,
                    total: Number(item.quantity || 0) * Number(item.unitPrice || 0),
                  }))}
                />
              </div>
            )}

            <div className="checkout-totals mt-4 grid grid-cols-1 gap-2 text-sm text-[#365244]">
              {isRecurringMode && (
                <div className="flex justify-between">
                  <span>How often</span>
                  <span>{SUBSCRIPTION_CADENCES.find((item) => item.value === cadence)?.label || cadence}</span>
                </div>
              )}
              {isRecurringMode && (
                <div className="flex justify-between">
                  <span>How long</span>
                  <span>{formatSubscriptionDuration(durationWeeks)}</span>
                </div>
              )}
              {isShopFlow && (
                <div ref={deliveryDateRef} className="flex flex-wrap justify-between gap-2">
                  <span>{isOneTimeMode ? "Delivery estimate" : "First delivery estimate"}</span>
                  <strong>{effectiveStartDate ? ONE_TIME_DELIVERY_ESTIMATE : "No delivery runs available"}</strong>
                  {fieldErrors.deliveryDate && <p className={`basis-full ${fieldErrorClass}`}>{fieldErrors.deliveryDate}</p>}
                </div>
              )}
              {mode === "edit" && initialValues?.nextDeliveryDate && (
                <div className="flex justify-between gap-4">
                  <span>Next scheduled delivery</span>
                  <span className="text-right">{formatSubscriptionDate(initialValues.nextDeliveryDate)}</span>
                </div>
              )}
              {canChooseDeliveryDate && effectiveStartDate && (
                <div className="flex justify-between gap-4">
                  <span>{isOneTimeMode ? "Delivery date" : "First delivery"}</span>
                  <span className="text-right">{formatSubscriptionDate(effectiveStartDate)}</span>
                </div>
              )}
              {canChooseDeliveryDate && isRecurringMode && nextDeliveryDate && nextDeliveryDate !== effectiveStartDate && (
                <div className="flex justify-between gap-4">
                  <span>Next delivery after that</span>
                  <span className="text-right">{formatSubscriptionDate(nextDeliveryDate)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>{isRecurringMode ? `Bottles (${totalQuantity * durationWeeks} total)` : "Subtotal"}</span>
                <span>{currency} {subtotal.toFixed(2)}</span>
              </div>
              {(mode === "create" || isOneTimeMode) && (
                <details className="border-y border-[#ddcfb6] py-2 text-sm">
                  <summary className="cursor-pointer text-[#365244]">{appliedDiscount?.code ? `Discount code: ${appliedDiscount.code}` : "Have a discount code?"}</summary>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <label className="form-control min-w-0 flex-1">
                      <span className="sr-only">Discount code</span>
                      <input
                        className="input input-sm input-bordered w-full bg-[#fffdf8]"
                        value={discountCodeInput}
                        onChange={(event) => {
                          const nextValue = event.target.value;
                          setDiscountCodeInput(nextValue);
                          if (normalizeDiscountCode(nextValue) !== appliedDiscount?.code) {
                            setAppliedDiscount(null);
                          }
                          setDiscountError("");
                        }}
                        placeholder="Discount code"
                        disabled={billingLocked}
                      />
                    </label>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      disabled={
                        billingLocked ||
                        isApplyingDiscount ||
                        selectedItems.length === 0 ||
                        !discountCodeInput.trim()
                      }
                      onClick={() => applyDiscountCode()}
                    >
                      {isApplyingDiscount ? "Applying..." : "Apply code"}
                    </button>
                  </div>
                  {appliedDiscount?.code && (
                    <div className="mt-3 text-sm text-success">
                      {appliedDiscount.code} applied for {Number(appliedDiscount.amount || 0)}% off the subtotal.
                    </div>
                  )}
                  {discountError && <div className="mt-2 text-sm text-error">{discountError}</div>}
                </details>
              )}
              {discountAmount > 0 && (
                <div className="flex justify-between text-success">
                  <span>Discount</span>
                  <span>-{currency} {discountAmount.toFixed(2)}</span>
                </div>
              )}
              {discountAmount > 0 && (
                <div className="flex justify-between">
                  <span>Subtotal after discount</span>
                  <span>{currency} {discountedSubtotal.toFixed(2)}</span>
                </div>
              )}
              {isPrepaidMode && <div className="flex justify-between"><span>Processing fee (once)</span><span>{currency} {processingFee.toFixed(2)}</span></div>}
              {isOneTimeMode && smallCartFee > 0 && (
                <div className="flex justify-between">
                  <span>
                    Small cart fee
                    {bottlesToWaiveSmallCartFee > 0 && (
                      <span className="block text-xs text-[#6b7d74]">
                        Add {bottlesToWaiveSmallCartFee} more bottle{bottlesToWaiveSmallCartFee === 1 ? "" : "s"} to waive this fee.
                      </span>
                    )}
                  </span>
                  <span>{currency} {smallCartFee.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>Delivery</span>
                <span>
                  {isRecurringMode
                    ? "Free"
                    : isQuotingDelivery
                    ? "Calculating..."
                    : hasDeliveryQuote
                    ? `${currency} ${Number(deliveryQuote.deliveryFee || 0).toFixed(2)}`
                    : deliveryConfigured && customer.address.trim()
                    ? "Select address"
                    : deliveryConfigured
                    ? "Enter address"
                    : `${currency} 0.00`}
                </span>
              </div>
              {!isRecurringMode && deliveryQuote?.appliedPerks?.length > 0 && (
                <div className="rounded-xl border border-[#cfe2d0] bg-[#eef7ef] p-3 text-sm text-[#264f35]">
                  {deliveryQuote.appliedPerks[0].customerMessage}
                  {Number(deliveryQuote.deliveryFeeBeforePerks || 0) > 0 && (
                    <span>
                      {" "}You saved {currency} {Number(deliveryQuote.deliveryFeeBeforePerks || 0).toFixed(2)}.
                    </span>
                  )}
                </div>
              )}
              {isRecurringMode && (
                <div className="text-xs text-[#5f7068]">
                  Subscriptions include delivery.
                </div>
              )}
              {!isRecurringMode && deliveryQuote?.isFreeDelivery && (
                <div className="text-xs text-[#5f7068]">
                  Delivery is free for this subtotal.
                </div>
              )}
              {!isRecurringMode &&
                !deliveryQuote?.isFreeDelivery &&
                Number.isFinite(Number(freeDeliveryThreshold)) &&
                Number(freeDeliveryThreshold) > 0 && (
                <div className="text-xs text-[#5f7068]">
                  Delivery is free for orders above {currency}{" "}
                  {Number(freeDeliveryThreshold).toFixed(2)}.
                </div>
              )}
              {deliveryQuote?.distanceKm > 0 && (
                <div className="flex justify-between">
                  <span>Distance</span>
                  <span>{Number(deliveryQuote.distanceKm).toFixed(1)} km</span>
                </div>
              )}
              {deliveryError && <div className="text-error">{deliveryError}</div>}
              {!deliveryError && needsAddressSelection && (
                <div className="text-[#6b7d74]">Please choose one of the suggested addresses to continue.</div>
              )}
              <div className="flex justify-between text-base font-semibold">
                <span>{mode === "edit" ? "Total per delivery" : "Total due now"}</span>
                <span>{discountAmount > 0 && <del className="mr-2 text-sm font-normal opacity-60">{currency} {(total + discountAmount).toFixed(2)}</del>}{currency} {total.toFixed(2)}</span>
              </div>
              <div className="text-xs text-[#6b7d74]">
                {isOneTimeMode
                  ? "This is a one-time payment. No UPI AutoPay mandate is required."
                  : "Pay once for the whole subscription. No automatic renewal or further charges."}
              </div>
            </div>
          </div>

          {successMessage && (
            <div className="alert border-[#cfe2d0] bg-[#eef7ef] text-[#264f35]">
              <span>{successMessage}</span>
            </div>
          )}

          {error && (
            <div className="alert alert-error">
              <span>{error}</span>
            </div>
          )}

          {billingLocked && (
            <div className="rounded-2xl border border-[#ddcfb6] bg-[#f7f1e6] px-4 py-4 text-sm text-[#52655b]">
              This plan already has an active recurring payment attached. If you need help making billing changes, email us and we’ll sort it out.
            </div>
          )}

          {isCancelled && (
            <div className="rounded-2xl border border-[#ddcfb6] bg-[#f7f1e6] px-4 py-4 text-sm text-[#52655b]">
              This plan has been cancelled.
            </div>
          )}

          {didEmailChange && customer.email.trim() && (
            <div className="rounded-2xl border border-[#ddcfb6] bg-[#f7f1e6] px-4 py-4 text-sm text-[#52655b]">
              We have sent a fresh update link to your new email address.
            </div>
          )}

          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="text-sm text-[#5f7068]">
              {canUseAdminPaymentOptions
                ? "Create the order and show the customer a QR code to pay."
                : isOneTimeMode
                ? "Quick checkout. Complete your order and we will send the confirmation by email."
                : "Pay upfront for your weekly deliveries. We will email you near the end to invite you to renew."}
            </div>
            <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap">
              {mode === "edit" && !isCancelled && (
                <button
                  type="button"
                  className="btn btn-outline text-error"
                  disabled={isCancelling || isSubmitting}
                  onClick={cancelSubscription}
                >
                  {isCancelling ? "Cancelling..." : "Cancel plan"}
                </button>
              )}
              {canUseAdminPaymentOptions && (
                <div className="flex min-w-0 flex-col gap-3">
                  {enableAdminManualOrders && <button type="submit" value="qr" disabled={!canAttemptSubmit} className="btn btn-primary w-full sm:w-auto">
                    {isSubmitting && activeSubmitAction === "qr" ? "Creating payment QR…" : "Show payment QR code"}
                  </button>}
                  <details className="rounded-2xl border border-[#ddcfb6] bg-[#fffaf1] p-3">
                    <summary className="cursor-pointer text-sm font-medium">{enableAdminManualOrders ? "Other payment options" : "Admin: add order without payment"}</summary>
                    <div className="mt-3 flex flex-col gap-3">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className={`btn btn-sm ${
                            adminManualPaymentAction === "mark_paid" ? "btn-primary" : "btn-outline"
                          }`}
                          onClick={() => setAdminManualPaymentAction("mark_paid")}
                        >
                          Mark paid
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${
                            adminManualPaymentAction === "collect_later" ? "btn-primary" : "btn-outline"
                          }`}
                          onClick={() => setAdminManualPaymentAction("collect_later")}
                        >
                          Collect later
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${
                            adminManualPaymentAction === "never_collect" ? "btn-primary" : "btn-outline"
                          }`}
                          onClick={() => setAdminManualPaymentAction("never_collect")}
                        >
                          Never collect
                        </button>
                      </div>
                      <button
                        type="submit"
                        value="manual_without_payment"
                        disabled={!canAttemptSubmit}
                        className="btn btn-outline w-full sm:min-w-[220px] sm:w-auto"
                        onClick={() => setActiveSubmitAction("manual_without_payment")}
                      >
                        {isSubmitting && activeSubmitAction === "manual_without_payment"
                          ? "Adding order..."
                          : adminManualPaymentAction === "collect_later"
                            ? "Create order, collect later"
                            : adminManualPaymentAction === "never_collect"
                              ? "Create sample/promo order"
                            : "Create paid admin order"}
                      </button>
                    </div>
                  </details>
                </div>
              )}
              {!canUseAdminPaymentOptions && (
                <button
                  type="submit"
                  value="checkout"
                  disabled={!canAttemptSubmit}
                  className="btn btn-primary w-full sm:min-w-[220px] sm:w-auto"
                  onClick={() => setActiveSubmitAction("checkout")}
                >
                  {isSubmitting
                    ? activeSubmitAction === "manual_without_payment"
                      ? "Adding order..."
                      : mode === "edit"
                      ? "Saving..."
                      : "Taking you to payment..."
                    : isCancelled
                      ? "Plan cancelled"
                    : mode === "edit"
                      ? "Save updates"
                      : isOneTimeMode
                        ? "Continue to payment"
                        : "Pay upfront"}
                </button>
              )}
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}

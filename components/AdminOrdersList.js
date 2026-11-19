"use client";

import { useMemo, useState } from "react";
import {
  normalizeAdminOrderFromLegacyPreorder,
  normalizeAdminOrderFromOrderPlan,
} from "@/libs/admin-orders";
import SubscriptionForm from "@/components/SubscriptionForm";
import AdminOrderQrPayment from "@/components/AdminOrderQrPayment";
import OrderProductionDateField from "@/components/OrderProductionDateField";
import { isRecurringOrderPlanPaymentConfirmed } from "@/libs/order-plans";
import { getRazorpayArtifactRows } from "@/libs/razorpay-dashboard-links";
import { formatSubscriptionCadence, formatSubscriptionDuration } from "@/libs/subscriptions";
import { formatSubscriptionDate } from "@/libs/subscription-schedule";
import {
  getMadeToOrderItems,
  hasMadeToOrderDemand,
} from "@/libs/order-production";
import { formatInventoryBatchCode } from "@/libs/inventory-batch-codes";
import { getSkuMaximumOrderQuantity } from "@/libs/order-quantity";
import { formatShipmentArrival } from "@/libs/shipment-eta";

const formatCurrency = (currency, amount) => {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: currency || "INR",
    maximumFractionDigits: 2,
  }).format(Number(amount || 0));
};

const formatDateTime = (value) => {
  if (!value) {
    return "-";
  }

  return new Date(value).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
};

const formatDateOnly = (value) => {
  if (!value) {
    return "-";
  }

  return new Date(value).toLocaleDateString("en-IN", {
    dateStyle: "medium",
  });
};

const escapeCsvValue = (value = "") => {
  const normalized = String(value ?? "").replace(/\r?\n|\r/g, " ").trim();

  if (normalized.includes(",") || normalized.includes('"')) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }

  return normalized;
};

const getOrderSummaryDeliveryDate = (order = {}) => {
  if (order.sourceType === "legacy_preorder") {
    return order.firstDeliveryDate || order.nextDeliveryDate || null;
  }

  if (order.mode === "recurring" && order.paymentType !== "one_time") {
    return order.nextDeliveryDate || order.firstDeliveryDate || order.startDate || null;
  }

  return order.firstDeliveryDate || order.nextDeliveryDate || order.startDate || null;
};

const toDateTimeLocal = (value) => {
  const date = value ? new Date(value) : new Date();
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};

const normalizeWhatsAppPhone = (value = "") => {
  const digits = String(value).replace(/\D/g, "");

  if (!digits) {
    return "";
  }

  if (digits.startsWith("00")) {
    return digits.slice(2);
  }

  if (digits.length === 10) {
    return `91${digits}`;
  }

  if (digits.length === 11 && digits.startsWith("0")) {
    return `91${digits.slice(1)}`;
  }

  return digits;
};

const buildWhatsAppUrl = (phone, message) => {
  const normalizedPhone = normalizeWhatsAppPhone(phone);

  if (!normalizedPhone || !message) {
    return "";
  }

  return `https://web.whatsapp.com/send?phone=${normalizedPhone}&text=${encodeURIComponent(message)}`;
};

const buildFeedbackWhatsAppMessage = () => {
  let reviewUrl = "";
  try {
    const url = new URL(process.env.NEXT_PUBLIC_GOOGLE_REVIEW_URL || "");
    const isGoogleReview = (
      (url.hostname === "g.page" && url.pathname.endsWith("/review")) ||
      (url.hostname === "search.google.com" && url.pathname === "/local/writereview") ||
      (["maps.google.com", "maps.app.goo.gl"].includes(url.hostname)) ||
      (url.hostname === "www.google.com" && url.pathname.startsWith("/maps"))
    );
    if (url.protocol === "https:" && isGoogleReview) reviewUrl = url.href;
  } catch {
    // Feedback can still be requested through WhatsApp without a review URL.
  }
  return [
    "Hi! We hope you’re enjoying your Good Gut goodies. We’d love to hear what you think. Reply here to share your feedback.",
    reviewUrl ? `If you’d like to leave a Google review, here’s the link: ${reviewUrl}` : "",
    "Thank you for choosing Good Gut!",
  ].filter(Boolean).join("\n\n");
};

const isMobileDevice = () => {
  if (typeof navigator === "undefined") {
    return false;
  }

  return /Android|iPhone|iPad|iPod|IEMobile|Opera Mini/i.test(navigator.userAgent || "");
};

const openWhatsAppThread = (phone, message, targetWindow = null) => {
  const normalizedPhone = normalizeWhatsAppPhone(phone);

  if (!normalizedPhone || !message) {
    targetWindow?.close?.();
    return false;
  }

  const whatsappUrl = isMobileDevice()
    ? `whatsapp://send?phone=${normalizedPhone}&text=${encodeURIComponent(message)}`
    : buildWhatsAppUrl(normalizedPhone, message);

  if (targetWindow) {
    targetWindow.location.href = whatsappUrl;
    return true;
  }

  window.open(whatsappUrl, "_blank", "noopener,noreferrer");
  return true;
};

const copyToClipboard = async (value) => {
  if (!value) {
    return false;
  }

  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return true;
  }

  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "absolute";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  document.body.removeChild(textarea);
  return copied;
};

const normalizeAdminOrder = (order = {}) => {
  if (order.sourceType === "legacy_preorder") {
    return normalizeAdminOrderFromLegacyPreorder(order);
  }

  return normalizeAdminOrderFromOrderPlan(order);
};

const getModeLabel = (order = {}) =>
  order.sourceType === "legacy_preorder"
    ? "One-time"
    : order.mode === "recurring"
      ? "Subscription"
      : "One-time";

const getModeBadgeClassName = (order = {}) => {
  if (order.sourceType === "legacy_preorder" || order.mode !== "recurring") {
    return "badge border-emerald-700 bg-emerald-50 px-3 py-3 text-[0.8rem] font-semibold text-emerald-900";
  }

  return "badge border-sky-700 bg-sky-50 px-3 py-3 text-[0.8rem] font-semibold text-sky-900";
};

const getTrackingInputId = (order = {}) => `tracking-link-${order.sourceType}-${order.id}`;
const getDeliveredAtInputId = (order = {}) => `delivered-at-${order.sourceType}-${order.id}`;
const getSkipShippedEmailInputId = (order = {}) =>
  `skip-shipped-email-${order.sourceType}-${order.id}`;
const getSkipDeliveredEmailInputId = (order = {}) =>
  `skip-delivered-email-${order.sourceType}-${order.id}`;
const GOOD_GUT_HUT_BASE_URL = "https://goodguthut.com";

const buildPaymentRedirectUrl = (order = {}) => {
  if (!order.id) {
    return "";
  }

  const kind = order.sourceType === "legacy_preorder" ? "preorder" : "order";

  return `${GOOD_GUT_HUT_BASE_URL}/pay/${kind}/${encodeURIComponent(order.id)}`;
};

const buildOrderDetailsText = (order = {}) => {
  const items = Array.isArray(order.items) ? order.items : [];
  const itemSummary = items
    .filter((item) => item?.productName || item?.sku)
    .map((item) => {
      const name = item.productName || item.sku;
      const quantity = Number(item.quantity || 0);

      return quantity > 0 ? `${quantity} x ${name}` : name;
    })
    .join(", ");

  if (itemSummary) {
    return itemSummary;
  }

  return order.selectionSummary || order.orderNumber || "your order";
};

const buildProductionWhatsAppMessage = (order = {}) => {
  const customerName = String(order.customerName || "").trim() || "there";
  const orderDetails = buildOrderDetailsText(order);
  const deliveryDate = formatDateOnly(getOrderSummaryDeliveryDate(order));
  const sproutEmoji = "🌱";
  const sparkleEmoji = "✨";
  const scooterEmoji = "🛵";

  return `Hi ${customerName}! ${sproutEmoji}

Tiny update from the Good Gut Hut kitchen: production has officially started for your gut-happy lineup:

${orderDetails}

${sparkleEmoji} We are brewing, bottling, and getting everything ready for delivery on ${deliveryDate}. ${scooterEmoji}`;
};

const isPaymentOrMandateSetupPending = (order = {}) => {
  const paymentStatus = String(order.payment?.status || "").trim();
  const paymentProvider = String(order.payment?.provider || "").trim();

  if (order.sourceType === "order_plan" && order.mode === "recurring") {
    return paymentStatus === "created";
  }

  if (paymentProvider === "manual") {
    return false;
  }

  return ["pending", "order_created", "created"].includes(paymentStatus);
};

const buildPaymentNudgeWhatsAppMessage = (order = {}) => {
  const customerName = String(order.customerName || "").trim() || "there";
  const orderDetails = buildOrderDetailsText(order);
  const paymentRedirectUrl = buildPaymentRedirectUrl(order);
  const isRecurring = order.mode === "recurring" && order.paymentType !== "one_time";
  const actionText = isRecurring
    ? "Your plan is almost in production. Complete your payment setup here to confirm it:"
    : "Your order is almost in production. Complete your payment here to confirm it:";
  const linkText = paymentRedirectUrl ? `\n${paymentRedirectUrl}` : "";

  return `Hi ${customerName}! 🌿

Quick reminder about your Good Gut Hut order ✨

${actionText}
${linkText}

Your gut-happy lineup: ${orderDetails}
Total: ${formatCurrency(order.currency, order.total)}

Ping us here if you need help - we have got you. 🫶`;
};

const buildFallbackShippedWhatsAppMessage = (order = {}) => {
  const isPickup = order.fulfillmentMethod === "pickup";
  const orderDetails = buildOrderDetailsText(order);

  if (isPickup) {
    return `Your Good Gut Hut order is ready for pickup. Items: ${orderDetails}`;
  }

  const trackingText = order.trackingLink
    ? ` Track your order here: ${order.trackingLink}`
    : order.estimatedArrivalAt
      ? ` Estimated arrival: around ${formatShipmentArrival(order.estimatedArrivalAt)} IST.`
      : "";

  return `Your Good Gut Hut order has been shipped. Items: ${orderDetails}.${trackingText}`;
};

const renderRazorpayArtifacts = (payment = {}) => {
  const rows = getRazorpayArtifactRows(payment);

  if (rows.length === 0) {
    return null;
  }

  return (
    <div className="rounded-xl bg-base-200 p-4 text-sm">
      <div className="text-xs uppercase tracking-[0.16em] opacity-60">Razorpay</div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {rows.map((row) => (
          <div key={`${row.label}-${row.value}`} className="min-w-0">
            <div className="text-xs opacity-60">{row.label}</div>
            {row.url ? (
              <a
                className="link link-primary mt-1 block break-all font-mono text-xs"
                href={row.url}
                target="_blank"
                rel="noreferrer"
              >
                {row.value}
              </a>
            ) : (
              <div className="mt-1 break-all font-mono text-xs">{row.value}</div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

export default function AdminOrdersList({ initialOrders = [], orderEntryConfig = null }) {
  const [orders, setOrders] = useState(() => initialOrders || []);
  const [savingId, setSavingId] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [showFulfilledOrders, setShowFulfilledOrders] = useState(false);
  const [expandedOrders, setExpandedOrders] = useState({});
  const [inventoryDrafts, setInventoryDrafts] = useState({});
  const [qrOrder, setQrOrder] = useState(null);

  const activeOrders = useMemo(
    () => orders.filter((order) => order.status !== "fulfilled"),
    [orders]
  );
  const fulfilledOrders = useMemo(
    () => orders.filter((order) => order.status === "fulfilled"),
    [orders]
  );
  const summary = useMemo(
    () => ({
      total: activeOrders.length,
      oneTime: activeOrders.filter(
        (order) =>
          order.sourceType === "legacy_preorder" || order.mode !== "recurring"
      ).length,
      recurring: activeOrders.filter(
        (order) =>
          order.sourceType === "order_plan" && order.mode === "recurring"
      ).length,
    }),
    [activeOrders]
  );

  const updateOrderInState = (sourceType, nextRecord) => {
    const normalized = normalizeAdminOrder({
      ...nextRecord,
      sourceType,
    });

    setOrders((current) =>
      current.map((entry) =>
        entry.id === normalized.id && entry.sourceType === sourceType
          ? normalized
          : entry
      )
    );
  };

  const addOrderToState = (nextRecord) => {
    if (!nextRecord?.id) {
      return;
    }

    const normalized = normalizeAdminOrderFromOrderPlan({
      ...nextRecord,
      sourceType: "order_plan",
    });

    setOrders((current) =>
      [normalized, ...current.filter((entry) => entry.id !== normalized.id)].sort(
        (left, right) =>
          new Date(right.createdAt || 0).getTime() -
          new Date(left.createdAt || 0).getTime()
      )
    );
  };

  const getInventoryDraft = (order) => {
    const key = `${order.sourceType}:${order.id}`;
    return (
      inventoryDrafts[key] ||
      Object.fromEntries((order.items || []).map((item) => [item.sku, Number(item.quantity || 0)]))
    );
  };

  const setInventoryDraftQuantity = (order, sku, quantity) => {
    const key = `${order.sourceType}:${order.id}`;
    const item = orderEntryConfig?.catalogItems?.find((entry) => entry.sku === sku);
    const maxQuantity = getSkuMaximumOrderQuantity(item);
    setInventoryDrafts((current) => ({
      ...current,
      [key]: {
        ...(current[key] || getInventoryDraft(order)),
        [sku]: Math.max(0, Math.min(maxQuantity, Math.floor(Number(quantity) || 0))),
      },
    }));
  };

  const runInventoryAction = async (order, action, payload = {}) => {
    const key = `${order.sourceType}:${order.id}`;
    setSavingId(key);
    setMessage("");
    setError("");

    try {
      const response = await fetch(`/api/admin/order-plans/${order.id}/inventory`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...payload }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Could not update order inventory.");
      }

      if (data.orderPlan) {
        updateOrderInState("order_plan", data.orderPlan);
        setInventoryDrafts((current) => {
          const next = { ...current };
          delete next[key];
          return next;
        });
      }
      setMessage(
        action === "mark_paid"
          ? data.inventory?.status === "shortfall"
            ? "Payment recorded, but this order needs an inventory adjustment."
            : "Payment recorded and held stock committed."
          : action === "cancel_release"
            ? "Order cancelled and held stock released."
            : action === "edit_hold"
              ? "Order items and inventory hold updated."
              : action === "replace_stale_stock"
                ? "Order batches checked. Any ineligible stock was replaced."
                : data.inventory?.status === "shortfall"
                ? "Inventory is still short. Adjust stock and retry."
                : "Inventory commitment completed."
      );
    } catch (inventoryError) {
      setError(inventoryError.message || "Could not update order inventory.");
    } finally {
      setSavingId("");
    }
  };

  const saveHeldOrderItems = async (order) => {
    const draft = getInventoryDraft(order);
    const items = Object.entries(draft)
      .map(([sku, quantity]) => ({ sku, quantity: Number(quantity || 0) }))
      .filter((item) => item.quantity > 0);
    await runInventoryAction(order, "edit_hold", { items });
  };

  const patchOrder = async (order, payload, fallbackError, options = {}) => {
    setSavingId(`${order.sourceType}:${order.id}`);
    setMessage("");
    setError("");

    const endpoint =
      order.sourceType === "legacy_preorder"
        ? `/api/admin/preorders/${order.id}`
        : `/api/admin/order-plans/${order.id}`;

    try {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || fallbackError);
      }

      const nextRecord =
        order.sourceType === "legacy_preorder" ? data.preorder : data.orderPlan;

      if (nextRecord) {
        updateOrderInState(order.sourceType, nextRecord);
      }

      if (payload.markShipped) {
        const updatedOrder =
          order.sourceType === "legacy_preorder"
            ? normalizeAdminOrderFromLegacyPreorder({
                ...(data.preorder || {}),
                sourceType: order.sourceType,
              })
            : normalizeAdminOrderFromOrderPlan({
                ...(data.orderPlan || {}),
                sourceType: order.sourceType,
              });
        const whatsappMessage =
          data.notificationScaffold?.notifications?.whatsapp?.text ||
          buildFallbackShippedWhatsAppMessage(updatedOrder);
        const whatsappPhone = updatedOrder.phone || "";
        const whatsappOpened = openWhatsAppThread(whatsappPhone, whatsappMessage, options.whatsappWindow);

        const isPickup = updatedOrder.fulfillmentMethod === "pickup";
        const shipmentSummary = isPickup
          ? "Order marked ready for pickup."
          : payload.trackingLink?.trim()
            ? "Order marked as shipped and tracking link saved."
            : "Order marked as shipped with a two-hour arrival estimate.";
        const whatsappSummary = whatsappOpened
          ? " WhatsApp opened with the message prefilled."
          : " No WhatsApp action was opened because this order has no phone number.";
        const emailStatus = data.emailDelivery?.status;
        const emailSummary =
          emailStatus === "sent"
            ? " Shipped email sent."
            : emailStatus === "already_sent"
              ? " Shipped email was already sent earlier."
              : emailStatus === "skipped"
                ? data.emailDelivery?.reason === "admin_disabled"
                  ? " Shipped email was not sent."
                  : " No shipped email was sent because this order has no email address."
                : emailStatus === "failed"
                  ? " Shipped email failed to send."
                  : "";

        setMessage(`${shipmentSummary}${whatsappSummary}${emailSummary}`);

        if (emailStatus === "failed") {
          setError(data.emailDelivery?.error || "Shipped email failed to send.");
        }
      } else if (payload.markDelivered || payload.deliveredAt) {
        const emailDelivery = data.invoiceDelivery?.emailDelivery;
        const emailSummary =
          emailDelivery?.status === "sent"
            ? " Invoice email sent."
            : emailDelivery?.status === "skipped" &&
                emailDelivery?.reason === "admin_disabled"
              ? " Invoice email was not sent."
              : emailDelivery?.status === "skipped"
                ? " No invoice email was sent because this order has no email address."
                : "";
        setMessage(`Order marked as delivered.${emailSummary}`);
      }
    } catch (updateError) {
      options.whatsappWindow?.close();
      setError(updateError.message || fallbackError);
    } finally {
      setSavingId("");
    }
  };

  const deleteOrder = async (order) => {
    const shouldDelete = window.confirm("Delete this order permanently?");

    if (!shouldDelete) {
      return;
    }

    setDeletingId(`${order.sourceType}:${order.id}`);
    setMessage("");
    setError("");

    const endpoint =
      order.sourceType === "legacy_preorder"
        ? `/api/admin/preorders/${order.id}`
        : `/api/admin/order-plans/${order.id}`;

    try {
      const response = await fetch(endpoint, {
        method: "DELETE",
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not delete order.");
      }

      setOrders((current) =>
        current.filter(
          (entry) =>
            !(entry.id === order.id && entry.sourceType === order.sourceType)
        )
      );
    } catch (deleteError) {
      setError(deleteError.message || "Could not delete order.");
    } finally {
      setDeletingId("");
    }
  };

  const markShipped = async (order, trackingLink, skipEmail = false, oldestProductionDate = "") => {
    const shouldMarkShipped = window.confirm(
      skipEmail
        ? "Are you sure you want to mark this order as shipped without sending an email? WhatsApp will still open with the shipping message."
        : "Are you sure you want to mark this order as shipped? This will send the customer an email and open WhatsApp with the shipping message."
    );

    if (!shouldMarkShipped) {
      return;
    }

    const trackingLinkValue = String(trackingLink || "").trim();
    const whatsappWindow = normalizeWhatsAppPhone(order.phone) ? window.open("about:blank", "_blank") : null;
    if (whatsappWindow) whatsappWindow.opener = null;

    await patchOrder(
      order,
      {
        markShipped: true,
        trackingLink: trackingLinkValue,
        oldestProductionDate,
        sendEmail: !skipEmail,
      },
      "Could not mark order as shipped.",
      { whatsappWindow }
    );
  };

  const confirmProduction = async (order) => {
    const shouldConfirmProduction = window.confirm(
      "Are you sure production has started for this order? This will send the customer an email and open WhatsApp with the production message."
    );

    if (!shouldConfirmProduction) {
      return;
    }

    const orderKey = `${order.sourceType}:${order.id}`;

    setSavingId(orderKey);
    setMessage("");
    setError("");

    const productionOrder = {
      ...order,
      items: getMadeToOrderItems(order),
    };
    const whatsappMessage = buildProductionWhatsAppMessage(productionOrder);
    let clipboardCopied = false;

    try {
      clipboardCopied = await copyToClipboard(whatsappMessage);
    } catch (clipboardError) {
      console.error("Could not copy production WhatsApp message", clipboardError);
    }

    const whatsappOpened = openWhatsAppThread(order.phone, whatsappMessage);
    const whatsappSummary = whatsappOpened
      ? clipboardCopied
        ? "WhatsApp message copied to clipboard and opened."
        : "WhatsApp opened with the production message prefilled."
      : "No WhatsApp action was opened because this order has no phone number.";

    try {
      const response = await fetch("/api/admin/orders/production-confirmation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: order.sourceType,
          id: order.id,
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not send production confirmation email.");
      }

      const emailStatus = data.emailDelivery?.status;
      const emailSummary =
        emailStatus === "sent"
          ? " Production email sent."
          : " No production email was sent because this order has no email address.";

      setMessage(`${whatsappSummary}${emailSummary}`);
    } catch (emailError) {
      setMessage(whatsappSummary);
      setError(emailError.message || "Could not send production confirmation email.");
    } finally {
      setSavingId("");
    }
  };

  const sendPaymentNudge = async (order) => {
    const isRecurring = order.mode === "recurring";
    const shouldSendNudge = window.confirm(
      isRecurring
        ? "Send a mandate setup nudge? This will send the customer an email and open WhatsApp with the nudge message."
        : "Send a payment nudge? This will send the customer an email and open WhatsApp with the nudge message."
    );

    if (!shouldSendNudge) {
      return;
    }

    const orderKey = `${order.sourceType}:${order.id}`;

    setSavingId(orderKey);
    setMessage("");
    setError("");

    const whatsappWindow = order.phone ? window.open("", "_blank") : null;

    try {
      const response = await fetch("/api/admin/orders/payment-nudge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: order.sourceType,
          id: order.id,
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not send payment nudge email.");
      }

      const nextRecord =
        order.sourceType === "legacy_preorder" ? data.preorder : data.orderPlan;
      const updatedOrder = nextRecord
        ? normalizeAdminOrder({
            ...nextRecord,
            sourceType: order.sourceType,
          })
        : order;

      if (nextRecord) {
        updateOrderInState(order.sourceType, nextRecord);
      }

      const whatsappMessage = buildPaymentNudgeWhatsAppMessage(updatedOrder);
      let clipboardCopied = false;

      try {
        clipboardCopied = await copyToClipboard(whatsappMessage);
      } catch (clipboardError) {
        console.error("Could not copy payment nudge WhatsApp message", clipboardError);
      }

      const whatsappOpened = openWhatsAppThread(
        updatedOrder.phone,
        whatsappMessage,
        whatsappWindow
      );
      const whatsappSummary = whatsappOpened
        ? clipboardCopied
          ? "WhatsApp nudge copied to clipboard and opened."
          : "WhatsApp opened with the nudge message prefilled."
        : "No WhatsApp action was opened because this order has no phone number.";
      const emailStatus = data.emailDelivery?.status;
      const emailSummary =
        emailStatus === "sent"
          ? " Nudge email sent."
          : emailStatus === "skipped" && data.emailDelivery?.reason === "not_pending"
            ? " Nudge email skipped because this order is no longer pending."
            : " No nudge email was sent because this order has no email address.";

      setMessage(`${whatsappSummary}${emailSummary}`);
    } catch (nudgeError) {
      whatsappWindow?.close?.();
      setError(nudgeError.message || "Could not send payment nudge email.");
    } finally {
      setSavingId("");
    }
  };

  const markDelivered = async (order, deliveredAt, skipEmail = false, oldestProductionDate = "") => {
    const shouldMarkDelivered = window.confirm(
      skipEmail
        ? "Are you sure you want to mark this order as delivered without sending the invoice email?"
        : "Are you sure you want to mark this order as delivered? This will send the invoice email."
    );

    if (!shouldMarkDelivered) {
      return;
    }

    const payload =
      order.sourceType === "legacy_preorder"
        ? { deliveredAt, oldestProductionDate, sendEmail: !skipEmail }
        : { markDelivered: true, deliveredAt, oldestProductionDate, sendEmail: !skipEmail };

    await patchOrder(order, payload, "Could not mark order as delivered.");
  };

  const confirmLegacyPreorder = async (order) => {
    await patchOrder(
      order,
      { status: "confirmed" },
      "Could not confirm preorder."
    );
  };

  const exportOrdersAsCsv = () => {
    const headers = [
      "Order Number",
      "Customer Name",
      "Order Type",
      "Status",
      "Payment Status",
      "Delivery Date",
      "Order Value",
      "Currency",
      "Quantity",
      "Phone",
      "Email",
      "Address",
      "Created At",
      "Items",
    ];

    const rows = orders.map((order) => [
      order.orderNumber || "",
      order.customerName || "",
      getModeLabel(order),
      order.status || "",
      order.paymentBadgeLabel || "",
      formatDateOnly(getOrderSummaryDeliveryDate(order)),
      Number(order.total || 0).toFixed(2),
      order.currency || "INR",
      String(order.totalQuantity || 0),
      order.phone || "",
      order.email || "",
      order.normalizedDeliveryAddress || order.address || order.pickupAddressSnapshot || "",
      formatDateTime(order.createdAt),
      (Array.isArray(order.items) ? order.items : [])
        .map((item) => `${item.productName || item.sku || "Item"} x ${Number(item.quantity || 0)}`)
        .join("; "),
    ]);

    const csv = [headers, ...rows]
      .map((row) => row.map((value) => escapeCsvValue(value)).join(","))
      .join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const dateStamp = new Date().toISOString().slice(0, 10);

    link.href = url;
    link.download = `orders-${dateStamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const toggleOrderExpanded = (order) => {
    const key = `${order.sourceType}:${order.id}`;

    setExpandedOrders((current) => ({
      ...current,
      [key]: !current[key],
    }));
  };

  if (orders.length === 0 && !orderEntryConfig) {
    return (
      <section className="rounded-2xl bg-base-100 p-8 shadow-md">
        <p className="text-lg font-medium">No orders yet.</p>
        <p className="mt-2 opacity-70">New customer orders will appear here automatically.</p>
      </section>
    );
  }

  const renderOneTimeOrder = (order) => {
    const trackingInputId = getTrackingInputId(order);
    const deliveredAtInputId = getDeliveredAtInputId(order);
    const skipShippedEmailInputId = getSkipShippedEmailInputId(order);
    const skipDeliveredEmailInputId = getSkipDeliveredEmailInputId(order);
    const isLegacy = order.sourceType === "legacy_preorder";
    const isRecurringOrderPlan =
      order.sourceType === "order_plan" && order.mode === "recurring";
    const isPickup = order.fulfillmentMethod === "pickup";
    const inventoryStatus = order.inventory?.status || "not_tracked";
    const inventoryBlocksFulfillment = ["held", "shortfall"].includes(inventoryStatus);
    const needsProduction = hasMadeToOrderDemand(order);
    const isManualUnpaidHold =
      order.sourceType === "order_plan" &&
      order.adminOrderKind === "manual" &&
      order.payment?.provider === "manual" &&
      order.payment?.status === "pending" &&
      inventoryStatus !== "released";
    const canManageRecurringDelivery =
      isRecurringOrderPlan &&
      isRecurringOrderPlanPaymentConfirmed(order.payment);
    const canSendPaymentNudge = !order.payment?.qrCodeId && isPaymentOrMandateSetupPending(order);
    const canConfirmLegacy =
      isLegacy &&
      order.status === "pending" &&
      order.payment?.provider !== "razorpay";
    const canMarkShipped = isRecurringOrderPlan
      ? canManageRecurringDelivery && ["new", "active"].includes(order.status) && !inventoryBlocksFulfillment
      : order.status === "confirmed" && !inventoryBlocksFulfillment;
    const canMarkDelivered = isRecurringOrderPlan
      ? canManageRecurringDelivery && ["new", "active", "shipped"].includes(order.status) && !inventoryBlocksFulfillment
      : (order.status === "confirmed" || order.status === "shipped") && !inventoryBlocksFulfillment;

    return (
      <>
        <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.9fr)]">
          <div className="rounded-xl bg-base-200 p-4 text-sm">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="font-medium">Items</div>
              <div className="text-xs opacity-60">
                {isLegacy ? order.preorderWindowLabel || "Legacy preorder" : order.selectionSummary}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="table table-sm">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Qty</th>
                    <th className="text-right">Line total</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.isArray(order.items) && order.items.length > 0 ? (
                    order.items.map((item) => (
                      <tr key={`${order.sourceType}-${order.id}-${item.sku}`}>
                        <td>
                          <div className="font-medium">{item.productName}</div>
                          <div className="text-xs opacity-60">{item.sku}</div>
                        </td>
                        <td>{item.quantity}</td>
                        <td className="text-right">
                          {formatCurrency(order.currency, item.lineTotal)}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={3} className="py-4 text-center opacity-70">
                        No SKU breakdown was saved for this order.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-3">
            <div className="rounded-xl bg-base-200 p-4 text-sm">
              <div className="grid gap-2 sm:grid-cols-2">
                {isLegacy ? (
                  <>
                    <div>
                      <div className="text-xs uppercase tracking-[0.16em] opacity-60">Batch</div>
                      <div className="mt-1">{order.preorderWindowLabel || "-"}</div>
                    </div>
                    <div>
                      <div className="text-xs uppercase tracking-[0.16em] opacity-60">Delivery date</div>
                      <div className="mt-1">{formatDateOnly(order.firstDeliveryDate)}</div>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <div className="text-xs uppercase tracking-[0.16em] opacity-60">Next delivery</div>
                      <div className="mt-1">
                        {formatSubscriptionDate(order.nextDeliveryDate) || "-"}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs uppercase tracking-[0.16em] opacity-60">First delivery</div>
                      <div className="mt-1">
                        {formatSubscriptionDate(order.firstDeliveryDate || order.startDate) || "-"}
                      </div>
                    </div>
                  </>
                )}
                <div>
                  <div className="text-xs uppercase tracking-[0.16em] opacity-60">Delivered at</div>
                  <div className="mt-1">{formatDateTime(order.deliveredAt)}</div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-[0.16em] opacity-60">Shipped at</div>
                  <div className="mt-1">{formatDateTime(order.shippedAt)}</div>
                </div>
                {isLegacy && (
                  <div>
                    <div className="text-xs uppercase tracking-[0.16em] opacity-60">Confirmation</div>
                    <div className="mt-1">{order.confirmationLabel}</div>
                  </div>
                )}
                <div>
                  <div className="text-xs uppercase tracking-[0.16em] opacity-60">
                    {isPickup ? "Pickup" : "Distance"}
                  </div>
                  <div className="mt-1">
                    {isPickup
                      ? "Free pickup"
                      : `${Number(order.deliveryDistanceKm || 0).toFixed(1)} km`}
                  </div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-[0.16em] opacity-60">Subtotal</div>
                  <div className="mt-1">{formatCurrency(order.currency, order.subtotal)}</div>
                </div>
                {Number(order.processingFee || 0) > 0 && (
                  <div>
                    <div className="text-xs uppercase tracking-[0.16em] opacity-60">Processing fee (once)</div>
                    <div className="mt-1">{formatCurrency(order.currency, order.processingFee)}</div>
                  </div>
                )}
                {Number(order.smallCartFee || 0) > 0 && (
                  <div>
                    <div className="text-xs uppercase tracking-[0.16em] opacity-60">Small cart fee</div>
                    <div className="mt-1">{formatCurrency(order.currency, order.smallCartFee)}</div>
                  </div>
                )}
                {(isLegacy || order.discount?.discountAmount > 0) && (
                  <div>
                    <div className="text-xs uppercase tracking-[0.16em] opacity-60">Discount</div>
                    <div className="mt-1">
                      {order.discount?.discountAmount > 0
                        ? `${order.discount.code} (-${formatCurrency(
                            order.currency,
                            order.discount.discountAmount
                          )})`
                        : "-"}
                    </div>
                  </div>
                )}
                <div>
                  <div className="text-xs uppercase tracking-[0.16em] opacity-60">Delivery fee</div>
                  <div className="mt-1">
                    {formatCurrency(order.currency, order.deliveryFee)}
                    {order.appliedPerks?.length > 0 && (
                      <span className="ml-2 text-xs text-success">
                        {order.appliedPerks[0].areaLabel || order.appliedPerks[0].name}
                      </span>
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-[0.16em] opacity-60">Total</div>
                  <div className="mt-1 font-medium">{formatCurrency(order.currency, order.total)}</div>
                </div>
                <div className="sm:col-span-2">
                  <div className="text-xs uppercase tracking-[0.16em] opacity-60">Tracking</div>
                  <div className="mt-1 break-all">
                    {order.trackingLink ? (
                      <a
                        className="link link-primary"
                        href={order.trackingLink}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {order.trackingLink}
                      </a>
                    ) : order.estimatedArrivalAt ? (
                      `Estimated arrival around ${formatShipmentArrival(order.estimatedArrivalAt)} IST`
                    ) : (
                      "-"
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-base-200 p-4 text-sm">
              <div className="text-xs uppercase tracking-[0.16em] opacity-60">
                {isPickup ? "Pickup address" : "Delivery address"}
              </div>
              <div className="mt-1">
                {isPickup
                  ? order.pickupAddressSnapshot || "-"
                  : order.normalizedDeliveryAddress || order.address || "-"}
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <div>
                  <div className="text-xs uppercase tracking-[0.16em] opacity-60">Phone</div>
                  <div className="mt-1">{order.phone}</div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-[0.16em] opacity-60">Email</div>
                  <div className="mt-1">{order.email || "-"}</div>
                </div>
              </div>
            </div>
            {renderRazorpayArtifacts(order.payment)}
          </div>
        </div>

        {(order.sourceType === "order_plan" && inventoryStatus !== "not_tracked") || isManualUnpaidHold ? (
          <div className="mt-4 rounded-xl border border-base-300 bg-base-200 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-medium">Inventory allocation</div>
                <div className="mt-1 text-xs opacity-70">
                  {inventoryStatus === "held"
                    ? "Stock is held and cannot be sold to another customer."
                    : inventoryStatus === "allocated"
                      ? "The full recurring plan quantity is allocated."
                      : inventoryStatus === "partially_committed"
                        ? "Some recurring cycles are consumed; the remaining cycles stay allocated."
                        : inventoryStatus === "committed"
                          ? "Inventory has been committed to this order."
                          : inventoryStatus === "shortfall"
                            ? "Payment is recorded, but available physical stock is short."
                            : inventoryStatus === "released" || inventoryStatus === "expired"
                              ? "This order no longer holds inventory."
                              : "This order contains made-to-order items only."}
                </div>
              </div>
              <div
                className={`badge ${
                  inventoryStatus === "shortfall"
                    ? "badge-error"
                    : inventoryStatus === "held"
                      ? "badge-warning"
                      : inventoryStatus === "committed"
                        ? "badge-success"
                        : "badge-info"
                }`}
              >
                {inventoryStatus.replaceAll("_", " ")}
              </div>
            </div>

            {order.mode === "one_time" && order.status === "confirmed" && inventoryStatus === "committed" && (
              <button
                type="button"
                className="btn btn-outline btn-sm mt-3"
                disabled={savingId === `${order.sourceType}:${order.id}`}
                onClick={() => {
                  if (window.confirm("Replace any ineligible order stock with available dated stock? Keep replaced items out of customer orders.")) {
                    runInventoryAction(order, "replace_stale_stock");
                  }
                }}
              >
                Replace ineligible stock
              </button>
            )}
            {Array.isArray(order.inventory?.items) && order.inventory.items.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2 text-xs">
                {order.inventory.items.map((item) => (
                  <span key={`inventory-${order.id}-${item.sku}`} className="badge badge-outline">
                    {item.sku}: {Number(item.reservedQuantity || 0)} held ·{" "}
                    {Number(item.committedQuantity || 0)} committed
                    {Array.isArray(item.committedBatches) && item.committedBatches.length > 0
                      ? ` (${item.committedBatches
                          .map((batch) =>
                            batch.batchCode
                              ? `${formatInventoryBatchCode(batch.batchCode)} × ${batch.quantity}`
                              : `Legacy × ${batch.quantity}`
                          )
                          .join(", ")})`
                      : ""}
                  </span>
                ))}
              </div>
            )}

            {isManualUnpaidHold && (
              <div className="mt-4 rounded-xl bg-base-100 p-4">
                <div className="font-medium">{isRecurringOrderPlan ? "Subscription payment pending" : "Edit unpaid WhatsApp order"}</div>
                <div className="mt-1 text-xs opacity-70">
                  {isRecurringOrderPlan
                    ? "The full prepaid amount must be collected before weekly deliveries can begin."
                    : "Changes reserve or release only the difference. Existing item prices stay unchanged."}
                </div>
                {!isRecurringOrderPlan && <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {(orderEntryConfig?.catalogItems || [])
                    .filter((item) => item.status === "active")
                    .map((item) => (
                      <label key={`hold-edit-${order.id}-${item.sku}`} className="form-control">
                        <div className="label py-1">
                          <span className="label-text text-xs">{item.name}</span>
                          <span className="label-text-alt">{item.sku}</span>
                        </div>
                        <input
                          type="number"
                          min="0"
                          max={getSkuMaximumOrderQuantity(item)}
                          step="1"
                          className="input input-bordered input-sm"
                          value={Number(getInventoryDraft(order)[item.sku] || 0)}
                          disabled={savingId === `${order.sourceType}:${order.id}`}
                          onChange={(event) =>
                            setInventoryDraftQuantity(order, item.sku, event.target.value)
                          }
                        />
                      </label>
                    ))}
                </div>}
                <div className="mt-4 flex flex-wrap gap-2">
                  {!isRecurringOrderPlan && <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={savingId === `${order.sourceType}:${order.id}`}
                    onClick={() => saveHeldOrderItems(order)}
                  >
                    Save item changes
                  </button>}
                  <button
                    type="button"
                    className="btn btn-success btn-sm"
                    disabled={savingId === `${order.sourceType}:${order.id}`}
                    onClick={() => {
                      if (window.confirm("Confirm that the external payment has been received?")) {
                        runInventoryAction(order, "mark_paid");
                      }
                    }}
                  >
                    Mark paid and commit
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-error btn-sm"
                    disabled={savingId === `${order.sourceType}:${order.id}`}
                    onClick={() => {
                      if (window.confirm("Cancel this order and release all held stock?")) {
                        runInventoryAction(order, "cancel_release");
                      }
                    }}
                  >
                    Cancel and release
                  </button>
                </div>
              </div>
            )}

            {inventoryStatus === "shortfall" && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-error/10 p-3">
                <div className="text-sm">
                  Adjust the affected SKU stock, then retry this commitment. Fulfillment stays blocked meanwhile.
                </div>
                <button
                  type="button"
                  className="btn btn-error btn-sm"
                  disabled={savingId === `${order.sourceType}:${order.id}`}
                  onClick={() => runInventoryAction(order, "retry_commit")}
                >
                  Retry inventory commitment
                </button>
              </div>
            )}
          </div>
        ) : null}

        <div className="mt-4 rounded-xl bg-base-200 p-4">
          <div className="flex flex-wrap items-end gap-3">
            {(canMarkShipped || canMarkDelivered) && (
              <OrderProductionDateField order={order} id={`${trackingInputId}-production`} verifiedDate={order.oldestProductionDate} />
            )}
            {!isPickup ? (
              <label className="form-control min-w-[280px] flex-1">
                <div className="label py-0">
                  <span className="label-text">Tracking link (optional)</span>
                </div>
                <input
                  type="url"
                  className="input input-bordered"
                  defaultValue={order.trackingLink || ""}
                  id={trackingInputId}
                  placeholder="https://..."
                />
              </label>
            ) : (
              <div className="min-w-[280px] flex-1 rounded-xl border border-base-300 bg-base-100 px-4 py-3 text-sm">
                <div className="text-xs uppercase tracking-[0.16em] opacity-60">Pickup address</div>
                <div className="mt-1">{order.pickupAddressSnapshot || "-"}</div>
              </div>
            )}
            {canConfirmLegacy && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={
                  savingId === `${order.sourceType}:${order.id}` ||
                  deletingId === `${order.sourceType}:${order.id}`
                }
                onClick={() => confirmLegacyPreorder(order)}
              >
                {savingId === `${order.sourceType}:${order.id}` ? "Saving..." : "Confirm order"}
              </button>
            )}
            {canSendPaymentNudge && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={
                  savingId === `${order.sourceType}:${order.id}` ||
                  deletingId === `${order.sourceType}:${order.id}` ||
                  (!order.phone && !order.email)
                }
                onClick={() => sendPaymentNudge(order)}
              >
                {savingId === `${order.sourceType}:${order.id}`
                  ? "Sending..."
                  : isRecurringOrderPlan
                    ? "Nudge mandate setup"
                    : "Nudge payment"}
              </button>
            )}
            {needsProduction && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={
                  savingId === `${order.sourceType}:${order.id}` ||
                  deletingId === `${order.sourceType}:${order.id}` ||
                  !order.phone
                }
                onClick={() => confirmProduction(order)}
              >
                {savingId === `${order.sourceType}:${order.id}`
                  ? "Sending..."
                  : "Confirm production"}
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={
                savingId === `${order.sourceType}:${order.id}` ||
                deletingId === `${order.sourceType}:${order.id}` ||
                !canMarkShipped
              }
              onClick={() => {
                const element = document.getElementById(trackingInputId);
                const skipEmailElement = document.getElementById(skipShippedEmailInputId);
                const productionDate = document.getElementById(`${trackingInputId}-production`)?.value || "";
                markShipped(order, element?.value || "", Boolean(skipEmailElement?.checked), productionDate);
              }}
            >
              {savingId === `${order.sourceType}:${order.id}`
                ? "Saving..."
                : isPickup
                  ? "Mark ready for pickup"
                  : "Mark as shipped"}
            </button>
            <label className="label cursor-pointer gap-2 py-0">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                id={skipShippedEmailInputId}
              />
              <span className="label-text">Don&apos;t send shipped email</span>
            </label>
            <label className="form-control">
              <div className="label py-0">
                <span className="label-text">Delivered at</span>
              </div>
              <input
                type="datetime-local"
                className="input input-bordered"
                defaultValue={toDateTimeLocal(order.deliveredAt || new Date())}
                id={deliveredAtInputId}
              />
            </label>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={
                savingId === `${order.sourceType}:${order.id}` ||
                deletingId === `${order.sourceType}:${order.id}` ||
                !canMarkDelivered
              }
              onClick={() => {
                const element = document.getElementById(deliveredAtInputId);
                const skipEmailElement = document.getElementById(skipDeliveredEmailInputId);
                const productionDate = document.getElementById(`${trackingInputId}-production`)?.value || "";
                markDelivered(order, element?.value || "", Boolean(skipEmailElement?.checked), productionDate);
              }}
            >
              {savingId === `${order.sourceType}:${order.id}` ? "Saving..." : "Mark as delivered"}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={!normalizeWhatsAppPhone(order.phone)}
              onClick={() => openWhatsAppThread(order.phone, buildFeedbackWhatsAppMessage())}
            >
              Request feedback
            </button>
            <label className="label cursor-pointer gap-2 py-0">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                id={skipDeliveredEmailInputId}
              />
              <span className="label-text">Don&apos;t send invoice email</span>
            </label>
          </div>
        </div>
      </>
    );
  };

  const renderOrderCard = (order) => (
    <article
      key={`${order.sourceType}:${order.id}`}
      className="rounded-2xl bg-base-100 p-5 shadow-md"
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <button
            type="button"
            className="min-w-0 flex-1 rounded-xl text-left transition hover:bg-base-200/60"
            onClick={() => toggleOrderExpanded(order)}
            aria-expanded={Boolean(expandedOrders[`${order.sourceType}:${order.id}`])}
          >
            <div className="grid gap-4 rounded-xl p-3 sm:grid-cols-2 lg:grid-cols-[minmax(220px,1.5fr)_minmax(150px,0.8fr)_minmax(150px,0.8fr)_90px]">
              <div className="min-w-0">
                <div className="text-xs uppercase tracking-[0.16em] opacity-60">Name</div>
                <h2 className="mt-1 break-words text-lg font-semibold leading-snug">
                  {order.customerName}
                </h2>
                <p className="mt-1 text-sm font-medium opacity-80">
                  {order.orderNumber || "Order number pending"}
                </p>
                {order.adminOrderKind ? (
                  <span className={`badge badge-sm mt-2 ${order.adminOrderKind === "sample" ? "badge-warning" : "badge-info"}`}>
                    {order.adminOrderKind === "sample" ? "Sample / promo" : "Manual order"}
                  </span>
                ) : null}
              </div>
              <div>
                <div className="text-xs uppercase tracking-[0.16em] opacity-60">Delivery date</div>
                <div className="mt-1 text-sm font-medium">
                  {formatDateOnly(getOrderSummaryDeliveryDate(order))}
                </div>
              </div>
              <div>
                <div className="text-xs uppercase tracking-[0.16em] opacity-60">Order value</div>
                <div className="mt-1 text-sm font-medium">
                  {formatCurrency(order.currency, order.total)}
                </div>
              </div>
              <div>
                <div className="text-xs uppercase tracking-[0.16em] opacity-60">
                  {expandedOrders[`${order.sourceType}:${order.id}`] ? "Collapse" : "Expand"}
                </div>
                <div className="mt-1 text-2xl leading-none">
                  {expandedOrders[`${order.sourceType}:${order.id}`] ? "−" : "+"}
                </div>
              </div>
            </div>
          </button>

          <button
            type="button"
            className="btn btn-outline btn-sm text-error"
            disabled={deletingId === `${order.sourceType}:${order.id}`}
            onClick={() => deleteOrder(order)}
          >
            {deletingId === `${order.sourceType}:${order.id}` ? "Deleting..." : "Delete"}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className={getModeBadgeClassName(order)}>{getModeLabel(order)}</div>
          <div className="badge badge-outline">{order.status}</div>
          <div className="badge badge-outline">{order.paymentBadgeLabel}</div>
          {order.payment?.qrCodeId && order.payment?.status === "pending" && (
            <button type="button" className="btn btn-primary btn-sm min-h-11" onClick={() => setQrOrder({ ...order, name: order.customerName })}>
              Show payment QR
            </button>
          )}
          {order.sourceType === "order_plan" &&
            order.inventory?.status &&
            order.inventory.status !== "not_tracked" && (
              <div
                className={`badge ${
                  order.inventory.status === "shortfall"
                    ? "badge-error"
                    : order.inventory.status === "held"
                      ? "badge-warning"
                      : order.inventory.status === "committed"
                        ? "badge-success"
                        : "badge-info"
                }`}
              >
                inventory: {order.inventory.status.replaceAll("_", " ")}
              </div>
            )}
          {order.sourceType === "legacy_preorder" ? (
            <div className="badge badge-outline">
              {order.fulfillmentMethod === "pickup" ? "pickup" : "delivery"}
            </div>
          ) : order.mode === "recurring" ? (
            <>
              <div className="badge badge-outline">{formatSubscriptionCadence(order.cadence)}</div>
              <div className="badge badge-outline">{formatSubscriptionDuration(order.durationWeeks)}</div>
            </>
          ) : null}
          <div className="badge badge-outline">qty {order.totalQuantity || 0}</div>
        </div>
      </div>

      {expandedOrders[`${order.sourceType}:${order.id}`] ? renderOneTimeOrder(order) : null}
    </article>
  );

  return (
    <section className="space-y-4">
      {qrOrder && <AdminOrderQrPayment initialOrder={qrOrder} onOrderUpdated={addOrderToState} onClose={() => setQrOrder(null)} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid flex-1 gap-3 md:grid-cols-3">
          <div className="rounded-2xl bg-base-100 p-4 shadow-sm">
            <div className="text-sm opacity-70">Total</div>
            <div className="mt-1 text-2xl font-semibold">{summary.total}</div>
          </div>
          <div className="rounded-2xl bg-base-100 p-4 shadow-sm">
            <div className="text-sm opacity-70">One-time</div>
            <div className="mt-1 text-2xl font-semibold">{summary.oneTime}</div>
          </div>
          <div className="rounded-2xl bg-base-100 p-4 shadow-sm">
            <div className="text-sm opacity-70">Subscriptions</div>
            <div className="mt-1 text-2xl font-semibold">{summary.recurring}</div>
          </div>
        </div>

        <button
          type="button"
          className="btn btn-outline"
          onClick={exportOrdersAsCsv}
        >
          Export CSV
        </button>
      </div>

      {error && (
        <div className="alert alert-error">
          <span>{error}</span>
        </div>
      )}

      {message && (
        <div className="alert alert-success">
          <span>{message}</span>
        </div>
      )}

      {orderEntryConfig && (
        <details className="rounded-2xl bg-base-100 p-4 shadow-sm">
          <summary className="cursor-pointer text-lg font-semibold">
            Add phone or face-to-face order
          </summary>
          <div className="mt-4">
            <SubscriptionForm
              {...orderEntryConfig}
              initialSelectionMode="custom"
              enableAdminManualOrders
              onOrderSaved={addOrderToState}
            />
          </div>
        </details>
      )}

      {activeOrders.map((order) => renderOrderCard(order))}

      {fulfilledOrders.length > 0 && (
        <section className="rounded-2xl bg-base-100 p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm opacity-70">
              {fulfilledOrders.length} fulfilled order(s) are hidden to keep this list focused.
            </div>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setShowFulfilledOrders((current) => !current)}
            >
              {showFulfilledOrders
                ? `Hide fulfilled (${fulfilledOrders.length})`
                : `Show fulfilled (${fulfilledOrders.length})`}
            </button>
          </div>
        </section>
      )}

      {showFulfilledOrders && fulfilledOrders.map((order) => renderOrderCard(order))}
    </section>
  );
}

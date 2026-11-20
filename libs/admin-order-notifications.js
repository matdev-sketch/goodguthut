import config from "@/config";
import { getAdminEmails } from "@/libs/admin";
import { emailTemplate } from "@/libs/emailTemplate";
import { sendResendEmail } from "@/libs/resend";
import { formatSubscriptionCadence, formatSubscriptionDuration } from "@/libs/subscriptions";
import { formatSubscriptionDate } from "@/libs/subscription-schedule";

const escapeHtml = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const formatMoney = (currency = "INR", amount = 0) =>
  `${currency || "INR"} ${Number(amount || 0).toFixed(2)}`;

const formatDate = (value) => {
  if (!value) {
    return "-";
  }

  return new Date(value).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
};

const getPaymentDetails = (order = {}) => {
  const payment = order.payment || {};
  // Older records can have a schema-defaulted zero where no amount was stored.
  const recordedAmount = payment.$isDefault?.("amount") ? undefined : payment.amount;
  const amount = Number(recordedAmount ?? order.total ?? 0);

  if (order.adminOrderKind === "sample" || (payment.provider === "manual" && payment.status === "not_required")) {
    return { status: "Never collect", received: 0 };
  }
  if (payment.status === "not_required") {
    // Legacy preorders can await manual confirmation before any payment is requested.
    if (order.status === "pending" && !payment.provider && amount > 0) {
      return { status: "Awaiting payment", received: 0, toCollect: amount };
    }
    return { status: "No payment required", received: 0 };
  }
  if (payment.status === "paid") {
    return { status: "Paid", received: amount, paidAt: payment.paidAt };
  }
  if (payment.status === "refunded") {
    return { status: "Refunded", received: 0 };
  }
  if (order.mode === "recurring" && order.paymentType !== "one_time") {
    const paidCount = Number(payment.paidCount || 0);
    return {
      status: paidCount > 0 ? "Recurring payments received" : "Awaiting first payment",
      received: amount * paidCount,
    };
  }
  if (payment.status === "failed") {
    return { status: "Payment failed", received: 0 };
  }
  return {
    status: payment.provider === "manual" && payment.status === "pending" ? "Collect later" : "Awaiting payment",
    received: 0,
    toCollect: amount,
  };
};

const buildPaymentSummary = (record) => {
  const details = getPaymentDetails(record);
  const currency = record?.payment?.currency || record?.currency;
  const rows = [
    ["Payment status", details.status],
    ["Amount received", formatMoney(currency, details.received)],
  ];
  if (details.toCollect > 0) {
    rows.push(["Amount to collect", formatMoney(currency, details.toCollect)]);
  }
  if (details.paidAt) {
    rows.push(["Paid at", formatDate(details.paidAt)]);
  }

  return {
    hasPayment: details.received > 0,
    text: rows.map(([label, value]) => `${label}: ${value}`).join("\n"),
    html: rows.map(([label, value]) => `<tr><td>${escapeHtml(label)}</td><td>${escapeHtml(value)}</td></tr>`).join(""),
  };
};

const buildItemSummaryText = (items = []) =>
  (Array.isArray(items) ? items : [])
    .filter((item) => Number(item?.quantity || 0) > 0)
    .map((item) => `${item.productName || item.sku || "Item"} x ${Number(item.quantity || 0)}`)
    .join(", ");

const buildItemSummaryHtml = (items = []) =>
  (Array.isArray(items) ? items : [])
    .filter((item) => Number(item?.quantity || 0) > 0)
    .map(
      (item) =>
        `<li>${escapeHtml(item.productName || item.sku || "Item")} <span aria-hidden="true">&times;</span> ${escapeHtml(
          String(Number(item.quantity || 0))
        )}</li>`
    )
    .join("");

const getAdminOrderNotificationRecipients = () => {
  const configured = String(process.env.ADMIN_ORDER_NOTIFICATION_EMAILS || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (configured.length > 0) {
    return configured;
  }

  const admins = getAdminEmails();
  if (admins.length > 0) {
    return admins;
  }

  return [config.mailgun.supportEmail].filter(Boolean);
};

const buildOrderPlanAdminEmail = (orderPlan) => {
  const isRecurring = orderPlan?.mode === "recurring";
  const orderType = isRecurring ? "subscription" : "order";
  const paymentSummary = buildPaymentSummary(orderPlan);
  const itemSummaryText = buildItemSummaryText(orderPlan?.items);
  const itemSummaryHtml = buildItemSummaryHtml(orderPlan?.items);
  const cadenceLabel = isRecurring
    ? formatSubscriptionCadence(orderPlan?.cadence)
    : "One-time";
  const durationLabel = isRecurring
    ? formatSubscriptionDuration(orderPlan?.durationWeeks)
    : "Single delivery";
  const orderNumber = orderPlan?.orderNumber || String(orderPlan?.id || orderPlan?._id || "").trim();
  const subject = paymentSummary.hasPayment
    ? `Admin: payment confirmed for ${orderType} ${orderNumber}`
    : `Admin: new ${orderType} ${orderNumber}`;
  const introduction = paymentSummary.hasPayment
    ? `Payment was received for a customer ${orderType}.`
    : `A customer ${orderType} was placed.`;
  const itemLabel = isRecurring ? "Items per delivery" : "Items";
  const text = [
    introduction,
    "",
    `Order number: ${orderNumber}`,
    `Type: ${isRecurring ? "Subscription" : "One-time order"}`,
    `Customer: ${orderPlan?.name || "-"}`,
    `Email: ${orderPlan?.email || "-"}`,
    `Phone: ${orderPlan?.phone || "-"}`,
    paymentSummary.text,
    `First delivery: ${formatSubscriptionDate(orderPlan?.firstDeliveryDate || orderPlan?.startDate) || "-"}`,
    isRecurring ? `Next delivery: ${formatSubscriptionDate(orderPlan?.nextDeliveryDate) || "-"}` : "",
    `How often: ${cadenceLabel}`,
    `How long: ${durationLabel}`,
    `Address: ${orderPlan?.normalizedDeliveryAddress || orderPlan?.address || "-"}`,
    itemSummaryText ? `${itemLabel}: ${itemSummaryText}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return {
    subject,
    text,
    html: emailTemplate({
      eyebrow: "Admin Order Alert",
      title: paymentSummary.hasPayment ? "Payment confirmed" : `New customer ${orderType}`,
      subtitle: orderNumber,
      contentHtml: `
        <p>${escapeHtml(introduction)}</p>
        <table role="presentation" class="summary-table">
          <tr><td>Order number</td><td>${escapeHtml(orderNumber)}</td></tr>
          <tr><td>Type</td><td>${escapeHtml(isRecurring ? "Recurring order" : "One-time order")}</td></tr>
          <tr><td>Customer</td><td>${escapeHtml(orderPlan?.name || "-")}</td></tr>
          <tr><td>Email</td><td>${escapeHtml(orderPlan?.email || "-")}</td></tr>
          <tr><td>Phone</td><td>${escapeHtml(orderPlan?.phone || "-")}</td></tr>
          ${paymentSummary.html}
          <tr><td>First delivery</td><td>${escapeHtml(formatSubscriptionDate(orderPlan?.firstDeliveryDate || orderPlan?.startDate) || "-")}</td></tr>
          ${isRecurring ? `<tr><td>Next delivery</td><td>${escapeHtml(formatSubscriptionDate(orderPlan?.nextDeliveryDate) || "-")}</td></tr>` : ""}
          <tr><td>How often</td><td>${escapeHtml(cadenceLabel)}</td></tr>
          <tr><td>How long</td><td>${escapeHtml(durationLabel)}</td></tr>
          <tr><td>Address</td><td>${escapeHtml(orderPlan?.normalizedDeliveryAddress || orderPlan?.address || "-")}</td></tr>
        </table>
        ${itemSummaryHtml ? `<h2 class="section-title">${escapeHtml(itemLabel)}</h2><ul class="item-list">${itemSummaryHtml}</ul>` : ""}
      `,
      footer: `Admin notifications for ${config.appName}.`,
      logoUrl: `https://${config.domainName}/icon.png`,
    }),
  };
};

const buildPreorderAdminEmail = (preorder) => {
  const isPickup = preorder?.fulfillmentMethod === "pickup";
  const paymentSummary = buildPaymentSummary(preorder);
  const itemSummaryText = buildItemSummaryText(preorder?.items);
  const itemSummaryHtml = buildItemSummaryHtml(preorder?.items);
  const orderNumber = preorder?.orderNumber || String(preorder?.id || preorder?._id || "").trim();
  const subject = paymentSummary.hasPayment
    ? `Admin: payment confirmed for preorder ${orderNumber}`
    : `Admin: new preorder ${orderNumber}`;
  const introduction = paymentSummary.hasPayment
    ? "Payment was received for a customer preorder."
    : "A customer preorder was placed.";
  const text = [
    introduction,
    "",
    `Order number: ${orderNumber}`,
    `Type: ${isPickup ? "Pickup preorder" : "Delivery preorder"}`,
    `Customer: ${preorder?.customerName || "-"}`,
    `Email: ${preorder?.email || "-"}`,
    `Phone: ${preorder?.phone || "-"}`,
    paymentSummary.text,
    `Delivery date: ${formatDate(preorder?.deliveryDate)}`,
    `Batch: ${preorder?.preorderWindowLabel || "-"}`,
    `${isPickup ? "Pickup address" : "Address"}: ${
      preorder?.pickupAddressSnapshot ||
      preorder?.normalizedDeliveryAddress ||
      preorder?.address ||
      "-"
    }`,
    itemSummaryText ? `Items: ${itemSummaryText}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return {
    subject,
    text,
    html: emailTemplate({
      eyebrow: "Admin Order Alert",
      title: paymentSummary.hasPayment ? "Payment confirmed" : "New customer preorder",
      subtitle: orderNumber,
      contentHtml: `
        <p>${escapeHtml(introduction)}</p>
        <table role="presentation" class="summary-table">
          <tr><td>Order number</td><td>${escapeHtml(orderNumber)}</td></tr>
          <tr><td>Type</td><td>${escapeHtml(isPickup ? "Pickup preorder" : "Delivery preorder")}</td></tr>
          <tr><td>Customer</td><td>${escapeHtml(preorder?.customerName || "-")}</td></tr>
          <tr><td>Email</td><td>${escapeHtml(preorder?.email || "-")}</td></tr>
          <tr><td>Phone</td><td>${escapeHtml(preorder?.phone || "-")}</td></tr>
          ${paymentSummary.html}
          <tr><td>Delivery date</td><td>${escapeHtml(formatDate(preorder?.deliveryDate))}</td></tr>
          <tr><td>Batch</td><td>${escapeHtml(preorder?.preorderWindowLabel || "-")}</td></tr>
          <tr><td>${escapeHtml(isPickup ? "Pickup address" : "Address")}</td><td>${escapeHtml(
            preorder?.pickupAddressSnapshot ||
              preorder?.normalizedDeliveryAddress ||
              preorder?.address ||
              "-"
          )}</td></tr>
        </table>
        ${itemSummaryHtml ? `<h2 class="section-title">Items</h2><ul class="item-list">${itemSummaryHtml}</ul>` : ""}
      `,
      footer: `Admin notifications for ${config.appName}.`,
      logoUrl: `https://${config.domainName}/icon.png`,
    }),
  };
};

const sendAdminOrderEmail = async ({ record, type, buildEmail }) => {
  const recipients = getAdminOrderNotificationRecipients();

  if (recipients.length === 0) {
    return { status: "skipped", reason: "missing_admin_recipients" };
  }

  const id = record?._id || record?.id || record?.orderNumber;

  await sendResendEmail({
    to: recipients,
    ...buildEmail(record),
    replyTo: config.mailgun.forwardRepliesTo,
    idempotencyKey: id ? `admin-${type}-${id}` : undefined,
  });

  return { status: "sent", recipients };
};

export const sendAdminOrderPlanConfirmedEmail = ({ orderPlan }) =>
  sendAdminOrderEmail({ record: orderPlan, type: "order-plan", buildEmail: buildOrderPlanAdminEmail });

export const sendAdminPreorderConfirmedEmail = ({ preorder }) =>
  sendAdminOrderEmail({ record: preorder, type: "preorder", buildEmail: buildPreorderAdminEmail });

const notifyAdmins = async (record, send) => {
  if (record.notifications?.adminOrderEmailSentAt) {
    return true;
  }

  try {
    const result = await send();
    if (result.status !== "sent") {
      return false;
    }

    record.notifications ||= {};
    record.notifications.adminOrderEmailSentAt = new Date();
    await record.save();
    return true;
  } catch (error) {
    console.error("Failed to send or record admin order notification", error);
    return Boolean(record.notifications?.adminOrderEmailSentAt);
  }
};

export const notifyAdminsOfPlacedOrder = ({ orderPlan }) =>
  notifyAdmins(orderPlan, () => sendAdminOrderPlanConfirmedEmail({ orderPlan }));

export const notifyAdminsOfPlacedPreorder = ({ preorder }) =>
  notifyAdmins(preorder, () => sendAdminPreorderConfirmedEmail({ preorder }));

import config from "@/config";
import { emailTemplate } from "@/libs/emailTemplate";
import { sendResendEmail } from "@/libs/resend";
import { formatSubscriptionDate } from "@/libs/subscription-schedule";

const escapeHtml = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const formatAmount = (currency, amount) =>
  [currency || "INR", Number(amount || 0).toFixed(2)].join(" ");

export const buildOrderPlanConfirmation = (orderPlan) => {
  const isRecurring = orderPlan.mode === "recurring";
  const title = isRecurring ? "Your subscription is confirmed" : "Your order is confirmed";
  const greeting = orderPlan.name ? `Hello ${orderPlan.name},` : "Hello,";
  const thanks = "Thanks for choosing Good Gut!";
  const address = orderPlan.normalizedDeliveryAddress || orderPlan.address;
  const firstDelivery = formatSubscriptionDate(orderPlan.firstDeliveryDate || orderPlan.startDate);
  const delivery = isRecurring && firstDelivery
    ? `Your first delivery is scheduled for ${firstDelivery}.`
    : "Estimated delivery in 4–5 working days.";
  const items = (orderPlan.items || [])
    .filter((item) => Number(item?.quantity) > 0)
    .map((item) => `${item.productName || item.sku} × ${item.quantity}`);
  const orderReference = orderPlan.orderNumber ? `Order ${orderPlan.orderNumber}` : "";
  const paymentStatus = orderPlan.payment?.status;
  const showPaidSummary = paymentStatus === "paid" &&
    orderPlan.adminOrderKind !== "sample" &&
    Number(orderPlan.total) > 0;
  const fees = [
    ["processing fee", orderPlan.processingFee],
    ["small cart fee", orderPlan.smallCartFee],
    ["delivery", orderPlan.deliveryFee],
  ]
    .filter(([, amount]) => Number(amount) > 0)
    .map(([label, amount]) => `${formatAmount(orderPlan.currency, amount)} ${label}`);
  const receipt = showPaidSummary
    ? `Paid ${formatAmount(orderPlan.currency, orderPlan.total)}${fees.length ? ` (includes ${fees.join(", ")})` : ""}.`
    : "";
  const deliveryAddress = address ? `Delivering to ${address}` : "";
  const bag = items.join(", ");
  return {
    subject: `${title} | Good Gut Hut`,
    text: [greeting, thanks, `${title}.`, orderReference, delivery, deliveryAddress,
      bag ? `What's in your bag: ${bag}` : "", receipt].filter(Boolean).join("\n"),
    html: emailTemplate({
      eyebrow: "Confirmation",
      title,
      subtitle: thanks,
      contentHtml: `
        <p>${escapeHtml(greeting)}</p>
        ${orderReference ? `<p>${escapeHtml(orderReference)}</p>` : ""}
        <p><strong>${escapeHtml(delivery)}</strong>${deliveryAddress ? `<br>${escapeHtml(deliveryAddress)}` : ""}</p>
        ${bag ? `<p><strong>What's in your bag</strong><br>${escapeHtml(bag)}</p>` : ""}
        ${receipt ? `<p>${escapeHtml(receipt)}</p>` : ""}
      `,
      footer: `Need help? Email ${config.mailgun.supportEmail}.`,
      logoUrl: `https://${config.domainName}/icon.png`,
    }),
  };
};

export const sendOrderPlanConfirmationEmail = async ({ orderPlan }) => {
  if (!orderPlan?.email?.trim()) {
    return { status: "skipped", reason: "missing_email" };
  }
  await sendResendEmail({
    to: orderPlan.email,
    ...buildOrderPlanConfirmation(orderPlan),
    replyTo: config.mailgun.forwardRepliesTo,
  });
  return { status: "sent" };
};

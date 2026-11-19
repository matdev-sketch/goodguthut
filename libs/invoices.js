import { getSubscriptionDeliveryPricing, isPrepaidSubscription } from "@/libs/prepaid-subscriptions";
import config from "@/config";
import { emailTemplate } from "@/libs/emailTemplate";
import { createInvoicePdf, getInvoiceDocumentLabel, getInvoicePdfFilename } from "@/libs/invoice-pdf";
import { getInvoiceSettings } from "@/libs/invoice-settings";
import { assertOrderInventoryCanFulfill } from "@/libs/inventory";
import connectMongo from "@/libs/mongoose";
import { sendResendEmail } from "@/libs/resend";
import Invoice from "@/models/Invoice";
import InvoiceCounter from "@/models/InvoiceCounter";
import OrderPlan from "@/models/OrderPlan";
import Sku from "@/models/Sku";
import Subscription from "@/models/Subscription";

export const INVOICE_SELLER_NAME = "The Living Element LLP";

const escapeHtml = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const toDateKey = (value = new Date()) => {
  const date = value ? new Date(value) : new Date();

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
};

const roundMoney = (value = 0) => Math.round(Number(value || 0) * 100) / 100;

const normalizeStateCode = (value = "") =>
  String(value || "")
    .trim()
    .replace(/\D/g, "")
    .slice(0, 2);

const INDIAN_STATE_CODES = [
  ["andhra pradesh", "37"],
  ["arunachal pradesh", "12"],
  ["assam", "18"],
  ["bihar", "10"],
  ["chhattisgarh", "22"],
  ["delhi", "07"],
  ["goa", "30"],
  ["gujarat", "24"],
  ["haryana", "06"],
  ["himachal pradesh", "02"],
  ["jharkhand", "20"],
  ["karnataka", "29"],
  ["kerala", "32"],
  ["madhya pradesh", "23"],
  ["maharashtra", "27"],
  ["manipur", "14"],
  ["meghalaya", "17"],
  ["mizoram", "15"],
  ["nagaland", "13"],
  ["odisha", "21"],
  ["punjab", "03"],
  ["rajasthan", "08"],
  ["sikkim", "11"],
  ["tamil nadu", "33"],
  ["telangana", "36"],
  ["tripura", "16"],
  ["uttar pradesh", "09"],
  ["uttarakhand", "05"],
  ["west bengal", "19"],
];

const inferIndianStateFromAddress = (address = "") => {
  const normalized = String(address || "").toLowerCase();
  const match = INDIAN_STATE_CODES.find(([state]) => normalized.includes(state));

  return match ? { state: match[0].replace(/\b\w/g, (char) => char.toUpperCase()), stateCode: match[1] } : {};
};

const getGstTreatment = ({ sellerGstin = "", sellerStateCode = "", customerStateCode = "" }) => {
  if (!sellerGstin) {
    return "not_configured";
  }

  const sellerCode = normalizeStateCode(sellerStateCode);
  const customerCode = normalizeStateCode(customerStateCode);

  if (!sellerCode || !customerCode) {
    return "unknown_place";
  }

  return sellerCode === customerCode ? "intra_state" : "inter_state";
};

const calculateTaxAmounts = ({ taxableAmount = 0, gstRate = 0, gstTreatment = "not_configured" }) => {
  const taxable = roundMoney(taxableAmount);
  const rate = Math.max(0, Number(gstRate || 0));

  if (taxable <= 0 || rate <= 0 || gstTreatment === "not_configured" || gstTreatment === "unknown_place") {
    return {
      taxableAmount: taxable,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
    };
  }

  if (gstTreatment === "intra_state") {
    const halfTax = roundMoney((taxable * rate) / 100 / 2);

    return {
      taxableAmount: taxable,
      cgstAmount: halfTax,
      sgstAmount: halfTax,
      igstAmount: 0,
    };
  }

  return {
    taxableAmount: taxable,
    cgstAmount: 0,
    sgstAmount: 0,
    igstAmount: roundMoney((taxable * rate) / 100),
  };
};

const normalizeItems = ({ items = [], skuMap = new Map(), gstTreatment = "not_configured" } = {}) =>
  (Array.isArray(items) ? items : [])
    .filter((item) => Number(item?.quantity || 0) > 0)
    .map((item) => {
      const sku = String(item.sku || "").trim().toUpperCase();
      const skuConfig = skuMap.get(sku) || {};
      const lineTotal = roundMoney(
        item.lineTotal || Number(item.unitPrice || 0) * Number(item.quantity || 0)
      );
      const tax = calculateTaxAmounts({
        taxableAmount: lineTotal,
        gstRate: skuConfig.gstRate || item.gstRate || 0,
        gstTreatment,
      });

      return {
        sku,
        productName: String(item.productName || item.name || item.sku || "Item").trim(),
        quantity: Number(item.quantity || 0),
        unitPrice: roundMoney(item.unitPrice || 0),
        lineTotal,
        hsnCode: String(skuConfig.hsnCode || item.hsnCode || "").trim(),
        gstRate: Number(skuConfig.gstRate || item.gstRate || 0),
        ...tax,
      };
    });

const getNextInvoiceNumber = async (date = new Date()) => {
  const year = new Date(date).getFullYear();
  const key = `TLE-${year}`;
  const counter = await InvoiceCounter.findOneAndUpdate(
    { key },
    { $inc: { sequence: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );

  return `${key}-${String(counter.sequence).padStart(4, "0")}`;
};

export const sendInvoiceEmail = async ({ invoice }) => {
  if (!invoice) return { status: "skipped", reason: "missing_invoice" };
  if (!invoice.customer?.email?.trim()) {
    invoice.emailStatus = "skipped";
    invoice.emailError = "Missing customer email.";
    invoice.emailLastAttemptAt = new Date();
    await invoice.save();
    return { status: "skipped", reason: "missing_email" };
  }

  invoice.emailLastAttemptAt = new Date();

  try {
    const document = await createInvoicePdf(invoice);
    const label = getInvoiceDocumentLabel(invoice);
    const title = `${label} ${invoice.invoiceNumber}`;
    const greeting = invoice.customer.name ? `Hello ${invoice.customer.name},` : "Hello,";
    const attachmentNote = `Your ${label.toLowerCase()} for your delivered Good Gut Hut order is attached as a PDF.`;
    await sendResendEmail({
      to: invoice.customer.email,
      subject: `${title} | Good Gut Hut`,
      text: `${greeting}\n\nThanks for choosing Good Gut! ${attachmentNote}`,
      html: emailTemplate({
        title,
        subtitle: "Thanks for choosing Good Gut!",
        contentHtml: `<p>${escapeHtml(greeting)}</p><p>${escapeHtml(attachmentNote)}</p>`,
        footer: `Need help? Email ${config.mailgun.supportEmail}.`,
        logoUrl: `https://${config.domainName}/icon.png`,
      }),
      replyTo: config.mailgun.forwardRepliesTo,
      attachments: [{
        filename: getInvoicePdfFilename(invoice),
        content: document.toString("base64"),
      }],
    });

    invoice.emailStatus = "sent";
    invoice.emailSentAt = new Date();
    invoice.emailError = "";
    await invoice.save();
    return { status: "sent" };
  } catch (error) {
    invoice.emailStatus = "failed";
    invoice.emailError = error.message || "Could not send invoice email.";
    await invoice.save();
    return { status: "failed", error: invoice.emailError };
  }
};

const skipInvoiceEmail = async ({ invoice }) => {
  invoice.emailStatus = "skipped";
  invoice.emailError = "Email disabled by admin.";
  invoice.emailLastAttemptAt = new Date();
  await invoice.save();
  return { status: "skipped", reason: "admin_disabled" };
};

const createInvoiceFromSnapshot = async ({
  source,
  customer,
  currency = "INR",
  items = [],
  subtotal = 0,
  discountAmount = 0,
  processingFee = 0,
  smallCartFee = 0,
  deliveryFee = 0,
  deliveryFeeBeforePerks = 0,
  appliedPerks = [],
  total = 0,
  paymentStatus = "",
  deliveredAt = new Date(),
}) => {
  await connectMongo();

  const sourceQuery = {
    "source.type": source.type,
    "source.id": source.id,
    "source.deliveryKey": source.deliveryKey,
  };
  const existingInvoice = await Invoice.findOne(sourceQuery);

  if (existingInvoice) {
    return { invoice: existingInvoice, created: false };
  }

  const [settings, skuDocs] = await Promise.all([
    getInvoiceSettings(),
    Sku.find({}),
  ]);
  const skuMap = new Map(
    skuDocs.map((sku) => [
      String(sku.sku || "").trim().toUpperCase(),
      {
        hsnCode: String(sku.hsnCode || "").trim(),
        gstRate: Number(sku.gstRate || 0),
      },
    ])
  );
  const seller = {
    legalName: settings.sellerLegalName || INVOICE_SELLER_NAME,
    address: settings.sellerAddress || "",
    addressLine2: settings.sellerAddressLine2 || "",
    placeId: settings.sellerPlaceId || "",
    state: settings.sellerState || "",
    stateCode: settings.sellerStateCode || "",
    gstin: settings.sellerGstin || "",
  };
  const normalizedCustomer = {
    name: customer.name || "",
    email: customer.email || "",
    phone: customer.phone || "",
    address: customer.address || "",
    state: customer.state || inferIndianStateFromAddress(customer.address).state || "",
    stateCode:
      normalizeStateCode(customer.stateCode) ||
      inferIndianStateFromAddress(customer.address).stateCode ||
      "",
  };
  const gstTreatment = getGstTreatment({
    sellerGstin: seller.gstin,
    sellerStateCode: seller.stateCode,
    customerStateCode: normalizedCustomer.stateCode,
  });
  const invoiceItems = normalizeItems({ items, skuMap, gstTreatment });
  const deliveryTax = {
    hsnSac: settings.deliveryHsnSac || "",
    gstRate: Number(settings.deliveryGstRate || 0),
    ...calculateTaxAmounts({
      taxableAmount: deliveryFee,
      gstRate: settings.deliveryGstRate,
      gstTreatment,
    }),
  };
  const itemTaxTotals = invoiceItems.reduce(
    (totals, item) => ({
      taxableAmount: roundMoney(totals.taxableAmount + Number(item.taxableAmount || 0)),
      cgstAmount: roundMoney(totals.cgstAmount + Number(item.cgstAmount || 0)),
      sgstAmount: roundMoney(totals.sgstAmount + Number(item.sgstAmount || 0)),
      igstAmount: roundMoney(totals.igstAmount + Number(item.igstAmount || 0)),
    }),
    { taxableAmount: 0, cgstAmount: 0, sgstAmount: 0, igstAmount: 0 }
  );
  const taxSummary = {
    taxableAmount: roundMoney(itemTaxTotals.taxableAmount + Number(deliveryTax.taxableAmount || 0)),
    cgstAmount: roundMoney(itemTaxTotals.cgstAmount + Number(deliveryTax.cgstAmount || 0)),
    sgstAmount: roundMoney(itemTaxTotals.sgstAmount + Number(deliveryTax.sgstAmount || 0)),
    igstAmount: roundMoney(itemTaxTotals.igstAmount + Number(deliveryTax.igstAmount || 0)),
    totalTaxAmount: 0,
    placeOfSupply:
      normalizedCustomer.state ||
      (normalizedCustomer.stateCode ? `State code ${normalizedCustomer.stateCode}` : ""),
    placeOfSupplyStateCode: normalizedCustomer.stateCode,
    gstTreatment,
  };
  taxSummary.totalTaxAmount = roundMoney(
    taxSummary.cgstAmount + taxSummary.sgstAmount + taxSummary.igstAmount
  );
  const invoiceDate = new Date();
  const normalizedTotal = Number(total || 0);
  const snapshot = {
    invoiceNumber: await getNextInvoiceNumber(invoiceDate),
    sellerName: seller.legalName,
    seller,
    invoiceLabel: getInvoiceDocumentLabel({ seller, taxSummary }),
    snapshotVersion: 2,
    source,
    customer: normalizedCustomer,
    currency,
    items: invoiceItems,
    subtotal: Number(subtotal || 0),
    discountAmount: Number(discountAmount || 0),
    processingFee: Number(processingFee || 0),
    smallCartFee: Number(smallCartFee || 0),
    deliveryFee: Number(deliveryFee || 0),
    deliveryFeeBeforePerks: Number(deliveryFeeBeforePerks || deliveryFee || 0),
    appliedPerks: Array.isArray(appliedPerks) ? appliedPerks : [],
    deliveryTax,
    taxSummary,
    total: normalizedTotal,
    grandTotal: roundMoney(normalizedTotal + taxSummary.totalTaxAmount),
    deliveredAt,
    paymentStatus,
    invoiceDate,
    computerGeneratedText: settings.computerGeneratedText,
    emailStatus: "pending",
  };
  try {
    const invoice = await Invoice.create(snapshot);
    return { invoice, created: true };
  } catch (error) {
    if (error.code !== 11000) throw error;
    const invoice = await Invoice.findOne(sourceQuery);
    if (!invoice) throw error;
    return { invoice, created: false };
  }
};

export const createAndSendPreorderInvoice = async ({ preorder, sendEmail = true }) => {
  const deliveredAt = preorder.deliveredAt || new Date();
  const { invoice, created } = await createInvoiceFromSnapshot({
    source: {
      type: "preorder",
      id: String(preorder.id || preorder._id),
      label: preorder.preorderWindowLabel || "Preorder",
      orderNumber: preorder.orderNumber || "",
      deliveryKey: "final",
    },
    customer: {
      name: preorder.customerName || "",
      email: preorder.email || "",
      phone: preorder.phone || "",
      address:
        preorder.fulfillmentMethod === "pickup"
          ? preorder.pickupAddressSnapshot || preorder.pickupDoorNumber || ""
          : preorder.normalizedDeliveryAddress || preorder.address || "",
    },
    currency: preorder.currency || preorder.payment?.currency || "INR",
    items: preorder.items || [],
    subtotal: preorder.subtotal,
    discountAmount: preorder.discount?.discountAmount || 0,
    smallCartFee: preorder.smallCartFee || 0,
    deliveryFee: preorder.deliveryFee,
    deliveryFeeBeforePerks: preorder.deliveryFeeBeforePerks,
    appliedPerks: preorder.appliedPerks,
    total: preorder.total ?? preorder.payment?.amount ?? preorder.subtotal,
    paymentStatus: preorder.payment?.status || "",
    deliveredAt,
  });
  const emailDelivery = created
    ? sendEmail
      ? await sendInvoiceEmail({ invoice })
      : await skipInvoiceEmail({ invoice })
    : { status: "already_created" };

  return { invoice, created, emailDelivery };
};

export const createAndSendOrderPlanInvoice = async ({
  orderPlan,
  deliveryDate = "",
  sendEmail = true,
}) => {
  const deliveredAt = orderPlan.deliveredAt || new Date();
  const recurringDeliveryKey = toDateKey(deliveryDate || orderPlan.nextDeliveryDate || deliveredAt);
  const prepaid = isPrepaidSubscription(orderPlan);
  const cyclePricing = prepaid ? getSubscriptionDeliveryPricing(orderPlan, recurringDeliveryKey) : null;
  const { invoice, created } = await createInvoiceFromSnapshot({
    source: {
      type: "order_plan",
      id: String(orderPlan.id || orderPlan._id),
      label: orderPlan.mode === "recurring" ? "Subscription" : "One-time order",
      orderNumber: orderPlan.orderNumber || "",
      deliveryKey: orderPlan.mode === "recurring" ? recurringDeliveryKey : "final",
    },
    customer: {
      name: orderPlan.name || "",
      email: orderPlan.email || "",
      phone: orderPlan.phone || "",
      address: orderPlan.normalizedDeliveryAddress || orderPlan.address || "",
    },
    currency: orderPlan.currency || orderPlan.payment?.currency || "INR",
    items: orderPlan.items || [],
    subtotal: cyclePricing?.subtotal ?? orderPlan.subtotal,
    processingFee: cyclePricing?.processingFee || 0,
    discountAmount: cyclePricing?.discountAmount ?? (orderPlan.discount?.discountAmount || 0),
    smallCartFee: orderPlan.smallCartFee || 0,
    deliveryFee: orderPlan.deliveryFee,
    deliveryFeeBeforePerks: orderPlan.deliveryFeeBeforePerks,
    appliedPerks: orderPlan.appliedPerks,
    total: cyclePricing?.total ?? orderPlan.total ?? orderPlan.payment?.amount ?? orderPlan.subtotal,
    paymentStatus: orderPlan.payment?.status || "",
    deliveredAt,
  });
  const emailDelivery = created
    ? sendEmail
      ? await sendInvoiceEmail({ invoice })
      : await skipInvoiceEmail({ invoice })
    : { status: "already_created" };

  return { invoice, created, emailDelivery };
};

export const createAndSendSubscriptionInvoice = async ({
  subscription,
  deliveryDate,
  deliveredAt = new Date(),
  oldestProductionDate = "",
}) => {
  await assertOrderInventoryCanFulfill(subscription, deliveredAt, oldestProductionDate);
  const deliveryKey = toDateKey(deliveryDate || deliveredAt);
  const { invoice, created } = await createInvoiceFromSnapshot({
    source: {
      type: "subscription",
      id: String(subscription.id || subscription._id),
      label: "Subscription",
      deliveryKey,
    },
    customer: {
      name: subscription.name || "",
      email: subscription.email || "",
      phone: subscription.phone || "",
      address: subscription.normalizedDeliveryAddress || subscription.address || "",
    },
    currency: subscription.currency || subscription.billing?.currency || "INR",
    items: subscription.items || [],
    subtotal: subscription.subtotal,
    deliveryFee: subscription.deliveryFee,
    total: subscription.total ?? subscription.billing?.amount ?? subscription.subtotal,
    paymentStatus: Number(subscription.billing?.paidCount) > 0 ? "paid" : "",
    deliveredAt,
  });
  const emailDelivery = created ? await sendInvoiceEmail({ invoice }) : { status: "already_created" };

  return { invoice, created, emailDelivery };
};

export const createAndSendRouteDeliveryInvoice = async ({
  sourceType,
  sourceId,
  deliveryDate,
  deliveredAt = new Date(),
  oldestProductionDate = "",
}) => {
  await connectMongo();

  if (sourceType === "subscription") {
    const subscription = await Subscription.findById(sourceId);

    if (!subscription) {
      throw new Error("Subscription not found.");
    }

    return createAndSendSubscriptionInvoice({ subscription, deliveryDate, deliveredAt, oldestProductionDate });
  }

  if (sourceType === "order_plan") {
    const orderPlan = await OrderPlan.findById(sourceId);

    if (!orderPlan) {
      throw new Error("Order not found.");
    }

    const dispatchedAt = orderPlan.status === "shipped" ? orderPlan.shipment?.shippedAt : null;
    await assertOrderInventoryCanFulfill(
      orderPlan,
      dispatchedAt || new Date(),
      dispatchedAt && orderPlan.shipment?.oldestProductionDate || oldestProductionDate
    );
    orderPlan.deliveredAt = deliveredAt;
    return createAndSendOrderPlanInvoice({ orderPlan, deliveryDate });
  }

  throw new Error("Unsupported delivery source.");
};

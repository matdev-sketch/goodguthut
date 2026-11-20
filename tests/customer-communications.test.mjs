import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const load = (path, dependencies, exports) => {
  const source = readFileSync(new URL(path, import.meta.url), "utf8")
    .replace(/import\s+[\s\S]*?from\s+["'][^"']+["'];/g, "")
    .replace(/export\s+(?=(const|async function|function)\b)/g, "");
  return new Function(...Object.keys(dependencies), `${source}\nreturn { ${exports.join(", ")} };`)(...Object.values(dependencies));
};

const config = { mailgun: { supportEmail: "support@example.com" }, domainName: "example.com" };
const emailTemplate = ({ contentHtml }) => contentHtml;
const { buildOrderPlanConfirmation } = load("../libs/order-plan-notifications.js",
  { config, emailTemplate, formatSubscriptionDate: (date) => date || "" },
  ["buildOrderPlanConfirmation"]);
const { createInvoicePdf, getInvoiceDocumentLabel, getInvoicePdfFilename, invoicePdfResponse } = load(
  "../libs/invoice-pdf.js", { PDFDocument, StandardFonts, rgb },
  ["createInvoicePdf", "getInvoiceDocumentLabel", "getInvoicePdfFilename", "invoicePdfResponse"]);

test("confirmation has a paid receipt only when payment was collected", () => {
  const order = {
    orderNumber: "GGH-TEST-001", name: "Test <customer>", address: "Bengaluru",
    currency: "INR", total: 445, smallCartFee: 25, items: [{ productName: "Kanji", quantity: 2 }],
  };
  const paid = buildOrderPlanConfirmation({ ...order, payment: { status: "paid" } });
  assert.match(paid.text, /Paid INR 445.00 \(includes INR 25.00 small cart fee\)/);
  assert.match(paid.html, /Test &lt;customer&gt;/);
  for (const flags of [
    { payment: { status: "pending" } },
    { payment: { status: "not_required" } },
    { payment: { status: "paid" }, total: 0 },
    { payment: { status: "paid" }, adminOrderKind: "sample" },
  ]) {
    const confirmation = buildOrderPlanConfirmation({ ...order, ...flags });
    for (const body of [confirmation.text, confirmation.html]) {
      assert.match(body, /What's in your bag/);
      assert.match(body, /4–5 working days/);
      assert.doesNotMatch(body, /\bPaid\b|INR|small cart fee/i);
    }
  }
});

const getAdminNotificationFixture = ({ env = {}, supportEmail = "support@example.com", sendError } = {}) => {
  const process = { env };
  const { getAdminEmails } = load("../libs/admin.js", { process }, ["getAdminEmails"]);
  const sent = [];
  const notifications = load("../libs/admin-order-notifications.js", {
    process, getAdminEmails, emailTemplate,
    config: { ...config, mailgun: { supportEmail } },
    formatSubscriptionCadence: (cadence) => cadence || "weekly",
    formatSubscriptionDate: (date) => date || "",
    formatSubscriptionDuration: (weeks) => `${weeks} weeks`,
    console: { error: () => {} },
    sendResendEmail: async (payload) => {
      if (sendError) throw sendError;
      sent.push(payload);
    },
  }, ["sendAdminOrderPlanConfirmedEmail", "sendAdminPreorderConfirmedEmail", "notifyAdminsOfPlacedOrder", "notifyAdminsOfPlacedPreorder"]);
  return { sent, ...notifications };
};

const adminOrder = {
  _id: "shared-test-id",
  orderNumber: "GGH-001",
  paymentType: "one_time",
  mode: "one_time",
  name: "Test <customer>",
  currency: "INR",
  total: 650,
  items: [{ productName: "Ginger & Lime", quantity: 3 }, { sku: "KANJI-01", quantity: 2 }],
};

test("admin order alert lists the items and exact amount received", async () => {
  const { sendAdminOrderPlanConfirmedEmail, sendAdminPreorderConfirmedEmail, sent } = getAdminNotificationFixture({
    env: { ADMIN_ORDER_NOTIFICATION_EMAILS: " first@example.com, second@example.com ", ADMINS: "admin@example.com" },
  });
  const paidOrder = { ...adminOrder, payment: { status: "paid", amount: 637.5, paidAt: new Date("2026-11-20T08:00:00Z") } };
  await sendAdminOrderPlanConfirmedEmail({ orderPlan: paidOrder });
  await sendAdminOrderPlanConfirmedEmail({ orderPlan: { ...paidOrder } });
  await sendAdminPreorderConfirmedEmail({ preorder: { ...paidOrder, fulfillmentMethod: "pickup" } });

  for (const email of sent) {
    assert.deepEqual(email.to, ["first@example.com", "second@example.com"]);
    assert.match(email.subject, /payment confirmed.*GGH-001/);
    assert.match(email.text, /Items: Ginger & Lime x 3, KANJI-01 x 2/);
    assert.match(email.text, /Amount received: INR 637\.50/);
    assert.match(email.html, /<td>Amount received<\/td><td>INR 637\.50<\/td>/);
    assert.match(email.html, /Ginger &amp; Lime.*3<\/li>/);
    assert.doesNotMatch(email.text, /650\.00/);
  }
  assert.equal(sent[0].idempotencyKey, "admin-order-plan-shared-test-id");
  assert.equal(sent[1].idempotencyKey, sent[0].idempotencyKey);
  assert.equal(sent[2].idempotencyKey, "admin-preorder-shared-test-id");

  await sendAdminOrderPlanConfirmedEmail({
    orderPlan: { ...adminOrder, payment: { status: "paid", amount: 0, $isDefault: (path) => path === "amount" } },
  });
  assert.match(sent[3].text, /Amount received: INR 650\.00/);
});

test("never-collect, sample, and free-order alerts show zero received", async () => {
  const { sendAdminOrderPlanConfirmedEmail, sent } = getAdminNotificationFixture();
  const flags = [
    { payment: { provider: "manual", status: "not_required", amount: 0 } },
    { adminOrderKind: "sample", payment: { status: "paid", amount: 650 } },
    { payment: { status: "not_required", amount: 650 } },
    { payment: { status: "paid", amount: 0 } },
  ];
  for (const overrides of flags) {
    await sendAdminOrderPlanConfirmedEmail({ orderPlan: { ...adminOrder, ...overrides } });
  }

  for (const email of sent) {
    assert.match(email.subject, /new order GGH-001/);
    assert.match(email.text, /Amount received: INR 0\.00/);
    assert.match(email.html, /<td>Amount received<\/td><td>INR 0\.00<\/td>/);
    assert.doesNotMatch(email.text, /Amount to collect|650\.00|Paid at/);
  }
  assert.deepEqual(sent[0].to, ["support@example.com"]);
  assert.match(sent[0].text, /Payment status: Never collect/);
  assert.match(sent[1].text, /Payment status: Never collect/);
});

test("unpaid order alerts distinguish money received from the outstanding amount", async () => {
  const { sendAdminOrderPlanConfirmedEmail, sendAdminPreorderConfirmedEmail, sent } = getAdminNotificationFixture({
    env: { ADMINS: '["admin@example.com"]' },
  });
  await sendAdminOrderPlanConfirmedEmail({
    orderPlan: { ...adminOrder, payment: { provider: "manual", status: "pending", amount: 650 } },
  });
  await sendAdminPreorderConfirmedEmail({
    preorder: { ...adminOrder, status: "pending", payment: { provider: "", status: "not_required", amount: 650 } },
  });
  for (const email of sent) {
    assert.deepEqual(email.to, ["admin@example.com"]);
    assert.match(email.text, /Amount received: INR 0\.00/);
    assert.match(email.text, /Amount to collect: INR 650\.00/);
    assert.match(email.html, /<td>Amount to collect<\/td><td>INR 650\.00<\/td>/);
  }
  assert.match(sent[0].subject, /new order GGH-001/);
  assert.match(sent[0].text, /Payment status: Collect later/);
  assert.match(sent[1].subject, /new preorder GGH-001/);
  assert.match(sent[1].text, /Payment status: Awaiting payment/);
});

test("admin subscription alerts total prepaid amounts once and legacy charges by paid cycle", async () => {
  const { sendAdminOrderPlanConfirmedEmail, sent } = getAdminNotificationFixture();
  const subscription = { ...adminOrder, mode: "recurring", durationWeeks: 4, cadence: "weekly" };
  await sendAdminOrderPlanConfirmedEmail({
    orderPlan: { ...subscription, payment: { status: "paid", amount: 650, paidCount: 4 } },
  });
  await sendAdminOrderPlanConfirmedEmail({
    orderPlan: { ...subscription, paymentType: "recurring", payment: { status: "active", amount: 100, paidCount: 2 } },
  });
  await sendAdminOrderPlanConfirmedEmail({
    orderPlan: { ...subscription, paymentType: "recurring", payment: { status: "authenticated", amount: 100, paidCount: 0 } },
  });
  assert.match(sent[0].text, /Amount received: INR 650\.00/);
  assert.match(sent[0].text, /Items per delivery: Ginger & Lime x 3/);
  assert.match(sent[1].text, /Amount received: INR 200\.00/);
  assert.match(sent[2].text, /Amount received: INR 0\.00/);
  assert.doesNotMatch(sent[2].subject, /payment confirmed/);
});

test("admin alerts record only accepted sends and skip already-sent orders", async () => {
  let saved = 0;
  const record = () => ({ ...adminOrder, notifications: {}, save: async () => { saved++; } });
  const { notifyAdminsOfPlacedOrder, notifyAdminsOfPlacedPreorder, sent } = getAdminNotificationFixture();
  const orderPlan = record();
  assert.equal(await notifyAdminsOfPlacedOrder({ orderPlan }), true);
  assert.equal(await notifyAdminsOfPlacedOrder({ orderPlan }), true);
  assert.equal(await notifyAdminsOfPlacedPreorder({ preorder: record() }), true);
  assert.ok(orderPlan.notifications.adminOrderEmailSentAt instanceof Date);
  assert.equal(sent.length, 2);
  assert.equal(saved, 2);

  for (const options of [{ supportEmail: "" }, { sendError: new Error("Provider unavailable") }]) {
    const fixture = getAdminNotificationFixture(options);
    const unsent = record();
    assert.equal(await fixture.notifyAdminsOfPlacedOrder({ orderPlan: unsent }), false);
    assert.equal(unsent.notifications.adminOrderEmailSentAt, undefined);
    assert.equal(fixture.sent.length, 0);
  }
  assert.equal(saved, 2);
});

test("a send-time estimate is two hours later and rendered in India time", () => {
  const { getEstimatedArrivalAt, formatShipmentArrival } = load("../libs/shipment-eta.js", {},
    ["getEstimatedArrivalAt", "formatShipmentArrival"]);
  const eta = getEstimatedArrivalAt(new Date("2026-11-18T18:00:00Z"));
  assert.equal(eta.toISOString(), "2026-11-18T20:00:00.000Z");
  assert.match(formatShipmentArrival(eta), /19 Nov 2026.*1:30/i);
});

const taxInvoice = {
  invoiceNumber: "TLE-2026-0064",
  invoiceDate: "2026-11-18T08:30:00Z",
  deliveredAt: "2026-11-18T08:00:00Z",
  seller: { legalName: "Example LLP", address: "Test road Bengaluru", gstin: "29TESTP0000A1Z0" },
  customer: { name: "Customer", email: "customer@example.com", address: "Test Colony", phone: "9999999999" },
  source: { orderNumber: "GGH-TEST-0064" },
  paymentStatus: "paid",
  items: Array.from({ length: 50 }, (_, index) => ({
    sku: `KANJI-${index}`, productName: "Example fermented drink with a long product name",
    quantity: 3, unitPrice: 88, lineTotal: 264, gstRate: 5,
  })),
  taxSummary: { gstTreatment: "intra_state", placeOfSupply: "Karnataka", taxableAmount: 13200 },
  subtotal: 13200,
  grandTotal: 13860,
};

test("delivered invoice email contains a valid paginated PDF attachment", async () => {
  let sent;
  const { sendInvoiceEmail } = load("../libs/invoices.js", {
    config, emailTemplate, createInvoicePdf, getInvoiceDocumentLabel, getInvoicePdfFilename,
    sendResendEmail: async (payload) => { sent = payload; },
  }, ["sendInvoiceEmail"]);
  const invoice = { ...taxInvoice, save: async () => {} };
  assert.deepEqual(await sendInvoiceEmail({ invoice }), { status: "sent" });
  assert.match(sent.subject, /Tax Invoice TLE-2026-0064/);
  const [attachment] = sent.attachments;
  assert.equal(attachment.filename, "TLE-2026-0064.pdf");
  const pdf = await PDFDocument.load(Buffer.from(attachment.content, "base64"));
  assert.equal(pdf.getTitle(), "Tax Invoice TLE-2026-0064");
  assert.ok(pdf.getPageCount() > 1);
  assert.equal(getInvoiceDocumentLabel({ ...taxInvoice, seller: { gstin: "", address: "Bengaluru" } }), "Invoice");
  assert.equal(getInvoiceDocumentLabel({ ...taxInvoice, taxSummary: { gstTreatment: "unknown_place" } }), "Invoice");
});

test("a customer PDF download requires matching contact and invoice ownership", async () => {
  let invoiceQuery;
  let orderContactMatches = false;
  let invoiceMatches = false;
  const { POST } = load("../app/api/order-tracking/route.js", {
    NextResponse: { json: Response.json },
    connectMongo: async () => {},
    Preorder: { findOne: async () => null },
    OrderPlan: { findOne: async () => ({ id: "order-object-id" }) },
    Invoice: { findOne: (query) => {
      invoiceQuery = query;
      return { lean: async () => invoiceMatches ? taxInvoice : null };
    } },
    enforceBrowserOrigin: () => null,
    readJsonBody: async () => ({ orderNumber: "GGH-TEST-0064", contact: "9999999999", invoiceNumber: taxInvoice.invoiceNumber }),
    isValidTrackingOrderNumber: () => true,
    isValidTrackingContact: () => true,
    normalizeTrackingOrderNumber: (value) => value,
    doesContactMatchOrder: () => orderContactMatches,
    logAbuseEvent: () => {},
    jsonError: (error, status) => Response.json({ error }, { status }),
    invoicePdfResponse,
  }, ["POST"]);
  assert.equal((await POST({})).status, 404);
  assert.equal(invoiceQuery, undefined);
  orderContactMatches = true;
  assert.equal((await POST({})).status, 404);
  assert.equal(invoiceQuery["source.id"], "order-object-id");
  assert.equal(invoiceQuery["source.type"], "order_plan");
  invoiceMatches = true;
  const response = await POST({});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});

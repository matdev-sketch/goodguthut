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

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const WIDTH = 595.28;
const HEIGHT = 841.89;
const MARGIN = 42;
const INK = rgb(0.12, 0.23, 0.18);
const MUTED = rgb(0.30, 0.38, 0.33);
const PALE = rgb(0.94, 0.96, 0.92);
const LINE = rgb(0.86, 0.89, 0.84);
const WHITE = rgb(1, 1, 1);
const KNOWN_GST_TREATMENTS = new Set(["intra_state", "inter_state"]);
const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;

export const getInvoiceDocumentLabel = (invoice) =>
  GSTIN_PATTERN.test(invoice.seller?.gstin || "") &&
  invoice.seller?.address &&
  KNOWN_GST_TREATMENTS.has(invoice.taxSummary?.gstTreatment)
    ? "Tax Invoice"
    : "Invoice";

export const getInvoicePdfFilename = (invoice) => {
  const reference = String(invoice.invoiceNumber || "").replace(/[^A-Za-z0-9._-]/g, "-");
  return `${reference || "good-gut-invoice"}.pdf`;
};

const dateLabel = (value) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(date);
};

const PAYMENT_LABELS = {
  paid: "Paid",
  pending: "Payment pending",
  not_required: "No payment required",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

// The PDF standard fonts cover Latin text. Preserve available accents and use
// an explicit replacement glyph for characters those fonts cannot represent.
const printable = (value, font) => Array.from(String(value ?? "").replace(/\s+/g, " ").trim())
  .map((character) => {
    try {
      font.encodeText(character);
      return character;
    } catch {
      return "?";
    }
  })
  .join("");

const wrap = (value, width, font, size) => {
  const words = printable(value, font).split(" ");
  const lines = [];
  let line = "";
  for (const word of words) {
    const joined = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(joined, size) <= width) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const character of word) {
      if (font.widthOfTextAtSize(line + character, size) > width) {
        lines.push(line);
        line = "";
      }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines;
};

export const createInvoicePdf = async (invoice) => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const title = getInvoiceDocumentLabel(invoice);
  const number = invoice.invoiceNumber || "";
  const seller = invoice.seller || {};
  const customer = invoice.customer || {};
  const tax = invoice.taxSummary || {};
  const hasGst = title === "Tax Invoice";
  const currency = invoice.currency || "INR";
  const amount = (value) => Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const sellerName = seller.legalName || invoice.sellerName || "Good Gut Hut";
  const columns = hasGst
    ? [
        { x: MARGIN + 12, label: "Item" },
        { x: 303, label: "HSN" },
        { end: 379, label: "Qty" },
        { end: 437, label: "Unit price" },
        { end: 477, label: "GST" },
        { end: WIDTH - MARGIN - 12, label: "Amount" },
      ]
    : [
        { x: MARGIN + 12, label: "Item" },
        { end: 392, label: "Qty" },
        { end: 456, label: "Unit price" },
        { end: WIDTH - MARGIN - 12, label: "Amount" },
      ];

  pdf.setTitle(`${title} ${number}`);
  pdf.setAuthor(sellerName);
  if (invoice.invoiceDate) {
    const date = new Date(invoice.invoiceDate);
    if (!Number.isNaN(date.getTime())) {
      pdf.setCreationDate(date);
      pdf.setModificationDate(date);
    }
  }

  let page;
  let y;
  const text = (value, x, baseline, size = 10, face = font, color = INK) => {
    const display = printable(value, face);
    if (display) page.drawText(display, { x, y: baseline, size, font: face, color });
  };
  const right = (value, edge, baseline, size = 10, face = font, color = INK) => {
    const display = printable(value, face);
    text(display, edge - face.widthOfTextAtSize(display, size), baseline, size, face, color);
  };
  const line = (baseline) => page.drawLine({
    start: { x: MARGIN, y: baseline },
    end: { x: WIDTH - MARGIN, y: baseline },
    color: LINE,
    thickness: 0.6,
  });

  const addPage = () => {
    page = pdf.addPage([WIDTH, HEIGHT]);
    page.drawRectangle({ x: 0, y: HEIGHT - 113, width: WIDTH, height: 113, color: INK });
    text("GOOD GUT HUT", MARGIN, HEIGHT - 35, 10, bold, WHITE);
    text(title, MARGIN, HEIGHT - 77, 30, bold, WHITE);
    right(number, WIDTH - MARGIN, HEIGHT - 54, 14, bold, WHITE);
    right(dateLabel(invoice.invoiceDate), WIDTH - MARGIN, HEIGHT - 76, 10, font, WHITE);
    y = HEIGHT - 145;
  };

  const drawContact = (label, details, x) => {
    text(label, x, y, 9, bold, MUTED);
    let cursor = y - 18;
    for (const detail of details.filter(Boolean)) {
      for (const entry of wrap(detail, 232, font, 10)) {
        text(entry, x, cursor);
        cursor -= 14;
      }
    }
    return cursor;
  };

  const drawColumns = () => {
    page.drawRectangle({ x: MARGIN, y: y - 22, width: WIDTH - MARGIN * 2, height: 22, color: PALE });
    for (const column of columns) {
      if (column.end) right(column.label, column.end, y - 15, 9, bold);
      else text(column.label, column.x, y - 15, 9, bold);
    }
    y -= 23;
  };

  addPage();
  y = Math.min(
    drawContact("FROM", [sellerName, seller.address, seller.addressLine2,
      [seller.state, seller.stateCode].filter(Boolean).join(" "),
      seller.gstin && `GSTIN ${seller.gstin}`], MARGIN),
    drawContact("BILL TO / DELIVER TO", [customer.name, customer.address, customer.email, customer.phone], 310),
  ) - 15;

  const metadata = [
    invoice.source?.orderNumber && `Order ${invoice.source.orderNumber}`,
    invoice.deliveredAt && `Delivered ${dateLabel(invoice.deliveredAt)}`,
    PAYMENT_LABELS[invoice.paymentStatus],
  ].filter(Boolean);
  text(metadata.join("  |  "), MARGIN, y, 10, bold);
  y -= 18;
  if (hasGst && tax.placeOfSupply) {
    text(`Place of supply: ${tax.placeOfSupply}${tax.placeOfSupplyStateCode ? ` (${tax.placeOfSupplyStateCode})` : ""}`, MARGIN, y, 9);
    y -= 14;
  }
  text(`Amounts in ${currency}`, MARGIN, y, 9, font, MUTED);
  y -= 11;
  drawColumns();

  const invoiceRows = [...(invoice.items || [])];
  if (hasGst && Number(invoice.deliveryFee) > 0) {
    invoiceRows.push({
      productName: "Delivery",
      quantity: 1,
      hsnCode: invoice.deliveryTax?.hsnSac,
      gstRate: invoice.deliveryTax?.gstRate,
      unitPrice: invoice.deliveryFee,
      lineTotal: invoice.deliveryFee,
    });
  }
  for (const item of invoiceRows) {
    const names = wrap(item.productName || item.sku || "Item", hasGst ? 235 : 285, font, 10);
    const skuLines = wrap(item.sku, hasGst ? 235 : 285, font, 8);
    const rowHeight = Math.max(28, names.length * 13 + skuLines.length * 11 + 10);
    if (y - rowHeight < 77) {
      addPage();
      drawColumns();
    }
    let baseline = y - 15;
    for (const name of names) {
      text(name, columns[0].x, baseline);
      baseline -= 13;
    }
    for (const sku of skuLines) {
      text(sku, columns[0].x, baseline, 8, font, MUTED);
      baseline -= 11;
    }
    const values = hasGst
      ? [item.hsnCode || "-", item.quantity, amount(item.unitPrice), `${item.gstRate || 0}%`, amount(item.lineTotal)]
      : [item.quantity, amount(item.unitPrice), amount(item.lineTotal)];
    columns.slice(1).forEach((column, index) => {
      if (column.end) right(values[index], column.end, y - 15);
      else text(values[index], column.x, y - 15, 9);
    });
    y -= rowHeight;
    line(y);
  }

  const totals = [
    ["Subtotal", invoice.subtotal],
    Number(invoice.discountAmount) > 0 && ["Discount", -invoice.discountAmount],
    Number(invoice.processingFee) > 0 && ["Processing fee", invoice.processingFee],
    Number(invoice.smallCartFee) > 0 && ["Small cart fee", invoice.smallCartFee],
    Number(invoice.deliveryFee) > 0 && ["Delivery", invoice.deliveryFee],
    hasGst && ["Taxable value", tax.taxableAmount],
    hasGst && Number(tax.cgstAmount) > 0 && ["CGST", tax.cgstAmount],
    hasGst && Number(tax.sgstAmount) > 0 && ["SGST", tax.sgstAmount],
    hasGst && Number(tax.igstAmount) > 0 && ["IGST", tax.igstAmount],
  ].filter(Boolean);
  const footnotes = [
    ...(hasGst ? [] : ["GST is not shown on this invoice."]),
    invoice.computerGeneratedText || "This is a computer-generated invoice.",
  ].flatMap((note) => wrap(note, WIDTH - MARGIN * 2, font, 9));
  if (y - totals.length * 16 - footnotes.length * 13 - 80 < 55) addPage();
  y -= 24;
  for (const [label, value] of totals) {
    text(label, 316, y);
    right(amount(value), WIDTH - MARGIN - 12, y);
    y -= 16;
  }
  y -= 8;
  page.drawRectangle({ x: 304, y: y - 11, width: WIDTH - MARGIN - 304, height: 27, color: PALE });
  text("Total", 316, y, 12, bold);
  right(`${currency} ${amount(invoice.grandTotal ?? invoice.total)}`, WIDTH - MARGIN - 12, y, 12, bold);
  y -= 34;
  for (const note of footnotes) {
    text(note, MARGIN, y, 9, font, MUTED);
    y -= 13;
  }

  const pages = pdf.getPages();
  pages.forEach((current, index) => {
    page = current;
    line(47);
    text(sellerName, MARGIN, 31, 8, font, MUTED);
    right(`Page ${index + 1} of ${pages.length}`, WIDTH - MARGIN, 31, 8, font, MUTED);
  });
  return Buffer.from(await pdf.save());
};

export const invoicePdfResponse = async (invoice) =>
  new Response(await createInvoicePdf(invoice), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${getInvoicePdfFilename(invoice)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });

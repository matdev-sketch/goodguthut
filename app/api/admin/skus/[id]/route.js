import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/libs/next-auth";
import { isAdminEmail } from "@/libs/admin";
import connectMongo from "@/libs/mongoose";
import Sku from "@/models/Sku";
import InventoryBatch from "@/models/InventoryBatch";
import SubscriptionCombo from "@/models/SubscriptionCombo";
import { normalizeSkuMaximumOrderQuantity, normalizeSkuPublicMetadata } from "@/libs/sku-catalog";
import { normalizeSkuEditorNumbers } from "@/libs/sku-editor-numbers";
import {
  removeCollatoKnowledgeDocument,
  syncCollatoKnowledgeDocument,
} from "@/libs/collato-knowledge";

const normalizeRecurringCutoffDate = (value = "") => {
  const normalized = String(value || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : "";
};

const normalizeGstRate = (value = 0) => {
  const rate = Number(value || 0);
  return Number.isFinite(rate) ? Math.max(0, Math.min(100, rate)) : 0;
};

const getAdminSession = async () => {
  const session = await getServerSession(authOptions);

  if (!session?.user) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  if (!isAdminEmail(session.user.email)) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }

  return { session };
};

const normalizeSkuUpdatePayload = (body = {}) => ({
  name: (body.name || "").trim(),
  notes: (body.notes || "").trim(),
  ...normalizeSkuPublicMetadata(body),
  ...(body.maximumOrderQuantity !== undefined && { maximumOrderQuantity: normalizeSkuMaximumOrderQuantity(body.maximumOrderQuantity) }),
  unitPrice: Math.max(0, Number(body.unitPrice || 0)),
  hsnCode: String(body.hsnCode || "").trim(),
  gstRate: normalizeGstRate(body.gstRate),
  status: body.status === "archived" ? "archived" : "active",
  skuType:
    body.isSeasonal === true || body.skuType === "seasonal"
      ? "seasonal"
      : "perennial",
  recurringCutoffDate: normalizeRecurringCutoffDate(body.recurringCutoffDate),
});

const normalizeSkuPatchPayload = (body) => {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new RangeError("Provide the product fields to update.");
  }

  const validated = { ...body, ...normalizeSkuEditorNumbers(body) };
  if (typeof body.maximumOrderQuantity === "string") {
    validated.maximumOrderQuantity = body.maximumOrderQuantity.trim();
  }

  const payload = Object.fromEntries(
    Object.entries(normalizeSkuUpdatePayload(validated)).filter(([field]) =>
      Object.hasOwn(body, field) || (field === "skuType" && Object.hasOwn(body, "isSeasonal"))
    )
  );
  if (Object.hasOwn(body, "inventoryBatchPrefix")) {
    const symbol = typeof body.inventoryBatchPrefix === "string" ? body.inventoryBatchPrefix.trim().toUpperCase() : null;
    if (symbol === null || (symbol && !/^[A-Z0-9]{4}$/.test(symbol))) {
      throw new RangeError("SKU symbol must contain four letters or digits, or be left blank.");
    }
    payload.inventoryBatchPrefix = symbol;
  }
  if (!Object.keys(payload).length) throw new RangeError("Provide at least one product field to update.");
  return payload;
};

export async function GET(_req, { params }) {
  const { error } = await getAdminSession();

  if (error) {
    return error;
  }

  await connectMongo();

  const sku = await Sku.findById(params.id);

  if (!sku) {
    return NextResponse.json({ error: "SKU not found." }, { status: 404 });
  }

  return NextResponse.json({ sku });
}

const saveSku = async (req, { params }, normalizePayload) => {
  const { error } = await getAdminSession();

  if (error) {
    return error;
  }

  await connectMongo();

  try {
    const payload = normalizePayload(await req.json());

    if (Object.hasOwn(payload, "name") && !payload.name) {
      return NextResponse.json({ error: "SKU name is required." }, { status: 400 });
    }

    const sku = await Sku.findByIdAndUpdate(params.id, payload, {
      new: true,
      runValidators: true,
    });

    if (!sku) {
      return NextResponse.json({ error: "SKU not found." }, { status: 404 });
    }
    await syncCollatoKnowledgeDocument({
      sourceType: "sku",
      id: sku.id,
      title: `SKU ${sku.sku || sku.name}`,
      data: sku,
    });

    return NextResponse.json({ sku });
  } catch (e) {
    if (e instanceof RangeError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error(e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
};

export async function PUT(req, context) {
  return saveSku(req, context, normalizeSkuUpdatePayload);
}

export async function PATCH(req, context) {
  return saveSku(req, context, normalizeSkuPatchPayload);
}

export async function DELETE(_req, { params }) {
  const { error } = await getAdminSession();

  if (error) {
    return error;
  }

  await connectMongo();

  try {
    const sku = await Sku.findById(params.id);

    if (!sku) {
      return NextResponse.json({ error: "SKU not found." }, { status: 404 });
    }

    const comboUsingSku = await SubscriptionCombo.exists({ "items.sku": sku.sku });

    if (comboUsingSku) {
      return NextResponse.json(
        { error: "Remove this SKU from all sets before deleting it." },
        { status: 409 }
      );
    }

    const hasInventoryHistory =
      Number(sku.inventoryOnHand || 0) > 0 ||
      Number(sku.inventoryReserved || 0) > 0 ||
      (await InventoryBatch.exists({ sku: sku._id }));
    if (hasInventoryHistory) {
      return NextResponse.json(
        { error: "Archive this SKU instead of deleting it because it has inventory history." },
        { status: 409 }
      );
    }

    await Sku.findByIdAndDelete(params.id);
    await removeCollatoKnowledgeDocument({ sourceType: "sku", id: sku.id });

    return NextResponse.json({ success: true });
  } catch (deleteError) {
    console.error(deleteError);
    return NextResponse.json({ error: deleteError.message }, { status: 500 });
  }
}


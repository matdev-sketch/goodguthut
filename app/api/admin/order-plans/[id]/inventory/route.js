import { NextResponse } from "next/server";
import { getAdminSessionState } from "@/libs/admin-auth";
import { calculateSmallCartFee } from "@/libs/cart-fee";
import { calculateDiscountAmount } from "@/libs/discount-codes";
import {
  commitOneTimeOrderInventory,
  getOrderInventorySummary,
  markManualOrderPaid,
  releaseOrderInventory,
  replaceManualOrderItems,
  replaceUnavailableCommittedStock,
  syncRecurringOrderInventory,
} from "@/libs/inventory";
import connectMongo from "@/libs/mongoose";
import { getSkuMaximumOrderQuantity } from "@/libs/order-quantity";
import OrderPlan from "@/models/OrderPlan";
import Sku from "@/models/Sku";
import { recalculateSubscriptionRouteSnapshots } from "@/libs/subscription-route-planner";
import { sendOrderPlanConfirmationEmail } from "@/libs/order-plan-notifications";

const ensureAdmin = async () => {
  const { session, isAdmin } = await getAdminSessionState();
  if (!session?.user) {
    return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  }
  if (!isAdmin) {
    return { error: NextResponse.json({ error: "Forbidden." }, { status: 403 }) };
  }
  return { session };
};

const serialize = (value) => JSON.parse(JSON.stringify(value));

const buildEditedItems = async ({ orderPlan, requestedItems }) => {
  const quantityMap = new Map();
  for (const item of Array.isArray(requestedItems) ? requestedItems : []) {
    const sku = String(item?.sku || "").trim().toUpperCase();
    const quantity = Number(item?.quantity);
    if (!sku || !Number.isSafeInteger(quantity) || quantity < 1) {
      throw new Error("Each item needs a valid SKU and a positive whole quantity.");
    }
    quantityMap.set(sku, (quantityMap.get(sku) || 0) + quantity);
  }

  if (!quantityMap.size || quantityMap.size > 12) {
    throw new Error("Add between 1 and 12 distinct products.");
  }
  const totalQuantity = [...quantityMap.values()].reduce((sum, value) => sum + value, 0);
  const skuCodes = [...quantityMap.keys()];
  const skuDocs = await Sku.find({ sku: { $in: skuCodes }, status: "active" });
  const skuMap = new Map(skuDocs.map((sku) => [sku.sku, sku]));
  const existingMap = new Map((orderPlan.items || []).map((item) => [item.sku, item]));
  const missingSku = skuCodes.find((sku) => !skuMap.has(sku));
  if (missingSku) {
    throw new Error(`SKU ${missingSku} is not active or does not exist.`);
  }

  const items = skuCodes.map((sku) => {
    const catalogItem = skuMap.get(sku);
    const existingItem = existingMap.get(sku);
    const quantity = quantityMap.get(sku);
    const maximum = getSkuMaximumOrderQuantity(catalogItem);
    if (quantity > maximum) {
      throw new Error(`SKU ${sku} maximum quantity per order is ${maximum}`);
    }
    const unitPrice = Math.max(
      0,
      Number(existingItem?.unitPrice ?? catalogItem.unitPrice ?? 0)
    );
    return {
      sku,
      productName: catalogItem.name,
      quantity,
      unitPrice,
      lineTotal: quantity * unitPrice,
    };
  });
  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const discountPercent = Math.max(0, Math.min(100, Number(orderPlan.discount?.amount || 0)));
  const discountAmount = calculateDiscountAmount({ subtotal, amount: discountPercent });
  const discount = {
    ...(orderPlan.discount?.toObject?.() || orderPlan.discount || {}),
    amount: discountPercent,
    discountAmount,
    subtotalAfterDiscount: Math.max(0, subtotal - discountAmount),
  };
  const smallCartFee = calculateSmallCartFee(totalQuantity);
  const total = discount.subtotalAfterDiscount + Number(orderPlan.deliveryFee || 0) + smallCartFee;

  return {
    items,
    pricing: { totalQuantity, subtotal, discount, smallCartFee, total },
  };
};

export async function PATCH(req, { params }) {
  const { session, error } = await ensureAdmin();
  if (error) return error;
  await connectMongo();

  try {
    const body = await req.json();
    const action = String(body?.action || "").trim();
    const actor = { actorType: "admin", actorEmail: session.user.email || "" };
    let orderPlan = await OrderPlan.findById(params.id);
    if (!orderPlan) {
      return NextResponse.json({ error: "Order not found." }, { status: 404 });
    }

    if (action === "edit_hold") {
      const edited = await buildEditedItems({
        orderPlan,
        requestedItems: body?.items,
      });
      orderPlan = await replaceManualOrderItems({
        orderPlanId: orderPlan.id,
        ...edited,
        actor,
      });
    } else if (action === "mark_paid") {
      orderPlan = await markManualOrderPaid({ orderPlanId: orderPlan.id, actor });
    } else if (action === "cancel_release") {
      orderPlan = await releaseOrderInventory({
        orderPlanId: orderPlan.id,
        actor,
        note: "Admin cancelled order and released inventory",
        setOrderStatus: "cancelled",
        setPaymentStatus:
          orderPlan.payment?.status === "pending" ? "cancelled" : orderPlan.payment?.status,
      });
    } else if (action === "replace_stale_stock") {
      orderPlan = await replaceUnavailableCommittedStock({ orderPlanId: orderPlan.id, actor });
    } else if (action === "retry_commit") {
      orderPlan =
        orderPlan.mode === "recurring"
          ? await syncRecurringOrderInventory({
              orderPlanId: orderPlan.id,
              paidCycles: orderPlan.payment?.paidCount || 0,
              actor,
            })
          : await commitOneTimeOrderInventory({
              orderPlanId: orderPlan.id,
              actor,
              note: "Admin retried inventory commitment",
            });
    } else {
      return NextResponse.json({ error: "Unsupported inventory action." }, { status: 400 });
    }

    if (action === "mark_paid") {
      try {
        await recalculateSubscriptionRouteSnapshots();
      } catch (routeError) {
        console.error("Failed to refresh delivery routes after manual payment", routeError);
      }
      if (orderPlan.email?.trim() && !orderPlan.notifications?.confirmationEmailSentAt) {
        try {
          await sendOrderPlanConfirmationEmail({ orderPlan });
          orderPlan.notifications.confirmationEmailSentAt = new Date();
          await orderPlan.save();
        } catch (notificationError) {
          console.error("Failed to send manual order confirmation", notificationError);
        }
      }
    }

    return NextResponse.json({
      orderPlan: serialize(orderPlan),
      inventory: getOrderInventorySummary(orderPlan),
    });
  } catch (actionError) {
    const status = [
      "INSUFFICIENT_INVENTORY",
      "INVALID_INVENTORY_ACTION",
      "INVENTORY_STATE_CONFLICT",
    ].includes(actionError.code)
      ? 409
      : 400;
    return NextResponse.json(
      { error: actionError.message || "Could not update order inventory." },
      { status }
    );
  }
}

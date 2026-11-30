import { getSubscriptionEndDate } from "@/libs/prepaid-subscriptions";
import { NextResponse } from "next/server";
import connectMongo from "@/libs/mongoose";
import { buildOrderPlanRequest } from "@/libs/order-plan-request";
import { getAdminSessionState } from "@/libs/admin-auth";
import { storefrontClosed, STOREFRONT_CLOSED_MESSAGE } from "@/libs/storefront-status";
import { createAdminOrderQrPayment } from "@/libs/admin-order-qr";
import { notifyAdminsOfPlacedOrder } from "@/libs/admin-order-notifications";
import { sendOrderPlanConfirmationEmail } from "@/libs/order-plan-notifications";
import { recalculateSubscriptionRouteSnapshots } from "@/libs/subscription-route-planner";
import {
  createRazorpayOrder,
  createSignedCheckoutToken,
  getRazorpayPublicConfig,
  isRazorpayConfigured,
} from "@/libs/razorpay";
import {
  enforceBrowserOrigin,
  jsonError,
  logAbuseEvent,
  readJsonBody,
} from "@/libs/request-protection";
import {
  getSubscriptionDurationConfig,
} from "@/libs/subscriptions";
import { reserveNextOrderNumber } from "@/libs/order-numbers";
import { RECURRING_SEASONAL_FULL_PERIOD_ERROR } from "@/libs/recurring-seasonal-policy";
import { syncCollatoKnowledgeDocument } from "@/libs/collato-knowledge";
import {
  WEBSITE_INVENTORY_HOLD_MS,
  activateRecurringOrderInventory,
  createOrderPlanWithInventory,
  releaseOrderInventory,
} from "@/libs/inventory";

const serializeOrderPlan = (orderPlan) => JSON.parse(JSON.stringify(orderPlan));

const refreshRouteSnapshots = async () => {
  try {
    await recalculateSubscriptionRouteSnapshots();
  } catch (routeError) {
    console.error("Failed to refresh delivery route snapshots", routeError);
  }
};

const buildOrderPlanCheckoutPayload = ({ orderPlan, mode, razorpayOrder }) => {
  if (mode === "one_time" && razorpayOrder) {
    const checkoutToken = createSignedCheckoutToken({
      kind: "order_plan_one_time",
      orderPlanId: orderPlan.id,
      razorpayOrderId: razorpayOrder.id,
      amount: razorpayOrder.amount,
      currency: razorpayOrder.currency,
      email: orderPlan.email || "",
      phone: orderPlan.phone || "",
    });

    return {
      checkoutToken,
      razorpay: {
        ...getRazorpayPublicConfig(),
        order_id: razorpayOrder.id,
        orderId: razorpayOrder.id,
        amount: razorpayOrder.amount,
        currency: razorpayOrder.currency,
        name: "Good Gut Hut",
        description: orderPlan.mode === "recurring" ? "Prepaid kanji subscription" : "One-time order payment",
        prefill: {
          name: orderPlan.name,
          email: orderPlan.email,
          contact: orderPlan.phone,
        },
      },
    };
  }


  return null;
};

export async function POST(req) {
  const originError = enforceBrowserOrigin(req);

  if (originError) {
    return originError;
  }

  let body;

  try {
    body = await readJsonBody(req, { maxBytes: 24 * 1024 });
  } catch (error) {
    if (error.message === "REQUEST_TOO_LARGE") {
      logAbuseEvent("order-plan-request-too-large", req);
      return jsonError("Request body is too large.", 413);
    }

    logAbuseEvent("order-plan-invalid-json", req);
    return jsonError("Request body must be valid JSON.", 400);
  }

  try {
    const isManualAdminOrder = body.manualWithoutPayment === true;
    const isAdminQrPayment = body.paymentMethod === "qr";
    const isAdminOrder = isManualAdminOrder || isAdminQrPayment;
    if (storefrontClosed && !isAdminOrder) {
      return jsonError(STOREFRONT_CLOSED_MESSAGE, 503);
    }

    let manualAdminSession = null;

    if (isAdminOrder) {
      manualAdminSession = await getAdminSessionState();

      if (!manualAdminSession.session?.user || !manualAdminSession.isAdmin) {
        return jsonError("Manual order creation is only available to admins.", 403);
      }
    }

    if (isManualAdminOrder && isAdminQrPayment) {
      return jsonError("Choose QR payment or manual payment handling, not both.", 400);
    }
    if (isAdminQrPayment && !isRazorpayConfigured()) {
      return jsonError("Razorpay QR payments are currently unavailable.", 503);
    }

    if (["recurring", "subscription"].includes(String(body.mode || "").trim().toLowerCase()) && !isAdminOrder && !isRazorpayConfigured()) {
      return jsonError("Subscription payments are temporarily unavailable. Please try again later.", 503);
    }

    const orderPlanRequest = await buildOrderPlanRequest(body, {
      allowRequestedDeliveryDate: Boolean(isAdminOrder && manualAdminSession?.isAdmin),
    });
    await connectMongo();

    if (isAdminQrPayment && (orderPlanRequest.currency !== "INR" || Number(orderPlanRequest.total || 0) <= 0)) {
      return jsonError("QR payments require a positive INR order total.", 400);
    }

    const allowManualWithoutPayment = isManualAdminOrder && manualAdminSession?.isAdmin;
    const manualPaymentAction = ["collect_later", "never_collect"].includes(
      body.manualPaymentAction
    )
      ? body.manualPaymentAction
      : "mark_paid";

    const inventoryTotalCycles =
      orderPlanRequest.mode === "recurring"
        ? getSubscriptionDurationConfig(
            orderPlanRequest.cadence,
            orderPlanRequest.durationWeeks
          ).totalCount
        : 1;
    const shouldCommitInventoryImmediately =
      (allowManualWithoutPayment && manualPaymentAction !== "collect_later") ||
      (orderPlanRequest.mode === "one_time" && !allowManualWithoutPayment &&
        (!isRazorpayConfigured() || Number(orderPlanRequest.total || 0) <= 0));
    const orderPayload = {
      orderNumber: await reserveNextOrderNumber({
        sourceType: "order_plan",
        mode: orderPlanRequest.mode,
      }),
      mode: orderPlanRequest.mode,
      paymentType: orderPlanRequest.paymentType,
      name: orderPlanRequest.name,
      phone: orderPlanRequest.phone,
      email: orderPlanRequest.email,
      address: orderPlanRequest.address,
      deliveryPlaceId: orderPlanRequest.deliveryPlaceId,
      normalizedDeliveryAddress: orderPlanRequest.normalizedDeliveryAddress,
      cadence: orderPlanRequest.cadence || "",
      durationWeeks: orderPlanRequest.durationWeeks || 0,
      selectionMode: orderPlanRequest.selectionMode,
      comboId: orderPlanRequest.comboId,
      comboName: orderPlanRequest.comboName,
      deliveryDaysOfWeek: orderPlanRequest.deliveryDaysOfWeek,
      minimumLeadDays: orderPlanRequest.minimumLeadDays,
      startDate: orderPlanRequest.startDate,
      firstDeliveryDate: orderPlanRequest.firstDeliveryDate,
      nextDeliveryDate: orderPlanRequest.nextDeliveryDate,
      currency: orderPlanRequest.currency,
      items: orderPlanRequest.items,
      totalQuantity: orderPlanRequest.totalQuantity,
      subtotal: orderPlanRequest.subtotal,
      discount: orderPlanRequest.discount,
      smallCartFee: orderPlanRequest.smallCartFee,
      processingFee: orderPlanRequest.processingFee || 0,
      subscriptionEndDate: orderPlanRequest.mode === "recurring" ? getSubscriptionEndDate(orderPlanRequest) : "",
      deliveryFee: orderPlanRequest.deliveryFee,
      deliveryFeeBeforePerks: orderPlanRequest.deliveryFeeBeforePerks,
      appliedPerks: orderPlanRequest.appliedPerks,
      deliveryDistanceKm: orderPlanRequest.deliveryDistanceKm,
      total: orderPlanRequest.total,
      status: "new",
      source: isAdminOrder ? "admin" : "landing",
      adminOrderKind: isAdminQrPayment ? "manual" : allowManualWithoutPayment
        ? manualPaymentAction === "never_collect"
          ? "sample"
          : "manual"
        : "",
      createdByAdmin: isAdminOrder
        ? String(manualAdminSession?.session?.user?.email || "").trim().toLowerCase()
        : "",
    };
    const orderPlan = await createOrderPlanWithInventory({
      orderPayload,
      channel: isAdminOrder ? "admin" : "website",
      totalCycles: inventoryTotalCycles,
      expiresAt: allowManualWithoutPayment
        ? null
        : new Date(Date.now() + WEBSITE_INVENTORY_HOLD_MS),
      commitImmediately: shouldCommitInventoryImmediately,
      actor: isAdminOrder
        ? {
            actorType: "admin",
            actorEmail: manualAdminSession?.session?.user?.email || "",
          }
        : { actorType: "customer" },
    });

    let checkoutPayload = null;

    if (isAdminQrPayment) {
      try {
        await createAdminOrderQrPayment(orderPlan);
      } catch (qrError) {
        await releaseOrderInventory({
          orderPlanId: orderPlan.id, actor: { actorType: "system" },
          note: "Razorpay QR setup failed", setOrderStatus: "failed", setPaymentStatus: "failed",
        });
        console.error("Failed to create admin QR payment", qrError);
        return jsonError("Could not create a Razorpay QR code. Check that QR payments are enabled in your Razorpay account and try again.", 502);
      }
    } else if (allowManualWithoutPayment) {
      const isSubscription = orderPlan.mode === "recurring";
      if (manualPaymentAction === "never_collect") {
        orderPlan.payment = {
          provider: "manual",
          status: "not_required",
          amount: 0,
          currency: orderPlan.currency || "INR",
          totalCount: inventoryTotalCycles,
          paidCount: inventoryTotalCycles,
          remainingCount: 0,
        };
        orderPlan.status = isSubscription ? "active" : "confirmed";
      } else if (manualPaymentAction === "collect_later") {
        orderPlan.payment = {
          provider: "manual",
          status: "pending",
          amount: Number(orderPlan.total || 0),
          currency: orderPlan.currency || "INR",
          totalCount: inventoryTotalCycles,
          paidCount: 0,
          remainingCount: inventoryTotalCycles,
        };
        orderPlan.status = isSubscription ? "payment_pending" : "confirmed";
      } else {
        orderPlan.payment = {
          provider: "manual",
          status: "paid",
          amount: Number(orderPlan.total || 0),
          currency: orderPlan.currency || "INR",
          paymentId: `manual_${Date.now()}`,
          paidAt: new Date(),
          totalCount: inventoryTotalCycles,
          paidCount: inventoryTotalCycles,
          remainingCount: 0,
        };
        orderPlan.status = isSubscription ? "active" : "confirmed";
      }
      await orderPlan.save();
      await refreshRouteSnapshots();
    } else if (isRazorpayConfigured() && Number(orderPlan.total || 0) > 0) {
      try {
      if (orderPlan.paymentType === "one_time") {
        const razorpayOrder = await createRazorpayOrder({
          amount: Math.round(Number(orderPlan.total) * 100),
          currency: orderPlan.currency || "INR",
          receipt: `order_plan_${Date.now()}`,
          notes: {
            orderPlanId: orderPlan.id,
            mode: orderPlan.mode,
            customerEmail: orderPlan.email || "",
          },
        });

        orderPlan.status = "payment_pending";
        orderPlan.payment = {
          provider: "razorpay",
          status: "order_created",
          amount: Number(orderPlan.total || 0),
          currency: orderPlan.currency || "INR",
          orderId: razorpayOrder.id || "",
          totalCount: inventoryTotalCycles,
        };
        await orderPlan.save();

        checkoutPayload = buildOrderPlanCheckoutPayload({
          orderPlan,
          mode: "one_time",
          razorpayOrder,
        });

      }
      } catch (paymentSetupError) {
        await releaseOrderInventory({
          orderPlanId: orderPlan.id,
          actor: { actorType: "system" },
          note: "Razorpay setup failed before checkout",
          setOrderStatus: "failed",
        }).catch((inventoryError) =>
          console.error("Failed to release inventory after Razorpay setup error", inventoryError)
        );
        throw paymentSetupError;
      }
    } else {
      orderPlan.payment = {
        provider: "",
        status: "not_required",
        amount: Number(orderPlan.total || 0),
        currency: orderPlan.currency || "INR",
      };
      orderPlan.status = "active";
      await orderPlan.save();
      if (orderPlan.mode === "recurring") {
        await activateRecurringOrderInventory({
          orderPlanId: orderPlan.id,
          actor: { actorType: "system" },
        });
      }
      await refreshRouteSnapshots();
    }

    const isOrderPlaced = !checkoutPayload && !isAdminQrPayment;
    if (isOrderPlaced) {
      await notifyAdminsOfPlacedOrder({ orderPlan });
    }

    if (isOrderPlaced && !(allowManualWithoutPayment && manualPaymentAction === "collect_later") && !(allowManualWithoutPayment && orderPlan.mode === "recurring" && manualPaymentAction === "never_collect")) {
      try {
        await sendOrderPlanConfirmationEmail({ orderPlan });
        orderPlan.notifications.confirmationEmailSentAt = new Date();
        await orderPlan.save();
      } catch (notificationError) {
        console.error("Failed to send order plan confirmation email", notificationError);
      }
    }
    await syncCollatoKnowledgeDocument({
      sourceType: "order_plan",
      id: orderPlan.id,
      title: `Order plan ${orderPlan.orderNumber || orderPlan.name || orderPlan.id}`,
      data: orderPlan,
    });

    return NextResponse.json({
      id: orderPlan.id,
      orderPlan: serializeOrderPlan(orderPlan),
      checkoutToken: checkoutPayload?.checkoutToken || "",
      razorpay: checkoutPayload?.razorpay || getRazorpayPublicConfig(),
      requiresPaymentSetup: Boolean(checkoutPayload?.checkoutToken),
      ...(isAdminQrPayment ? { qrPayment: true } : {}),
      message:
        isAdminQrPayment ? `${orderPlan.mode === "recurring" ? "Subscription" : "Order"} created. Ask the customer to scan the QR code to pay.`
        : orderPlan.mode === "one_time"
          ? checkoutPayload?.checkoutToken
            ? "Order created. Complete payment to confirm your delivery."
            : allowManualWithoutPayment
              ? manualPaymentAction === "never_collect"
                ? "Admin order created. Payment will not be collected."
                : manualPaymentAction === "collect_later"
                  ? "Admin order created. Payment is marked to collect later."
                  : "Admin order created and marked paid."
              : "Order created and confirmed."
          : checkoutPayload?.checkoutToken
            ? "Subscription created. Pay the full amount upfront to confirm your weekly deliveries."
            : allowManualWithoutPayment
              ? manualPaymentAction === "never_collect"
                ? "Admin subscription created. Payment will not be collected."
                : manualPaymentAction === "collect_later"
                  ? "Admin subscription created. Collect the full payment before deliveries begin."
                  : "Admin subscription created and marked paid."
              : "Plan created and confirmed.",
    });
  } catch (error) {
    console.error(error);
    if (error.code === "INSUFFICIENT_INVENTORY") {
      return jsonError(error.message, 409);
    }
    if (
      error.message === "Subscriptions can only include available kanji variants." ||
      error.message === "Each item needs a valid SKU and a positive whole quantity." ||
      error.message === "Select Trial, 2 weeks, or 4 weeks." ||
      error.message?.startsWith("TRAYA is available only") ||
      error.message === "Only TRAYA is available for subscriptions." ||
      error.message?.startsWith("SKU ") ||
      error.message === "Select a valid order mode." ||
      error.message === "Enter a valid name." ||
      error.message === "Enter a valid phone number." ||
      error.message === "Enter a valid email address." ||
      error.message === "Enter a valid delivery address." ||
      error.message === "Select a valid subscription cadence." ||
      error.message === "Select a valid subscription duration." ||
      error.message === "Select one of the available subscription combos." ||
      error.message === "Select one of the available sets." ||
      error.message === "Invalid delivery placeId." ||
      error.message === "Invalid delivery lookup session." ||
      error.message === "Please select a delivery address from the suggestions." ||
      error.message === "Add at least one product quantity (SKU + quantity) before placing your order." ||
      error.message === "Add at least one product quantity (SKU + quantity) before starting a subscription." ||
      error.message === "Too many distinct products in one order." ||
      error.message === "Too many distinct products in one subscription." ||
      error.message?.startsWith("Orders must include at least ") ||
      error.message?.startsWith("Orders cannot include more than ") ||
      error.message?.startsWith("Subscriptions must include at least ") ||
      error.message?.startsWith("Subscriptions cannot include more than ") ||
      error.message === RECURRING_SEASONAL_FULL_PERIOD_ERROR ||
      error.message === "Subscriptions are not available until delivery days are configured." ||
      error.message === "Orders are not available until delivery days are configured." ||
      error.message === "There are no delivery dates available in the next 30 days." ||
      error.message === "Choose a valid first delivery date within the next 30 days." ||
      error.message === "Choose a valid delivery date within the next 30 days that allows time for your selected products." ||
      error.message === "We do not deliver there yet." ||
      error.message === "Discount code not found." ||
      error.message === "This discount code is no longer active."
    ) {
      logAbuseEvent("order-plan-invalid-request", req, { message: error.message });
      return jsonError(error.message, 400);
    }
    logAbuseEvent("order-plan-server-error", req, { message: error.message });
    return jsonError(error.message || "Could not create order.", 500);
  }
}

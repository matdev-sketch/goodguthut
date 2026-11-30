import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/libs/next-auth";
import { isAdminEmail } from "@/libs/admin";
import connectMongo from "@/libs/mongoose";
import {
  getSubscriptionSettings,
  getSettingsCategoryLeadTimes,
  sanitizeDeliveryDaysOfWeek,
  sanitizeCategoryLeadTimes,
  sanitizeMinimumLeadDays,
  sanitizeRecurringMinTotalQuantity,
} from "@/libs/subscription-settings";
import { recalculateSubscriptionRouteSnapshots } from "@/libs/subscription-route-planner";
import { syncCollatoKnowledgeDocument } from "@/libs/collato-knowledge";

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

export async function GET() {
  const { error } = await getAdminSession();

  if (error) {
    return error;
  }

  await connectMongo();
  const settings = await getSubscriptionSettings();

  return NextResponse.json({
    settings: {
      ...settings.toJSON(),
      categoryLeadTimes: getSettingsCategoryLeadTimes(settings),
    },
  });
}

export async function PUT(req) {
  const { error } = await getAdminSession();

  if (error) {
    return error;
  }

  await connectMongo();

  try {
    const body = await req.json();
    const settings = await getSubscriptionSettings();
    settings.deliveryDaysOfWeek = sanitizeDeliveryDaysOfWeek(body.deliveryDaysOfWeek);
    settings.weekdayDeliveryScheduleMigrated = true;
    settings.minimumLeadDays = sanitizeMinimumLeadDays(body.minimumLeadDays);
    settings.recurringMinTotalQuantity = sanitizeRecurringMinTotalQuantity(
      body.recurringMinTotalQuantity
    );
    settings.categoryLeadTimes = sanitizeCategoryLeadTimes(body.categoryLeadTimes);
    await settings.save();
    await recalculateSubscriptionRouteSnapshots();
    const refreshedSettings = await getSubscriptionSettings();
    await syncCollatoKnowledgeDocument({
      sourceType: "subscription_settings",
      id: refreshedSettings.id,
      title: "Subscription settings",
      data: refreshedSettings,
    });

    return NextResponse.json({
      settings: {
        ...refreshedSettings.toJSON(),
        categoryLeadTimes: getSettingsCategoryLeadTimes(refreshedSettings),
      },
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PATCH(req) {
  return PUT(req);
}

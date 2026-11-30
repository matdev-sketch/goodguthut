import mongoose from "mongoose";
import toJSON from "./plugins/toJSON";
import { DEFAULT_SUBSCRIPTION_MINIMUM_LEAD_DAYS } from "@/libs/subscription-schedule";
import { DEFAULT_DELIVERY_DAYS_OF_WEEK } from "@/libs/subscription-delivery-days";
import { DEFAULT_RECURRING_MIN_TOTAL_QTY, MAX_SUBSCRIPTION_MIN_TOTAL_QTY } from "@/libs/order-quantity";
import { DEFAULT_CATEGORY_LEAD_TIMES } from "@/libs/sku-catalog";

const subscriptionSettingsSchema = mongoose.Schema(
  {
    deliveryDaysOfWeek: {
      type: [String],
      default: () => [...DEFAULT_DELIVERY_DAYS_OF_WEEK],
    },
    weekdayDeliveryScheduleMigrated: {
      type: Boolean,
      private: true,
    },
    minimumLeadDays: {
      type: Number,
      min: 0,
      max: 30,
      default: DEFAULT_SUBSCRIPTION_MINIMUM_LEAD_DAYS,
    },
    recurringMinTotalQuantity: {
      type: Number,
      min: 1,
      max: MAX_SUBSCRIPTION_MIN_TOTAL_QTY,
      default: DEFAULT_RECURRING_MIN_TOTAL_QTY,
    },
    categoryLeadTimes: {
      type: Map,
      of: {
        type: Number,
        min: 0,
        max: 60,
      },
      default: () => DEFAULT_CATEGORY_LEAD_TIMES,
    },
    deliveryRouteSnapshots: {
      type: [
        {
          _id: false,
          deliveryDate: {
            type: String,
            trim: true,
            default: "",
          },
          status: {
            type: String,
            enum: ["idle", "ready", "error"],
            default: "idle",
          },
          generatedAt: {
            type: Date,
            default: null,
          },
          originAddress: {
            type: String,
            trim: true,
            default: "",
          },
          totalStops: {
            type: Number,
            min: 0,
            default: 0,
          },
          totalDistanceKm: {
            type: Number,
            min: 0,
            default: 0,
          },
          returnDistanceKm: {
            type: Number,
            min: 0,
            default: 0,
          },
          driverPayout: {
            type: Number,
            min: 0,
            default: 0,
          },
          payoutPerKm: {
            type: Number,
            min: 0,
            default: 0,
          },
          error: {
            type: String,
            trim: true,
            default: "",
          },
          stops: {
            type: [
              {
                _id: false,
                stopNumber: Number,
                subscriptionId: String,
                orderPlanId: String,
                additionalStopId: String,
                routeSource: String,
                mode: String,
                customerName: String,
                phone: String,
                email: String,
                address: String,
                totalQuantity: Number,
                total: Number,
                cadence: String,
                status: String,
                billingStatus: String,
                nextDeliveryDate: String,
                legDistanceKm: Number,
                cumulativeDistanceKm: Number,
                mapsUrl: String,
                items: {
                  type: [
                    {
                      _id: false,
                      sku: String,
                      productName: String,
                      quantity: Number,
                    },
                  ],
                  default: [],
                },
              },
            ],
            default: [],
          },
        },
      ],
      default: [],
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
  }
);

subscriptionSettingsSchema.plugin(toJSON);

export default mongoose.models.SubscriptionSettings ||
  mongoose.model("SubscriptionSettings", subscriptionSettingsSchema);

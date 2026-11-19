import mongoose from "mongoose";
import toJSON from "./plugins/toJSON";
import { MAX_SKU_ORDER_QUANTITY } from "@/libs/order-quantity";

const orderPlanItemSchema = mongoose.Schema(
  {
    sku: {
      type: String,
      trim: true,
      uppercase: true,
      required: true,
    },
    productName: {
      type: String,
      trim: true,
      required: true,
    },
    quantity: {
      type: Number,
      min: 1,
      max: MAX_SKU_ORDER_QUANTITY,
      required: true,
    },
    unitPrice: {
      type: Number,
      min: 0,
      default: 0,
    },
    lineTotal: {
      type: Number,
      min: 0,
      default: 0,
    },
  },
  { _id: false }
);

const orderPlanPaymentSchema = mongoose.Schema(
  {
    provider: {
      type: String,
      trim: true,
      default: "",
    },
    status: {
      type: String,
      enum: [
        "not_required",
        "pending",
        "order_created",
        "paid",
        "failed",
        "created",
        "authenticated",
        "active",
        "halted",
        "paused",
        "cancelled",
        "completed",
        "expired",
      ],
      default: "not_required",
    },
    amount: {
      type: Number,
      min: 0,
      default: 0,
    },
    currency: {
      type: String,
      trim: true,
      uppercase: true,
      default: "INR",
    },
    orderId: {
      type: String,
      trim: true,
      default: "",
    },
    paymentId: {
      type: String,
      trim: true,
      default: "",
    },
    paymentLinkId: {
      type: String,
      trim: true,
      default: "",
    },
    qrCodeId: { type: String, trim: true, default: "", index: true },
    qrImageUrl: { type: String, trim: true, default: "" },
    qrExpiresAt: { type: Date, default: null },
    signature: {
      type: String,
      trim: true,
      default: "",
    },
    webhookEvent: {
      type: String,
      trim: true,
      default: "",
    },
    paidAt: {
      type: Date,
      default: null,
    },
    planId: {
      type: String,
      trim: true,
      default: "",
    },
    subscriptionId: {
      type: String,
      trim: true,
      default: "",
    },
    shortUrl: {
      type: String,
      trim: true,
      default: "",
    },
    totalCount: {
      type: Number,
      min: 1,
      default: 1,
    },
    paidCount: {
      type: Number,
      min: 0,
      default: 0,
    },
    remainingCount: {
      type: Number,
      min: 0,
      default: 0,
    },
    authAttempts: {
      type: Number,
      min: 0,
      default: 0,
    },
    chargeAt: {
      type: Date,
      default: null,
    },
    startAt: {
      type: Date,
      default: null,
    },
    endAt: {
      type: Date,
      default: null,
    },
    mandateEndsAt: {
      type: Date,
      default: null,
    },
    currentStart: {
      type: Date,
      default: null,
    },
    currentEnd: {
      type: Date,
      default: null,
    },
    authenticatedAt: {
      type: Date,
      default: null,
    },
    activatedAt: {
      type: Date,
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    expiredAt: {
      type: Date,
      default: null,
    },
  },
  { _id: false }
);

const orderPlanDiscountSchema = mongoose.Schema(
  {
    code: {
      type: String,
      trim: true,
      uppercase: true,
      default: "",
    },
    amount: {
      type: Number,
      min: 0,
      max: 100,
      default: 0,
    },
    discountAmount: {
      type: Number,
      min: 0,
      default: 0,
    },
    subtotalAfterDiscount: {
      type: Number,
      min: 0,
      default: 0,
    },
  },
  { _id: false }
);

const orderPlanAppliedPerkSchema = mongoose.Schema(
  {
    id: {
      type: String,
      trim: true,
      default: "",
    },
    name: {
      type: String,
      trim: true,
      default: "",
    },
    areaLabel: {
      type: String,
      trim: true,
      default: "",
    },
    type: {
      type: String,
      trim: true,
      default: "delivery_fee",
    },
    mode: {
      type: String,
      trim: true,
      default: "waive",
    },
    customerMessage: {
      type: String,
      trim: true,
      default: "",
    },
    matchedTerms: {
      type: [String],
      default: [],
    },
  },
  { _id: false }
);

const orderPlanNotificationsSchema = mongoose.Schema(
  {
    confirmationEmailClaimedAt: { type: Date, default: null },
    adminOrderEmailClaimedAt: { type: Date, default: null },
    renewalEmailSentAt: { type: Date, default: null },
    renewalEmailClaimedAt: { type: Date, default: null },
    confirmationEmailSentAt: {
      type: Date,
      default: null,
    },
    adminOrderEmailSentAt: {
      type: Date,
      default: null,
    },
  },
  { _id: false }
);

const orderPlanShipmentSchema = mongoose.Schema(
  {
    trackingLink: {
      type: String,
      trim: true,
      default: "",
    },
    shippedAt: {
      type: Date,
      default: null,
    },
    estimatedArrivalAt: {
      type: Date,
      default: null,
    },
    oldestProductionDate: {
      type: String,
      default: "",
      match: /^(?:\d{4}-\d{2}-\d{2})?$/,
    },
  },
  { _id: false }
);

const orderPlanInventoryBatchCommitSchema = mongoose.Schema(
  {
    batch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "InventoryBatch",
      default: null,
    },
    batchCode: {
      type: String,
      trim: true,
      uppercase: true,
      default: "",
    },
    quantity: {
      type: Number,
      min: 0,
      default: 0,
    },
  },
  { _id: false }
);

const orderPlanInventoryItemSchema = mongoose.Schema(
  {
    sku: {
      type: String,
      trim: true,
      uppercase: true,
      required: true,
    },
    quantityPerCycle: {
      type: Number,
      min: 1,
      required: true,
    },
    reservedQuantity: {
      type: Number,
      min: 0,
      default: 0,
    },
    inventoryOnly: {
      type: Boolean,
      default: false,
    },
    committedQuantity: {
      type: Number,
      min: 0,
      default: 0,
    },
    committedBatches: {
      type: [orderPlanInventoryBatchCommitSchema],
      default: [],
    },
  },
  { _id: false }
);

const orderPlanInventoryShortfallSchema = mongoose.Schema(
  {
    sku: {
      type: String,
      trim: true,
      uppercase: true,
      required: true,
    },
    requiredQuantity: {
      type: Number,
      min: 1,
      required: true,
    },
    availableQuantity: {
      type: Number,
      min: 0,
      default: 0,
    },
  },
  { _id: false }
);

const orderPlanInventorySchema = mongoose.Schema(
  {
    fulfillmentPolicy: {
      type: String,
      enum: ["", "inventory_first", "fresh_batch"],
      default: "",
    },
    status: {
      type: String,
      enum: [
        "not_tracked",
        "held",
        "allocated",
        "partially_committed",
        "committed",
        "released",
        "expired",
        "shortfall",
      ],
      default: "not_tracked",
      index: true,
    },
    channel: {
      type: String,
      enum: ["", "website", "admin"],
      default: "",
    },
    expiresAt: {
      type: Date,
      default: null,
      index: true,
    },
    totalCycles: {
      type: Number,
      min: 1,
      default: 1,
    },
    committedCycles: {
      type: Number,
      min: 0,
      default: 0,
    },
    items: {
      type: [orderPlanInventoryItemSchema],
      default: [],
    },
    shortfalls: {
      type: [orderPlanInventoryShortfallSchema],
      default: [],
    },
    lastTransitionAt: {
      type: Date,
      default: null,
    },
  },
  { _id: false }
);

const orderPlanSchema = mongoose.Schema(
  {
    mode: {
      type: String,
      enum: ["one_time", "recurring"],
      required: true,
    },
    paymentType: {
      type: String,
      enum: ["one_time", "recurring"],
      required: true,
    },
    name: {
      type: String,
      trim: true,
      required: true,
    },
    phone: {
      type: String,
      trim: true,
      default: "",
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
    },
    address: {
      type: String,
      trim: true,
      default: "",
    },
    deliveryPlaceId: {
      type: String,
      trim: true,
      default: "",
    },
    normalizedDeliveryAddress: {
      type: String,
      trim: true,
      default: "",
    },
    cadence: {
      type: String,
      enum: ["", "weekly", "fortnightly", "monthly"],
      default: "",
    },
    durationWeeks: {
      type: Number,
      min: 0,
      max: 8,
      default: 0,
    },
    selectionMode: {
      type: String,
      enum: ["combo", "custom"],
      default: "custom",
    },
    comboId: {
      type: String,
      trim: true,
      default: "",
    },
    comboName: {
      type: String,
      trim: true,
      default: "",
    },
    deliveryDaysOfWeek: {
      type: [String],
      default: [],
    },
    minimumLeadDays: {
      type: Number,
      min: 0,
      max: 30,
      default: 3,
    },
    startDate: {
      type: String,
      trim: true,
      default: "",
    },
    firstDeliveryDate: {
      type: String,
      trim: true,
      default: "",
    },
    nextDeliveryDate: {
      type: String,
      trim: true,
      default: "",
    },
    currency: {
      type: String,
      trim: true,
      uppercase: true,
      default: "INR",
    },
    items: {
      type: [orderPlanItemSchema],
      default: [],
      validate: {
        validator: (value) => Array.isArray(value) && value.length > 0,
        message: "At least one item is required",
      },
    },
    totalQuantity: {
      type: Number,
      min: 1,
      default: 1,
    },
    subtotal: {
      type: Number,
      min: 0,
      default: 0,
    },
    deliveryFee: {
      type: Number,
      min: 0,
      default: 0,
    },
    deliveryFeeBeforePerks: {
      type: Number,
      min: 0,
      default: 0,
    },
    appliedPerks: {
      type: [orderPlanAppliedPerkSchema],
      default: [],
    },
    discount: {
      type: orderPlanDiscountSchema,
      default: () => ({}),
    },
    processingFee: { type: Number, min: 0, default: 0 },
    subscriptionEndDate: { type: String, default: "", index: true },
    smallCartFee: {
      type: Number,
      min: 0,
      default: 0,
    },
    deliveryDistanceKm: {
      type: Number,
      min: 0,
      default: 0,
    },
    total: {
      type: Number,
      min: 0,
      default: 0,
    },
    orderNumber: {
      type: String,
      trim: true,
      default: "",
      unique: true,
      sparse: true,
    },
    source: {
      type: String,
      enum: ["landing", "admin", "manual"],
      default: "landing",
    },
    adminOrderKind: {
      type: String,
      enum: ["", "manual", "sample"],
      default: "",
      index: true,
    },
    createdByAdmin: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
    },
    status: {
      type: String,
      enum: [
        "new",
        "payment_pending",
        "active",
        "paused",
        "confirmed",
        "shipped",
        "cancelled",
        "fulfilled",
        "failed",
      ],
      default: "new",
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
    lastContactedAt: {
      type: Date,
      default: null,
    },
    shipment: {
      type: orderPlanShipmentSchema,
      default: () => ({}),
    },
    payment: {
      type: orderPlanPaymentSchema,
      default: () => ({}),
    },
    notifications: {
      type: orderPlanNotificationsSchema,
      default: () => ({}),
    },
    inventory: {
      type: orderPlanInventorySchema,
      default: () => ({}),
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
  }
);

orderPlanSchema.plugin(toJSON);
orderPlanSchema.index({ "inventory.status": 1, "inventory.expiresAt": 1 });

export default mongoose.models.OrderPlan ||
  mongoose.model("OrderPlan", orderPlanSchema);

import mongoose from "mongoose";
import toJSON from "./plugins/toJSON";
import { MAX_SKU_ORDER_QUANTITY } from "@/libs/order-quantity";

const subscriptionComboItemSchema = mongoose.Schema(
  {
    sku: {
      type: String,
      trim: true,
      uppercase: true,
      required: true,
    },
    quantity: {
      type: Number,
      min: 1,
      max: MAX_SKU_ORDER_QUANTITY,
      validate: Number.isInteger,
      required: true,
    },
  },
  { _id: false }
);

const subscriptionComboSchema = mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
      required: true,
    },
    description: {
      type: String,
      trim: true,
      default: "",
    },
    status: {
      type: String,
      enum: ["active", "draft", "archived"],
      default: "draft",
    },
    sortOrder: {
      type: Number,
      default: 0,
    },
    isFeatured: {
      type: Boolean,
      default: false,
    },
    items: {
      type: [subscriptionComboItemSchema],
      default: [],
      validate: {
        validator: (items) => Array.isArray(items) && items.length >= 1 && items.length <= 12,
        message: "Add between 1 and 12 distinct SKUs to the combo.",
      },
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
  }
);

subscriptionComboSchema.plugin(toJSON);

export default mongoose.models.SubscriptionCombo ||
  mongoose.model("SubscriptionCombo", subscriptionComboSchema);

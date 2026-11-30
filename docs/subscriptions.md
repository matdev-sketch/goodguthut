# Prepaid kanji subscriptions

New website subscriptions are weekly. Plans are Trial (one week), two weeks, and four weeks. Customers choose eligible kanji in the same bag used for one-time orders. The weekly minimum is set in Admin → Delivery schedule and defaults to six bottles. A minimum of three lets customers subscribe with three bottles per delivery. Admin → SKU catalog sets the order maximum for each SKU. An unset SKU keeps the previous effective limit of 10 units. Orders can exceed 24 units across multiple SKUs.

The server reads current SKU prices and charges the bottle subtotal for all weeks plus a single INR 50 processing fee. Delivery is included. TRAYA gives 5% off bottles for two weeks and 10% for four weeks; it cannot discount the trial or the fee and cannot be used on one-time orders. No coupon means regular pricing.

New records retain `mode: recurring` for compatibility with weekly fulfillment, but have `paymentType: one_time`. Razorpay receives one payment order for the full amount; no payment mandate or Razorpay subscription is created. Weekly item quantities remain per delivery, while `subtotal`, `discount`, and `total` represent the whole prepaid purchase. `payment.totalCount` stores the delivery count. Subscription quantities enter fresh production for each scheduled delivery, including one-week trials, without reserving or consuming existing stock. One-time orders use available inventory first; any remaining quantities enter production. Both order modes join the same delivery run when scheduled for the same day. Admin delivery actions advance the existing schedule and mark the plan fulfilled after its final delivery. Delivery invoices allocate bottle discounts across weeks and include the processing fee only on the first delivery invoice.

Delivery runs default to Monday through Friday for one-time orders and subscriptions. The previous Tuesday and Friday schedule is upgraded automatically when the app first loads it after deployment. Admin → Delivery schedule controls which days are available. Checkout shows an estimate of 4–5 working days. The server assigns the next delivery run that meets the configured lead time and the products’ lead times. Admins can choose an eligible date when creating a manual order.

Existing autopay records retain their legacy billing and editing behavior. They are not cancelled by this change. Their remaining inventory holds are released when next processed, while historical stock consumption remains recorded.

## Inventory and dispatch

Add each stock batch with its actual production date. In the SKU catalog you can verify an existing batch’s date or record a verified batch for older unbatched stock. Only stock aged ten calendar days or less in India, including day ten, is eligible. The order workflow checks both the scheduled fulfillment date and the actual dispatch date. When an order uses items without batch allocations, enter the oldest actual production date for those items at dispatch.

Enable **Inventory only** on a tracked SKU to sell only eligible stock. These SKUs are one-time purchases. Paid orders whose held stock can no longer be assigned require admin attention before they can ship.

Set `NEXT_PUBLIC_GOOGLE_REVIEW_URL` to the business’s Google review URL to include it in the manual WhatsApp feedback message. Review the seller and tax settings in the invoice panel before enabling GST tax invoices. Customer PDFs use the information saved on the invoice.

## Renewal emails

`vercel.json` runs `/api/cron/subscription-renewals` daily at 04:30 UTC (10:00 IST). Configure `CRON_SECRET` in the deployment environment so Vercel can authenticate the job. The existing `RESEND_API_KEY`, optional `RESEND_FROM_EMAIL`, and `SITE_URL` email configuration also apply. On other hosts, schedule an authenticated GET to that endpoint daily with `Authorization: Bearer <CRON_SECRET>`.

Paid subscriptions receive a renewal invitation during the final three days of their purchased period. The end date is the first delivery date plus the number of purchased weeks, minus one day. Cancelled, failed, and unpaid plans are excluded. The database stores the sent timestamp and claims each reminder to prevent concurrent sends; failed sends can be retried. The provider also receives an idempotency key. Renewal links open subscription selection on the storefront; the customer must place and pay for a new order themselves.

## Validation

Run `npm run test:subscriptions` and `npm run build`. The subscription tests use service doubles and never charge customers or send real emails. Before release, verify the active catalog, delivery configuration, Razorpay checkout and capture/webhook flow, and renewal job in a connected staging environment.

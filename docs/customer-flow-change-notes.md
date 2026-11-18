# Customer flow change notes

Recorded: 18 November 2026

These notes capture requested changes from a joint discussion. They are a planning record only; no implementation is authorized by this document. Unresolved details are listed below for later confirmation.

## 1. Configurable maximum quantity per SKU

- Replace the current overall maximum of 24 bottles with a maximum quantity per SKU.
- Make the maximum configurable in the admin panel.
- The exact maximum is still to be confirmed; do not assume 24 is the intended per-SKU maximum.
- Confirm whether each SKU should have its own setting or whether one admin setting should apply to every SKU.

## 2. Option to limit orders to available inventory

- Add an admin option to prevent orders from creating additional production requirements when inventory is insufficient.
- Example: with eight Kokum Carrot Kanji bottles available, an order for ten currently commits eight from inventory and requests production of two more. When inventory-only ordering is enabled, those extra two must not be ordered or sent for production.
- Limit the quantity a customer can order to available inventory. Show “Out of stock” when no orderable inventory remains.
- The discussion later favored showing inventory only. Confirm whether inventory-only ordering should be the default and whether this option is configured per SKU or for the whole shop.

## 3. Subscription quantities and minimums

- Remove the fixed four-bottle minimum for subscriptions.
- Allow the subscription minimum to be configured in admin rather than enforced as a hardcoded value.
- A three-bottle subscription should be possible when the configured minimum permits it.
- The discussion also stated that the minimum of four for one-time orders had already been removed. Verify the current behavior before treating that as additional implementation work.

## 4. Delivery wording and date selection

- Show a delivery estimate of **4–5 working days** instead of a specific calendar date such as 24 November.
- Remove the customer's option to choose or change the delivery date.
- Remove the extra “Delivery takes four to five working days” text from the contact/address step (name, address, phone number, and email). Keep the estimate in the appropriate delivery summary without duplicating it in that step.
- Interpretation to confirm: the spoken transcript's “45 working days” means “4–5 working days,” consistent with the later explicit wording.

## 5. Checkout presentation and fees

- Make the discount-code text/control smaller, prettier, and less visually imposing.
- Keep the small cart fee for orders below four bottles: three bottles or fewer incur the fee; four or more do not.
- Confirm how this fee applies to subscriptions now that three-bottle subscriptions should be possible.
- Delivery-fee pricing remains open for discussion. No new amount or pricing rule was agreed.

## 6. Order update email messaging

- Hide the message “We have sent a fresh update link to your new email address” when no email address has been entered.
- Do not show a sent-email confirmation when there is no destination email address.

## 7. Confirmation / receipt emails

- Polish the receipt/confirmation email's wording and visual presentation.
- Use a simple, warm opening such as “Thanks for choosing Good Gut!” and clearly communicate that the order is confirmed.
- For unpaid / never-collect / promo orders, remove the fee/payment section and omit amounts from the email. Confirm the exact order statuses covered before implementing the condition.
- Keep delivery information clear and prominent. The final spoken remarks about exactly which delivery details should remain were incomplete and need confirmation.
- An explanation of a confirmation-related item was requested, but the transcript does not identify the item clearly enough to specify a change. Clarify it before implementation.

## Deferred

- Admin panel simplification was raised and explicitly set aside so the customer flow could be finished first. No general admin redesign is requested in these notes; the specific settings above remain requested.
- Review these notes together before starting implementation.

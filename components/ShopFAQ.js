"use client";

import { useId, useState } from "react";

import { SUBSCRIPTION_PROCESSING_FEE } from "@/libs/prepaid-subscriptions";
import { formatDeliveryDaysOfWeek } from "@/libs/subscription-delivery-days";

function Question({ title, answer, contact }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="shop-question" id={contact ? "contact" : undefined} data-open={open}>
      <h3><button type="button" className="shop-question-toggle" id={`${id}-button`} aria-expanded={open} aria-controls={`${id}-answer`} onClick={() => setOpen((value) => !value)}>
        <span>{title}</span><span className="shop-question-icon" aria-hidden="true" />
      </button></h3>
      <div className="shop-question-answer" id={`${id}-answer`} role="region" aria-labelledby={`${id}-button`} aria-hidden={!open} inert={open ? undefined : ""}>
        <div><p>{contact ? <>For gifts, events, or a little help choosing, <a href="https://wa.me/919916331569" target="_blank" rel="noreferrer">chat with us on WhatsApp ↗</a>.</> : answer}</p></div>
      </div>
    </div>
  );
}

export default function ShopFAQ({ minimumSubscriptionQuantity = 6, deliveryDaysOfWeek = [] }) {
  const deliverySchedule = deliveryDaysOfWeek.length
    ? ` Delivery days are ${formatDeliveryDaysOfWeek(deliveryDaysOfWeek)}.`
    : "";
  const questions = [
    { title: "One-time or subscription?", answer: `Try a single bottle or make a one-time bag. For a subscription, choose at least ${minimumSubscriptionQuantity} eligible kanji bottles per week and a one-, two-, or four-week plan. Pay upfront with delivery included and one ₹${SUBSCRIPTION_PROCESSING_FEE} processing fee. Your plan does not renew automatically.` },
    { title: "What can I order?", answer: "The shop shows what you can add to your bag. Some items are limited to stock on hand. Kanji subscriptions are prepared in batches for each week of your plan." },
    { title: deliverySchedule ? "Where and when do you deliver?" : "Where do you deliver?", answer: `We deliver to eligible addresses in Bengaluru.${deliverySchedule} Enter your address at checkout to check delivery availability and any delivery fee.` },
    { title: "Something special in mind?", contact: true },
  ];
  return <div className="shop-questions">{questions.map((question) => <Question key={question.title} {...question} />)}</div>;
}

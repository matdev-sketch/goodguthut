"use client";

import { useId, useState } from "react";

const questions = [
  { title: "One-time or subscription?", answer: "Choose any products for a one-time order. For a subscription, build a mix of exactly six kanji bottles per week. Choose a one-week trial, two weeks, or four weeks. Pay upfront with delivery included and one ₹50 processing fee. There is no automatic renewal." },
  { title: "When is my order made?", answer: "One-time orders use available stock first. Anything we do not have is brewed in the next production cycle. Subscriptions are always brewed fresh for your plan, including a one-week trial." },
  { title: "How does delivery work?", answer: "Choose an available delivery date at checkout. One-time orders and subscriptions travel on the same scheduled delivery runs. Dates allow enough time to brew your chosen products fresh when needed." },
  { title: "Something special in mind?", contact: true },
];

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

export default function ShopFAQ() {
  return <div className="shop-questions">{questions.map((question) => <Question key={question.title} {...question} />)}</div>;
}

"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { Dialog, Transition } from "@headlessui/react";
import Image from "next/image";
import { PREPAID_SUBSCRIPTION_WEEKS, SUBSCRIPTION_PROCESSING_FEE } from "@/libs/prepaid-subscriptions";

const money = (value, currency) => new Intl.NumberFormat("en-IN", { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(value);

function QuantityControl({ name, quantity, onChange, canAdd = true }) {
  const addRef = useRef(null);
  const increaseRef = useRef(null);
  const decreaseRef = useRef(null);
  const pendingFocusRef = useRef(null);

  useEffect(() => {
    if (!pendingFocusRef.current) return;
    const target = pendingFocusRef.current === "add" ? addRef : increaseRef.current?.disabled ? decreaseRef : increaseRef;
    target.current?.focus({ preventScroll: true });
    pendingFocusRef.current = null;
  }, [quantity]);

  const changeQuantity = (nextQuantity) => {
    if (nextQuantity > quantity) pendingFocusRef.current = "increase";
    if (nextQuantity === 0) pendingFocusRef.current = "add";
    onChange(nextQuantity);
  };

  return quantity ? (
    <div className="shop-quantity" aria-label={`Quantity of ${name}`}>
      <button ref={decreaseRef} type="button" aria-label={`Remove one ${name}`} onClick={() => changeQuantity(quantity - 1)}>−</button>
      <output aria-label={`${name} quantity`} aria-live="polite"><span key={quantity} className="shop-count-update">{quantity}</span></output>
      <button ref={increaseRef} type="button" aria-label={`Add one ${name}`} disabled={!canAdd} onClick={() => changeQuantity(quantity + 1)}>+</button>
    </div>
  ) : (
    <button ref={addRef} type="button" className="shop-add" aria-label={`Add one ${name}`} disabled={!canAdd} onClick={() => changeQuantity(1)}>Add <span aria-hidden="true">+</span></button>
  );
}

export default function OrderShop({ products, items, cart, isSubscription, onModeChange, onQuantityChange, durationWeeks, onDurationChange, currency, weeklySubtotal, total, processingFee, smallCartFee, discountAmount, deliveryFee, hasDeliveryQuote, eligibility, maxQuantity, onContinue, basketRef, validationMessage = "" }) {
  const [category, setCategory] = useState("all");
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [showMobileBag, setShowMobileBag] = useState(false);
  const [selectionError, setSelectionError] = useState("");
  const cancelRef = useRef(null);
  const basketTitleRef = useRef(null);
  const mobileBagTitleRef = useRef(null);
  const mobileCloseRef = useRef(null);
  const productTitleRef = useRef(null);
  const continueAfterCloseRef = useRef(false);
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const categories = [...new Map(products.map((item) => [item.category, item.categoryLabel || "Other"])).entries()];
  const shownProducts = category === "all" ? products : products.filter((item) => item.category === category);
  const canSubscribe = products.some((item) => item.category === "kanji" && item.status === "active");
  const invalidSubscriptionItem = items.some((item) => !products.some((product) => product.sku === item.sku && product.category === "kanji" && product.status === "active"));
  const validSelection = totalQuantity > 0 && totalQuantity <= maxQuantity && (!isSubscription || (totalQuantity === 6 && !invalidSubscriptionItem && eligibility.isEligible));
  const selectionMessage = invalidSubscriptionItem
    ? "Subscriptions are available for kanji. Remove other products or choose one-time."
    : totalQuantity < 6 ? `Add ${6 - totalQuantity} more bottle${6 - totalQuantity === 1 ? "" : "s"} to complete your six-pack.`
      : totalQuantity > 6 ? `Remove ${totalQuantity - 6} bottle${totalQuantity - 6 === 1 ? "" : "s"} to make a six-pack.`
        : eligibility.reason || "Your six-pack is ready. A fresh batch, every week.";

  useEffect(() => {
    if (!showMobileBag) return;
    const desktop = window.matchMedia("(min-width: 761px)");
    const closeOnDesktop = () => {
      if (!desktop.matches) return;
      setShowConfirmation(false);
      setShowMobileBag(false);
    };
    closeOnDesktop();
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [showMobileBag]);

  const continueToDelivery = () => {
    if (!validSelection) {
      setSelectionError(isSubscription ? selectionMessage : `Choose up to ${maxQuantity} bottles.`);
      return;
    }
    setSelectionError("");
    if (showMobileBag) {
      continueAfterCloseRef.current = true;
      setShowMobileBag(false);
    } else {
      onContinue();
    }
  };

  const renderBag = (mobile = false) => {
    const Heading = mobile ? Dialog.Title : "h2";
    const titleRef = mobile ? mobileBagTitleRef : basketTitleRef;
    return (
      <>
          <div className="shop-basket-heading"><Heading id={mobile ? "shop-mobile-basket-title" : "shop-basket-title"} ref={titleRef} tabIndex={-1}>Your bag</Heading><span className="shop-basket-count"><span key={totalQuantity} className="shop-count-update">{totalQuantity} {totalQuantity === 1 ? "item" : "items"}</span></span></div>
          <p className="shop-muted">A little good for your everyday.</p>
          <div id={mobile ? undefined : "subscriptions"} className="shop-mode" data-subscription={isSubscription} role="group" aria-label="Order frequency">
            <button type="button" aria-pressed={!isSubscription} onClick={() => { onModeChange(false); setSelectionError(""); }}>One-time</button>
            <button type="button" aria-pressed={isSubscription} disabled={!canSubscribe} onClick={() => { if (!isSubscription) setShowConfirmation(true); }}>Subscribe <span>6 / week</span></button>
          </div>
          <p className="shop-mode-note">{isSubscription ? "Six kanji bottles each week. Even for a one-week trial." : "Just this order. We use ready stock first and brew the rest fresh."}</p>

          {isSubscription && <div className="shop-six-pack"><div><strong>Your weekly six-pack</strong><span>{totalQuantity} / 6</span></div><div className="shop-pack-slots" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <span key={i} className={i < totalQuantity ? "filled" : ""} />)}</div><p role="status">{selectionMessage}</p></div>}

          {items.length ? <ul className="shop-bag-items">{items.map((item) => <li key={item.sku}><div><strong>{item.productName}</strong><span>{money(item.unitPrice, currency)} each</span><QuantityControl name={item.productName} quantity={item.quantity} canAdd={totalQuantity < (isSubscription ? 6 : maxQuantity)} onChange={(next) => {
            onQuantityChange(item.sku, next);
            setSelectionError("");
            if (next === 0) requestAnimationFrame(() => titleRef.current?.focus({ preventScroll: true }));
          }} /></div><strong>{money(item.lineTotal, currency)}</strong></li>)}</ul> : <div className="shop-empty-bag"><span aria-hidden="true">＋</span><strong>Your next good habit starts here.</strong><p>Add a few favourites from the menu.</p>{mobile && <button type="button" className="shop-dialog-cancel" onClick={() => setShowMobileBag(false)}>Continue shopping</button>}</div>}

          {isSubscription && <fieldset className="shop-duration"><legend>How many weeks?</legend><div>{PREPAID_SUBSCRIPTION_WEEKS.map((weeks) => <button key={weeks} type="button" aria-pressed={durationWeeks === weeks} onClick={() => onDurationChange(weeks)}><strong>{weeks === 1 ? "1-week trial" : `${weeks} weeks`}</strong><span>{weeks * 6} bottles total</span></button>)}</div><p>Pay once. Delivery included. No auto-renewal.</p></fieldset>}
          <div className="shop-bag-total">
            <div><span>{isSubscription ? `Bottles · ${durationWeeks} ${durationWeeks === 1 ? "week" : "weeks"}` : "Items"}</span><span>{money(weeklySubtotal * (isSubscription ? durationWeeks : 1), currency)}</span></div>
            {processingFee > 0 && <div><span>Processing · once per plan</span><span>{money(processingFee, currency)}</span></div>}
            {smallCartFee > 0 && <div><span>Small order fee</span><span>{money(smallCartFee, currency)}</span></div>}
            {discountAmount > 0 && <div><span>Discount</span><span>−{money(discountAmount, currency)}</span></div>}
            <div><span>Delivery</span><span>{isSubscription ? "Included" : hasDeliveryQuote ? money(deliveryFee, currency) : "Calculated at checkout"}</span></div>
            <div className="shop-total"><strong>{isSubscription ? "Plan total" : hasDeliveryQuote ? "Total" : "Estimated total"}</strong><strong className="shop-total-amount" aria-live="polite" aria-atomic="true"><span key={total} className="shop-count-update">{money(total, currency)}</span></strong></div>
          </div>
          {(selectionError || validationMessage) && <p className="shop-selection-error" role="alert">{selectionError || validationMessage}</p>}
          <button type="button" className="shop-continue" disabled={!items.length} onClick={continueToDelivery}>Continue to delivery <span aria-hidden="true">→</span></button>
          <p className="shop-checkout-note">Choose your delivery date next.<br />One-time orders and subscriptions share our delivery runs.</p>
      </>
    );
  };

  const subscriptionConfirmation = (
    <Transition appear show={showConfirmation} as={Fragment} enter="shop-modal-enter" enterFrom="shop-modal-enter-from" enterTo="shop-modal-enter-to" leave="shop-modal-leave" leaveFrom="shop-modal-leave-from" leaveTo="shop-modal-leave-to">
      <Dialog onClose={() => setShowConfirmation(false)} initialFocus={cancelRef} className="shop-dialog">
        <div className="shop-dialog-backdrop" aria-hidden="true" />
        <div className="shop-dialog-position">
          <Dialog.Panel className="shop-dialog-panel">
            <p className="shop-eyebrow">YOUR WEEKLY RITUAL</p>
            <Dialog.Title>Make it a six-pack?</Dialog.Title>
            <Dialog.Description>Subscriptions come as exactly six kanji bottles per week. Keep your favourite mix and choose a one-week trial, two weeks, or four weeks.</Dialog.Description>
            <div className="shop-dialog-info">
              <strong>Always made fresh for you.</strong>
              <p>Every delivery comes from a fresh batch, including the one-week trial. Pay once upfront, with delivery included and a single {money(SUBSCRIPTION_PROCESSING_FEE, currency)} processing fee. No automatic renewal.</p>
            </div>
            {totalQuantity !== 6 && <p className="shop-dialog-hint">{totalQuantity ? `You have ${totalQuantity} bottle${totalQuantity === 1 ? "" : "s"} in your bag. You can adjust your mix to six next.` : "Start with any mix of six kanji bottles."}</p>}
            {invalidSubscriptionItem && <p className="shop-dialog-hint">Your bag includes other products. Remove those to build a kanji subscription, or keep your one-time order.</p>}
            <button type="button" className="shop-continue" onClick={() => { onModeChange(true); setShowConfirmation(false); setSelectionError(""); }}>
              {totalQuantity === 6 && !invalidSubscriptionItem ? "Yes, make it a subscription" : "Build my six-pack"}<span aria-hidden="true">→</span>
            </button>
            <button ref={cancelRef} type="button" className="shop-dialog-cancel" onClick={() => setShowConfirmation(false)}>Keep my one-time order</button>
          </Dialog.Panel>
        </div>
      </Dialog>
    </Transition>
  );

  return (
    <>
      <div className="shop-layout">
        <section id="products" className="shop-catalog" aria-labelledby="shop-products-title">
          <div className="shop-section-heading">
            <div><p className="shop-eyebrow">THE FERMENT MENU</p><h2 id="shop-products-title" ref={productTitleRef} tabIndex={-1}>Pick your favourites.</h2></div>
            <span className="shop-muted">Mix, match, make it yours.</span>
          </div>
          <div className="shop-filters" role="group" aria-label="Filter products">
            <button type="button" aria-pressed={category === "all"} onClick={() => setCategory("all")}>All ferments</button>
            {categories.map(([value, label]) => <button key={value} type="button" aria-pressed={category === value} onClick={() => setCategory(value)}>{label}</button>)}
          </div>
          {!products.length && <div className="shop-empty-catalog"><h3>The next menu is on its way.</h3><p>Our live menu is unavailable right now. Please try again shortly or contact us on WhatsApp.</p><a href="https://wa.me/919916331569" target="_blank" rel="noreferrer">Chat with us ↗</a></div>}
          <div key={category} className="shop-product-grid">
            {shownProducts.map((product, index) => {
              const qty = Number(cart[product.sku] || 0);
              const subscriptionEligible = product.category === "kanji" && product.status === "active";
              const canAdd = product.status === "active" && totalQuantity < (isSubscription ? 6 : maxQuantity) && (!isSubscription || subscriptionEligible);
              return (
                <article key={product.sku} className={`shop-product ${qty ? "is-selected" : ""}`} style={{ "--product-order": Math.min(index, 5) }}>
                  <div className="shop-product-image">
                    <Image src={product.imageUrl || "/images/logo.jpg"} alt={product.name} width={640} height={640} sizes="(max-width: 760px) 50vw, 33vw" unoptimized={Boolean(product.imageUrl && !product.imageUrl.startsWith("/") && !product.imageUrl.startsWith("https://lyibwsv49t2szell.public.blob.vercel-storage.com/"))} />
                    {qty > 0 && <span className="shop-selected-mark" aria-label="In your bag">✓</span>}
                  </div>
                  <div className="shop-product-copy">
                    <p className="shop-product-kind">{product.packLabel || product.categoryLabel}</p>
                    <h3>{product.name}</h3>
                    <div className="shop-product-bottom"><strong>{money(product.unitPrice, currency)}<small> / {product.category === "pickles" ? "jar" : "bottle"}</small></strong><QuantityControl name={product.name} quantity={qty} canAdd={canAdd} onChange={(next) => { onQuantityChange(product.sku, next); setSelectionError(""); }} /></div>
                    <p className="shop-product-note">{product.note || "Slowly fermented, full of character. Made with care in small batches."}</p>
                    <p className="shop-stock"><span aria-hidden="true" />{product.status !== "active" ? "Temporarily unavailable" : isSubscription ? subscriptionEligible ? "Available for your plan" : "Available as a one-time order" : product.inventoryTrackingEnabled && Number(product.inventoryAvailable) > 0 ? "In stock · scheduled delivery" : "Available to order"}</p>
                  </div>
                </article>
              );
            })}
          </div>
          <div className="shop-kitchen-note"><span aria-hidden="true">✳</span><p><strong>Slow fermentation. Simple ordering.</strong> Pick your bottles here. We take care of the batch and bring them together on your delivery run.</p></div>
        </section>

        <aside id="order-flow" ref={basketRef} tabIndex={-1} className="shop-basket" aria-labelledby="shop-basket-title">
          {renderBag()}
        </aside>
      </div>

      {totalQuantity > 0 && <div className="shop-mobile-cart">
        <button type="button" className="shop-mobile-bag" aria-haspopup="dialog" aria-expanded={showMobileBag} onClick={() => setShowMobileBag(true)}>
          <span className="shop-mobile-bag-icon" aria-hidden="true"><svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M5 7h14l1 14H4L5 7Z" /><path d="M8 8V6a4 4 0 0 1 8 0v2" /></svg></span>
          <span className="shop-mobile-bag-summary" aria-live="polite" aria-atomic="true"><strong><span key={totalQuantity} className="shop-count-update">{totalQuantity} {totalQuantity === 1 ? "item" : "items"} · {money(total, currency)}</span></strong><small>{isSubscription ? "Plan total · delivery included" : hasDeliveryQuote ? "Total including delivery" : "Estimated total · delivery at checkout"}</small></span>
          <span className="shop-mobile-bag-action">View bag <span aria-hidden="true">→</span></span>
        </button>
      </div>}

      <Transition show={showMobileBag} as={Fragment} afterLeave={() => {
        const continueToCheckout = continueAfterCloseRef.current;
        continueAfterCloseRef.current = false;
        // Let the dialog restore focus and release the background before navigating.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (continueToCheckout) {
            onContinue();
          } else if (!totalQuantity) {
            productTitleRef.current?.focus({ preventScroll: true });
            productTitleRef.current?.closest("section")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
          }
        }));
      }}>
        <Dialog onClose={() => setShowMobileBag(false)} initialFocus={mobileCloseRef} className="shop-dialog shop-cart-dialog">
          <Transition.Child as={Fragment} enter="shop-modal-enter" enterFrom="shop-modal-enter-from" enterTo="shop-modal-enter-to" leave="shop-modal-leave" leaveFrom="shop-modal-leave-from" leaveTo="shop-modal-leave-to">
            <div className="shop-dialog-backdrop" aria-hidden="true" />
          </Transition.Child>
          <div className="shop-cart-position">
            <Transition.Child as={Fragment} enter="shop-cart-enter" enterFrom="shop-cart-offscreen" enterTo="shop-cart-onscreen" leave="shop-cart-leave" leaveFrom="shop-cart-onscreen" leaveTo="shop-cart-offscreen">
              <Dialog.Panel className="shop-cart-panel">
                <div className="shop-cart-handle" aria-hidden="true" />
                <button ref={mobileCloseRef} type="button" className="shop-cart-close" aria-label="Close bag" onClick={() => setShowMobileBag(false)}>×</button>
                <div className="shop-cart-content">{renderBag(true)}</div>
              </Dialog.Panel>
            </Transition.Child>
          </div>
          {subscriptionConfirmation}
        </Dialog>
      </Transition>

      {!showMobileBag && subscriptionConfirmation}
    </>
  );
}

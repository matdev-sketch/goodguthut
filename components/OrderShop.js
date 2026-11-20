"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Dialog, Transition } from "@headlessui/react";
import Image from "next/image";
import Link from "next/link";
import { PREPAID_SUBSCRIPTION_WEEKS, SUBSCRIPTION_PROCESSING_FEE } from "@/libs/prepaid-subscriptions";
import { formatSubscriptionDate, getDefaultSubscriptionStartDate } from "@/libs/subscription-schedule";

const isSubscribable = (product) => product.category === "kanji" && product.status === "active" && !product.inventoryOnly;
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

function QuantityLimitNotice({ quantity, limit, isSubscription, showRestock, restockDate }) {
  const reachedLimit = quantity >= limit;
  const showMaximum = reachedLimit && limit > 0;
  const showRestockNotice = reachedLimit && showRestock;

  return (
    <p className={showMaximum || showRestockNotice ? "basis-full text-xs leading-relaxed text-[#405a3e]" : "sr-only"} role="status">
      {showMaximum && <strong className="block">Maximum {limit} per {isSubscription ? "delivery" : "order"}.</strong>}
      {showRestockNotice && (restockDate ? (
        <>Next scheduled restock <time dateTime={restockDate} className="font-semibold">{formatSubscriptionDate(restockDate)}</time></>
      ) : "Next restock date to be announced.")}
    </p>
  );
}

export default function OrderShop({ products, items, cart, isSubscription, onModeChange, onQuantityChange, durationWeeks, onDurationChange, currency, weeklySubtotal, total, processingFee, smallCartFee, discountAmount, deliveryFee, hasDeliveryQuote, eligibility, recurringMinTotalQuantity, getSkuMaxSelectable, deliveryDaysOfWeek, onContinue, basketRef, validationMessage = "" }) {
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
  const nextRestockDate = useMemo(() => getDefaultSubscriptionStartDate({
    deliveryDaysOfWeek,
    minimumLeadDays: 0,
    windowDays: 7,
  }), [deliveryDaysOfWeek]);
  const productsBySku = new Map(products.map((product) => [product.sku, product]));
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const categories = [...new Map(products.map((item) => [item.category, item.categoryLabel || "Other"])).entries()];
  const shownProducts = category === "all" ? products : products.filter((item) => item.category === category);
  const canSubscribe = products.some(isSubscribable);
  const invalidSubscriptionItem = items.some((item) => !isSubscribable(productsBySku.get(item.sku) || {}));
  const overLimitItem = items.find((item) => item.quantity > getSkuMaxSelectable(item.sku));
  const neededQuantity = Math.max(0, recurringMinTotalQuantity - totalQuantity);
  const validSelection = totalQuantity > 0 && items.length <= 12 && !overLimitItem &&
    (!isSubscription || (!neededQuantity && !invalidSubscriptionItem && eligibility.isEligible));
  const selectionMessage = invalidSubscriptionItem
    ? "Remove items unavailable for subscriptions or choose a one-time order."
    : neededQuantity ? `Add ${neededQuantity} more ${neededQuantity === 1 ? "bottle" : "bottles"} to reach the weekly minimum.`
      : eligibility.reason || "Your weekly bag is ready.";
  const canAddSku = (limit, quantity) => quantity < limit && (quantity > 0 || items.length < 12);
  const canShowRestock = (product) => !isSubscription && product?.status === "active" && product.inventoryOnly;
  const focusedSku = useRef(null);
  const handledProductFocus = useRef(false);

  const changeQuantity = (sku, quantity) => {
    onQuantityChange(sku, quantity);
    setSelectionError("");
  };

  useEffect(() => {
    if (handledProductFocus.current || !products.length) return;
    handledProductFocus.current = true;
    const sku = new URLSearchParams(window.location.search).get("sku");
    const product = products.find((item) => item.sku === sku);
    if (!product) return;
    focusedSku.current = sku;
    setCategory(product.category);
  }, [products]);

  useEffect(() => {
    if (!focusedSku.current) return;
    const target = document.getElementById(`shop-product-${focusedSku.current}`);
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center" });
    focusedSku.current = null;
  }, [category]);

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
      if (invalidSubscriptionItem && isSubscription) setSelectionError(selectionMessage);
      else if (overLimitItem) setSelectionError(`${overLimitItem.productName} is unavailable at that quantity. Update your bag to continue.`);
      else if (items.length > 12) setSelectionError("Choose up to 12 different products.");
      else if (isSubscription) setSelectionError(selectionMessage);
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

          <div id={mobile ? undefined : "subscriptions"} className="shop-mode" data-subscription={isSubscription} role="group" aria-label="Order frequency">
            <button type="button" aria-pressed={!isSubscription} onClick={() => { onModeChange(false); setSelectionError(""); }}>One-time</button>
            <button type="button" aria-pressed={isSubscription} disabled={!canSubscribe} onClick={() => { if (!isSubscription) setShowConfirmation(true); }}>Subscribe <span>Weekly</span></button>
          </div>
          <p className="shop-mode-note">{isSubscription ? "Choose your kanji and pay once for weekly deliveries. Delivery is included." : "A single delivery. Delivery fees are calculated at checkout."}</p>

          {isSubscription && <div className="shop-six-pack"><div><strong>Your weekly bag</strong><span>{totalQuantity} selected · minimum {recurringMinTotalQuantity}</span></div><p role="status">{selectionMessage}</p></div>}

          {items.length ? <ul className="shop-bag-items">{items.map((item) => {
            const limit = getSkuMaxSelectable(item.sku);
            return (
              <li key={item.sku}>
                <div>
                  <strong>{item.productName}</strong>
                  <span>{money(item.unitPrice, currency)} each</span>
                  <QuantityControl
                    name={item.productName}
                    quantity={item.quantity}
                    canAdd={canAddSku(limit, item.quantity)}
                    onChange={(next) => {
                      changeQuantity(item.sku, next);
                      if (next === 0) requestAnimationFrame(() => titleRef.current?.focus({ preventScroll: true }));
                    }}
                  />
                  <QuantityLimitNotice
                    quantity={item.quantity}
                    limit={limit}
                    isSubscription={isSubscription}
                    showRestock={canShowRestock(productsBySku.get(item.sku))}
                    restockDate={nextRestockDate}
                  />
                </div>
                <strong>{money(item.lineTotal, currency)}</strong>
              </li>
            );
          })}</ul> : <div className="shop-empty-bag"><span aria-hidden="true">＋</span><strong>Your next good habit starts here.</strong><p>Add a few favourites from the menu.</p>{mobile && <button type="button" className="shop-dialog-cancel" onClick={() => setShowMobileBag(false)}>Continue shopping</button>}</div>}

          {isSubscription && <fieldset className="shop-duration"><legend>How many weeks?</legend><div>{PREPAID_SUBSCRIPTION_WEEKS.map((weeks) => <button key={weeks} type="button" aria-pressed={durationWeeks === weeks} onClick={() => onDurationChange(weeks)}><strong>{weeks === 1 ? "1-week trial" : `${weeks} weeks`}</strong><span>{weeks * totalQuantity} bottles total</span></button>)}</div><p>Pay once. Delivery included. No auto-renewal.</p></fieldset>}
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
            <Dialog.Title>Switch to weekly deliveries?</Dialog.Title>
            <Dialog.Description>Choose at least {recurringMinTotalQuantity} kanji {recurringMinTotalQuantity === 1 ? "bottle" : "bottles"} per week. Keep your favourite mix for a trial, two weeks, or four weeks.</Dialog.Description>
            <div className="shop-dialog-info">
              <strong>Always made fresh for you.</strong>
              <p>Every delivery comes from a fresh batch, including the one-week trial. Pay once upfront, with delivery included and a single {money(SUBSCRIPTION_PROCESSING_FEE, currency)} processing fee. No automatic renewal.</p>
            </div>
            {neededQuantity > 0 && <p className="shop-dialog-hint">You can adjust your bag to reach the weekly minimum after switching.</p>}
            {invalidSubscriptionItem && <p className="shop-dialog-hint">Your bag includes items unavailable for subscriptions. Remove them to subscribe, or keep your one-time order.</p>}
            <button type="button" className="shop-continue" onClick={() => { onModeChange(true); setShowConfirmation(false); setSelectionError(""); }}>
              Switch to subscription<span aria-hidden="true">→</span>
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
              const subscriptionEligible = isSubscribable(product);
              const limit = getSkuMaxSelectable(product.sku);
              const canAdd = canAddSku(limit, qty);
              return (
                <article key={product.sku} id={`shop-product-${product.sku}`} tabIndex={-1} className={`shop-product ${qty ? "is-selected" : ""}`} style={{ "--product-order": Math.min(index, 5) }}>
                  <div className="shop-product-image">
                    <Image src={product.imageUrl || "/images/logo.jpg"} alt={product.name} width={640} height={640} sizes="(max-width: 760px) 50vw, 33vw" unoptimized={Boolean(product.imageUrl && !product.imageUrl.startsWith("/") && !product.imageUrl.startsWith("https://lyibwsv49t2szell.public.blob.vercel-storage.com/"))} />
                    {qty > 0 && <span className="shop-selected-mark" aria-label="In your bag">✓</span>}
                  </div>
                  <div className="shop-product-copy">
                    <p className="shop-product-kind">{product.packLabel || product.categoryLabel}</p>
                    <h3><Link className="hover:underline focus-visible:underline" href={`/products/${encodeURIComponent(product.sku)}`}>{product.name}</Link></h3>
                    <div className="shop-product-bottom">
                      <strong>{money(product.unitPrice, currency)}<small> / {product.category === "pickles" ? "jar" : "bottle"}</small></strong>
                      <QuantityControl
                        name={product.name}
                        quantity={qty}
                        canAdd={canAdd}
                        onChange={(next) => changeQuantity(product.sku, next)}
                      />
                      <QuantityLimitNotice
                        quantity={qty}
                        limit={limit}
                        isSubscription={isSubscription}
                        showRestock={canShowRestock(product)}
                        restockDate={nextRestockDate}
                      />
                    </div>
                    <p className="shop-product-note">{product.note || "Slowly fermented, full of character. Made with care in small batches."}</p>
                    <p className="shop-stock"><span aria-hidden="true" />{product.status !== "active" ? "Temporarily unavailable" : product.inventoryOnly && Number(product.inventoryAvailable) < 1 ? "Out of stock" : isSubscription ? subscriptionEligible ? "Available for your plan" : "Available as a one-time order" : product.inventoryTrackingEnabled && Number(product.inventoryAvailable) > 0 ? "In stock · scheduled delivery" : "Available to order"}</p>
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

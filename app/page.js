import UnifiedOrderCheckout from "@/components/UnifiedOrderCheckout";
import ShopFAQ from "@/components/ShopFAQ";
import Image from "next/image";
import Link from "next/link";
import config from "@/config";
import { getAdminSessionState } from "@/libs/admin-auth";
import { storefrontClosed, STOREFRONT_CLOSED_MESSAGE } from "@/libs/storefront-status";
import { getSubscriptionSetupContext } from "@/libs/subscription-request";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function HomePage() {
  const isAdmin = !storefrontClosed && (await getAdminSessionState()).isAdmin;
  const context = storefrontClosed
    ? null
    : await getSubscriptionSetupContext().catch((error) => {
        console.error("Storefront catalog is unavailable", error.message);
        return { skuCatalog: [], comboCatalog: [], currency: "INR" };
      });
  const { productionPhoto, productionVideoUrl, testimonials } = config.storefront;

  return (
    <main className="landing-page shop-page">
      <div className="shop-page-inner">
        <section id={storefrontClosed ? "products" : undefined} className="shop-intro" aria-labelledby="shop-title">
          {storefrontClosed ? (
            <div id="order-flow" className="scroll-mt-20">
              <h1 id="shop-title">{STOREFRONT_CLOSED_MESSAGE}</h1>
              <p>New orders and subscriptions are paused.</p>
            </div>
          ) : (
            <>
              <div>
                <p className="shop-eyebrow">SMALL BATCHES. EVERYDAY GOOD.</p>
                <h1 id="shop-title">A fridge full of good.</h1>
                <p>Explore small-batch ferments made in Bengaluru. Try a bottle, build a bag, or get your favourites weekly.</p>
              </div>
              <div className="shop-intro-stamp"><span aria-hidden="true">✳</span><div>Slowly brewed.<br /><strong>Happily delivered.</strong></div></div>
            </>
          )}
        </section>

        {context && (
          <UnifiedOrderCheckout
            enableAdminPaymentOptions={isAdmin}
            catalogItems={context.skuCatalog}
            comboOptions={context.comboCatalog}
            deliveryWindowId={context.deliveryWindowId}
            pickupAddress={context.pickupAddress}
            deliveryBands={context.deliveryBands}
            deliveryDaysOfWeek={context.deliveryDaysOfWeek}
            minimumLeadDays={context.minimumLeadDays}
            recurringMinTotalQuantity={context.recurringMinTotalQuantity}
            freeDeliveryThreshold={context.freeDeliveryThreshold}
            availableStartDates={context.availableStartDates}
            defaultStartDate={context.defaultStartDate}
            currency={context.currency}
          />
        )}

        <section id="how-it-works" className="shop-how" aria-labelledby="shop-how-title">
          <div id="about">
            <h2 id="shop-how-title">From our Bengaluru kitchen.</h2>
            <p>
              Devika and the Good Gut Hut team make kanji, sparkling ferments, and pickles in small batches.
              {!storefrontClosed && " We deliver to eligible Bengaluru addresses."}
            </p>
            {productionPhoto?.src && productionPhoto.alt && (
              <div className="relative mt-5 aspect-video overflow-hidden rounded-xl">
                <Image src={productionPhoto.src} alt={productionPhoto.alt} fill sizes="(max-width: 760px) 100vw, 450px" className="object-cover" unoptimized />
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 font-semibold underline-offset-4">
              <Link href="/blog" className="underline">How we ferment</Link>
              {productionVideoUrl && <a href={productionVideoUrl} className="underline">Watch our process</a>}
            </div>
          </div>
          {context && (
            <ShopFAQ
              minimumSubscriptionQuantity={context.recurringMinTotalQuantity}
              deliveryDaysOfWeek={context.deliveryDaysOfWeek}
            />
          )}
        </section>
        {testimonials.length > 0 && (
          <section aria-labelledby="shop-testimonials" className="border-t border-[#dedfd3] py-10">
            <h2 id="shop-testimonials" className="mb-5 font-serif text-2xl">What customers say</h2>
            <div className="grid gap-4 md:grid-cols-3">
              {testimonials.map(({ quote, name }) => (
                <figure key={quote} className="rounded-xl border border-[#dedfd3] bg-[#fffef9] p-5">
                  <blockquote><p>{quote}</p></blockquote>
                  <figcaption className="mt-3 text-sm font-semibold">{name}</figcaption>
                </figure>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}

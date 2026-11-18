import UnifiedOrderCheckout from "@/components/UnifiedOrderCheckout";
import ShopFAQ from "@/components/ShopFAQ";
import { getAdminSessionState } from "@/libs/admin-auth";
import { getSubscriptionSetupContext } from "@/libs/subscription-request";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function HomePage() {
  const { isAdmin } = await getAdminSessionState();
  const context = await getSubscriptionSetupContext().catch((error) => {
    console.error("Storefront catalog is unavailable", error.message);
    return { skuCatalog: [], comboCatalog: [], currency: "INR" };
  });

  return (
    <main className="landing-page shop-page">
      <div className="shop-page-inner">
        <section className="shop-intro" aria-labelledby="shop-title">
          <div>
            <p className="shop-eyebrow">SMALL BATCHES. EVERYDAY GOOD.</p>
            <h1 id="shop-title">A fridge full of good.</h1>
            <p>Pick your ferments. Order once or make it a weekly ritual.</p>
          </div>
          <div className="shop-intro-stamp"><span aria-hidden="true">✳</span><div>Slowly brewed.<br /><strong>Happily delivered.</strong></div></div>
        </section>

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

        <section id="how-it-works" className="shop-how" aria-labelledby="shop-how-title">
          <div id="about"><p className="shop-eyebrow">A FEW GOOD THINGS TO KNOW</p><h2 id="shop-how-title">From our kitchen<br />to your everyday.</h2><p>Thoughtful ferments, a simple routine.</p></div>
          <ShopFAQ />
        </section>
      </div>
    </main>
  );
}

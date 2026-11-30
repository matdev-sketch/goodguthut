import SubscriptionEditPage from "@/components/SubscriptionEditPage";
import { formatDeliveryDaysOfWeek } from "@/libs/subscription-delivery-days";
import { formatMinimumLeadDays } from "@/libs/subscription-settings";
import { getSubscriptionSetupContext } from "@/libs/subscription-request";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function SubscriptionEditRoute({ searchParams }) {
  const {
    skuCatalog,
    comboCatalog,
    deliveryWindowId,
    pickupAddress,
    deliveryBands,
    deliveryDaysOfWeek,
    minimumLeadDays,
    recurringMinTotalQuantity,
    freeDeliveryThreshold,
    availableStartDates,
    defaultStartDate,
    currency,
  } =
    await getSubscriptionSetupContext().catch((error) => {
      console.error(error);
      return {
        skuCatalog: [],
        comboCatalog: [],
        deliveryWindowId: "",
        pickupAddress: "",
        deliveryBands: [],
        deliveryDaysOfWeek: [],
        minimumLeadDays: 3,
        recurringMinTotalQuantity: 6,
        freeDeliveryThreshold: null,
        availableStartDates: [],
        defaultStartDate: "",
        currency: "INR",
      };
    });
  const token = searchParams?.token || "";

  return (
    <main className="page-shell landing-page relative isolate overflow-hidden bg-base-200">
      <div
        aria-hidden="true"
        className="page-sparkles pointer-events-none fixed inset-0"
      />
      <section className="relative z-10 mx-auto max-w-5xl px-4 py-12 md:px-6 md:py-16">
        <div className="mb-6 rounded-[28px] border border-[#d1c4b0] bg-[#f3edde]/90 p-6 text-[#2f4a3e] shadow-lg md:p-8">
          <div className="text-xs font-semibold uppercase tracking-[0.28em] text-[#6b7d74]">
            Manage Your Plan
          </div>
          <h1 className="mt-3 text-3xl font-semibold md:text-4xl">
            Update your set, schedule, or address
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-7 text-[#53675d] md:text-base">
            Use this secure link to make changes to your plan without creating an account.
          </p>
          <p className="mt-3 text-sm text-[#53675d]">
            {deliveryDaysOfWeek.length > 0 && `First deliveries for new subscriptions are scheduled ${formatDeliveryDaysOfWeek(deliveryDaysOfWeek)}. `}
            New subscriptions need at least {formatMinimumLeadDays(minimumLeadDays)} notice.
          </p>
        </div>

        <SubscriptionEditPage
          token={token}
          catalogItems={skuCatalog}
          comboOptions={comboCatalog}
          deliveryWindowId={deliveryWindowId}
          pickupAddress={pickupAddress}
          deliveryBands={deliveryBands}
          deliveryDaysOfWeek={deliveryDaysOfWeek}
          minimumLeadDays={minimumLeadDays}
          recurringMinTotalQuantity={recurringMinTotalQuantity}
          freeDeliveryThreshold={freeDeliveryThreshold}
          availableStartDates={availableStartDates}
          defaultStartDate={defaultStartDate}
          currency={currency}
        />
      </section>
    </main>
  );
}


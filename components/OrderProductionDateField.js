import { needsOrderProductionDate } from "@/libs/order-production-date";
import { getDateKeyInIndia } from "@/libs/subscription-schedule";

export default function OrderProductionDateField({ order, id, verifiedDate }) {
  if (!needsOrderProductionDate(order) || (order.status === "shipped" && verifiedDate)) return null;
  return (
    <label className="form-control">
      <span className="label label-text">Oldest production date for items without batches</span>
      <input id={id} type="date" max={getDateKeyInIndia()} className="input input-bordered" />
      <span className="label label-text-alt">Enter the actual date. Items must be 10 days old or less at dispatch.</span>
    </label>
  );
}

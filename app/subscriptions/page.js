import { redirect } from "next/navigation";

export default function SubscriptionsPageRedirect() {
  redirect("/?subscription=1#order-flow");
}

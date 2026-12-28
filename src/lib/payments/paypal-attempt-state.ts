import {
  lastPaypalAttemptDeclined,
  toPaymentEventRow,
} from "@/payload/order-payment-events-helpers";
import { getPayload } from "payload";
import config from "../../../payload.config";

/**
 * Server-side read of an order's latest PayPal attempt state from the
 * `payment-events` audit store.
 *
 * A permanently declined PayPal capture leaves the order `pending` (so the
 * customer can retry) and records a terminal `failed` payment-event (from the
 * return-trip reconciliation or the approved-order webhook) or a
 * `PAYMENT.CAPTURE.DENIED` webhook row. The confirmation page reads this to
 * show the failure state and offer a retry instead of an endless
 * "Confirming…". Read-only; a missing order id or a database error reads as
 * "not declined".
 */
export async function latestPaypalAttemptDeclined(
  orderId: number | string | null | undefined
): Promise<boolean> {
  if (orderId == null || String(orderId).trim() === "") return false;
  try {
    const payload = await getPayload({ config });
    const found = await payload.find({
      collection: "payment-events",
      where: { orderId: { equals: String(orderId) } },
      sort: "-receivedAt",
      limit: 50,
      depth: 0,
      overrideAccess: true,
    });
    const rows = (found?.docs ?? []).map((doc) => toPaymentEventRow(doc));
    return lastPaypalAttemptDeclined(rows, orderId);
  } catch {
    return false;
  }
}

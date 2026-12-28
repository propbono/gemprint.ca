import { sendOrderCancelled, sendOrderShipped } from "@/lib/emails";
import { isEmailLogWriteError } from "@/lib/emails/email-log";
import { sanitizeEmailError } from "@/lib/emails/resend-client";
import type { Order } from "@/payload-types";
import type { CollectionAfterChangeHook } from "payload";

/**
 * Guarded `afterChange` hook for status-driven customer emails.
 *
 * Fires ONLY when:
 * - the document has a `previousDoc` (an update, never a create/backfill),
 * - `previousDoc.jobStatus !== doc.jobStatus`,
 * - the destination status is `shipped` (→ shipped-tracking) or `cancelled`
 *   (→ order-cancelled),
 * - `req.context.skipOrderEmails` is not set.
 *
 * Every other status (`in_production`, `delivered`, `on_hold`, `paid`, `quote`)
 * and every ordinary edit to an already-shipped/cancelled order stays silent.
 * Everything is wrapped in try/catch and the hook returns `doc` for email
 * failures, so a send problem never fails the order update. The one exception
 * is `EmailLogWriteError`: a failed `email-log` write inside this hook's
 * transaction has already rolled that transaction back, so the hook rethrows
 * to fail the update loudly instead of reporting an unpersisted status change
 * as success.
 *
 * `req` is forwarded to the notifiers on purpose: this hook runs inside the
 * order update's transaction, which holds a row lock on the order. The
 * `email-log` writes therefore have to join that transaction (same connection)
 * — opening a second connection makes the `email_log.order_id -> orders.id`
 * foreign-key check wait on the lock the still-open transaction holds, which
 * deadlocks the request until the serverless function times out (a Vercel 504
 * on every transition into `shipped` / `cancelled`).
 */

type SkipContext = { skipOrderEmails?: unknown };

function skipRequested(context: unknown): boolean {
  if (!context || typeof context !== "object") return false;
  const value = (context as SkipContext).skipOrderEmails;
  return value === true || value === "true" || value === 1;
}

export const sendOrderStatusEmails: CollectionAfterChangeHook<Order> = async ({
  doc,
  previousDoc,
  req,
}) => {
  try {
    if (!previousDoc) return doc;

    const previous = previousDoc.jobStatus ?? null;
    const next = doc.jobStatus ?? null;
    if (previous === next) return doc;
    if (skipRequested(req?.context)) {
      req?.payload?.logger?.info?.(
        `[emails] skipped status email for order ${doc.id}: skipOrderEmails`
      );
      return doc;
    }

    const payload = req.payload;
    if (next === "shipped" && previous !== "shipped") {
      await sendOrderShipped(payload, doc, { req });
    } else if (next === "cancelled" && previous !== "cancelled") {
      await sendOrderCancelled(payload, doc, { req });
    }
  } catch (error) {
    if (isEmailLogWriteError(error)) throw error;
    try {
      req?.payload?.logger?.warn?.(
        `[emails] order status email failed: ${sanitizeEmailError(error)}`
      );
    } catch {
      // Logging must never fail the order write.
    }
  }
  return doc;
};

import { sendOrderCancelled, sendOrderShipped } from "@/lib/emails";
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
 * Everything is wrapped in try/catch and the hook always returns `doc`, so an
 * email problem can never fail the order update.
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
      await sendOrderShipped(payload, doc);
    } else if (next === "cancelled" && previous !== "cancelled") {
      await sendOrderCancelled(payload, doc);
    }
  } catch (error) {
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

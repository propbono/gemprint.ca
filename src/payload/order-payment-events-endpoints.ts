import type { Endpoint } from "payload";
import { isAdminOrOperator } from "./access";
import {
  selectFailureAttempts,
  toPaymentEventRow,
} from "./order-payment-events-helpers";

/**
 * Operator-only failed/expired/pending/denied payment-attempt visibility for
 * one order.
 *
 * `GET /api/orders/:id/payment-events` returns the order's `payment-events`
 * rows that are a known failure attempt — the Stripe failure event types
 * (`checkout.session.async_payment_failed`, `checkout.session.expired`,
 * `payment_intent.payment_failed`) and the PayPal non-paid capture attempts
 * (`PAYMENT.CAPTURE.PENDING`, `PAYMENT.CAPTURE.DENIED`, or a synchronously
 * declined capture recorded as `failed`), each with its `reference`, `gross`,
 * `currency` and normalized `outcome` — newest first. It is the data source
 * for the "Payment attempts" admin panel
 * (`order-payment-events-panel.tsx`).
 *
 * These rows are recorded WITHOUT calling `markOrderPaid` and without
 * changing the order's `paymentStatus` (which stays `pending` so the customer
 * can retry); this endpoint is read-only and never mutates the order. Guarded
 * by `isAdminOrOperator`; failures return a clear operator-visible message —
 * never a silent success and never a secret.
 */

function unauthorized(): Response {
  return Response.json({ ok: false, message: "Unauthorized" }, { status: 401 });
}

function badRequest(message: string): Response {
  return Response.json({ ok: false, message }, { status: 400 });
}

function routeId(req: { routeParams?: Record<string, unknown> }): string {
  const id = req.routeParams?.id;
  return typeof id === "string" ? id : String(id ?? "");
}

/** Numeric order ids are stored as integers on the relationship column. */
function orderRefForQuery(id: string): number | string {
  if (/^\d+$/.test(id)) {
    const parsed = Number(id);
    if (Number.isSafeInteger(parsed)) return parsed;
  }
  return id;
}

export const orderPaymentEventsEndpoints: Endpoint[] = [
  {
    method: "get",
    path: "/:id/payment-events",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) return unauthorized();

      const id = routeId(req);
      if (!id) return badRequest("Order not found");

      const order = await req.payload
        .findByID({
          collection: "orders",
          id,
          depth: 0,
          overrideAccess: true,
          disableErrors: true,
        })
        .catch(() => null);
      if (!order) return badRequest("Order not found");

      const found = await req.payload.find({
        collection: "payment-events",
        where: { orderId: { equals: String(orderRefForQuery(id)) } },
        limit: 100,
        depth: 0,
        sort: "-receivedAt",
        overrideAccess: true,
      });

      const rows = (found?.docs ?? []).map((doc) => toPaymentEventRow(doc));
      const attempts = selectFailureAttempts(rows, orderRefForQuery(id));
      return Response.json({ ok: true, attempts });
    },
  },
];

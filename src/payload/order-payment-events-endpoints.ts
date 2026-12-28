import type { Endpoint } from "payload";
import { isAdminOrOperator } from "./access";

/**
 * Operator-only payment-event visibility for one order.
 *
 * `GET /api/orders/:id/payment-events` returns the order's `payment-events`
 * rows (the webhook audit/dedupe store, see
 * `src/collections/PaymentEvents.ts`) newest first, so the operator Payment
 * panel can surface the latest PayPal pending/denied capture attempt. Read
 * only, guarded by `isAdminOrOperator`; nothing here mutates the order or the
 * events and no secret is exposed.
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

type PaymentEventDoc = {
  id: number | string;
  provider?: string | null;
  eventId?: string | null;
  type?: string | null;
  status?: string | null;
  orderId?: string | null;
  reference?: string | null;
  gross?: number | null;
  currency?: string | null;
  outcome?: string | null;
  receivedAt?: string | null;
};

function toPanelRow(doc: PaymentEventDoc) {
  return {
    id: doc.id,
    provider: doc.provider ?? null,
    eventId: doc.eventId ?? null,
    type: doc.type ?? null,
    status: doc.status ?? null,
    orderId: doc.orderId ?? null,
    reference: doc.reference ?? null,
    gross: doc.gross ?? null,
    currency: doc.currency ?? null,
    outcome: doc.outcome ?? null,
    receivedAt: doc.receivedAt ?? null,
  };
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

      // `payment-events.orderId` is text and is written as `String(orderId)`,
      // so the route id string is matched verbatim.
      const found = await req.payload.find({
        collection: "payment-events",
        where: { orderId: { equals: id } },
        limit: 50,
        depth: 0,
        sort: "-receivedAt",
        overrideAccess: true,
      });

      const events = ((found?.docs ?? []) as PaymentEventDoc[]).map(toPanelRow);
      return Response.json({ ok: true, events });
    },
  },
];

import { isEmailType, resendOrderEmail } from "@/lib/emails";
import type { Endpoint } from "payload";
import { isAdminOrOperator } from "./access";

/**
 * Operator-only customer-email visibility + resend for one order.
 *
 * - `GET /api/orders/:id/emails` returns the order's `email-log` rows (the
 *   operator "Emails" sidebar panel fetches this).
 * - `POST /api/orders/:id/emails/:type/resend` rebuilds the email from the
 *   order's current state and sends it to the order's current contact email.
 *   This is the explicit recovery path: it bypasses the automatic at-most-once
 *   claim, reuses the existing `email-log` row (same unique key, `attempts`
 *   incremented) and never creates a duplicate row.
 *
 * Both are guarded by `isAdminOrOperator`; failures return `{ ok: false,
 * message }` with a clear operator-visible status (400 validation / missing
 * recipient, 503 order emails disabled or Resend key missing, 502 provider
 * send failure) — never a silent success and never a thrown error. Nothing
 * here exposes `waveInvoiceUrl` or any secret.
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

function routeType(req: { routeParams?: Record<string, unknown> }): unknown {
  return req.routeParams?.type;
}

/** Numeric order ids are stored as integers on the relationship column. */
function orderRefForQuery(id: string): number | string {
  if (/^\d+$/.test(id)) {
    const parsed = Number(id);
    if (Number.isSafeInteger(parsed)) return parsed;
  }
  return id;
}

type EmailLogDoc = {
  id: number | string;
  type?: string | null;
  status?: string | null;
  recipient?: string | null;
  subject?: string | null;
  sentAt?: string | null;
  attempts?: number | null;
  error?: string | null;
  updatedAt?: string | null;
};

function toPanelRow(doc: EmailLogDoc) {
  return {
    id: doc.id,
    type: doc.type ?? null,
    status: doc.status ?? "pending",
    recipient: doc.recipient ?? null,
    subject: doc.subject ?? null,
    sentAt: doc.sentAt ?? null,
    attempts: doc.attempts ?? 0,
    error: doc.error ?? null,
    updatedAt: doc.updatedAt ?? null,
  };
}

export const orderEmailEndpoints: Endpoint[] = [
  {
    method: "get",
    path: "/:id/emails",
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
        collection: "email-log",
        where: { order: { equals: orderRefForQuery(id) } },
        limit: 100,
        depth: 0,
        sort: "-createdAt",
        overrideAccess: true,
      });

      const emails = ((found?.docs ?? []) as EmailLogDoc[]).map(toPanelRow);
      return Response.json({ ok: true, emails });
    },
  },
  {
    method: "post",
    path: "/:id/emails/:type/resend",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) return unauthorized();

      const id = routeId(req);
      if (!id) return badRequest("Order not found");

      // The type comes from the route (`/:id/emails/:type/resend`), with the
      // JSON body `{ type }` as a fallback.
      let bodyType: unknown;
      try {
        const body = (await req.json?.()) as { type?: unknown } | null;
        bodyType = body?.type;
      } catch {
        bodyType = undefined;
      }
      const rawType = routeType(req) ?? bodyType;
      if (!isEmailType(rawType)) {
        return badRequest(
          `Unknown email type: ${JSON.stringify(rawType)}. Expected one of: order-confirmation, payment-receipt, invoice-ready, shipped-tracking, order-cancelled.`
        );
      }

      const result = await resendOrderEmail(req.payload, id, rawType);
      if (!result.ok) {
        const status =
          result.code === "disabled" || result.code === "not_configured"
            ? 503
            : result.code === "failed"
              ? 502
              : 400;
        return Response.json(
          { ok: false, message: result.message },
          { status }
        );
      }

      return Response.json({ ok: true, message: result.message });
    },
  },
];

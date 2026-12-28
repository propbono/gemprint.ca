import type { Endpoint } from "payload";
import { ValidationError } from "payload";
import { isAdminOrOperator } from "./access";
import { isJobStatus } from "./order-status-transition";

/**
 * Operator-only job-status / manual-payment actions on an order.
 *
 * `POST /api/orders/:id/status` accepts either:
 *   - `{ "jobStatus": "paid" }` — a legal `jobStatus` move, or
 *   - `{ "confirmPayment": true }` — record a manual Interac payment.
 *
 * Job-status moves go through a normal `payload.update` so the collection's
 * own `enforceJobStatusLifecycle` beforeChange hook stays the single source of
 * truth. Payment confirmation is handled here, not in an `afterChange` hook,
 * so arbitrary order updates never trigger a payment side effect: the endpoint
 * calls `markOrderPaid` directly and only persists `operatorPaymentConfirmed`
 * after the payment is recorded.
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

/** Pull the operator-visible message out of a hook refusal (or any error). */
function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ValidationError) {
    const first = error.data?.errors?.[0];
    if (typeof first?.message === "string" && first.message) {
      return first.message;
    }
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

export const orderStatusEndpoints: Endpoint[] = [
  {
    method: "post",
    path: "/:id/status",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) return unauthorized();

      const id = routeId(req);

      let body: unknown;
      try {
        body = await req.json?.();
      } catch {
        return badRequest("Invalid request body");
      }

      const raw = (body ?? {}) as Record<string, unknown>;
      const payload = req.payload;

      // "Confirm payment received" for a pending Interac order.
      if (raw.confirmPayment === true) {
        const { markOrderPaid } = await import(
          "@/lib/payments/mark-order-paid"
        );

        const order = (await payload.findByID({
          collection: "orders",
          id,
          depth: 0,
          overrideAccess: true,
          disableErrors: true,
        })) as
          | {
              paymentStatus?: string | null;
              orderNumber?: string | null;
              totals?: { total?: number | null } | null;
            }
          | null
          | undefined;

        if (!order) {
          return badRequest("Order not found");
        }

        if (order.paymentStatus === "paid") {
          return Response.json({
            ok: true,
            message: "Payment already recorded",
          });
        }

        if (
          order.paymentStatus === "refunded" ||
          order.paymentStatus === "failed"
        ) {
          return Response.json(
            {
              ok: false,
              message: `Cannot confirm payment: order is ${order.paymentStatus}`,
            },
            { status: 409 }
          );
        }

        const result = await markOrderPaid(id, {
          provider: "interac",
          reference: order.orderNumber ?? String(id),
          gross: order.totals?.total ?? undefined,
        });

        if (!result.ok) {
          return badRequest(result.error);
        }

        if (result.alreadyPaid) {
          const current = (await payload.findByID({
            collection: "orders",
            id,
            depth: 0,
            overrideAccess: true,
            disableErrors: true,
          })) as
            | {
                paymentStatus?: string | null;
                orderNumber?: string | null;
                totals?: { total?: number | null } | null;
              }
            | null
            | undefined;

          if (!current) {
            return badRequest("Order not found");
          }

          if (current.paymentStatus === "paid") {
            return Response.json({
              ok: true,
              message: "Payment already recorded",
            });
          }

          return Response.json(
            {
              ok: false,
              message: `Cannot confirm payment: order is ${
                current.paymentStatus ?? "unknown"
              }`,
            },
            { status: 409 }
          );
        }

        await payload.update({
          collection: "orders",
          id,
          data: { operatorPaymentConfirmed: true },
          req,
        });

        return Response.json({ ok: true, message: "Payment confirmed" });
      }

      // A job-status move.
      const target = raw.jobStatus;
      if (!isJobStatus(target)) {
        return badRequest(
          `jobStatus must be one of: paid, in_production, shipped, delivered, on_hold, cancelled (received: ${JSON.stringify(target)})`
        );
      }

      try {
        await payload.update({
          collection: "orders",
          id,
          data: { jobStatus: target },
          req,
        });
        return Response.json({
          ok: true,
          message: `Job status set to "${target}"`,
        });
      } catch (error) {
        return badRequest(
          errorMessage(error, "Failed to update the job status")
        );
      }
    },
  },
];

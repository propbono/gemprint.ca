import type { Endpoint } from "payload";
import { ValidationError } from "payload";
import { isAdminOrOperator } from "./access";
import { isJobStatus } from "./order-status-transition";

/**
 * Operator-only job-status / manual-payment actions on an order.
 *
 * `POST /api/orders/:id/status` accepts either:
 *   - `{ "jobStatus": "paid" }` — a legal `jobStatus` move, or
 *   - `{ "confirmPayment": true }` — tick the manual Interac confirmation.
 *
 * Both go through a normal `payload.update` so the collection's own hooks —
 * `enforceJobStatusLifecycle` (beforeChange) and `confirmManualPaymentAfterChange`
 * (afterChange) — stay the single source of truth. The endpoint never mutates
 * `jobStatus`/payment fields directly; a refusal is returned verbatim from the
 * hook's `ValidationError`.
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
        try {
          const updated = (await payload.update({
            collection: "orders",
            id,
            data: { operatorPaymentConfirmed: true },
            req,
          })) as { paymentStatus?: string } | null | undefined;
          if (updated?.paymentStatus !== "paid") {
            return badRequest(
              "Payment confirmation did not mark the order paid; please try again."
            );
          }
          return Response.json({ ok: true, message: "Payment confirmed" });
        } catch (error) {
          return badRequest(
            errorMessage(error, "Failed to confirm the payment")
          );
        }
      }

      // A job-status move.
      const target = raw.jobStatus;
      if (!isJobStatus(target)) {
        return badRequest(
          `jobStatus must be one of: paid, sent_to_sinalite, in_production, shipped, delivered, on_hold, cancelled (received: ${JSON.stringify(target)})`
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

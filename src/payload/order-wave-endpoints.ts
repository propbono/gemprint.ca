import type { Endpoint } from "payload";
import { isAdminOrOperator } from "./access";

/**
 * Loaded lazily inside each handler so the Orders collection config does not
 * statically import the service (which imports `payload.config`), avoiding an
 * import cycle through the collection config.
 */
async function loadWaveService() {
  return import("@/lib/wave/service");
}

/**
 * Operator-only Wave actions on an order. Called from the admin order view
 * (`src/components/admin/wave-invoice-panel.tsx`) as
 * `POST /api/orders/:id/wave-invoice`, `POST /api/orders/:id/wave-payment`,
 * `POST /api/orders/:id/wave-release-claim` (operator-confirmed release of a
 * stuck invoice claim), and `POST /api/orders/:id/wave-status` (refresh the
 * status mirror).
 *
 * All are guarded by `isAdminOrOperator` (the request's auth cookie populates
 * `req.user`). Failures return a 400 with a clear operator-visible message —
 * never a silent success.
 */

function unauthorized(): Response {
  return Response.json({ ok: false, message: "Unauthorized" }, { status: 401 });
}

function routeId(req: { routeParams?: Record<string, unknown> }): string {
  const id = req.routeParams?.id;
  return typeof id === "string" ? id : String(id ?? "");
}

export const orderWaveEndpoints: Endpoint[] = [
  {
    method: "post",
    path: "/:id/wave-invoice",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) return unauthorized();

      const { createWaveInvoiceForOrder } = await loadWaveService();
      const result = await createWaveInvoiceForOrder(routeId(req));
      if (!result.ok) {
        return Response.json(
          { ok: false, message: result.error },
          { status: 400 }
        );
      }

      const message = result.alreadyInvoiced
        ? `Wave invoice ${result.invoiceNumber} already exists`
        : `Wave invoice ${result.invoiceNumber} created${result.emailed ? " and emailed" : ""}`;

      return Response.json({ ok: true, message });
    },
  },
  {
    method: "post",
    path: "/:id/wave-payment",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) return unauthorized();

      const { recordWavePaymentForOrder } = await loadWaveService();
      const result = await recordWavePaymentForOrder(routeId(req));
      if (!result.ok) {
        return Response.json(
          { ok: false, message: result.error },
          { status: 400 }
        );
      }

      const message = result.alreadyRecorded
        ? "Wave payment was already recorded"
        : "Payment recorded on Wave";

      return Response.json({ ok: true, message });
    },
  },
  {
    method: "post",
    path: "/:id/wave-release-claim",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) return unauthorized();

      let body: unknown;
      try {
        body = await req.json?.();
      } catch {
        return Response.json(
          { ok: false, message: "Invalid request body" },
          { status: 400 }
        );
      }
      const confirmed =
        (body as { confirm?: unknown } | null | undefined)?.confirm === true;
      if (!confirmed) {
        return Response.json(
          {
            ok: false,
            message:
              "Releasing a Wave invoice claim requires explicit confirmation",
          },
          { status: 400 }
        );
      }

      const { releaseWaveInvoiceClaim } = await loadWaveService();
      const result = await releaseWaveInvoiceClaim(routeId(req));
      if (!result.ok) {
        return Response.json(
          { ok: false, message: result.error },
          { status: 400 }
        );
      }

      const message = result.releasedNumber
        ? `Released the pending Wave invoice claim for ${result.releasedNumber}`
        : "Released the pending Wave invoice claim";
      return Response.json({ ok: true, message });
    },
  },
  {
    method: "post",
    path: "/:id/wave-status",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) return unauthorized();

      const { syncWaveInvoiceStatusForOrder } = await loadWaveService();
      const result = await syncWaveInvoiceStatusForOrder(routeId(req));
      if (!result.ok) {
        return Response.json(
          { ok: false, message: result.error },
          { status: 400 }
        );
      }

      const statusLabel = result.invoiceStatus ?? "unknown";
      const message = result.changed
        ? `Invoice status refreshed: ${statusLabel}`
        : (result.reason ??
          `Invoice status is already up to date (${statusLabel})`);

      return Response.json({
        ok: true,
        message,
        invoiceStatus: result.invoiceStatus,
        changed: result.changed,
      });
    },
  },
];

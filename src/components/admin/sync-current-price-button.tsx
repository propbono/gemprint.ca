"use client";

import { Button, toast, useConfig, useDocumentInfo } from "@payloadcms/ui";
import { useState } from "react";

/**
 * Operator action on a Product Price row: re-quotes this combination from
 * SinaLite on demand and updates the stored wholesale `basePrice` (plus labels
 * and product name). Manual `priceOverride` / `markupOverride` are preserved.
 */
export function SyncCurrentPriceButton() {
  const { id } = useDocumentInfo();
  const { config } = useConfig();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const apiRoute = config.routes.api ?? "/api";

  const handleClick = async () => {
    if (id == null) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`${apiRoute}/product-prices/sync-current`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        basePrice?: number;
        priceOverride?: number | null;
        markupOverride?: number | null;
        message?: string;
        error?: string;
      };
      if (!response.ok || payload.ok === false) {
        const message =
          payload.message ??
          payload.error ??
          "Could not sync the current price";
        setError(message);
        toast.error(message);
        return;
      }
      const price =
        typeof payload.basePrice === "number"
          ? `$${payload.basePrice.toFixed(2)}`
          : "";
      const retail =
        typeof payload.priceOverride === "number"
          ? ` · retail price now $${payload.priceOverride.toFixed(2)}`
          : "";
      toast.success(
        price
          ? `Synced wholesale price: ${price}${retail}`
          : "Synced current wholesale price"
      );
      window.location.reload();
    } catch {
      const message = "Could not sync the current price";
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="field-type ui"
      style={{ display: "flex", flexDirection: "column", gap: "6px" }}
    >
      <div style={{ fontSize: "13px", fontWeight: 600 }}>
        Sync current price
      </div>
      <div>
        <Button
          buttonStyle="secondary"
          size="small"
          disabled={busy || id == null}
          onClick={handleClick}
        >
          {busy ? "Syncing…" : "Sync from SinaLite"}
        </Button>
      </div>
      <div
        style={{
          fontSize: "12px",
          lineHeight: 1.45,
          color: "var(--theme-elevation-500, #64748b)",
        }}
      >
        Re-quotes this option combination from SinaLite now and updates the
        stored wholesale Base Price and labels. A manual Price Override or
        Markup Override is preserved.
      </div>
      {error ? (
        <div
          style={{ color: "var(--theme-error-500, #dc2626)", fontSize: "12px" }}
        >
          {error}
        </div>
      ) : null}
    </div>
  );
}

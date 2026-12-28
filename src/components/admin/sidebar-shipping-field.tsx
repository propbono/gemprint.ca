"use client";

import { useField } from "@payloadcms/ui";
import type { ChangeEvent } from "react";

/**
 * Operator-editable shipping price in the admin order sidebar.
 *
 * `totals.shipping` is a nested field in the main-column `totals` group, which
 * Payload cannot move into the sidebar on its own. This `ui` field (inside the
 * sidebar `Discount & shipping` collapsible) binds directly to that exact form
 * path via `useField`, so the operator edits the same stored
 * `totals.shipping` value while the main-column Totals group only shows it
 * read-only. Saving recomputes subtotal/discount/tax/total on the server.
 */

export const SIDEBAR_SHIPPING_PATH = "totals.shipping";

/** Mirrors Payload's NumberField parsing: blank/invalid becomes null. */
export function parseShippingInput(raw: string): number | null {
  const parsed = Number.parseFloat(raw);
  return Number.isNaN(parsed) ? null : parsed;
}

export function SidebarShippingField() {
  const { value, setValue, showError, errorMessage } = useField<number | null>({
    path: SIDEBAR_SHIPPING_PATH,
  });

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    setValue(parseShippingInput(event.target.value));
  };

  return (
    <div
      className="field-type number sidebar-shipping-field"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "6px",
      }}
    >
      <label
        htmlFor="order-sidebar-shipping-price"
        style={{ fontSize: "13px", fontWeight: 600 }}
      >
        Shipping price (CAD)
      </label>
      <input
        id="order-sidebar-shipping-price"
        name={SIDEBAR_SHIPPING_PATH}
        type="number"
        min={0}
        step="0.01"
        placeholder="0.00"
        value={value === null || value === undefined ? "" : String(value)}
        onChange={handleChange}
        style={{
          width: "100%",
          padding: "8px 10px",
          fontSize: "13px",
          borderRadius: "4px",
          border: "1px solid var(--theme-elevation-200, #cbd5e1)",
          background: "var(--theme-input-bg, transparent)",
          color: "inherit",
        }}
      />
      <div
        style={{
          fontSize: "12px",
          lineHeight: 1.45,
          color: "var(--theme-elevation-500, #64748b)",
        }}
      >
        Operator-entered shipping (0 when blank). Subtotal/discount/tax/total
        recompute around it on save.
      </div>
      {showError && errorMessage ? (
        <div
          style={{ color: "var(--theme-error-500, #dc2626)", fontSize: "12px" }}
        >
          {errorMessage}
        </div>
      ) : null}
    </div>
  );
}

"use client";

import { useField } from "@payloadcms/ui";
import type { ReactNode } from "react";

/**
 * Admin inputs for a Product Price row's independent overrides:
 * - Markup Override stores the per-combination markup and previews
 *   basePrice × markup without writing Price Override.
 * - Price Override stores the final manual retail price and previews the
 *   equivalent markup without writing Markup Override.
 */

export function priceFromMarkup(
  basePrice: number,
  markup: number
): number | null {
  if (!Number.isFinite(basePrice) || basePrice <= 0) return null;
  if (!Number.isFinite(markup) || markup <= 0) return null;
  return Math.round(basePrice * markup);
}

export function markupFromPrice(
  basePrice: number,
  price: number
): number | null {
  if (!Number.isFinite(basePrice) || basePrice <= 0) return null;
  if (!Number.isFinite(price) || price < 0) return null;
  return Math.round((price / basePrice) * 10000) / 10000;
}

function parseNullableNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

type FieldConfigLike = {
  label?: unknown;
  admin?: { description?: string };
};

type OverrideFieldProps = {
  path?: string;
  field?: FieldConfigLike;
};

function labelText(
  field: FieldConfigLike | undefined,
  fallback: string
): string {
  if (typeof field?.label === "string" && field.label.trim() !== "") {
    return field.label;
  }
  return fallback;
}

function FieldShell({
  label,
  description,
  children,
}: {
  label: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div
      className="field-type number"
      style={{ display: "flex", flexDirection: "column", gap: "6px" }}
    >
      <div style={{ fontSize: "13px", fontWeight: 600 }}>{label}</div>
      {children}
      {description ? (
        <div
          style={{
            fontSize: "12px",
            lineHeight: 1.45,
            color: "var(--theme-elevation-500, #64748b)",
          }}
        >
          {description}
        </div>
      ) : null}
    </div>
  );
}

const inputStyle = {
  width: "100%",
  padding: "8px 10px",
  fontSize: "13px",
  borderRadius: "4px",
  border: "1px solid var(--theme-elevation-200, #cbd5e1)",
  background: "var(--theme-input-bg, transparent)",
  color: "inherit",
};

const previewStyle = {
  fontSize: "12px",
  lineHeight: 1.45,
  color: "var(--theme-elevation-600, #475569)",
};

export function MarkupOverrideField({ path, field }: OverrideFieldProps) {
  const markupPath = path ?? "markupOverride";
  const { value: markupValue, setValue: setMarkup } = useField<
    number | null | undefined
  >({ path: markupPath });
  const { value: baseValue } = useField<number | null | undefined>({
    path: "basePrice",
  });
  const basePrice = Number(baseValue);
  const markupNumber = Number(markupValue);
  const preview =
    markupValue != null && Number.isFinite(markupNumber)
      ? priceFromMarkup(basePrice, markupNumber)
      : null;

  const onChange = (raw: string) => {
    setMarkup(parseNullableNumber(raw));
  };

  return (
    <FieldShell
      label={labelText(field, "Markup Override")}
      description={
        field?.admin?.description ??
        "Per-combination markup. Leave empty to use the product/global markup."
      }
    >
      <input
        aria-label="Markup Override"
        id={markupPath}
        name={markupPath}
        type="number"
        min={1}
        step="0.01"
        value={
          markupValue === null || markupValue === undefined
            ? ""
            : String(markupValue)
        }
        onChange={(event) => onChange(event.target.value)}
        style={inputStyle}
      />
      {preview != null ? (
        <div style={previewStyle}>
          Effective price preview: ${preview.toFixed(2)} (a Price Override
          still wins)
        </div>
      ) : null}
    </FieldShell>
  );
}

export function PriceOverrideField({ path, field }: OverrideFieldProps) {
  const pricePath = path ?? "priceOverride";
  const { value: priceValue, setValue: setPrice } = useField<
    number | null | undefined
  >({ path: pricePath });
  const { value: baseValue } = useField<number | null | undefined>({
    path: "basePrice",
  });
  const basePrice = Number(baseValue);
  const priceNumber = Number(priceValue);
  const previewMarkup =
    priceValue != null && Number.isFinite(priceNumber)
      ? markupFromPrice(basePrice, priceNumber)
      : null;

  const onChange = (raw: string) => {
    setPrice(parseNullableNumber(raw));
  };

  return (
    <FieldShell
      label={labelText(field, "Price Override")}
      description={
        field?.admin?.description ??
        "Final retail price for this combination. Independent of Markup Override."
      }
    >
      <input
        aria-label="Price Override"
        id={pricePath}
        name={pricePath}
        type="number"
        min={0}
        step="0.01"
        value={
          priceValue === null || priceValue === undefined
            ? ""
            : String(priceValue)
        }
        onChange={(event) => onChange(event.target.value)}
        style={inputStyle}
      />
      {previewMarkup != null ? (
        <div style={previewStyle}>
          Equivalent markup preview: {previewMarkup}× (does not set Markup
          Override)
        </div>
      ) : null}
    </FieldShell>
  );
}

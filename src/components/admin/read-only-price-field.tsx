"use client";

import { useField } from "@payloadcms/ui";
import type { ReactNode } from "react";

/**
 * Read-only admin displays for the Product Prices JSON columns.
 *
 * Payload's default `json` field mounts the code editor and renders a blank
 * shimmer in read-only views (so option ids/labels looked like they were stuck
 * loading). These render the already-loaded form value directly as readable
 * text instead.
 */

type FieldConfigLike = {
  label?: unknown;
  admin?: { description?: string };
};

type ReadOnlyFieldProps = {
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

function descriptionText(field: FieldConfigLike | undefined): string {
  const description = field?.admin?.description;
  return typeof description === "string" ? description : "";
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
      className="field-type"
      style={{ display: "flex", flexDirection: "column", gap: "6px" }}
    >
      <div
        style={{
          fontSize: "13px",
          fontWeight: 600,
          color: "var(--theme-elevation-800, inherit)",
        }}
      >
        {label}
      </div>
      <div
        style={{
          padding: "8px 10px",
          fontSize: "13px",
          lineHeight: 1.5,
          borderRadius: "4px",
          border: "1px solid var(--theme-elevation-200, #cbd5e1)",
          background: "var(--theme-elevation-50, #f8fafc)",
          color: "inherit",
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
        }}
      >
        {children}
      </div>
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

export function formatOptionIdsValue(value: unknown): string {
  const ids = Array.isArray(value)
    ? value.map((entry) => Number(entry))
    : typeof value === "string" && value.trim() !== ""
      ? value.split(/[-,]/).map((part) => Number(part.trim()))
      : [];
  const valid = ids.filter((id) => Number.isInteger(id));
  if (valid.length > 0) return valid.join(", ");
  if (Array.isArray(value) || typeof value === "string") {
    return typeof value === "string" ? value : "";
  }
  return "";
}

export function formatOptionLabelEntries(value: unknown): string[] {
  if (!Array.isArray(value)) {
    if (typeof value === "string" && value.trim() !== "") return [value];
    return [];
  }
  const lines: string[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const label =
      typeof record.label === "string" && record.label.trim() !== ""
        ? record.label.trim()
        : typeof record.group === "string"
          ? record.group
          : "";
    const optionValue =
      typeof record.value === "string" ? record.value.trim() : "";
    if (label !== "" && optionValue !== "") {
      lines.push(`${label}: ${optionValue}`);
    } else if (optionValue !== "") {
      lines.push(optionValue);
    }
  }
  return lines;
}

export function OptionIdsField({ path, field }: ReadOnlyFieldProps) {
  const { value } = useField<unknown>({ path: path ?? "optionIds" });
  const text = formatOptionIdsValue(value);
  return (
    <FieldShell
      label={labelText(field, "Option Ids")}
      description={descriptionText(field)}
    >
      {text === "" ? "—" : text}
    </FieldShell>
  );
}

export function OptionLabelsField({ path, field }: ReadOnlyFieldProps) {
  const { value } = useField<unknown>({ path: path ?? "optionLabels" });
  const lines = formatOptionLabelEntries(value);
  return (
    <FieldShell
      label={labelText(field, "Option Labels")}
      description={descriptionText(field)}
    >
      {lines.length === 0 ? "—" : lines.join("\n")}
    </FieldShell>
  );
}

"use client";

import { useRowLabel } from "@payloadcms/ui";

/**
 * Custom row label for the Products `optionGroups` array. Payload's default
 * array rows show "Option group 1", "Option group 2", …; this renders the
 * row's human-readable `label` (e.g. "Size", "Paper & Finish") with a fallback
 * to the SinaLite `group` key when the label is empty, so the admin form shows
 * each option group by its display label.
 */

type OptionGroupRow = {
  label?: string | null;
  group?: string | null;
};

export function OptionGroupRowLabel() {
  const { data, rowNumber } = useRowLabel<
    OptionGroupRow | OptionGroupRow[] | null | undefined
  >();
  const row = Array.isArray(data) ? data[rowNumber ?? 0] : data;
  const label =
    (row?.label ?? "").trim() ||
    (row?.group ?? "").trim() ||
    `Option group ${(rowNumber ?? 0) + 1}`;
  return <span>{label}</span>;
}

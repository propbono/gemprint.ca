import type { CSSProperties } from "react";

/**
 * Vertical gap between the sections of the admin order sidebar view.
 *
 * Payload's sidebar renders each top-level `position: "sidebar"` field inside
 * its `.render-fields` container. Native fields get a bottom margin from the
 * `.field-type` wrapper, but custom `ui` field components are rendered inline
 * without that wrapper, so the custom panels previously sat flush against each
 * other. Applying this shared spacing to every sidebar panel and to the
 * `Discount & shipping` collapsible keeps the whole sidebar evenly spaced.
 */
export const ORDER_SIDEBAR_SECTION_GAP = "24px";

/** Shared bottom margin for an admin order sidebar section. */
export const ORDER_SIDEBAR_SECTION_SPACING: CSSProperties = {
  marginBottom: ORDER_SIDEBAR_SECTION_GAP,
};

/**
 * The sidebar `Discount & shipping` collapsible also needs `marginTop: 0` so
 * Payload's default top-level collapsible margin does not double the gap
 * against the panel above it. Inline styles override that stylesheet rule.
 */
export const ORDER_SIDEBAR_COLLAPSIBLE_STYLE: CSSProperties = {
  ...ORDER_SIDEBAR_SECTION_SPACING,
  marginTop: 0,
};

/** Box styling shared by the custom order sidebar panels. */
export const ORDER_SIDEBAR_PANEL_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "12px",
  padding: "16px",
  border: "1px solid var(--theme-elevation-150, #e2e8f0)",
  borderRadius: "8px",
  ...ORDER_SIDEBAR_SECTION_SPACING,
};

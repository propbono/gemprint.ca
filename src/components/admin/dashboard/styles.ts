import type { AttentionTone } from "@/lib/admin/dashboard-stats";
import type { CSSProperties } from "react";

/**
 * Shared inline-style objects for the operator dashboard.
 *
 * The admin route loads Payload's admin CSS only (Tailwind is not present in
 * `/admin`), so every section styles itself with inline style objects built on
 * Payload's `--theme-*` CSS variables. That keeps both the light and dark admin
 * themes correct without a stylesheet dependency.
 */

export const COLORS = {
  text: "var(--theme-text, #1f2937)",
  muted: "var(--theme-elevation-500, #6b7280)",
  subtle: "var(--theme-elevation-400, #9ca3af)",
  card: "var(--theme-elevation-0, #ffffff)",
  surface: "var(--theme-elevation-50, #f8fafc)",
  border: "var(--theme-elevation-150, #e5e7eb)",
  success: "var(--theme-success-500, #0b6e99)",
  error: "var(--theme-error-500, #dc2626)",
  warning: "var(--theme-warning-500, #b96c0d)",
} as const;

export type ToneColors = {
  accent: string;
  badgeBg: string;
  badgeText: string;
};

/**
 * Attention-row tones. Red is reserved for payment/Wave mismatch/failed
 * buckets (`urgent`); the remaining buckets stay in neutral/warning tones so
 * the queue does not read as a wall of alarms.
 */
export const TONE_COLORS: Record<AttentionTone, ToneColors> = {
  urgent: {
    accent: COLORS.error,
    badgeBg: "var(--theme-error-500, #dc2626)",
    badgeText: "#ffffff",
  },
  warning: {
    accent: COLORS.warning,
    badgeBg: "var(--theme-warning-500, #b96c0d)",
    badgeText: "#ffffff",
  },
  info: {
    accent: COLORS.success,
    badgeBg: "var(--theme-elevation-150, #e5e7eb)",
    badgeText: COLORS.text,
  },
  neutral: {
    accent: COLORS.border,
    badgeBg: "var(--theme-elevation-100, #f1f5f9)",
    badgeText: COLORS.text,
  },
};

export const styles = {
  page: {
    display: "flex",
    flexDirection: "column",
    gap: "24px",
    paddingBottom: "48px",
  },
  header: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
  },
  title: {
    margin: 0,
    fontSize: "28px",
    fontWeight: 600,
    color: COLORS.text,
  },
  subtitle: {
    margin: 0,
    fontSize: "14px",
    color: COLORS.muted,
  },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: "16px",
    padding: "20px",
    borderRadius: "6px",
    border: `1px solid ${COLORS.border}`,
    backgroundColor: COLORS.card,
  },
  sectionHeader: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: "12px",
  },
  sectionTitle: {
    margin: 0,
    fontSize: "16px",
    fontWeight: 600,
    color: COLORS.text,
  },
  sectionMeta: {
    fontSize: "13px",
    color: COLORS.muted,
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
    gap: "16px",
  },
  twoColumn: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
    gap: "24px",
  },
  muted: {
    margin: 0,
    fontSize: "13px",
    color: COLORS.muted,
  },
  placeholder: {
    margin: 0,
    padding: "16px",
    fontSize: "14px",
    color: COLORS.muted,
    borderRadius: "6px",
    border: `1px dashed ${COLORS.border}`,
  },
  link: {
    color: COLORS.success,
    fontWeight: 500,
    textDecoration: "none",
  },
  table: {
    width: "100%",
    borderCollapse: "collapse",
    fontSize: "13px",
  },
  th: {
    padding: "8px 10px",
    textAlign: "left",
    fontWeight: 500,
    whiteSpace: "nowrap",
    color: COLORS.muted,
    borderBottom: `1px solid ${COLORS.border}`,
  },
  td: {
    padding: "8px 10px",
    verticalAlign: "middle",
    color: COLORS.text,
    borderBottom: `1px solid ${COLORS.border}`,
  },
  pill: {
    display: "inline-block",
    padding: "2px 8px",
    borderRadius: "999px",
    fontSize: "12px",
    fontWeight: 500,
    whiteSpace: "nowrap",
    border: `1px solid ${COLORS.border}`,
    color: COLORS.text,
    backgroundColor: COLORS.surface,
  },
  button: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "8px 12px",
    borderRadius: "4px",
    border: `1px solid ${COLORS.border}`,
    backgroundColor: COLORS.surface,
    color: COLORS.text,
    fontSize: "13px",
    fontWeight: 500,
    textDecoration: "none",
  },
  person: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
  },
} satisfies Record<string, CSSProperties>;

export function pillToneStyle(color: string): CSSProperties {
  return {
    ...styles.pill,
    color,
    borderColor: color,
  };
}

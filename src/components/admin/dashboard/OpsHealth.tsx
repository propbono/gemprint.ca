import Link from "next/link";
import type { ReactNode } from "react";
import type { OpsHealth as OpsHealthData } from "@/lib/admin/dashboard-stats";
import { formatCount, formatRelativeTime } from "./format";
import { COLORS, pillToneStyle, styles } from "./styles";

/**
 * Ops & catalogue health card: price-refresh freshness/cadence (warn when
 * older than cadence x1.5 or when the batched refresh left a continuation
 * cursor behind), stale price-cache rows, pending storefront uploads, active
 * products and the last Wave status sync. Read-only local DB state only — the
 * crons own remote sync, the dashboard never calls SinaLite or Wave live.
 */

function trimAdminRoute(adminRoute: string): string {
  const trimmed = adminRoute.replace(/\/+$/, "");
  return trimmed === "" ? "/admin" : trimmed;
}

type OpsRowProps = {
  label: string;
  link?: { href: string; label: string };
  warning?: string | null;
  children: ReactNode;
};

function OpsRow({ label, link, warning, children }: OpsRowProps) {
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "8px",
        padding: "10px 0",
        borderBottom: `1px solid ${COLORS.border}`,
      }}
    >
      <span style={{ fontSize: "13px", fontWeight: 500, color: COLORS.text }}>
        {label}
      </span>
      <span
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "10px",
          fontSize: "13px",
          color: COLORS.text,
        }}
      >
        {warning ? (
          <span data-warning="true" style={pillToneStyle(COLORS.warning)}>
            {warning}
          </span>
        ) : null}
        <span>{children}</span>
        {link ? (
          <Link href={link.href} style={styles.link}>
            {link.label} →
          </Link>
        ) : null}
      </span>
    </div>
  );
}

type OpsHealthProps = {
  ops: OpsHealthData | null;
  adminRoute?: string;
  now?: string | Date;
};

function priceRefreshValue(
  ops: OpsHealthData,
  now: string | Date
): { value: string; warning: string | null } {
  const refresh = ops.priceRefresh;
  if (!refresh) {
    return { value: "Unavailable", warning: null };
  }
  const warnings: string[] = [];
  if (refresh.stale) {
    warnings.push(
      refresh.lastRefreshAt
        ? `Stale — older than ${refresh.thresholdDays} days (cadence × 1.5)`
        : "Stale — never refreshed"
    );
  }
  if (ops.priceRefreshCursorActive) {
    warnings.push("Price refresh mid-run or interrupted");
  }
  const cadence = `cadence every ${refresh.expectedDays} day${
    refresh.expectedDays === 1 ? "" : "s"
  }`;
  const value = refresh.lastRefreshAt
    ? `last run ${formatRelativeTime(refresh.lastRefreshAt, now)} · ${cadence}`
    : cadence;
  return {
    value,
    warning: warnings.length > 0 ? warnings.join(" · ") : null,
  };
}

export function OpsHealth({
  ops,
  adminRoute = "/admin",
  now = new Date(),
}: OpsHealthProps) {
  const base = trimAdminRoute(adminRoute);

  if (!ops) {
    return (
      <section
        aria-labelledby="ops-health-title"
        style={styles.card}
        data-section="ops-health"
      >
        <h2 id="ops-health-title" style={styles.sectionTitle}>
          Ops &amp; catalogue health
        </h2>
        <p style={styles.placeholder}>Ops health unavailable right now.</p>
      </section>
    );
  }

  const staleRowsWarning =
    ops.stalePriceRows != null && ops.stalePriceRows > 0
      ? `${formatCount(ops.stalePriceRows)} stale`
      : null;
  const refresh = priceRefreshValue(ops, now);

  return (
    <section
      aria-labelledby="ops-health-title"
      style={styles.card}
      data-section="ops-health"
    >
      <div style={styles.sectionHeader}>
        <h2 id="ops-health-title" style={styles.sectionTitle}>
          Ops &amp; catalogue health
        </h2>
        <span style={styles.sectionMeta}>
          Local database state only — the crons own remote sync.
        </span>
      </div>

      <div style={{ display: "flex", flexDirection: "column" }}>
        <OpsRow
          label="Price refresh"
          warning={refresh.warning}
          link={{
            href: `${base}/globals/pricing`,
            label: "Pricing & shipping",
          }}
        >
          {refresh.value}
        </OpsRow>

        <OpsRow
          label="Stale price rows"
          warning={staleRowsWarning}
          link={{
            href: `${base}/collections/product-prices`,
            label: "Product Prices",
          }}
        >
          {ops.stalePriceRows == null
            ? "Unavailable"
            : `${formatCount(ops.stalePriceRows)} rows past cadence`}
        </OpsRow>

        <OpsRow
          label="Pending uploads"
          link={{
            href: `${base}/collections/pending-uploads`,
            label: "Pending Uploads",
          }}
        >
          {ops.pendingUploads == null
            ? "Unavailable"
            : `${formatCount(ops.pendingUploads)} in flight`}
        </OpsRow>

        <OpsRow
          label="Active products"
          link={{ href: `${base}/collections/products`, label: "Products" }}
        >
          {ops.activeProducts == null
            ? "Unavailable"
            : formatCount(ops.activeProducts)}
        </OpsRow>

        <OpsRow
          label="Wave status sync"
          link={{
            href: `${base}/globals/wave-settings`,
            label: "Wave invoicing",
          }}
        >
          {ops.lastWaveStatusSyncedAt
            ? `last activity ${ops.waveSyncAge}`
            : "never synced"}
        </OpsRow>
      </div>
    </section>
  );
}

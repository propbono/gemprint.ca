import {
  type DashboardStats,
  STATS_WINDOWS,
  type WindowStats,
} from "@/lib/admin/dashboard-stats";
import { formatCount, formatCurrency } from "./format";
import { COLORS, styles } from "./styles";

/**
 * Today / 7 days / 30 days headline stats plus the 30-day channel split.
 *
 * New orders are counted by `createdAt`, revenue by `paidAt`, and AOV is
 * revenue divided by the paid-order count in the same window (never by "new
 * orders").
 */

function windowTitle(window: WindowStats): string {
  if (window.key === "today") return "Today";
  return `Last ${window.days} days`;
}

function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "baseline",
        justifyContent: "space-between",
        gap: "8px",
      }}
    >
      <dt style={{ fontSize: "12px", color: COLORS.muted }}>{label}</dt>
      <dd
        style={{
          margin: 0,
          fontSize: "18px",
          fontWeight: 600,
          color: COLORS.text,
        }}
      >
        {value}
      </dd>
    </div>
  );
}

function StatTile({ window }: { window: WindowStats }) {
  return (
    <div
      data-window={window.key}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "10px",
        padding: "16px",
        borderRadius: "6px",
        border: `1px solid ${COLORS.border}`,
        backgroundColor: COLORS.surface,
      }}
    >
      <h3 style={{ margin: 0, fontSize: "14px", fontWeight: 600 }}>
        {windowTitle(window)}
      </h3>
      <dl
        style={{
          margin: 0,
          display: "flex",
          flexDirection: "column",
          gap: "8px",
        }}
      >
        <StatRow label="New orders" value={formatCount(window.newOrders)} />
        <StatRow
          label="Paid revenue"
          value={formatCurrency(window.paidRevenue)}
        />
        <StatRow
          label="AOV (per paid order)"
          value={formatCurrency(window.averageOrderValue)}
        />
      </dl>
      <span style={{ fontSize: "11px", color: COLORS.muted }}>
        {window.paidOrderCount} paid order
        {window.paidOrderCount === 1 ? "" : "s"}
      </span>
    </div>
  );
}

function ChannelSplit({ stats }: { stats: DashboardStats }) {
  const { site, manual, total } = stats.channelSplit;
  const sitePct = total > 0 ? Math.round((site / total) * 100) : 0;
  const manualPct = total > 0 ? 100 - sitePct : 0;
  return (
    <div
      data-testid="channel-split"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "10px",
        padding: "16px",
        borderRadius: "6px",
        border: `1px solid ${COLORS.border}`,
        backgroundColor: COLORS.surface,
      }}
    >
      <h3 style={{ margin: 0, fontSize: "14px", fontWeight: 600 }}>
        Channel split — last 30 days
      </h3>
      {total === 0 ? (
        <p style={styles.muted}>No orders in the last 30 days.</p>
      ) : (
        <>
          <div
            aria-hidden="true"
            style={{
              display: "flex",
              height: "8px",
              width: "100%",
              overflow: "hidden",
              borderRadius: "999px",
              backgroundColor: COLORS.border,
            }}
          >
            <div
              style={{
                width: `${sitePct}%`,
                backgroundColor: COLORS.success,
              }}
            />
            <div
              style={{
                width: `${manualPct}%`,
                backgroundColor: COLORS.muted,
              }}
            />
          </div>
          <p style={styles.muted}>
            Site: <strong>{formatCount(site)}</strong> · Manual:{" "}
            <strong>{formatCount(manual)}</strong> · Total:{" "}
            <strong>{formatCount(total)}</strong>
          </p>
        </>
      )}
    </div>
  );
}

export function StatTiles({ stats }: { stats: DashboardStats | null }) {
  if (!stats) {
    return (
      <section
        aria-labelledby="stat-tiles-title"
        style={styles.card}
        data-section="stats"
      >
        <h2 id="stat-tiles-title" style={styles.sectionTitle}>
          Today, 7 days &amp; 30 days
        </h2>
        <p style={styles.placeholder}>Stats unavailable right now.</p>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="stat-tiles-title"
      style={styles.card}
      data-section="stats"
    >
      <div style={styles.sectionHeader}>
        <h2 id="stat-tiles-title" style={styles.sectionTitle}>
          Today, 7 days &amp; 30 days
        </h2>
        <span style={styles.sectionMeta}>
          Revenue is bucketed by payment date; AOV is per paid order.
        </span>
      </div>
      <div style={styles.grid}>
        {STATS_WINDOWS.map((def) => (
          <StatTile key={def.key} window={stats.windows[def.key]} />
        ))}
        <ChannelSplit stats={stats} />
      </div>
    </section>
  );
}

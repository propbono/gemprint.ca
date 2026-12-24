import { barHeights, type TrendPoint } from "@/lib/admin/dashboard-stats";
import { formatCurrency, formatDayLong, formatDayShort } from "./format";
import { COLORS, styles } from "./styles";

/**
 * 30-day paid-revenue trend, rendered as one dependency-free inline SVG.
 *
 * Bars are server-rendered (zero client JS); each bar carries a `<title>`
 * tooltip, the whole graphic has `role="img"` + an accessible label, and
 * today's still-in-progress bucket is marked partial. Bar heights come from
 * the shared `barHeights` helper (max floor of 1, all-zero safe).
 */

const CHART_WIDTH = 300;
const CHART_HEIGHT = 100;
const MAX_BAR_HEIGHT = 90;
const SLOT_WIDTH = CHART_WIDTH / 30;

type TrendChartProps = {
  trend: readonly TrendPoint[];
};

function sumRevenue(trend: readonly TrendPoint[]): number {
  return (
    Math.round(
      trend.reduce((sum, point) => sum + (point.revenue || 0), 0) * 100
    ) / 100
  );
}

function sumPaidOrders(trend: readonly TrendPoint[]): number {
  return trend.reduce((sum, point) => sum + (point.paidOrderCount || 0), 0);
}

function barTitle(point: TrendPoint): string {
  const amount = formatCurrency(point.revenue);
  const orders = `${point.paidOrderCount} paid order${
    point.paidOrderCount === 1 ? "" : "s"
  }`;
  const partial = point.isPartial ? " · partial day" : "";
  return `${formatDayLong(point.day)}: ${amount} (${orders})${partial}`;
}

export function TrendChart({ trend }: TrendChartProps) {
  if (trend.length === 0) {
    return (
      <section
        aria-labelledby="trend-title"
        style={styles.card}
        data-section="trend"
      >
        <h2 id="trend-title" style={styles.sectionTitle}>
          Paid revenue — last 30 days
        </h2>
        <p style={styles.placeholder}>Trend data unavailable right now.</p>
      </section>
    );
  }

  const values = trend.map((point) => point.revenue);
  const hasRevenue = values.some((value) => value > 0);
  const totalRevenue = sumRevenue(trend);
  const totalPaidOrders = sumPaidOrders(trend);
  const firstDay = trend[0].day;
  const lastDay = trend[trend.length - 1].day;
  const heights = barHeights(values, MAX_BAR_HEIGHT);
  const slot = CHART_WIDTH / Math.max(trend.length, 1);
  const barWidth = Math.min(SLOT_WIDTH * 0.7, slot * 0.7);

  return (
    <section
      aria-labelledby="trend-title"
      style={styles.card}
      data-section="trend"
    >
      <div style={styles.sectionHeader}>
        <h2 id="trend-title" style={styles.sectionTitle}>
          Paid revenue — last 30 days
        </h2>
        <span style={styles.sectionMeta} data-testid="trend-summary">
          {formatCurrency(totalRevenue)} across {totalPaidOrders} paid order
          {totalPaidOrders === 1 ? "" : "s"} · {formatDayShort(firstDay)} –{" "}
          {formatDayShort(lastDay)}
        </span>
      </div>

      {hasRevenue ? (
        <>
          <svg
            role="img"
            aria-label={`Daily paid revenue for the last ${trend.length} days, total ${formatCurrency(totalRevenue)}`}
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            preserveAspectRatio="none"
            style={{
              display: "block",
              width: "100%",
              height: "140px",
              overflow: "visible",
            }}
          >
            <line
              x1={0}
              y1={CHART_HEIGHT}
              x2={CHART_WIDTH}
              y2={CHART_HEIGHT}
              stroke="var(--theme-elevation-150, #e5e7eb)"
              strokeWidth={0.5}
            />
            {trend.map((point, index) => {
              const scaled = heights[index] ?? 0;
              const height = point.revenue > 0 ? Math.max(1, scaled) : 0;
              const x = index * slot + (slot - barWidth) / 2;
              const y = CHART_HEIGHT - height;
              const isToday = point.isToday || point.isPartial;
              return (
                <rect
                  key={point.day}
                  data-day={point.day}
                  data-today={isToday ? "true" : undefined}
                  x={x}
                  y={y}
                  width={barWidth}
                  height={height}
                  rx={0.8}
                  fill="var(--theme-success-500, #0b6e99)"
                  fillOpacity={isToday ? 0.5 : 1}
                >
                  <title>{barTitle(point)}</title>
                </rect>
              );
            })}
          </svg>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              gap: "8px",
              fontSize: "12px",
              color: COLORS.muted,
            }}
          >
            <span>{formatDayShort(firstDay)}</span>
            <span>Solid bars = full day · faded bar = today (partial day)</span>
            <span>{formatDayShort(lastDay)} (today)</span>
          </div>
        </>
      ) : (
        <p style={styles.placeholder} data-testid="trend-empty">
          No paid orders in the last 30 days.
        </p>
      )}
    </section>
  );
}

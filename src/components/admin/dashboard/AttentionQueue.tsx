import type { AttentionCount } from "@/lib/admin/dashboard-data";
import Link from "next/link";
import { COLORS, TONE_COLORS, styles } from "./styles";

/**
 * "Needs attention" queue — the first thing the operator sees.
 *
 * Each row is one link to the filtered Orders list whose `where` produced the
 * count badge (both come from the same `AttentionBucket` definition in
 * `dashboard-stats.ts`). Row order and labels come from the loader; this
 * component only decides which rows are visible: buckets with a zero count are
 * hidden except for the top `ALWAYS_VISIBLE_ATTENTION_ROWS` so the operator
 * still learns the queue is clear. A null count (failed query) is never hidden.
 */

/** The first N buckets always render, even at zero, as a queue-cleared signal. */
export const ALWAYS_VISIBLE_ATTENTION_ROWS = 3;

type AttentionQueueProps = {
  entries: readonly AttentionCount[];
};

function countLabel(count: number | null): string {
  if (count === null) return "—";
  return String(count);
}

function hintText(count: number | null, hint: string): string {
  if (count === null) return "Count unavailable — open the filtered list.";
  if (count === 0) return `${hint} Nothing waiting.`;
  return hint;
}

export function AttentionQueue({ entries }: AttentionQueueProps) {
  const visible = entries.filter(
    (entry, index) => index < ALWAYS_VISIBLE_ATTENTION_ROWS || entry.count !== 0
  );
  const anyWaiting = entries.some((entry) => (entry.count ?? 0) > 0);

  return (
    <section
      aria-labelledby="attention-queue-title"
      style={styles.card}
      data-section="attention"
    >
      <div style={styles.sectionHeader}>
        <h2 id="attention-queue-title" style={styles.sectionTitle}>
          Needs attention
        </h2>
        <span style={styles.sectionMeta}>
          {anyWaiting
            ? "Click a row to open the filtered orders list."
            : "All clear — nothing waiting."}
        </span>
      </div>

      {entries.length === 0 ? (
        <p style={styles.placeholder}>Attention queue unavailable right now.</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          {visible.map(({ bucket, count }) => {
            const tone = TONE_COLORS[bucket.tone];
            const isZero = count === 0;
            const isUnknown = count === null;
            return (
              <Link
                key={bucket.key}
                href={bucket.href}
                data-bucket={bucket.key}
                data-count={count === null ? "unavailable" : String(count)}
                aria-label={`${bucket.label}: ${
                  isUnknown
                    ? "count unavailable"
                    : isZero
                      ? "nothing waiting"
                      : `${count} waiting`
                }`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "14px",
                  padding: "12px 14px",
                  borderRadius: "6px",
                  border: `1px solid ${COLORS.border}`,
                  borderLeft: `3px solid ${tone.accent}`,
                  backgroundColor: COLORS.surface,
                  color: COLORS.text,
                  textDecoration: "none",
                  opacity: isZero || isUnknown ? 0.65 : 1,
                }}
              >
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    minWidth: "36px",
                    padding: "4px 8px",
                    borderRadius: "4px",
                    fontSize: "18px",
                    fontWeight: 600,
                    backgroundColor: tone.badgeBg,
                    color: tone.badgeText,
                  }}
                >
                  {countLabel(count)}
                </span>
                <span
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "2px",
                    minWidth: 0,
                  }}
                >
                  <span style={{ fontSize: "14px", fontWeight: 600 }}>
                    {bucket.label}
                  </span>
                  <span style={{ fontSize: "12px", color: COLORS.muted }}>
                    {hintText(count, bucket.hint)}
                  </span>
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}

import Link from "next/link";
import type {
  OrderChannel,
  PaymentStatus,
  RecentOrderRow,
} from "@/lib/admin/dashboard-stats";
import { JOB_STATUS_LABELS } from "@/payload/order-status-transition";
import { formatCurrency, formatRelativeTime } from "./format";
import { COLORS, pillToneStyle, styles } from "./styles";

/**
 * Latest 8 orders table. Column headers mirror the Orders list
 * `defaultColumns` (order number, client, channel, job status, payment status,
 * total, created) so the dashboard and the list read the same. The job-status
 * column header is literally "Status".
 */

const CHANNEL_LABELS: Record<OrderChannel, string> = {
  site: "Site",
  manual: "Manual",
};

const PAYMENT_LABELS: Record<PaymentStatus, string> = {
  unpaid: "Unpaid",
  pending: "Pending",
  paid: "Paid",
  failed: "Failed",
  refunded: "Refunded",
};

function paymentTone(status: PaymentStatus): string {
  if (status === "paid") return COLORS.success;
  if (status === "failed") return COLORS.error;
  if (status === "pending") return COLORS.warning;
  return COLORS.muted;
}

function trimAdminRoute(adminRoute: string): string {
  const trimmed = adminRoute.replace(/\/+$/, "");
  return trimmed === "" ? "/admin" : trimmed;
}

type RecentOrdersProps = {
  orders: readonly RecentOrderRow[];
  adminRoute?: string;
  now?: string | Date;
};

export function RecentOrders({
  orders,
  adminRoute = "/admin",
  now = new Date(),
}: RecentOrdersProps) {
  const base = trimAdminRoute(adminRoute);

  return (
    <section
      aria-labelledby="recent-orders-title"
      style={styles.card}
      data-section="recent-orders"
    >
      <div style={styles.sectionHeader}>
        <h2 id="recent-orders-title" style={styles.sectionTitle}>
          Recent orders
        </h2>
        <Link href={`${base}/collections/orders`} style={styles.link}>
          View all orders →
        </Link>
      </div>

      {orders.length === 0 ? (
        <p style={styles.placeholder}>No orders yet.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>Order</th>
                <th style={styles.th}>Client</th>
                <th style={styles.th}>Channel</th>
                <th style={styles.th}>Status</th>
                <th style={styles.th}>Payment</th>
                <th style={{ ...styles.th, textAlign: "right" }}>Total</th>
                <th style={styles.th}>Created</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => {
                const numberLabel = order.orderNumber ?? `#${order.id}`;
                return (
                  <tr key={order.id} data-order-id={order.id}>
                    <td style={styles.td}>
                      <Link
                        href={`${base}/collections/orders/${order.id}`}
                        style={{ ...styles.link, fontWeight: 600 }}
                      >
                        {numberLabel}
                      </Link>
                    </td>
                    <td style={styles.td}>{order.clientName ?? "—"}</td>
                    <td style={styles.td}>
                      {CHANNEL_LABELS[order.channel] ?? order.channel}
                    </td>
                    <td style={styles.td}>
                      <span style={styles.pill}>
                        {JOB_STATUS_LABELS[order.jobStatus] ?? order.jobStatus}
                      </span>
                    </td>
                    <td style={styles.td}>
                      <span
                        style={pillToneStyle(paymentTone(order.paymentStatus))}
                      >
                        {PAYMENT_LABELS[order.paymentStatus] ??
                          order.paymentStatus}
                      </span>
                    </td>
                    <td style={{ ...styles.td, textAlign: "right" }}>
                      {formatCurrency(order.total)}
                    </td>
                    <td style={{ ...styles.td, color: COLORS.muted }}>
                      {formatRelativeTime(order.createdAt, now)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

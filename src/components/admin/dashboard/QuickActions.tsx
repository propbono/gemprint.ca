import Link from "next/link";
import { styles } from "./styles";

/**
 * The four operator quick actions called out in the approved design: start a
 * manual order, jump to all orders, and open the two settings globals. Plain
 * links — no client JS.
 */

type QuickActionsProps = {
  adminRoute?: string;
};

function trimAdminRoute(adminRoute: string): string {
  const trimmed = adminRoute.replace(/\/+$/, "");
  return trimmed === "" ? "/admin" : trimmed;
}

export function QuickActions({ adminRoute = "/admin" }: QuickActionsProps) {
  const base = trimAdminRoute(adminRoute);
  const actions = [
    {
      key: "new-manual-order",
      label: "New manual order",
      href: `${base}/collections/orders/create`,
    },
    {
      key: "all-orders",
      label: "All orders",
      href: `${base}/collections/orders`,
    },
    {
      key: "wave-invoicing",
      label: "Wave invoicing",
      href: `${base}/globals/wave-settings`,
    },
    {
      key: "pricing-shipping",
      label: "Pricing & shipping",
      href: `${base}/globals/pricing`,
    },
  ];

  return (
    <section
      aria-labelledby="quick-actions-title"
      style={styles.card}
      data-section="quick-actions"
    >
      <h2 id="quick-actions-title" style={styles.sectionTitle}>
        Quick actions
      </h2>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: "10px",
        }}
      >
        {actions.map((action) => (
          <Link
            key={action.key}
            href={action.href}
            data-action={action.key}
            style={styles.button}
          >
            {action.label}
          </Link>
        ))}
      </div>
    </section>
  );
}

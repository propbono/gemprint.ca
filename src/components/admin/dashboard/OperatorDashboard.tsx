import { loadDashboardData } from "@/lib/admin/dashboard-data";
import { isAdminOrOperator } from "@/payload/access";
import { Gutter } from "@payloadcms/ui";
import type { AdminViewServerProps } from "payload";
import { AttentionQueue } from "./AttentionQueue";
import {
  CollectionsLauncher,
  type LauncherConfig,
  adminRouteOf,
} from "./CollectionsLauncher";
import { OpsHealth } from "./OpsHealth";
import { QuickActions } from "./QuickActions";
import { RecentOrders } from "./RecentOrders";
import { StatTiles } from "./StatTiles";
import { TrendChart } from "./TrendChart";
import { formatTorontoDate } from "./format";
import { styles } from "./styles";

/**
 * Custom Payload dashboard view (`admin.components.views.dashboard`).
 *
 * Server component: it reads the request's own Payload instance
 * (`props.initPageResult.req`) so `overrideAccess: false` + `req` keep the
 * collection access rules as the security boundary, and every query lives in
 * `loadDashboardData` where each section degrades independently instead of
 * taking down `/admin`. Content order follows the approved design: attention
 * queue first, then stats, trend, recent orders, ops health, quick actions and
 * the collections/settings launcher (every collection and global stays one
 * click away even though this view replaces Payload's default dashboard).
 */
export async function OperatorDashboard(props: AdminViewServerProps) {
  const { req } = props.initPageResult;
  const { payload } = req;
  const adminRoute = adminRouteOf(payload.config as unknown as LauncherConfig);

  if (!isAdminOrOperator({ req })) {
    return (
      <Gutter className="dashboard">
        <div style={styles.page}>
          <h1 style={styles.title}>Dashboard</h1>
          <p style={styles.placeholder}>Operator sign-in required.</p>
        </div>
      </Gutter>
    );
  }

  const data = await loadDashboardData(payload, req);
  const dateLabel = formatTorontoDate(data.generatedAt);

  return (
    <Gutter className="dashboard">
      <div style={styles.page}>
        <header style={styles.header} data-section="dashboard-header">
          <h1 style={styles.title}>Dashboard</h1>
          <p style={styles.subtitle}>
            {dateLabel ? `${dateLabel} · ` : ""}Gemprint operations
          </p>
        </header>

        <AttentionQueue entries={data.attention} />
        <StatTiles stats={data.stats} />
        <TrendChart trend={data.trend} />
        <RecentOrders
          orders={data.recentOrders}
          adminRoute={adminRoute}
          now={data.generatedAt}
        />
        <OpsHealth
          ops={data.ops}
          adminRoute={adminRoute}
          now={data.generatedAt}
        />
        <QuickActions adminRoute={adminRoute} />
        <CollectionsLauncher
          config={payload.config as unknown as LauncherConfig}
        />
      </div>
    </Gutter>
  );
}

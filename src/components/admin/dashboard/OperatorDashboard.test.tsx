import {
  type DashboardData,
  loadDashboardData,
} from "@/lib/admin/dashboard-data";
import {
  ATTENTION_BUCKETS,
  type OrderLite,
  buildOpsHealth,
  computeDailyTrend,
  computeStats,
} from "@/lib/admin/dashboard-stats";
import { render, screen } from "@testing-library/react";
import type { AdminViewServerProps } from "payload";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OperatorDashboard } from "./OperatorDashboard";

vi.mock("@payloadcms/ui", () => ({
  Gutter: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children?: ReactNode;
  } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/admin/dashboard-data", () => ({
  loadDashboardData: vi.fn(),
}));

const NOW = new Date("2026-01-15T17:00:00.000Z");

const ORDERS: OrderLite[] = [
  {
    createdAt: "2026-01-15T14:00:00.000Z",
    paidAt: "2026-01-15T14:05:00.000Z",
    paymentStatus: "paid",
    channel: "site",
    jobStatus: "in_production",
    totals: { total: 120 },
  },
];

const PAYLOAD = {
  config: {
    routes: { admin: "/admin" },
    collections: [
      {
        slug: "orders",
        labels: { plural: "Orders" },
        admin: { group: "Orders" },
      },
      {
        slug: "users",
        labels: { plural: "Operators" },
        admin: { group: "Admin" },
      },
    ],
    globals: [
      {
        slug: "pricing",
        label: "Pricing & Shipping",
        admin: { group: "Settings" },
      },
    ],
  },
};

const REQ = {
  payload: PAYLOAD,
  user: { id: 1, collection: "users", role: "admin" },
};

function makeProps(req: unknown = REQ): AdminViewServerProps {
  return { initPageResult: { req } } as unknown as AdminViewServerProps;
}

function fullData(): DashboardData {
  return {
    attention: ATTENTION_BUCKETS.map((bucket) => ({
      bucket,
      count: bucket.key === "on_hold" ? 3 : 0,
    })),
    stats: computeStats(ORDERS, NOW),
    trend: computeDailyTrend(ORDERS, NOW, 30),
    recentOrders: [
      {
        id: 101,
        orderNumber: "GEM-1101",
        clientName: "Acme Print Co",
        channel: "site",
        jobStatus: "in_production",
        paymentStatus: "paid",
        invoiceStatus: "none",
        total: 120,
        createdAt: "2026-01-15T14:00:00.000Z",
      },
    ],
    ops: buildOpsHealth({
      pricing: {
        lastPriceRefreshAt: "2026-01-15T06:00:00.000Z",
        priceRefreshDays: "1",
        priceRefreshCursor: null,
      },
      stalePriceRows: 0,
      pendingUploads: 0,
      activeProducts: 25,
      lastWaveStatusSyncedAt: "2026-01-15T10:00:00.000Z",
      now: NOW,
    }),
    generatedAt: NOW.toISOString(),
  };
}

const loadMock = vi.mocked(loadDashboardData);

beforeEach(() => {
  loadMock.mockReset();
});

describe("OperatorDashboard", () => {
  it("loads the data through the request's payload and renders every section in order", async () => {
    loadMock.mockResolvedValue(fullData());

    const element = await OperatorDashboard(makeProps());
    const { container } = render(element);

    expect(loadMock).toHaveBeenCalledWith(PAYLOAD, REQ);
    expect(
      screen.getByRole("heading", { level: 1, name: "Dashboard" })
    ).toBeInTheDocument();
    expect(screen.getByText(/January 15, 2026/)).toBeInTheDocument();

    const sections = Array.from(
      container.querySelectorAll("[data-section]")
    ).map((node) => node.getAttribute("data-section"));
    expect(sections).toEqual([
      "dashboard-header",
      "attention",
      "stats",
      "trend",
      "recent-orders",
      "ops-health",
      "quick-actions",
      "collections-launcher",
    ]);

    // Collections launcher keeps every configured collection/global reachable.
    expect(screen.getByRole("link", { name: "Orders" })).toHaveAttribute(
      "href",
      "/admin/collections/orders"
    );
    expect(
      screen.getByRole("link", { name: "Pricing & Shipping" })
    ).toHaveAttribute("href", "/admin/globals/pricing");
  });

  it("renders unavailable placeholders instead of crashing when sections degrade", async () => {
    loadMock.mockResolvedValue({
      attention: [],
      stats: null,
      trend: [],
      recentOrders: [],
      ops: null,
      generatedAt: NOW.toISOString(),
    });

    const element = await OperatorDashboard(makeProps());
    render(element);

    expect(
      screen.getByText("Attention queue unavailable right now.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Stats unavailable right now.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Trend data unavailable right now.")
    ).toBeInTheDocument();
    expect(screen.getByText("No orders yet.")).toBeInTheDocument();
    expect(
      screen.getByText("Ops health unavailable right now.")
    ).toBeInTheDocument();
    // Quick actions and the launcher still render without any data query.
    expect(
      screen.getByRole("link", { name: "New manual order" })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Operators" })).toBeInTheDocument();
  });

  it("refuses to query for a non-operator principal", async () => {
    const element = await OperatorDashboard(
      makeProps({ payload: PAYLOAD, user: null })
    );
    render(element);

    expect(screen.getByText("Operator sign-in required.")).toBeInTheDocument();
    expect(loadMock).not.toHaveBeenCalled();
  });
});

import { type OrderLite, computeStats } from "@/lib/admin/dashboard-stats";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatTiles } from "./StatTiles";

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
  {
    createdAt: "2026-01-10T15:00:00.000Z",
    paidAt: "2026-01-14T12:00:00.000Z",
    paymentStatus: "paid",
    channel: "manual",
    jobStatus: "paid",
    totals: { total: 30 },
  },
  {
    createdAt: "2025-12-25T15:00:00.000Z",
    paidAt: "2026-01-05T15:00:00.000Z",
    paymentStatus: "paid",
    channel: "manual",
    jobStatus: "shipped",
    totals: { total: 200 },
  },
  {
    createdAt: "2026-01-15T15:00:00.000Z",
    paymentStatus: "unpaid",
    channel: "site",
    jobStatus: "cancelled",
    totals: { total: 500 },
  },
];

function tile(container: HTMLElement, key: string): HTMLElement {
  const found = container.querySelector<HTMLElement>(`[data-window="${key}"]`);
  if (!found) throw new Error(`missing tile ${key}`);
  return found;
}

describe("StatTiles", () => {
  it("renders today, 7-day and 30-day new orders, revenue and AOV", () => {
    const stats = computeStats(ORDERS, NOW);
    const { container } = render(<StatTiles stats={stats} />);

    const today = tile(container, "today");
    expect(within(today).getByText("Today")).toBeInTheDocument();
    expect(within(today).getByText("New orders")).toBeInTheDocument();
    expect(within(today).getAllByText("$120.00")).toHaveLength(2);
    expect(within(today).getByText("1 paid order")).toBeInTheDocument();

    const week = tile(container, "last7Days");
    expect(within(week).getByText("Last 7 days")).toBeInTheDocument();
    expect(within(week).getByText("$150.00")).toBeInTheDocument();
    expect(within(week).getByText("$75.00")).toBeInTheDocument();
    expect(within(week).getByText("2 paid orders")).toBeInTheDocument();

    const month = tile(container, "last30Days");
    expect(within(month).getByText("Last 30 days")).toBeInTheDocument();
    expect(within(month).getByText("$350.00")).toBeInTheDocument();
    expect(within(month).getByText("$116.67")).toBeInTheDocument();
    expect(within(month).getByText("3 paid orders")).toBeInTheDocument();
  });

  it("renders the 30-day channel split", () => {
    const stats = computeStats(ORDERS, NOW);
    render(<StatTiles stats={stats} />);

    const split = screen.getByTestId("channel-split");
    expect(split.textContent).toContain("Site: 1");
    expect(split.textContent).toContain("Manual: 2");
    expect(split.textContent).toContain("Total: 3");
  });

  it("renders an em dash for AOV when there are no paid orders", () => {
    const stats = computeStats([], NOW);
    const { container } = render(<StatTiles stats={stats} />);

    const week = tile(container, "last7Days");
    expect(within(week).getAllByText("—").length).toBeGreaterThan(0);
    expect(
      screen.getByText("No orders in the last 30 days.")
    ).toBeInTheDocument();
  });

  it("renders an unavailable placeholder when stats are null", () => {
    render(<StatTiles stats={null} />);
    expect(
      screen.getByText("Stats unavailable right now.")
    ).toBeInTheDocument();
  });
});

import {
  type OrderLite,
  type TrendPoint,
  computeDailyTrend,
} from "@/lib/admin/dashboard-stats";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TrendChart } from "./TrendChart";

const NOW = new Date("2026-01-15T17:00:00.000Z");

const ORDERS: OrderLite[] = [
  {
    paidAt: "2026-01-15T14:05:00.000Z",
    paymentStatus: "paid",
    totals: { total: 120 },
  },
  {
    paidAt: "2026-01-14T12:00:00.000Z",
    paymentStatus: "paid",
    totals: { total: 30 },
  },
  {
    paidAt: "2026-01-05T15:00:00.000Z",
    paymentStatus: "paid",
    totals: { total: 200 },
  },
];

function zeroTrend(days: number): TrendPoint[] {
  return Array.from({ length: days }, (_, index) => ({
    day: `2026-01-${String(index + 1).padStart(2, "0")}`,
    revenue: 0,
    paidOrderCount: 0,
    isToday: index === days - 1,
    isPartial: index === days - 1,
  }));
}

describe("TrendChart", () => {
  it("renders one server-rendered SVG bar per day with accessible name and titles", () => {
    const trend = computeDailyTrend(ORDERS, NOW, 30);
    const { container } = render(<TrendChart trend={trend} />);

    const chart = screen.getByRole("img", {
      name: /Daily paid revenue for the last 30 days, total \$350\.00/,
    });
    expect(chart).toBeInTheDocument();

    const bars = container.querySelectorAll("rect");
    expect(bars).toHaveLength(30);

    const today = container.querySelector(
      'rect[data-day="2026-01-15"]'
    ) as SVGRectElement;
    expect(today).toHaveAttribute("data-today", "true");
    expect(today.getAttribute("fill-opacity")).toBe("0.5");
    expect(today.querySelector("title")?.textContent).toBe(
      "Thu, Jan 15, 2026: $120.00 (1 paid order) · partial day"
    );

    const maxDay = container.querySelector(
      'rect[data-day="2026-01-05"]'
    ) as SVGRectElement;
    expect(Number(maxDay.getAttribute("height"))).toBe(90);
    // 120 / 200 * 90 = 54
    expect(Number(today.getAttribute("height"))).toBe(54);
    expect(maxDay.querySelector("title")?.textContent).toBe(
      "Mon, Jan 5, 2026: $200.00 (1 paid order)"
    );
  });

  it("summarises total revenue and paid orders", () => {
    const trend = computeDailyTrend(ORDERS, NOW, 30);
    render(<TrendChart trend={trend} />);
    expect(screen.getByTestId("trend-summary").textContent).toContain(
      "$350.00 across 3 paid orders"
    );
  });

  it("renders a friendly empty state when the 30 days have no paid revenue", () => {
    const { container } = render(<TrendChart trend={zeroTrend(30)} />);
    expect(
      screen.getByText("No paid orders in the last 30 days.")
    ).toBeInTheDocument();
    expect(container.querySelectorAll("rect")).toHaveLength(0);
  });

  it("renders an unavailable placeholder when no trend data loaded", () => {
    render(<TrendChart trend={[]} />);
    expect(
      screen.getByText("Trend data unavailable right now.")
    ).toBeInTheDocument();
  });
});

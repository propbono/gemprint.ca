import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { buildOpsHealth } from "@/lib/admin/dashboard-stats";
import { OpsHealth } from "./OpsHealth";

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

const NOW = new Date("2026-01-15T17:00:00.000Z");

describe("OpsHealth", () => {
  it("renders a fresh ops summary with links to the relevant admin areas", () => {
    const ops = buildOpsHealth({
      pricing: {
        lastPriceRefreshAt: "2026-01-15T06:00:00.000Z",
        priceRefreshDays: "1",
        priceRefreshCursor: null,
      },
      stalePriceRows: 0,
      pendingUploads: 2,
      activeProducts: 25,
      lastWaveStatusSyncedAt: "2026-01-15T10:00:00.000Z",
      now: NOW,
    });

    const { container } = render(
      <OpsHealth ops={ops} now={NOW} adminRoute="/admin" />
    );

    expect(screen.getByText(/last run 11h ago/)).toBeInTheDocument();
    expect(screen.getByText(/cadence every 1 day/)).toBeInTheDocument();
    expect(screen.getByText("0 rows past cadence")).toBeInTheDocument();
    expect(screen.getByText("2 in flight")).toBeInTheDocument();
    expect(screen.getByText("25")).toBeInTheDocument();
    expect(screen.getByText("last activity 7h ago")).toBeInTheDocument();
    expect(container.querySelectorAll('[data-warning="true"]')).toHaveLength(0);

    expect(
      screen.getByRole("link", { name: /Pricing & shipping →/ })
    ).toHaveAttribute("href", "/admin/globals/pricing");
    expect(
      screen.getByRole("link", { name: /Product Prices →/ })
    ).toHaveAttribute("href", "/admin/collections/product-prices");
    expect(
      screen.getByRole("link", { name: /Pending Uploads →/ })
    ).toHaveAttribute("href", "/admin/collections/pending-uploads");
    expect(screen.getByRole("link", { name: /Products →/ })).toHaveAttribute(
      "href",
      "/admin/collections/products"
    );
    expect(
      screen.getByRole("link", { name: /Wave invoicing →/ })
    ).toHaveAttribute("href", "/admin/globals/wave-settings");
  });

  it("warns when the price refresh is stale, cursor is active, or rows are stale", () => {
    const ops = buildOpsHealth({
      pricing: {
        lastPriceRefreshAt: "2026-01-10T06:00:00.000Z",
        priceRefreshDays: "1",
        priceRefreshCursor: "4821",
      },
      stalePriceRows: 12,
      pendingUploads: 0,
      activeProducts: 25,
      lastWaveStatusSyncedAt: null,
      now: NOW,
    });

    const { container } = render(<OpsHealth ops={ops} now={NOW} />);

    const warnings = Array.from(
      container.querySelectorAll('[data-warning="true"]')
    ).map((node) => node.textContent ?? "");
    expect(warnings.some((text) => /Stale/.test(text))).toBe(true);
    expect(warnings.some((text) => /cadence × 1\.5/.test(text))).toBe(true);
    expect(warnings.some((text) => /mid-run or interrupted/.test(text))).toBe(
      true
    );
    expect(warnings.some((text) => /12 stale/.test(text))).toBe(true);
    expect(screen.getByText("never synced")).toBeInTheDocument();
  });

  it("warns when the price refresh has never run", () => {
    const ops = buildOpsHealth({
      pricing: { priceRefreshDays: "3", priceRefreshCursor: null },
      stalePriceRows: 0,
      pendingUploads: 0,
      activeProducts: 0,
      lastWaveStatusSyncedAt: null,
      now: NOW,
    });

    render(<OpsHealth ops={ops} now={NOW} />);

    expect(screen.getByText(/Stale — never refreshed/)).toBeInTheDocument();
    expect(screen.getByText(/cadence every 3 days/)).toBeInTheDocument();
  });

  it("renders unavailable values when some ops reads failed", () => {
    const ops = buildOpsHealth({
      pricing: null,
      stalePriceRows: null,
      pendingUploads: null,
      activeProducts: 25,
      lastWaveStatusSyncedAt: null,
      now: NOW,
    });

    render(<OpsHealth ops={ops} now={NOW} />);

    expect(screen.getAllByText("Unavailable").length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText("25")).toBeInTheDocument();
  });

  it("renders a placeholder when ops health is null", () => {
    render(<OpsHealth ops={null} now={NOW} />);
    expect(
      screen.getByText("Ops health unavailable right now.")
    ).toBeInTheDocument();
  });
});

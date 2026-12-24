import type { RecentOrderRow } from "@/lib/admin/dashboard-stats";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { RecentOrders } from "./RecentOrders";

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

const NOW = "2026-01-15T17:00:00.000Z";

const ORDERS: RecentOrderRow[] = [
  {
    id: 101,
    orderNumber: "GEM-1101",
    clientName: "Acme Print Co",
    channel: "site",
    jobStatus: "in_production",
    paymentStatus: "paid",
    invoiceStatus: "none",
    total: 240.5,
    createdAt: "2026-01-15T14:00:00.000Z",
  },
  {
    id: 102,
    orderNumber: null,
    clientName: null,
    channel: "manual",
    jobStatus: "quote",
    paymentStatus: "unpaid",
    invoiceStatus: "none",
    total: 0,
    createdAt: "2026-01-13T14:00:00.000Z",
  },
];

describe("RecentOrders", () => {
  it("renders the latest orders table with a literal Status column", () => {
    render(<RecentOrders orders={ORDERS} now={NOW} />);

    expect(
      screen.getByRole("columnheader", { name: "Status" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Order" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Client" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Payment" })
    ).toBeInTheDocument();

    const firstRow = screen
      .getByText("GEM-1101")
      .closest("tr") as HTMLTableRowElement;
    expect(within(firstRow).getByText("Acme Print Co")).toBeInTheDocument();
    expect(within(firstRow).getByText("Site")).toBeInTheDocument();
    expect(within(firstRow).getByText("In production")).toBeInTheDocument();
    expect(within(firstRow).getByText("Paid")).toBeInTheDocument();
    expect(within(firstRow).getByText("$240.50")).toBeInTheDocument();
    expect(within(firstRow).getByText("3h ago")).toBeInTheDocument();

    const secondRow = screen
      .getByText("#102")
      .closest("tr") as HTMLTableRowElement;
    expect(within(secondRow).getByText("—")).toBeInTheDocument();
    expect(within(secondRow).getByText("Manual")).toBeInTheDocument();
    expect(within(secondRow).getByText("Quote")).toBeInTheDocument();
    expect(within(secondRow).getByText("Unpaid")).toBeInTheDocument();
    expect(within(secondRow).getByText("$0.00")).toBeInTheDocument();
    expect(within(secondRow).getByText("2d ago")).toBeInTheDocument();
  });

  it("links each order to its admin edit view and the table to all orders", () => {
    render(<RecentOrders orders={ORDERS} now={NOW} />);

    expect(screen.getByRole("link", { name: "GEM-1101" })).toHaveAttribute(
      "href",
      "/admin/collections/orders/101"
    );
    expect(screen.getByRole("link", { name: "#102" })).toHaveAttribute(
      "href",
      "/admin/collections/orders/102"
    );
    expect(
      screen.getByRole("link", { name: /View all orders →/ })
    ).toHaveAttribute("href", "/admin/collections/orders");
  });

  it("honours a custom admin route", () => {
    render(<RecentOrders orders={ORDERS} now={NOW} adminRoute="/cms/" />);

    expect(screen.getByRole("link", { name: "GEM-1101" })).toHaveAttribute(
      "href",
      "/cms/collections/orders/101"
    );
    expect(
      screen.getByRole("link", { name: /View all orders →/ })
    ).toHaveAttribute("href", "/cms/collections/orders");
  });

  it("renders an empty state while keeping the all-orders link", () => {
    render(<RecentOrders orders={[]} now={NOW} />);
    expect(screen.getByText("No orders yet.")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /View all orders →/ })
    ).toBeInTheDocument();
  });
});

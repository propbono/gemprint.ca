import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  CollectionsLauncher,
  type LauncherConfig,
  buildLauncherGroups,
} from "./CollectionsLauncher";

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

const CONFIG: LauncherConfig = {
  routes: { admin: "/admin" },
  collections: [
    {
      slug: "users",
      labels: { plural: "Operators", singular: "Operator" },
      admin: { group: "Admin" },
    },
    {
      slug: "customers",
      labels: { plural: "Customers", singular: "Customer" },
      admin: { group: "Customers" },
    },
    {
      slug: "clients",
      labels: { plural: "Clients", singular: "Client" },
      admin: { group: "Customers" },
    },
    {
      slug: "addresses",
      labels: { plural: "Addresses", singular: "Address" },
      admin: { group: "Customers" },
    },
    {
      slug: "product-categories",
      labels: { plural: "Product Categories" },
      admin: { group: "Catalog" },
    },
    {
      slug: "products",
      labels: { plural: "Products" },
      admin: { group: "Catalog" },
    },
    {
      slug: "product-prices",
      labels: { plural: "Product Prices" },
      admin: { group: "Catalog" },
    },
    {
      slug: "orders",
      labels: { plural: "Orders" },
      admin: { group: "Orders" },
    },
    {
      slug: "print-files",
      labels: { plural: "Print Files" },
      admin: { group: "Orders" },
    },
    {
      slug: "pending-uploads",
      labels: { plural: "Pending Uploads" },
      admin: { group: "Orders", hidden: true },
    },
    {
      slug: "payment-events",
      labels: { plural: "Payment Events" },
      admin: { group: "Orders" },
    },
  ],
  globals: [
    {
      slug: "pricing",
      label: "Pricing & Shipping",
      admin: { group: "Settings" },
    },
    {
      slug: "wave-settings",
      label: "Wave Invoicing",
      admin: { group: "Payments" },
    },
  ],
};

describe("CollectionsLauncher", () => {
  it("links every collection and global from the config", () => {
    render(<CollectionsLauncher config={CONFIG} />);

    const expected: [string, string][] = [
      ["Operators", "/admin/collections/users"],
      ["Customers", "/admin/collections/customers"],
      ["Clients", "/admin/collections/clients"],
      ["Addresses", "/admin/collections/addresses"],
      ["Product Categories", "/admin/collections/product-categories"],
      ["Products", "/admin/collections/products"],
      ["Product Prices", "/admin/collections/product-prices"],
      ["Orders", "/admin/collections/orders"],
      ["Print Files", "/admin/collections/print-files"],
      ["Pending Uploads", "/admin/collections/pending-uploads"],
      ["Payment Events", "/admin/collections/payment-events"],
      ["Pricing & Shipping", "/admin/globals/pricing"],
      ["Wave Invoicing", "/admin/globals/wave-settings"],
    ];

    for (const [label, href] of expected) {
      expect(screen.getByRole("link", { name: label })).toHaveAttribute(
        "href",
        href
      );
    }
  });

  it("groups items by admin.group and keeps config order", () => {
    const groups = buildLauncherGroups(CONFIG);

    expect(groups.map((group) => group.label)).toEqual([
      "Admin",
      "Customers",
      "Catalog",
      "Orders",
      "Settings",
      "Payments",
    ]);
    expect(
      groups
        .find((group) => group.label === "Orders")
        ?.items.map((item) => item.slug)
    ).toEqual(["orders", "print-files", "pending-uploads", "payment-events"]);
  });

  it("derives hrefs from config.routes.admin and tolerates a trailing slash", () => {
    const groups = buildLauncherGroups({
      ...CONFIG,
      routes: { admin: "/cms/" },
    });
    const items = groups.flatMap((group) => group.items);
    expect(items.find((item) => item.slug === "orders")?.href).toBe(
      "/cms/collections/orders"
    );
    expect(items.find((item) => item.slug === "pricing")?.href).toBe(
      "/cms/globals/pricing"
    );
  });

  it("falls back to humanized slugs when labels are missing and handles locale maps", () => {
    const groups = buildLauncherGroups({
      collections: [
        { slug: "pending-uploads" },
        {
          slug: "orders",
          labels: { plural: { en: "Orders", fr: "Commandes" } },
        },
      ],
      globals: [{ slug: "wave-settings" }],
    });
    const items = groups.flatMap((group) => group.items);
    expect(items.map((item) => item.label)).toEqual([
      "Pending uploads",
      "Orders",
      "Wave settings",
    ]);
    expect(items.every((item) => item.href.startsWith("/admin/"))).toBe(true);
    expect(groups[0].label).toBe("Other");
  });

  it("renders an unavailable placeholder for an empty config", () => {
    render(<CollectionsLauncher config={null} />);
    expect(
      screen.getByText("No collections or globals available.")
    ).toBeInTheDocument();
  });
});

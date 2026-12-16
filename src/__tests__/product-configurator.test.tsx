import { ProductConfigurator } from "@/components/product-configurator/product-configurator";
import type { StorefrontVariant } from "@/lib/storefront";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const variants: StorefrontVariant[] = [
  {
    name: "14pt + AQ",
    sinaLiteProductId: "2",
    minQuantity: 250,
    maxQuantity: 500,
    optionGroups: [
      {
        group: "size",
        label: "Size",
        values: [
          { optionId: 4, value: "3.5 x 2" },
          { optionId: 542, value: "3.5 x 1.75" },
        ],
      },
      {
        group: "qty",
        values: [
          { optionId: 9, value: "250" },
          { optionId: 12, value: "500" },
        ],
      },
    ],
  },
];

describe("ProductConfigurator", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { optionIds: number[] };
        const price = body.optionIds.includes(542) ? 25 : 19;
        return {
          ok: true,
          json: async () => ({ price, onRequest: false, currency: "CAD" }),
        };
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders a live price and updates it when an option changes", async () => {
    render(<ProductConfigurator productId={1} variants={variants} />);

    const initial = await screen.findByTestId("configurator-price");
    expect(initial.textContent).toBe("$19.00 CAD");

    fireEvent.click(screen.getByRole("button", { name: "3.5 x 1.75" }));

    await waitFor(() => {
      expect(screen.getByTestId("configurator-price").textContent).toBe(
        "$25.00 CAD"
      );
    });
  });

  it("shows price-on-request when the endpoint reports no price", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ price: null, onRequest: true, currency: "CAD" }),
      }))
    );

    render(<ProductConfigurator productId={1} variants={variants} />);

    await screen.findByText(/Price on request/);
  });
});

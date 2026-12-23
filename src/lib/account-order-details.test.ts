// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

import { getOrderRestrictedDetails } from "./account-order-details";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getOrderRestrictedDetails", () => {
  it("never returns operator-only notes to the customer detail view", async () => {
    const fullOrder = {
      id: 500,
      notes: "Internal operator note — do not show customers.",
      shippingAddress: null,
      items: [
        {
          product: { id: 1, name: "Business Cards" },
          printFile: { id: 77, displayName: "cards-final.pdf" },
        },
      ],
    };
    mocks.getPayload.mockResolvedValue({
      findByID: vi.fn(async () => fullOrder),
    });

    const details = await getOrderRestrictedDetails(fullOrder as never);

    expect("notes" in details).toBe(false);
    expect(JSON.stringify(details)).not.toContain("Internal operator note");
    expect(details.productNames.get(1)).toBe("Business Cards");
    expect(details.artworkFileNames.get(77)).toBe("cards-final.pdf");
  });
});

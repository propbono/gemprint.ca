import { describe, expect, it } from "vitest";
import {
  EMPTY_CART,
  addLine,
  cartCount,
  cartReducer,
  cartTotal,
  lineTotal,
  newLineId,
  parseStoredCart,
  selectionKey,
  type CartLine,
} from "./cart";

function line(overrides: Partial<CartLine> = {}): CartLine {
  return {
    id: overrides.id ?? "line-1",
    productId: 1,
    productName: "Business Cards",
    productHref: "/print-products/business-cards/business-cards",
    variantId: "2",
    variantName: "14pt + AQ",
    optionIds: [4],
    optionLabels: ["3.5 x 2"],
    categorySlug: "business-cards",
    quantity: 250,
    unitPrice: 19,
    currency: "CAD",
    quotedAt: "2026-12-16T00:00:00.000Z",
    ...overrides,
  };
}

describe("selectionKey", () => {
  it("is order-independent for the same option ids", () => {
    expect(selectionKey(1, "2", [4, 7, 9])).toBe(
      selectionKey(1, "2", [9, 4, 7])
    );
  });

  it("differs across products, variants and options", () => {
    expect(selectionKey(1, "2", [4])).not.toBe(selectionKey(2, "2", [4]));
    expect(selectionKey(1, "2", [4])).not.toBe(selectionKey(1, "3", [4]));
    expect(selectionKey(1, "2", [4])).not.toBe(selectionKey(1, "2", [5]));
  });
});

describe("addLine", () => {
  it("appends a new line", () => {
    const state = addLine(EMPTY_CART, line());
    expect(state.lines).toHaveLength(1);
    expect(state.lines[0].quantity).toBe(250);
  });

  it("forks a new line when the options differ", () => {
    const first = addLine(EMPTY_CART, line({ id: "a", optionIds: [4] }));
    const second = addLine(first, line({ id: "b", optionIds: [542] }));
    expect(second.lines).toHaveLength(2);
    expect(second.lines.map((l) => l.id)).toEqual(["a", "b"]);
  });

  it("increments quantity for the same selection instead of forking", () => {
    const first = addLine(EMPTY_CART, line({ id: "a", quantity: 250 }));
    const second = addLine(first, line({ id: "b", quantity: 250 }));
    expect(second.lines).toHaveLength(1);
    expect(second.lines[0].quantity).toBe(500);
    expect(second.lines[0].id).toBe("a");
  });
});

describe("cartReducer", () => {
  it("removes a line", () => {
    const state = addLine(EMPTY_CART, line({ id: "a" }));
    const next = cartReducer(state, { type: "remove", id: "a" });
    expect(next.lines).toHaveLength(0);
  });

  it("clamps setQuantity to at least 1", () => {
    const state = addLine(EMPTY_CART, line({ id: "a", quantity: 250 }));
    expect(
      cartReducer(state, { type: "setQuantity", id: "a", quantity: -5 })
        .lines[0].quantity
    ).toBe(1);
  });

  it("increments and decrements quantity", () => {
    const state = addLine(EMPTY_CART, line({ id: "a", quantity: 250 }));
    const inc = cartReducer(state, { type: "incrementQuantity", id: "a" });
    expect(inc.lines[0].quantity).toBe(251);
    const dec = cartReducer(state, { type: "decrementQuantity", id: "a" });
    expect(dec.lines[0].quantity).toBe(249);
  });

  it("attaches and removes a print file", () => {
    const state = addLine(EMPTY_CART, line({ id: "a" }));
    const attached = cartReducer(state, {
      type: "setPrintFile",
      id: "a",
      printFileId: 42,
      printFileName: "art.pdf",
    });
    expect(attached.lines[0].printFileId).toBe(42);
    expect(attached.lines[0].printFileName).toBe("art.pdf");
    const removed = cartReducer(attached, { type: "removePrintFile", id: "a" });
    expect(removed.lines[0].printFileId).toBeNull();
    expect(removed.lines[0].printFileName).toBeNull();
  });

  it("clears the cart", () => {
    const state = addLine(EMPTY_CART, line());
    expect(cartReducer(state, { type: "clear" }).lines).toHaveLength(0);
  });
});

describe("totals", () => {
  it("computes a line total", () => {
    expect(lineTotal(line({ quantity: 250, unitPrice: 19 }))).toBe(4750);
  });

  it("sums the subtotal across lines", () => {
    const state = addLine(
      addLine(EMPTY_CART, line({ id: "a", quantity: 250, unitPrice: 19 })),
      line({ id: "b", optionIds: [542], quantity: 500, unitPrice: 25 })
    );
    expect(cartTotal(state)).toBe(4750 + 12500);
  });

  it("counts distinct line items for the badge", () => {
    const state = addLine(
      addLine(EMPTY_CART, line({ id: "a" })),
      line({ id: "b", optionIds: [542] })
    );
    expect(cartCount(state)).toBe(2);
  });
});

describe("parseStoredCart", () => {
  it("accepts a valid serialized cart", () => {
    const parsed = parseStoredCart({ lines: [line()] });
    expect(parsed).toHaveLength(1);
    expect(parsed[0].id).toBe("line-1");
  });

  it("drops malformed entries instead of crashing", () => {
    const parsed = parseStoredCart({
      lines: [line(), { id: "bad" }, null, 42],
    });
    expect(parsed).toHaveLength(1);
  });

  it("returns [] for non-object input", () => {
    expect(parseStoredCart("nope")).toEqual([]);
    expect(parseStoredCart(null)).toEqual([]);
    expect(parseStoredCart([1, 2])).toEqual([]);
  });
});

describe("newLineId", () => {
  it("returns unique, non-empty ids", () => {
    const a = newLineId();
    const b = newLineId();
    expect(a).toBeTruthy();
    expect(b).toBeTruthy();
    expect(a).not.toBe(b);
  });
});

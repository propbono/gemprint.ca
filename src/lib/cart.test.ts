import { describe, expect, it } from "vitest";
import {
  type CartLine,
  EMPTY_CART,
  addLine,
  cartCount,
  cartReducer,
  cartTotal,
  designServiceTotal,
  lineDesignFee,
  lineHasArtwork,
  lineTotal,
  newLineId,
  parseStoredCart,
  selectionKey,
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
    price: 19,
    currency: "CAD",
    quotedAt: "2026-12-16T00:00:00.000Z",
    quotedQuantity: 250,
    quantitySteps: [250, 500],
    ...overrides,
  };
}

describe("selectionKey", () => {
  it("is order-independent for the same option ids", () => {
    expect(selectionKey(1, "2", [4, 7, 9], 250)).toBe(
      selectionKey(1, "2", [9, 4, 7], 250)
    );
  });

  it("differs across products, variants, options and quantities", () => {
    expect(selectionKey(1, "2", [4], 250)).not.toBe(
      selectionKey(2, "2", [4], 250)
    );
    expect(selectionKey(1, "2", [4], 250)).not.toBe(
      selectionKey(1, "3", [4], 250)
    );
    expect(selectionKey(1, "2", [4], 250)).not.toBe(
      selectionKey(1, "2", [5], 250)
    );
    expect(selectionKey(1, "2", [4], 250)).not.toBe(
      selectionKey(1, "2", [4], 500)
    );
  });

  it("differs when only the design-service flag differs", () => {
    expect(selectionKey(1, "2", [4], 250, false)).not.toBe(
      selectionKey(1, "2", [4], 250, true)
    );
    expect(selectionKey(1, "2", [4], 250)).toBe(
      selectionKey(1, "2", [4], 250, false)
    );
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

  it("forks a new line when the quantity break differs", () => {
    const first = addLine(EMPTY_CART, line({ id: "a", quantity: 250 }));
    const second = addLine(first, line({ id: "b", quantity: 500 }));
    expect(second.lines).toHaveLength(2);
    expect(second.lines.map((l) => l.quantity)).toEqual([250, 500]);
  });

  it("keeps a merged line stale until re-quoted", () => {
    const first = addLine(EMPTY_CART, line({ id: "a", quantity: 250 }));
    const second = addLine(first, line({ id: "b", quantity: 250 }));
    expect(second.lines[0].quantity).toBe(500);
    expect(second.lines[0].quotedQuantity).toBe(250);
  });

  it("keeps a design-service line distinct from the same line without it", () => {
    const first = addLine(EMPTY_CART, line({ id: "a" }));
    const second = addLine(
      first,
      line({ id: "b", designService: true, designFee: 25 })
    );
    expect(second.lines).toHaveLength(2);
    expect(second.lines.map((l) => l.id)).toEqual(["a", "b"]);
  });

  it("merges two identical design-service selections", () => {
    const first = addLine(
      EMPTY_CART,
      line({ id: "a", designService: true, designFee: 25 })
    );
    const second = addLine(
      first,
      line({ id: "b", designService: true, designFee: 25 })
    );
    expect(second.lines).toHaveLength(1);
    expect(second.lines[0].quantity).toBe(500);
    expect(second.lines[0].designService).toBe(true);
  });

  it("forks two identical selections carrying different print files", () => {
    const first = addLine(
      EMPTY_CART,
      line({ id: "a", printFileId: 42, printFileName: "a.pdf" })
    );
    const second = addLine(
      first,
      line({ id: "b", printFileId: 43, printFileName: "b.pdf" })
    );
    expect(second.lines).toHaveLength(2);
    expect(second.lines.map((l) => l.id)).toEqual(["a", "b"]);
    expect(second.lines.map((l) => l.printFileId)).toEqual([42, 43]);
  });

  it("forks when only one line has artwork attached", () => {
    const first = addLine(
      EMPTY_CART,
      line({ id: "a", printFileId: 42, printFileName: "a.pdf" })
    );
    const second = addLine(
      first,
      line({ id: "b", printFileId: null, printFileName: null })
    );
    expect(second.lines).toHaveLength(2);
    expect(second.lines.map((l) => l.id)).toEqual(["a", "b"]);
    expect(second.lines[0].printFileId).toBe(42);
    expect(second.lines[1].printFileId).toBeNull();
  });

  it("forks when only the oversized-email marker differs", () => {
    const first = addLine(
      EMPTY_CART,
      line({ id: "a", artworkEmailRequired: true })
    );
    const second = addLine(
      first,
      line({ id: "b", artworkEmailRequired: false })
    );
    expect(second.lines).toHaveLength(2);
    expect(second.lines.map((l) => l.id)).toEqual(["a", "b"]);
    expect(second.lines[0].artworkEmailRequired).toBe(true);
    expect(second.lines[1].artworkEmailRequired).toBe(false);
  });

  it("merges two identical selections carrying the same artwork", () => {
    const first = addLine(
      EMPTY_CART,
      line({ id: "a", printFileId: 42, printFileName: "a.pdf" })
    );
    const second = addLine(
      first,
      line({ id: "b", printFileId: 42, printFileName: "a.pdf" })
    );
    expect(second.lines).toHaveLength(1);
    expect(second.lines[0].quantity).toBe(500);
    expect(second.lines[0].printFileId).toBe(42);
    expect(second.lines[0].printFileName).toBe("a.pdf");
  });

  it("forks when the merged quantity is not a price break", () => {
    const first = addLine(
      EMPTY_CART,
      line({ id: "a", quantity: 250, quantitySteps: [250, 1000] })
    );
    const second = addLine(
      first,
      line({ id: "b", quantity: 250, quantitySteps: [250, 1000] })
    );
    expect(second.lines).toHaveLength(2);
    expect(second.lines.map((l) => l.quantity)).toEqual([250, 250]);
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

  it("re-quotes a line with a new quantity and price", () => {
    const state = addLine(EMPTY_CART, line({ id: "a", quantity: 250 }));
    const next = cartReducer(state, {
      type: "requote",
      id: "a",
      quantity: 500,
      price: 15,
      currency: "CAD",
      quotedAt: "2026-12-16T01:00:00.000Z",
    });
    expect(next.lines[0].quantity).toBe(500);
    expect(next.lines[0].quotedQuantity).toBe(500);
    expect(next.lines[0].price).toBe(15);
  });

  it("attaches and removes a print file with its ownership token", () => {
    const state = addLine(EMPTY_CART, line({ id: "a" }));
    const attached = cartReducer(state, {
      type: "setPrintFile",
      id: "a",
      printFileId: 42,
      printFileName: "art.pdf",
      uploadToken: "token-abc",
    });
    expect(attached.lines[0].printFileId).toBe(42);
    expect(attached.lines[0].printFileName).toBe("art.pdf");
    expect(attached.lines[0].uploadToken).toBe("token-abc");
    const removed = cartReducer(attached, { type: "removePrintFile", id: "a" });
    expect(removed.lines[0].printFileId).toBeNull();
    expect(removed.lines[0].printFileName).toBeNull();
    expect(removed.lines[0].uploadToken).toBeNull();
  });

  it("marks a line as email-required for an oversized file and clears it on re-attach", () => {
    const state = addLine(
      EMPTY_CART,
      line({ id: "a", printFileId: 42, printFileName: "old.pdf" })
    );
    const oversized = cartReducer(state, {
      type: "setArtworkEmailRequired",
      id: "a",
      fileName: "big.pdf",
    });
    expect(oversized.lines[0].artworkEmailRequired).toBe(true);
    expect(oversized.lines[0].artworkEmailFileName).toBe("big.pdf");
    expect(oversized.lines[0].printFileId).toBeNull();
    expect(oversized.lines[0].uploadToken).toBeNull();

    const reattached = cartReducer(oversized, {
      type: "setPrintFile",
      id: "a",
      printFileId: 43,
      printFileName: "small.pdf",
      uploadToken: "token-abc",
    });
    expect(reattached.lines[0].artworkEmailRequired).toBe(false);
    expect(reattached.lines[0].printFileId).toBe(43);

    const removed = cartReducer(oversized, {
      type: "removePrintFile",
      id: "a",
    });
    expect(removed.lines[0].artworkEmailRequired).toBe(false);
    expect(removed.lines[0].artworkEmailFileName).toBeNull();
  });

  it("clears the cart", () => {
    const state = addLine(EMPTY_CART, line());
    expect(cartReducer(state, { type: "clear" }).lines).toHaveLength(0);
  });
});

describe("lineHasArtwork", () => {
  it("accepts a print file, design service, or oversized-email marker", () => {
    expect(lineHasArtwork(line())).toBe(false);
    expect(lineHasArtwork(line({ printFileId: 42 }))).toBe(true);
    expect(lineHasArtwork(line({ designService: true }))).toBe(true);
    expect(lineHasArtwork(line({ artworkEmailRequired: true }))).toBe(true);
  });
});

describe("totals", () => {
  it("treats the quoted price as the line total (not price × quantity)", () => {
    expect(lineTotal(line({ quantity: 250, price: 19 }))).toBe(19);
  });

  it("adds the design-service fee to the line total only when selected", () => {
    expect(
      lineTotal(line({ price: 19, designService: true, designFee: 25 }))
    ).toBe(44);
    expect(lineTotal(line({ price: 19, designFee: 25 }))).toBe(19);
    expect(lineDesignFee(line({ price: 19, designService: true }))).toBe(0);
  });

  it("sums the design-service fees across the cart", () => {
    const state = addLine(
      addLine(
        EMPTY_CART,
        line({ id: "a", price: 19, designService: true, designFee: 25 })
      ),
      line({
        id: "b",
        optionIds: [542],
        price: 25,
        designService: true,
        designFee: 40,
      })
    );
    expect(designServiceTotal(state)).toBe(65);
    expect(cartTotal(state)).toBe(19 + 25 + 25 + 40);
  });

  it("sums the subtotal across lines", () => {
    const state = addLine(
      addLine(EMPTY_CART, line({ id: "a", quantity: 250, price: 19 })),
      line({ id: "b", optionIds: [542], quantity: 500, price: 25 })
    );
    expect(cartTotal(state)).toBe(44);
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

  it("defaults missing quantity metadata for older carts", () => {
    const legacy = {
      ...line(),
      quantitySteps: undefined,
      quotedQuantity: undefined,
    };
    const parsed = parseStoredCart({ lines: [legacy] });
    expect(parsed).toHaveLength(1);
    expect(parsed[0].quantitySteps).toEqual([250]);
    expect(parsed[0].quotedQuantity).toBe(250);
  });

  it("round-trips the design-service flag and fee, defaulting older carts off", () => {
    const parsed = parseStoredCart({
      lines: [
        line({ designService: true, designFee: 25 }),
        line({ id: "legacy" }),
      ],
    });
    expect(parsed).toHaveLength(2);
    expect(parsed[0].designService).toBe(true);
    expect(parsed[0].designFee).toBe(25);
    expect(parsed[1].designService).toBe(false);
    expect(parsed[1].designFee).toBeNull();
  });

  it("round-trips the print-file id, name and ownership token", () => {
    const parsed = parseStoredCart({
      lines: [
        line({
          printFileId: 42,
          printFileName: "art.pdf",
          uploadToken: "token-abc",
        }),
      ],
    });
    expect(parsed).toHaveLength(1);
    expect(parsed[0].printFileId).toBe(42);
    expect(parsed[0].printFileName).toBe("art.pdf");
    expect(parsed[0].uploadToken).toBe("token-abc");
  });

  it("round-trips the oversized-artwork email marker", () => {
    const parsed = parseStoredCart({
      lines: [
        line({
          artworkEmailRequired: true,
          artworkEmailFileName: "big.pdf",
        }),
        line({ id: "legacy" }),
      ],
    });
    expect(parsed[0].artworkEmailRequired).toBe(true);
    expect(parsed[0].artworkEmailFileName).toBe("big.pdf");
    expect(parsed[1].artworkEmailRequired).toBe(false);
    expect(parsed[1].artworkEmailFileName).toBeNull();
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

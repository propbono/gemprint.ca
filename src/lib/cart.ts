/**
 * Client-side cart state + pure reducer.
 *
 * The cart lives entirely in the browser (localStorage via the cart provider)
 * until checkout — there is no server session. Everything here is side-effect
 * free so the reducer and its helpers can be unit-tested without React or
 * localStorage.
 *
 * A line item is one configured product: product + variant SKU + the chosen
 * option ids. Two lines with the same selection share one line (the quantity
 * is incremented); a different option selection forks a new line.
 *
 * Prices are an estimate from the last server quote and are re-quoted at
 * checkout — the cart page says so explicitly.
 */

import { roundMoney } from "./money";

export type CartLine = {
  /** Unique line id (localStorage/React identity, not a server id). */
  id: string;
  productId: number;
  productName: string;
  /** Absolute path back to the product page. */
  productHref: string;
  /** SinaLite SKU for the chosen finish. */
  variantId: string;
  /** Human-readable finish label, e.g. "14pt + AQ". */
  variantName: string;
  /** Chosen option ids (excluding the quantity break), as validated server-side. */
  optionIds: number[];
  /** Human-readable labels for the chosen options, in selection order. */
  optionLabels: string[];
  /** Option-group -> chosen option id mapping (for the product `?config=` seed). */
  options?: Record<string, number>;
  /** Per-product shipping surcharge (bulky items), added to the flat rate. */
  shippingSurcharge?: number | null;
  /** Product category slug, used for per-product artwork guidance. */
  categorySlug: string | null;
  /** Product thumbnail (from the product page), for the cart line item. */
  image?: string | null;
  /** Human-readable turnaround selection (e.g. "2 - 3 Business Days"). */
  turnaroundLabel?: string | null;
  quantity: number;
  /** Total price for this line's quantity, as quoted by the server. */
  price: number;
  currency: string;
  /** ISO timestamp of the server quote. */
  quotedAt: string;
  /** Quantity the `price` was last quoted for (may lag `quantity` after a merge). */
  quotedQuantity: number;
  /** Available price-break quantities for this variant, in ascending order. */
  quantitySteps: number[];
  /**
   * True when "Design it for me" was chosen for this line. The customer never
   * sends a fee amount — checkout re-computes it from the category record.
   */
  designService?: boolean;
  /**
   * Flat design-service fee (CAD) for the line's category, shown at quote time.
   * Estimate only: the server re-computes the authoritative fee at checkout.
   */
  designFee?: number | null;
  /** Payload `print-files` id from `/uploads/finalize`, when artwork is attached. */
  printFileId?: number | null;
  /** Display name of the attached artwork (never a key or URL). */
  printFileName?: string | null;
  /**
   * True when the customer's PDF was over the 64 MB upload limit. The line
   * still satisfies the artwork gate: they place the order first, then email
   * the artwork to orders@gemprint.ca with their order number.
   */
  artworkEmailRequired?: boolean;
  /** Display name of the oversized file, if known (never a key or URL). */
  artworkEmailFileName?: string | null;
  /**
   * Random ownership token from `/uploads/finalize`, kept only in localStorage
   * like the rest of the cart. Checkout re-verifies it against the print-file
   * record so a customer cannot attach someone else's artwork by id.
   */
  uploadToken?: string | null;
};

export type CartState = {
  lines: CartLine[];
};

export const EMPTY_CART: CartState = { lines: [] };

/**
 * A deterministic identity for "same product + variant + options + quantity +
 * design service". Lines with and without the design add-on are distinct.
 */
export function selectionKey(
  productId: number,
  variantId: string,
  optionIds: number[],
  quantity: number,
  designService = false
): string {
  return `${productId}|${variantId}|${[...optionIds].sort((a, b) => a - b).join(",")}|${quantity}|${designService ? "1" : "0"}`;
}

export function lineSelectionKey(line: CartLine): string {
  return selectionKey(
    line.productId,
    line.variantId,
    line.optionIds,
    line.quantity,
    line.designService === true
  );
}

/**
 * Deterministic artwork identity for a line. Two lines share one cart line
 * only when they also carry the same artwork, so reordering two identical
 * selections with different print files never collapses them and silently
 * drops one artwork.
 */
function lineArtworkKey(line: CartLine): string {
  return JSON.stringify([
    line.printFileId ?? null,
    line.printFileName?.trim() || null,
    line.artworkEmailRequired === true,
    line.artworkEmailFileName?.trim() || null,
  ]);
}

/** The design-service fee charged for a line (0 unless the add-on is on). */
export function lineDesignFee(line: CartLine): number {
  if (line.designService !== true) return 0;
  const fee = line.designFee;
  return typeof fee === "number" && Number.isFinite(fee) && fee >= 0
    ? roundMoney(fee)
    : 0;
}

/** Line total: the print price plus the design-service fee when chosen. */
export function lineTotal(line: CartLine): number {
  return roundMoney(line.price + lineDesignFee(line));
}

/**
 * A line satisfies the artwork gate when artwork is attached, "Design it for
 * me" is chosen, or the customer flagged an oversized PDF to email after
 * ordering (over the 64 MB upload limit).
 */
export function lineHasArtwork(line: CartLine): boolean {
  return (
    line.printFileId != null ||
    line.designService === true ||
    line.artworkEmailRequired === true
  );
}

/** Sum of the "Design it for me" fees across the cart. */
export function designServiceTotal(state: CartState): number {
  return roundMoney(
    state.lines.reduce((sum, line) => sum + lineDesignFee(line), 0)
  );
}

export function cartTotal(state: CartState): number {
  return roundMoney(
    state.lines.reduce((sum, line) => sum + lineTotal(line), 0)
  );
}

/** Badge count: number of distinct line items. */
export function cartCount(state: CartState): number {
  return state.lines.length;
}

export type CartAction =
  | { type: "add"; line: CartLine }
  | { type: "hydrate"; lines: CartLine[] }
  | { type: "setQuantity"; id: string; quantity: number }
  | { type: "incrementQuantity"; id: string; by?: number }
  | { type: "decrementQuantity"; id: string; by?: number }
  | {
      type: "requote";
      id: string;
      quantity: number;
      price: number;
      currency: string;
      quotedAt: string;
    }
  | { type: "remove"; id: string }
  | {
      type: "setPrintFile";
      id: string;
      printFileId: number;
      printFileName: string;
      uploadToken: string;
    }
  | {
      type: "setArtworkEmailRequired";
      id: string;
      fileName?: string | null;
    }
  | { type: "removePrintFile"; id: string }
  | { type: "clear" };

function clampQuantity(quantity: number): number {
  if (!Number.isFinite(quantity)) return 1;
  return Math.max(1, Math.trunc(quantity));
}

/**
 * Adds a configured product. A line with the same selection (now including
 * the quantity break) and the same artwork state merges by summing quantities
 * only when the sum is still an available price break; otherwise it forks a
 * new line. A merge leaves `quotedQuantity` unchanged so the cart view can
 * re-quote the new quantity.
 */
export function addLine(state: CartState, line: CartLine): CartState {
  const key = lineSelectionKey(line);
  const artwork = lineArtworkKey(line);
  const existing = state.lines.find(
    (candidate) =>
      lineSelectionKey(candidate) === key &&
      lineArtworkKey(candidate) === artwork
  );
  if (existing) {
    const mergedQuantity = existing.quantity + line.quantity;
    const canMerge =
      existing.quantitySteps.length === 0 ||
      existing.quantitySteps.includes(mergedQuantity);
    if (canMerge) {
      return {
        lines: state.lines.map((candidate) =>
          candidate.id === existing.id
            ? { ...candidate, quantity: mergedQuantity }
            : candidate
        ),
      };
    }
  }
  return { lines: [...state.lines, line] };
}

export function cartReducer(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case "add":
      return addLine(state, action.line);
    case "hydrate":
      return { lines: action.lines };
    case "setQuantity":
      return {
        lines: state.lines.map((line) =>
          line.id === action.id
            ? { ...line, quantity: clampQuantity(action.quantity) }
            : line
        ),
      };
    case "incrementQuantity":
      return {
        lines: state.lines.map((line) =>
          line.id === action.id
            ? {
                ...line,
                quantity: clampQuantity(line.quantity + (action.by ?? 1)),
              }
            : line
        ),
      };
    case "decrementQuantity":
      return {
        lines: state.lines.map((line) =>
          line.id === action.id
            ? {
                ...line,
                quantity: clampQuantity(line.quantity - (action.by ?? 1)),
              }
            : line
        ),
      };
    case "requote":
      return {
        lines: state.lines.map((line) =>
          line.id === action.id
            ? {
                ...line,
                quantity: action.quantity,
                price: action.price,
                currency: action.currency,
                quotedAt: action.quotedAt,
                quotedQuantity: action.quantity,
              }
            : line
        ),
      };
    case "remove":
      return { lines: state.lines.filter((line) => line.id !== action.id) };
    case "setPrintFile":
      return {
        lines: state.lines.map((line) =>
          line.id === action.id
            ? {
                ...line,
                printFileId: action.printFileId,
                printFileName: action.printFileName,
                uploadToken: action.uploadToken,
                artworkEmailRequired: false,
                artworkEmailFileName: null,
              }
            : line
        ),
      };
    case "setArtworkEmailRequired":
      return {
        lines: state.lines.map((line) =>
          line.id === action.id
            ? {
                ...line,
                printFileId: null,
                printFileName: null,
                uploadToken: null,
                artworkEmailRequired: true,
                artworkEmailFileName: action.fileName ?? null,
              }
            : line
        ),
      };
    case "removePrintFile":
      return {
        lines: state.lines.map((line) =>
          line.id === action.id
            ? {
                ...line,
                printFileId: null,
                printFileName: null,
                uploadToken: null,
                artworkEmailRequired: false,
                artworkEmailFileName: null,
              }
            : line
        ),
      };
    case "clear":
      return EMPTY_CART;
    default:
      return state;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIdArray(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.every((id) => typeof id === "number" && Number.isInteger(id))
  );
}

function isPositiveIntArray(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.every(
      (id) => typeof id === "number" && Number.isInteger(id) && id > 0
    )
  );
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((label) => typeof label === "string")
  );
}

function parseOptionsMap(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  const options: Record<string, number> = {};
  for (const [key, id] of Object.entries(value)) {
    if (typeof id === "number" && Number.isFinite(id)) options[key] = id;
  }
  return options;
}

function parseLineBase(entry: Record<string, unknown>): {
  id: string;
  productId: number;
  productName: string;
  productHref: string;
  variantId: string;
  variantName: string;
  optionIds: number[];
  optionLabels: string[];
} | null {
  const {
    id,
    productId,
    productName,
    productHref,
    variantId,
    variantName,
    optionIds,
    optionLabels,
  } = entry;
  if (typeof id !== "string" || id.length === 0) return null;
  if (typeof productId !== "number" || !Number.isInteger(productId))
    return null;
  if (typeof productName !== "string") return null;
  if (typeof productHref !== "string") return null;
  if (typeof variantId !== "string") return null;
  if (typeof variantName !== "string") return null;
  if (!isIdArray(optionIds)) return null;
  if (!isStringArray(optionLabels)) return null;
  return {
    id,
    productId,
    productName,
    productHref,
    variantId,
    variantName,
    optionIds,
    optionLabels,
  };
}

function parseLinePricing(entry: Record<string, unknown>): {
  quantity: number;
  price: number;
  currency: string;
  quotedAt: string;
} | null {
  const { quantity, currency, quotedAt } = entry;
  const price =
    typeof entry.price === "number" && Number.isFinite(entry.price)
      ? entry.price
      : entry.unitPrice;
  if (
    typeof quantity !== "number" ||
    !Number.isFinite(quantity) ||
    quantity <= 0
  ) {
    return null;
  }
  if (typeof price !== "number" || !Number.isFinite(price)) return null;
  if (typeof currency !== "string") return null;
  if (typeof quotedAt !== "string") return null;
  return { quantity, price, currency, quotedAt };
}

function parseDesignFee(entry: Record<string, unknown>): number | null {
  return typeof entry.designFee === "number" &&
    Number.isFinite(entry.designFee) &&
    entry.designFee >= 0
    ? entry.designFee
    : null;
}

function toCartLine(entry: unknown): CartLine | null {
  if (!isRecord(entry)) return null;
  const base = parseLineBase(entry);
  const pricing = parseLinePricing(entry);
  if (!(base && pricing)) return null;
  const quantitySteps = isPositiveIntArray(entry.quantitySteps)
    ? entry.quantitySteps
    : [pricing.quantity];
  const quotedQuantity =
    typeof entry.quotedQuantity === "number" &&
    Number.isFinite(entry.quotedQuantity) &&
    entry.quotedQuantity > 0
      ? entry.quotedQuantity
      : pricing.quantity;
  return {
    ...base,
    ...pricing,
    quantitySteps,
    quotedQuantity,
    options: parseOptionsMap(entry.options),
    shippingSurcharge:
      typeof entry.shippingSurcharge === "number" &&
      Number.isFinite(entry.shippingSurcharge)
        ? entry.shippingSurcharge
        : null,
    categorySlug:
      typeof entry.categorySlug === "string" ? entry.categorySlug : null,
    image: typeof entry.image === "string" ? entry.image : null,
    turnaroundLabel:
      typeof entry.turnaroundLabel === "string" ? entry.turnaroundLabel : null,
    designService: entry.designService === true,
    designFee: parseDesignFee(entry),
    printFileId:
      typeof entry.printFileId === "number" ? entry.printFileId : null,
    printFileName:
      typeof entry.printFileName === "string" ? entry.printFileName : null,
    uploadToken:
      typeof entry.uploadToken === "string" ? entry.uploadToken : null,
    artworkEmailRequired: entry.artworkEmailRequired === true,
    artworkEmailFileName:
      typeof entry.artworkEmailFileName === "string"
        ? entry.artworkEmailFileName
        : null,
  };
}

/**
 * Parses and validates lines read back from localStorage so a corrupt or
 * hand-edited payload can never crash the cart page.
 */
export function parseStoredCart(raw: unknown): CartLine[] {
  if (!(isRecord(raw) && Array.isArray(raw.lines))) return [];
  const result: CartLine[] = [];
  for (const entry of raw.lines) {
    const line = toCartLine(entry);
    if (line) result.push(line);
  }
  return result;
}

/** Generates a unique line id (browser + jsdom safe). */
export function newLineId(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  return `line-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

import type { Payload } from "payload";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyBulkPriceSetup,
  listProductPriceRows,
  setRowPriceSetup,
} from "./admin-price-actions";

type FakeRow = Record<string, unknown> & { id: number };

function makePayload(seed: { rows?: FakeRow[]; productExists?: boolean } = {}) {
  let rows: FakeRow[] = (seed.rows ?? []).map((row) => ({ ...row }));
  const updates: { id: number; data: Record<string, unknown> }[] = [];
  const payload = {
    findByID: vi.fn(
      async ({
        collection,
        id,
      }: { collection: string; id: number | string }) => {
        if (collection === "products") {
          return seed.productExists === false || Number(id) !== 7
            ? null
            : { id: 7, name: "Business Cards" };
        }
        if (collection === "product-prices") {
          return rows.find((row) => row.id === Number(id)) ?? null;
        }
        return null;
      }
    ),
    find: vi.fn(async () => ({ docs: rows.map((row) => ({ ...row })) })),
    update: vi.fn(
      async ({
        id,
        data,
      }: {
        id: number | string;
        data: Record<string, unknown>;
      }) => {
        const numericId = Number(id);
        const next = {
          ...(rows.find((row) => row.id === numericId) ?? {}),
          ...data,
          id: numericId,
        };
        rows = rows.map((row) => (row.id === numericId ? next : row));
        updates.push({ id: numericId, data });
        return next;
      }
    ),
  } as unknown as Payload;
  return { payload, updates, rows: () => rows };
}

const baseRows = (): FakeRow[] => [
  {
    id: 11,
    key: "10-20-30",
    optionIds: [10, 20, 30],
    basePrice: 20,
    markupOverride: null,
    priceOverride: null,
    displayLabel: "Size: 3.5 x 2, Quantity: 100",
    fetchedAt: "2027-01-02T00:00:00.000Z",
  },
  {
    id: 12,
    key: "10-21-30",
    optionIds: [10, 21, 30],
    basePrice: 30,
    markupOverride: null,
    priceOverride: null,
    displayLabel: "Size: 3.5 x 2, Quantity: 250",
    fetchedAt: "2027-01-02T00:00:00.000Z",
  },
  {
    id: 13,
    key: "10-20-31",
    optionIds: [10, 20, 31],
    basePrice: 25,
    markupOverride: null,
    priceOverride: null,
    displayLabel: "Size: 3.5 x 2, Both sides, Quantity: 100",
    fetchedAt: "2027-01-02T00:00:00.000Z",
  },
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe("admin price actions", () => {
  it("lists a product's stored rows sorted by label, or 404s a missing product", async () => {
    const { payload } = makePayload({ rows: baseRows() });
    const result = await listProductPriceRows({ payload, productId: 7 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.rows.map((row) => row.id)).toEqual([13, 11, 12]);
    }

    const { payload: missing } = makePayload({ productExists: false });
    const notFound = await listProductPriceRows({
      payload: missing,
      productId: 7,
    });
    expect(notFound).toMatchObject({ ok: false, status: 404 });
  });

  it("saves one row's exclusive price setup modes", async () => {
    const { payload, updates } = makePayload({ rows: baseRows() });

    const markup = await setRowPriceSetup({
      payload,
      rowId: 11,
      change: { mode: "markup", markup: 2 },
    });
    expect(markup).toMatchObject({ ok: true });
    expect(updates[0]).toEqual({
      id: 11,
      data: { markupOverride: 2, priceOverride: null },
    });
    if (markup.ok) {
      expect(markup.row).toMatchObject({
        id: 11,
        markupOverride: 2,
        priceOverride: null,
      });
    }

    await setRowPriceSetup({
      payload,
      rowId: 11,
      change: { mode: "manual", price: 45 },
    });
    expect(updates[1]).toEqual({
      id: 11,
      data: { markupOverride: null, priceOverride: 45 },
    });

    await setRowPriceSetup({
      payload,
      rowId: 11,
      change: { mode: "default" },
    });
    expect(updates[2]).toEqual({
      id: 11,
      data: { markupOverride: null, priceOverride: null },
    });
  });

  it("404s when the row does not exist", async () => {
    const { payload } = makePayload({ rows: baseRows() });
    expect(
      await setRowPriceSetup({
        payload,
        rowId: 999,
        change: { mode: "default" },
      })
    ).toMatchObject({ ok: false, status: 404 });
  });

  it("bulk-applies only to rows matching every constrained option group", async () => {
    const { payload, updates } = makePayload({ rows: baseRows() });
    const result = await applyBulkPriceSetup({
      payload,
      productId: 7,
      filter: { sides: [30] },
      change: { mode: "markup", markup: 3 },
    });
    expect(result).toMatchObject({ ok: true, count: 2 });
    expect(updates.map((update) => update.id).sort()).toEqual([11, 12]);
    expect(updates.every((update) => update.data.markupOverride === 3)).toBe(
      true
    );
    expect(updates.every((update) => update.data.priceOverride === null)).toBe(
      true
    );
  });

  it("returns zero matches without updating when the filter selects nothing", async () => {
    const { payload, updates } = makePayload({ rows: baseRows() });
    const result = await applyBulkPriceSetup({
      payload,
      productId: 7,
      filter: { sides: [99] },
      change: { mode: "default" },
    });
    expect(result).toEqual({ ok: true, count: 0, rows: [] });
    expect(updates).toHaveLength(0);
  });

  it("404s bulk apply for a missing product", async () => {
    const { payload } = makePayload({ productExists: false });
    expect(
      await applyBulkPriceSetup({
        payload,
        productId: 7,
        filter: { sides: [30] },
        change: { mode: "default" },
      })
    ).toMatchObject({ ok: false, status: 404 });
  });
});

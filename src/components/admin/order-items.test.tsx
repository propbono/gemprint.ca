import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

type FormFieldLike = { value?: unknown; rows?: { id: string }[] };

const mocks = vi.hoisted(() => {
  const state = {
    fields: {} as Record<string, FormFieldLike>,
    listeners: new Set<() => void>(),
    addFieldRow: vi.fn(
      (args: { path: string; subFieldState?: { id?: { value?: string } } }) => {
        const rows = state.fields[args.path]?.rows ?? [];
        const index = rows.length;
        const id = args.subFieldState?.id?.value ?? `row-${index + 1}`;
        state.fields = {
          ...state.fields,
          [args.path]: {
            ...(state.fields[args.path] ?? {}),
            rows: [...rows, { id }],
          },
          [`${args.path}.${index}.id`]: { value: id },
        };
        for (const listener of state.listeners) listener();
      }
    ),
    removeFieldRow: vi.fn(),
    setModified: vi.fn(),
  };
  const notify = () => {
    for (const listener of state.listeners) listener();
  };
  const dispatch = (action: Record<string, unknown>) => {
    if (action.type === "UPDATE") {
      const path = String(action.path);
      state.fields = {
        ...state.fields,
        [path]: { ...(state.fields[path] ?? {}), value: action.value },
      };
      notify();
    }
  };
  return { state, dispatch };
});

vi.mock("@payloadcms/ui", async () => {
  const React = await import("react");
  return {
    Button: ({
      children,
      onClick,
      disabled,
    }: {
      children?: React.ReactNode;
      onClick?: () => void;
      disabled?: boolean;
    }) => (
      <button type="button" onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
    useConfig: () => ({ config: { routes: { api: "/api" } } }),
    useForm: () => ({
      addFieldRow: mocks.state.addFieldRow,
      removeFieldRow: mocks.state.removeFieldRow,
      setModified: mocks.state.setModified,
    }),
    useAllFormFields: () => {
      const [, force] = React.useReducer((n: number) => n + 1, 0);
      React.useEffect(() => {
        mocks.state.listeners.add(force);
        return () => {
          mocks.state.listeners.delete(force);
        };
      }, [force]);
      return [mocks.state.fields, mocks.dispatch];
    },
  };
});

import type { CatalogueSnapshot } from "@/lib/order-items";
import { OrderItemsField } from "./order-items";

const SNAPSHOT: CatalogueSnapshot = {
  categories: [
    { id: 1, name: "Business Cards", slug: "business-cards", designFee: null },
  ],
  products: [
    {
      id: 10,
      name: "Only Product",
      slug: "only-product",
      categoryId: 1,
      optionGroups: [
        {
          group: "sides",
          label: "Sides",
          values: [{ optionId: 200, value: "1 Side" }],
        },
        {
          group: "qty",
          label: "Quantity",
          values: [{ optionId: 300, value: "100" }],
        },
      ],
      markup: null,
      minQuantity: 100,
      maxQuantity: 100,
      basePrice: 50,
    },
  ],
  prices: {
    "10": [{ optionIds: [200, 300], basePrice: 50, priceOverride: null }],
  },
  defaultMarkup: 1.6,
  printFiles: [{ id: 5, displayName: "old.pdf" }],
};

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function renderField() {
  return render(<OrderItemsField path="items" schemaPath="items" />);
}

beforeEach(() => {
  mocks.state.fields = {};
  mocks.state.listeners.clear();
  mocks.state.addFieldRow.mockClear();
  mocks.state.removeFieldRow.mockClear();
  mocks.state.setModified.mockClear();
});

describe("OrderItemsField singleton preselect + artwork upload", () => {
  it("auto-selects single-option steps for an initial blank row", async () => {
    mocks.state.fields = {
      items: { rows: [{ id: "row-1" }] },
      "items.0.id": { value: "row-1" },
      "items.0.quantity": { value: 1 },
      "items.0.options": { value: { optionIds: [], labels: [] } },
      "items.0.priceSource": { value: "catalog" },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(SNAPSHOT))
    );

    renderField();

    await waitFor(() => {
      expect(mocks.state.fields["items.0.product"]?.value).toBe(10);
    });
    expect(mocks.state.fields["items.0.quantity"]?.value).toBe(100);
    expect(mocks.state.fields["items.0.options"]?.value).toEqual({
      optionIds: [200],
      labels: ["1 Side"],
    });
    expect(mocks.state.fields["items.0.unitPrice"]?.value).toBe(0.8);
    expect(mocks.state.fields["items.0.lineTotal"]?.value).toBe(80);
    expect(mocks.state.fields["items.0.designFee"]?.value).toBe(0);
    expect(mocks.state.fields["items.0.priceSource"]?.value).toBe("catalog");
  });

  it("preselects singletons when a new row is added", async () => {
    mocks.state.fields = { items: { rows: [] } };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(SNAPSHOT))
    );

    renderField();
    const addButton = await screen.findByText("Add item");
    fireEvent.click(addButton);

    await waitFor(() => {
      expect(mocks.state.addFieldRow).toHaveBeenCalledTimes(1);
      expect(mocks.state.fields["items.0.product"]?.value).toBe(10);
    });
    expect(mocks.state.fields["items.0.quantity"]?.value).toBe(100);
    expect(mocks.state.fields["items.0.options"]?.value).toEqual({
      optionIds: [200],
      labels: ["1 Side"],
    });
  });

  it("keeps saved values on existing rows", async () => {
    mocks.state.fields = {
      items: { rows: [{ id: "saved-row" }] },
      "items.0.id": { value: "saved-row" },
      "items.0.product": { value: 10 },
      "items.0.quantity": { value: 250 },
      "items.0.options": {
        value: { optionIds: [200], labels: ["1 Side"] },
      },
      "items.0.priceSource": { value: "catalog" },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(SNAPSHOT))
    );

    renderField();
    await screen.findByLabelText("Artwork file");

    expect(mocks.state.fields["items.0.product"]?.value).toBe(10);
    expect(mocks.state.fields["items.0.quantity"]?.value).toBe(250);
    expect(mocks.state.fields["items.0.options"]?.value).toEqual({
      optionIds: [200],
      labels: ["1 Side"],
    });
  });

  it("uploads a new artwork PDF, attaches it and shows its name/download link", async () => {
    mocks.state.fields = {
      items: { rows: [{ id: "row-1" }] },
      "items.0.id": { value: "row-1" },
      "items.0.product": { value: 10 },
      "items.0.quantity": { value: 100 },
      "items.0.options": {
        value: { optionIds: [200], labels: ["1 Side"] },
      },
      "items.0.priceSource": { value: "catalog" },
    };
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes("order-catalogue")) return jsonResponse(SNAPSHOT);
      if (url.includes("artwork-upload/init")) {
        return jsonResponse({
          ok: true,
          url: "https://storage.example/put",
          key: "print-files/2026/12/abc.pdf",
          token: "tok",
        });
      }
      if (url.includes("artwork-upload/finalize")) {
        return jsonResponse({
          ok: true,
          id: 777,
          displayName: "new-art.pdf",
        });
      }
      if (url.includes("storage.example")) {
        return jsonResponse({ ok: true });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderField();
    const input = await screen.findByLabelText("Upload new artwork (PDF)");
    const file = new File(
      [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])],
      "new-art.pdf",
      { type: "application/pdf" }
    );
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(mocks.state.fields["items.0.printFile"]?.value).toBe(777);
    });
    const uploadCalls = fetchMock.mock.calls.filter((call) =>
      String(call[0]).includes("artwork-upload")
    );
    expect(uploadCalls).toHaveLength(2);
    expect(uploadCalls[0]?.[1]).toMatchObject({
      method: "POST",
      credentials: "same-origin",
    });
    expect(uploadCalls[1]?.[1]).toMatchObject({
      method: "POST",
      credentials: "same-origin",
    });
    const putCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).includes("storage.example")
    );
    expect(putCall?.[1]).toMatchObject({ method: "PUT" });
    expect(screen.getByText("Artwork: new-art.pdf")).toBeInTheDocument();
    const link = screen.getByText("Download artwork").closest("a");
    expect(link?.getAttribute("href")).toBe(
      "/api/storefront/uploads/download/777"
    );
    const select = screen.getByLabelText("Artwork file") as HTMLSelectElement;
    expect(select.value).toBe("777");
    expect(
      screen.getByRole("option", { name: "new-art.pdf" })
    ).toBeInTheDocument();
  });

  it("shows an inline error and keeps the previous artwork when upload fails", async () => {
    mocks.state.fields = {
      items: { rows: [{ id: "row-1" }] },
      "items.0.id": { value: "row-1" },
      "items.0.product": { value: 10 },
      "items.0.quantity": { value: 100 },
      "items.0.options": {
        value: { optionIds: [200], labels: ["1 Side"] },
      },
      "items.0.priceSource": { value: "catalog" },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("order-catalogue")) return jsonResponse(SNAPSHOT);
        return jsonResponse(
          { ok: false, message: "only PDF artwork is accepted" },
          400
        );
      })
    );

    renderField();
    const input = await screen.findByLabelText("Upload new artwork (PDF)");
    const file = new File([new Uint8Array([1, 2, 3])], "bad.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(input, { target: { files: [file] } });

    expect(
      await screen.findByText("only PDF artwork is accepted")
    ).toBeInTheDocument();
    expect(mocks.state.fields["items.0.printFile"]?.value).toBeUndefined();
  });
});

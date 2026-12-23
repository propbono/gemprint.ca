"use client";

import { Button, useAllFormFields, useConfig, useForm } from "@payloadcms/ui";
import {
  type CatalogueSnapshot,
  type ItemCombinationPricing,
  categoryFromSnapshot,
  defaultQuantityForProduct,
  designFeeForCategory,
  isDesignServiceSelected,
  optionIdsFromStoredOptions,
  optionLabelsForIds,
  optionSelectionFromOptionIds,
  orderedOptionGroups,
  priceSnapshotItem,
  productFromSnapshot,
  productsForCategory,
  quantityChoices,
  relationshipId,
  selectedOptionIdsFromSelection,
} from "@/lib/order-items";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";

/**
 * Admin `items` array field for manual orders.
 *
 * Replaces Payload's default array UI with the storefront-style cascade:
 * Category -> Product -> one select per option group -> Quantity (+ "Design it
 * for me" when the category charges a design fee). Everything is driven from
 * ONE preloaded catalogue snapshot (`GET /api/orders/order-catalogue`), so
 * there is no cascading N+1 — the browser filters and prices locally with the
 * same pure helpers the server uses, and the server still re-validates +
 * recomputes every price on save.
 *
 * The component reads/writes Payload's flattened form state directly (child
 * paths `items.N.product`, `items.N.options`, `items.N.printFile`, …) and uses
 * `addFieldRow` / `removeFieldRow` so Payload's array row metadata stays
 * intact. The per-row artwork picker writes `items.N.printFile` (id or null)
 * without touching other item fields, and the existing artwork download link
 * plus the read-only `sinaLite*` values stay visible per row.
 */

type ItemRow = {
  id?: string | number | null;
  product?: unknown;
  quantity?: unknown;
  options?: unknown;
  unitPrice?: number | null;
  lineTotal?: number | null;
  designFee?: number | null;
  priceSource?: string | null;
  printFile?: unknown;
  sinaLiteOrderId?: string | null;
  sinaLiteStatus?: string | null;
};

type FormFieldLike = {
  value?: unknown;
  rows?: { id: string }[];
};

type OrderItemsFieldProps = {
  field?: {
    label?: unknown;
    admin?: { description?: string };
  };
  path?: string;
  readOnly?: boolean;
  schemaPath?: string;
};

const EMPTY_OPTIONS = { optionIds: [] as number[], labels: [] as string[] };

function toSnapshot(data: CatalogueSnapshot): CatalogueSnapshot {
  return {
    categories: data.categories,
    products: data.products,
    prices: data.prices ?? {},
    defaultMarkup: data.defaultMarkup,
    printFiles: data.printFiles ?? [],
  };
}

function formatMoney(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `$${value.toFixed(2)}`;
}

function rowKey(row: ItemRow, index: number): string {
  return row.id != null && row.id !== "" ? String(row.id) : `index-${index}`;
}

function rowIndexesFromFields(
  fields: Record<string, FormFieldLike>,
  prefix: string
): Set<number> {
  const indexes = new Set<number>();
  for (const key of Object.keys(fields)) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    const dot = rest.indexOf(".");
    const segment = dot === -1 ? rest : rest.slice(0, dot);
    const index = Number(segment);
    if (Number.isInteger(index) && index >= 0) indexes.add(index);
  }
  return indexes;
}

function rowFromFields(
  fields: Record<string, FormFieldLike>,
  rowPrefix: string,
  fallbackId: string | null
): ItemRow {
  const row: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(fields)) {
    if (!key.startsWith(rowPrefix)) continue;
    const sub = key.slice(rowPrefix.length);
    if (!sub.includes(".")) row[sub] = field?.value;
  }
  if (row.id == null) row.id = fallbackId;
  return row as ItemRow;
}

/** Reconstruct the array rows from Payload's flattened form state. */
function rowsFromFields(
  fields: Record<string, FormFieldLike>,
  path: string
): ItemRow[] {
  const indexes = rowIndexesFromFields(fields, `${path}.`);
  const rowMeta = fields[path]?.rows ?? [];
  const maxIndex = indexes.size > 0 ? Math.max(...indexes) + 1 : 0;
  const count = Math.max(rowMeta.length, maxIndex);
  const rows: ItemRow[] = [];
  for (let index = 0; index < count; index += 1) {
    rows.push(
      rowFromFields(fields, `${path}.${index}.`, rowMeta[index]?.id ?? null)
    );
  }
  return rows;
}

function selectStyle(disabled: boolean): CSSProperties {
  return {
    width: "100%",
    padding: "8px 10px",
    fontSize: "13px",
    borderRadius: "4px",
    border: "1px solid var(--theme-elevation-250, #cbd5e1)",
    background: disabled
      ? "var(--theme-elevation-100, #f1f5f9)"
      : "var(--theme-elevation-0, #fff)",
    color: "var(--theme-elevation-800, #1e293b)",
  };
}

function labelStyle(): CSSProperties {
  return {
    display: "block",
    marginBottom: "4px",
    fontSize: "12px",
    fontWeight: 600,
    color: "var(--theme-elevation-600, #475569)",
  };
}

function NoPriceBlock({
  onQuote,
  quoting,
  quoteError,
}: {
  onQuote?: () => void;
  quoting?: boolean;
  quoteError?: string | null;
}) {
  if (!onQuote) return null;
  return (
    <div
      style={{
        marginTop: "6px",
        display: "flex",
        alignItems: "center",
        gap: "8px",
        flexWrap: "wrap",
      }}
    >
      <Button
        type="button"
        buttonStyle="secondary"
        size="small"
        disabled={quoting}
        onClick={onQuote}
      >
        {quoting ? "Quoting…" : "Quote price"}
      </Button>
      {quoteError ? (
        <span
          style={{ fontSize: "12px", color: "var(--theme-error-500, #dc2626)" }}
        >
          {quoteError}
        </span>
      ) : null}
    </div>
  );
}

function ManualPriceNote({ row }: { row: ItemRow }) {
  return (
    <div style={{ fontSize: "13px", color: "var(--theme-elevation-600)" }}>
      Manual price: {formatMoney(row.lineTotal)}{" "}
      {typeof row.unitPrice === "number"
        ? `(unit ${formatMoney(row.unitPrice)})`
        : ""}{" "}
      — preserved as-is on save.
    </div>
  );
}

function PriceLine({
  lineTotal,
  unitPrice,
  designFee,
}: {
  lineTotal: number;
  unitPrice: number;
  designFee: number;
}) {
  return (
    <div
      style={{
        fontSize: "13px",
        color: "var(--theme-elevation-800, #1e293b)",
        lineHeight: 1.5,
      }}
    >
      <strong>Line total: {formatMoney(lineTotal)}</strong>
      {" · "}Unit: {formatMoney(unitPrice)}
      {designFee > 0 ? ` · Design service: ${formatMoney(designFee)}` : ""}
    </div>
  );
}

function hasStoredFallback(
  pricing: Extract<ItemCombinationPricing, { ok: false }>,
  row: ItemRow
): row is ItemRow & { unitPrice: number; lineTotal: number } {
  return (
    pricing.reason === "no-price" &&
    typeof row.unitPrice === "number" &&
    Number.isFinite(row.unitPrice) &&
    typeof row.lineTotal === "number" &&
    Number.isFinite(row.lineTotal)
  );
}

function fallbackDesignFee(row: ItemRow): number {
  return typeof row.designFee === "number" && Number.isFinite(row.designFee)
    ? row.designFee
    : 0;
}

function RowPrice({
  row,
  snapshot,
  onQuote,
  quoting,
  quoteError,
}: {
  row: ItemRow;
  snapshot: CatalogueSnapshot | null;
  onQuote?: () => void;
  quoting?: boolean;
  quoteError?: string | null;
}) {
  if (row.priceSource === "manual") {
    return <ManualPriceNote row={row} />;
  }

  if (!snapshot) return null;

  const product = productFromSnapshot(snapshot, relationshipId(row.product));
  if (!product) {
    return (
      <div style={{ fontSize: "13px", color: "var(--theme-elevation-500)" }}>
        Choose a category and product to calculate the price.
      </div>
    );
  }

  const quantity = Number(row.quantity);
  const optionIds = optionIdsFromStoredOptions(row.options);
  const pricing = priceSnapshotItem(
    snapshot,
    product,
    optionIds,
    quantity,
    isDesignServiceSelected(row)
  );

  if (pricing.ok) {
    return (
      <PriceLine
        lineTotal={pricing.lineTotal}
        unitPrice={pricing.unitPrice}
        designFee={pricing.designFee}
      />
    );
  }

  if (hasStoredFallback(pricing, row)) {
    return (
      <PriceLine
        lineTotal={row.lineTotal}
        unitPrice={row.unitPrice}
        designFee={fallbackDesignFee(row)}
      />
    );
  }

  const isNoPrice = pricing.reason === "no-price";
  return (
    <div
      role={isNoPrice ? "alert" : undefined}
      style={{
        fontSize: "13px",
        color: isNoPrice
          ? "var(--theme-error-500, #dc2626)"
          : "var(--theme-elevation-500, #64748b)",
        lineHeight: 1.5,
      }}
    >
      <div>{pricing.error}</div>
      {isNoPrice ? (
        <NoPriceBlock
          onQuote={onQuote}
          quoting={quoting}
          quoteError={quoteError}
        />
      ) : null}
    </div>
  );
}

function RowArtwork({
  row,
  apiRoute,
}: {
  row: ItemRow;
  apiRoute: string;
}) {
  const id = relationshipId(row.printFile);
  if (!id) return null;
  const raw = row.printFile;
  const displayName =
    raw && typeof raw === "object" && "displayName" in raw
      ? String((raw as { displayName?: unknown }).displayName ?? "")
      : "";
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "10px",
        flexWrap: "wrap",
        fontSize: "13px",
      }}
    >
      <span>Artwork: {displayName || `print file #${id}`}</span>
      <a
        href={`${apiRoute}/storefront/uploads/download/${id}`}
        target="_blank"
        rel="noopener noreferrer"
        style={{
          display: "inline-flex",
          alignItems: "center",
          padding: "6px 12px",
          fontSize: "13px",
          fontWeight: 500,
          borderRadius: "4px",
          border: "1px solid var(--theme-elevation-250, #cbd5e1)",
          color: "var(--theme-elevation-800, #1e293b)",
          textDecoration: "none",
        }}
      >
        Download artwork
      </a>
    </div>
  );
}

function RowPrintFilePicker({
  row,
  keyPrefix,
  printFiles,
  disabled,
  onSelect,
}: {
  row: ItemRow;
  keyPrefix: string;
  printFiles: CatalogueSnapshot["printFiles"];
  disabled: boolean;
  onSelect: (value: string) => void;
}) {
  const currentId = relationshipId(row.printFile);
  const hasCurrent =
    currentId != null &&
    printFiles.some((file) => String(file.id) === String(currentId));
  const selectId = `${keyPrefix}-artwork`;
  return (
    <div>
      <label style={labelStyle()} htmlFor={selectId}>
        Artwork file
      </label>
      <select
        id={selectId}
        value={currentId == null ? "" : String(currentId)}
        disabled={disabled}
        style={selectStyle(disabled)}
        onChange={(event) => onSelect(event.target.value)}
      >
        <option value="">No artwork</option>
        {printFiles.map((file) => (
          <option key={file.id} value={file.id}>
            {file.displayName}
          </option>
        ))}
        {currentId != null && !hasCurrent ? (
          <option value={String(currentId)}>
            Print file #{String(currentId)}
          </option>
        ) : null}
      </select>
    </div>
  );
}

function RowSinaLite({ row }: { row: ItemRow }) {
  if (!(row.sinaLiteOrderId || row.sinaLiteStatus)) return null;
  return (
    <div style={{ fontSize: "13px", color: "var(--theme-elevation-600)" }}>
      {row.sinaLiteOrderId ? (
        <div>SinaLite order id: {row.sinaLiteOrderId}</div>
      ) : null}
      {row.sinaLiteStatus ? (
        <div>SinaLite status: {row.sinaLiteStatus}</div>
      ) : null}
    </div>
  );
}

type RowOptionGroupsProps = {
  keyPrefix: string;
  optionGroups: ReturnType<typeof orderedOptionGroups>;
  selection: Record<string, number>;
  disabled: boolean;
  onSelect: (group: string, value: string) => void;
};

function RowOptionGroups({
  keyPrefix,
  optionGroups,
  selection,
  disabled,
  onSelect,
}: RowOptionGroupsProps) {
  if (optionGroups.length === 0) return null;
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
        gap: "10px",
      }}
    >
      {optionGroups.map((group) => (
        <div key={group.group}>
          <label
            style={labelStyle()}
            htmlFor={`${keyPrefix}-group-${group.group}`}
          >
            {group.label?.trim() || group.group}
          </label>
          <select
            id={`${keyPrefix}-group-${group.group}`}
            value={
              selection[group.group] != null
                ? String(selection[group.group])
                : ""
            }
            disabled={disabled}
            style={selectStyle(disabled)}
            onChange={(event) => onSelect(group.group, event.target.value)}
          >
            <option value="">Select…</option>
            {(group.values ?? []).map((option) => (
              <option key={option.optionId} value={option.optionId}>
                {option.value}
              </option>
            ))}
          </select>
        </div>
      ))}
    </div>
  );
}

type RowQuantityAndDesignProps = {
  keyPrefix: string;
  quantitySteps: number[];
  quantityValue: number;
  controlsDisabled: boolean;
  designFee: number;
  designSelected: boolean;
  onQuantity: (value: string) => void;
  onDesign: (checked: boolean) => void;
};

function RowQuantityAndDesign({
  keyPrefix,
  quantitySteps,
  quantityValue,
  controlsDisabled,
  designFee,
  designSelected,
  onQuantity,
  onDesign,
}: RowQuantityAndDesignProps) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
        gap: "10px",
        alignItems: "end",
      }}
    >
      <div>
        <label style={labelStyle()} htmlFor={`${keyPrefix}-quantity`}>
          Quantity
        </label>
        <select
          id={`${keyPrefix}-quantity`}
          value={String(quantityValue || "")}
          disabled={controlsDisabled}
          style={selectStyle(controlsDisabled)}
          onChange={(event) => onQuantity(event.target.value)}
        >
          <option value="">Select…</option>
          {quantitySteps.map((step) => (
            <option key={step} value={step}>
              {step}
            </option>
          ))}
        </select>
      </div>

      {designFee > 0 ? (
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            fontSize: "13px",
            paddingBottom: "8px",
          }}
        >
          <input
            type="checkbox"
            checked={designSelected}
            disabled={controlsDisabled}
            onChange={(event) => onDesign(event.target.checked)}
          />
          Design it for me (+{formatMoney(designFee)})
        </label>
      ) : null}
    </div>
  );
}

type RowCategoryProductProps = {
  keyPrefix: string;
  readOnly: boolean;
  isManual: boolean;
  storedCategory: number | "";
  productId: number | string | null;
  productInSnapshot: boolean;
  categories: CatalogueSnapshot["categories"];
  categoryProducts: ReturnType<typeof productsForCategory>;
  onCategory: (value: string) => void;
  onProduct: (value: string) => void;
};

function RowCategoryProduct({
  keyPrefix,
  readOnly,
  isManual,
  storedCategory,
  productId,
  productInSnapshot,
  categories,
  categoryProducts,
  onCategory,
  onProduct,
}: RowCategoryProductProps) {
  const categoryDisabled = readOnly || isManual;
  const productDisabled = readOnly || storedCategory === "" || isManual;
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
        gap: "10px",
      }}
    >
      <div>
        <label style={labelStyle()} htmlFor={`${keyPrefix}-category`}>
          Category
        </label>
        <select
          id={`${keyPrefix}-category`}
          value={storedCategory === "" ? "" : String(storedCategory)}
          disabled={categoryDisabled}
          style={selectStyle(categoryDisabled)}
          onChange={(event) => onCategory(event.target.value)}
        >
          <option value="">Select category…</option>
          {categories.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name || entry.slug}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label style={labelStyle()} htmlFor={`${keyPrefix}-product`}>
          Product
        </label>
        <select
          id={`${keyPrefix}-product`}
          value={productId == null ? "" : String(productId)}
          disabled={productDisabled}
          style={selectStyle(productDisabled)}
          onChange={(event) => onProduct(event.target.value)}
        >
          <option value="">Select product…</option>
          {categoryProducts.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name || entry.slug}
            </option>
          ))}
          {productId != null && !productInSnapshot ? (
            <option value={String(productId)}>
              Product #{String(productId)} (not in active catalogue)
            </option>
          ) : null}
        </select>
      </div>
    </div>
  );
}

type ItemRowEditorProps = {
  row: ItemRow;
  index: number;
  snapshot: CatalogueSnapshot;
  apiRoute: string;
  readOnly: boolean;
  canRemove: boolean;
  categoryChoice: number | "" | undefined;
  onCategoryChange: (index: number, key: string, value: string) => void;
  onProductChange: (index: number, key: string, value: string) => void;
  onOptionChange: (
    index: number,
    row: ItemRow,
    productId: number,
    group: string,
    value: string
  ) => void;
  onQuantityChange: (
    index: number,
    row: ItemRow,
    productId: number,
    value: string
  ) => void;
  onDesignChange: (
    index: number,
    row: ItemRow,
    productId: number,
    checked: boolean
  ) => void;
  onPrintFileChange: (index: number, value: string) => void;
  onRemove: (index: number) => void;
  onQuote: (index: number, row: ItemRow) => void;
  quotingIndex: number | null;
  quoteError: string | null;
};

function ItemRowEditor({
  row,
  index,
  snapshot,
  apiRoute,
  readOnly,
  canRemove,
  categoryChoice,
  onCategoryChange,
  onProductChange,
  onOptionChange,
  onQuantityChange,
  onDesignChange,
  onPrintFileChange,
  onRemove,
  onQuote,
  quotingIndex,
  quoteError,
}: ItemRowEditorProps) {
  const key = rowKey(row, index);
  const productId = relationshipId(row.product);
  const product = productFromSnapshot(snapshot, productId);
  const storedCategory =
    categoryChoice !== undefined ? categoryChoice : (product?.categoryId ?? "");
  const categoryProducts = productsForCategory(snapshot, storedCategory);
  const optionGroups = product ? orderedOptionGroups(product.optionGroups) : [];
  const quantitySteps = product ? quantityChoices(product) : [];
  const optionIds = optionIdsFromStoredOptions(row.options);
  const selection = product
    ? optionSelectionFromOptionIds(product, optionIds)
    : {};
  const designFee = product
    ? designFeeForCategory(categoryFromSnapshot(snapshot, product.categoryId))
    : 0;
  const isManual = row.priceSource === "manual";
  const controlsDisabled = readOnly || !product || isManual;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "10px",
        padding: "14px",
        borderRadius: "8px",
        border: "1px solid var(--theme-elevation-150, #e2e8f0)",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "10px",
        }}
      >
        <strong style={{ fontSize: "13px" }}>Item {index + 1}</strong>
        <Button
          type="button"
          buttonStyle="secondary"
          size="small"
          disabled={readOnly || !canRemove}
          onClick={() => onRemove(index)}
        >
          Remove
        </Button>
      </div>

      {isManual ? (
        <div style={{ fontSize: "13px", color: "var(--theme-elevation-600)" }}>
          This line has a manual price override. Its stored values are preserved
          on save.
        </div>
      ) : null}

      <RowCategoryProduct
        keyPrefix={key}
        readOnly={readOnly}
        isManual={isManual}
        storedCategory={storedCategory}
        productId={productId}
        productInSnapshot={product != null}
        categories={snapshot.categories}
        categoryProducts={categoryProducts}
        onCategory={(value) => onCategoryChange(index, key, value)}
        onProduct={(value) => onProductChange(index, key, value)}
      />

      <RowOptionGroups
        keyPrefix={key}
        optionGroups={optionGroups}
        selection={selection}
        disabled={controlsDisabled}
        onSelect={(group, value) =>
          onOptionChange(index, row, Number(productId ?? 0), group, value)
        }
      />

      <RowQuantityAndDesign
        keyPrefix={key}
        quantitySteps={quantitySteps}
        quantityValue={Number(row.quantity) || 0}
        controlsDisabled={controlsDisabled}
        designFee={designFee}
        designSelected={isDesignServiceSelected(row)}
        onQuantity={(value) =>
          onQuantityChange(index, row, Number(productId ?? 0), value)
        }
        onDesign={(checked) =>
          onDesignChange(index, row, Number(productId ?? 0), checked)
        }
      />

      <RowPrice
        row={row}
        snapshot={snapshot}
        onQuote={() => onQuote(index, row)}
        quoting={quotingIndex === index}
        quoteError={quotingIndex === index ? quoteError : null}
      />
      <RowPrintFilePicker
        row={row}
        keyPrefix={key}
        printFiles={snapshot.printFiles}
        disabled={readOnly}
        onSelect={(value) => onPrintFileChange(index, value)}
      />
      <RowArtwork row={row} apiRoute={apiRoute} />
      <RowSinaLite row={row} />
    </div>
  );
}

export function OrderItemsField(props: OrderItemsFieldProps) {
  const path = props.path ?? "items";
  const schemaPath = props.schemaPath ?? "items";
  const readOnly = props.readOnly === true;
  const { config } = useConfig();
  const apiRoute = config.routes.api ?? "/api";
  const { addFieldRow, removeFieldRow, setModified } = useForm();
  const [allFields, dispatchFields] = useAllFormFields() as unknown as [
    Record<string, FormFieldLike>,
    (action: Record<string, unknown>) => void,
  ];

  const rows = useMemo(
    () => rowsFromFields(allFields ?? {}, path),
    [allFields, path]
  );

  const [categoryChoice, setCategoryChoice] = useState<
    Record<string, number | "">
  >({});
  const [snapshot, setSnapshot] = useState<CatalogueSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [quotingIndex, setQuotingIndex] = useState<number | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`${apiRoute}/orders/order-catalogue`, {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        throw new Error(
          response.status === 401
            ? "Your session expired — sign in again to load the catalogue."
            : `Could not load the catalogue (${response.status}).`
        );
      }
      const data = (await response.json()) as CatalogueSnapshot;
      const validShape =
        data && Array.isArray(data.categories) && Array.isArray(data.products);
      if (!validShape) {
        throw new Error(
          "The catalogue response was not in the expected shape."
        );
      }
      setSnapshot(toSnapshot(data));
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not load the catalogue."
      );
    } finally {
      setLoading(false);
    }
  }, [apiRoute]);

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  const patchRow = useCallback(
    (index: number, patch: Record<string, unknown>) => {
      for (const [name, value] of Object.entries(patch)) {
        dispatchFields({
          type: "UPDATE",
          path: `${path}.${index}.${name}`,
          value,
        });
      }
      setModified(true);
    },
    [dispatchFields, path, setModified]
  );

  const selectionPatch = useCallback(
    (
      product: ReturnType<typeof productFromSnapshot>,
      optionIds: number[],
      quantity: number,
      designService: boolean
    ): Record<string, unknown> => {
      const category =
        snapshot && product
          ? categoryFromSnapshot(snapshot, product.categoryId)
          : null;
      const designFee = designService ? designFeeForCategory(category) : 0;

      if (!(snapshot && product)) {
        return {
          options: EMPTY_OPTIONS,
          unitPrice: null,
          lineTotal: null,
          designFee,
          priceSource: "catalog",
        };
      }

      const pricing = priceSnapshotItem(
        snapshot,
        product,
        optionIds,
        quantity,
        designService
      );
      if (pricing.ok) {
        return {
          options: {
            optionIds: pricing.selectedOptionIds,
            labels: pricing.labels,
          },
          unitPrice: pricing.unitPrice,
          lineTotal: pricing.lineTotal,
          designFee: pricing.designFee,
          priceSource: "catalog",
        };
      }
      return {
        options: {
          optionIds,
          labels: optionLabelsForIds(product, optionIds),
        },
        unitPrice: null,
        lineTotal: null,
        designFee,
        priceSource: "catalog",
      };
    },
    [snapshot]
  );

  const addRow = useCallback(() => {
    if (readOnly) return;
    const index = rows.length;
    addFieldRow({ path, schemaPath });
    const patch: Record<string, unknown> = {
      product: null,
      quantity: 1,
      options: EMPTY_OPTIONS,
      unitPrice: null,
      lineTotal: null,
      designFee: 0,
      priceSource: "catalog",
    };
    for (const [name, value] of Object.entries(patch)) {
      dispatchFields({
        type: "UPDATE",
        path: `${path}.${index}.${name}`,
        value,
      });
    }
    setModified(true);
  }, [
    addFieldRow,
    dispatchFields,
    path,
    readOnly,
    rows.length,
    schemaPath,
    setModified,
  ]);

  const removeRow = useCallback(
    (index: number) => {
      if (readOnly) return;
      const row = rows[index];
      const key = row ? rowKey(row, index) : `index-${index}`;
      removeFieldRow({ path, rowIndex: index });
      setCategoryChoice((current) => {
        if (!(key in current)) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    },
    [path, readOnly, removeFieldRow, rows]
  );

  const onCategoryChange = useCallback(
    (index: number, key: string, rawValue: string) => {
      if (rows[index]?.priceSource === "manual") return;
      const categoryId = rawValue === "" ? "" : Number(rawValue);
      setCategoryChoice((current) => ({ ...current, [key]: categoryId }));
      patchRow(index, {
        product: null,
        quantity: 1,
        options: EMPTY_OPTIONS,
        unitPrice: null,
        lineTotal: null,
        designFee: 0,
        priceSource: "catalog",
      });
    },
    [patchRow, rows]
  );

  const onProductChange = useCallback(
    (index: number, key: string, rawValue: string) => {
      if (rows[index]?.priceSource === "manual") return;
      if (!snapshot) return;
      const product = productFromSnapshot(snapshot, rawValue);
      setCategoryChoice((current) => ({
        ...current,
        [key]: product?.categoryId ?? "",
      }));
      const quantity = product ? (defaultQuantityForProduct(product) ?? 1) : 1;
      patchRow(index, {
        product: product?.id ?? null,
        quantity,
        ...selectionPatch(product, [], quantity, false),
      });
    },
    [patchRow, rows, selectionPatch, snapshot]
  );

  const onOptionChange = useCallback(
    (
      index: number,
      row: ItemRow,
      productId: number,
      group: string,
      rawValue: string
    ) => {
      if (!snapshot) return;
      const product = productFromSnapshot(snapshot, productId);
      if (!product) return;
      const selection = optionSelectionFromOptionIds(
        product,
        optionIdsFromStoredOptions(row.options)
      );
      if (rawValue === "") {
        delete selection[group];
      } else {
        selection[group] = Number(rawValue);
      }
      const optionIds = selectedOptionIdsFromSelection(product, selection);
      const quantity = Number(row.quantity) || 1;
      patchRow(index, {
        ...selectionPatch(
          product,
          optionIds,
          quantity,
          isDesignServiceSelected(row)
        ),
      });
    },
    [patchRow, selectionPatch, snapshot]
  );

  const onQuantityChange = useCallback(
    (index: number, row: ItemRow, productId: number, rawValue: string) => {
      if (!snapshot) return;
      const product = productFromSnapshot(snapshot, productId);
      const quantity = Number(rawValue);
      patchRow(index, {
        quantity,
        ...selectionPatch(
          product,
          optionIdsFromStoredOptions(row.options),
          quantity,
          isDesignServiceSelected(row)
        ),
      });
    },
    [patchRow, selectionPatch, snapshot]
  );

  const onDesignChange = useCallback(
    (index: number, row: ItemRow, productId: number, checked: boolean) => {
      if (!snapshot) return;
      const product = productFromSnapshot(snapshot, productId);
      patchRow(index, {
        ...selectionPatch(
          product,
          optionIdsFromStoredOptions(row.options),
          Number(row.quantity) || 1,
          checked
        ),
      });
    },
    [patchRow, selectionPatch, snapshot]
  );

  const onPrintFileChange = useCallback(
    (index: number, rawValue: string) => {
      patchRow(index, {
        printFile: rawValue === "" ? null : Number(rawValue),
      });
    },
    [patchRow]
  );

  const quoteItem = useCallback(
    async (index: number, row: ItemRow) => {
      const productId = relationshipId(row.product);
      if (productId == null) return;
      const optionIds = optionIdsFromStoredOptions(row.options);
      const quantity = Number(row.quantity);
      setQuotingIndex(index);
      setQuoteError(null);
      try {
        const response = await fetch(`${apiRoute}/orders/quote-item`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            productId: Number(productId),
            optionIds,
            quantity,
          }),
        });
        const data = (await response.json().catch(() => null)) as {
          ok?: boolean;
          message?: string;
          unitPrice?: number;
          lineTotal?: number;
        } | null;
        if (!(response.ok && data?.ok)) {
          throw new Error(
            data?.message ?? `Could not quote (${response.status})`
          );
        }
        patchRow(index, {
          unitPrice: data.unitPrice ?? null,
          lineTotal: data.lineTotal ?? null,
        });
      } catch (caught) {
        setQuoteError(
          caught instanceof Error
            ? caught.message
            : "Could not quote this combination."
        );
      } finally {
        setQuotingIndex(null);
      }
    },
    [apiRoute, patchRow]
  );

  if (loading && !snapshot) {
    return (
      <div
        style={{
          padding: "16px",
          borderRadius: "8px",
          border: "1px solid var(--theme-elevation-150, #e2e8f0)",
          fontSize: "13px",
        }}
      >
        Loading catalogue…
      </div>
    );
  }

  if (error && !snapshot) {
    return (
      <div
        role="alert"
        style={{
          padding: "16px",
          borderRadius: "8px",
          border: "1px solid var(--theme-error-500, #dc2626)",
          fontSize: "13px",
          display: "flex",
          flexDirection: "column",
          gap: "10px",
        }}
      >
        <span>Could not load the product catalogue: {error}</span>
        <div>
          <Button
            type="button"
            size="small"
            onClick={() => {
              loadSnapshot();
            }}
          >
            Retry
          </Button>
        </div>
      </div>
    );
  }

  if (!snapshot) return null;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "14px",
        marginBottom: "16px",
      }}
    >
      {props.field?.admin?.description ? (
        <div style={{ fontSize: "12px", color: "var(--theme-elevation-500)" }}>
          {props.field.admin.description}
        </div>
      ) : null}

      {rows.length === 0 ? (
        <div
          style={{
            padding: "12px",
            borderRadius: "6px",
            border: "1px dashed var(--theme-elevation-200, #e2e8f0)",
            fontSize: "13px",
            color: "var(--theme-elevation-500)",
          }}
        >
          No items yet. Add the first product from the catalogue.
        </div>
      ) : null}

      {rows.map((row, index) => (
        <ItemRowEditor
          key={rowKey(row, index)}
          row={row}
          index={index}
          snapshot={snapshot}
          apiRoute={apiRoute}
          readOnly={readOnly}
          canRemove={rows.length > 1}
          categoryChoice={categoryChoice[rowKey(row, index)]}
          onCategoryChange={onCategoryChange}
          onProductChange={onProductChange}
          onOptionChange={onOptionChange}
          onQuantityChange={onQuantityChange}
          onDesignChange={onDesignChange}
          onPrintFileChange={onPrintFileChange}
          onRemove={removeRow}
          onQuote={quoteItem}
          quotingIndex={quotingIndex}
          quoteError={quoteError}
        />
      ))}

      <div>
        <Button
          type="button"
          buttonStyle="secondary"
          size="small"
          disabled={readOnly}
          onClick={addRow}
        >
          Add item
        </Button>
      </div>
    </div>
  );
}

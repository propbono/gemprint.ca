"use client";

import { useMemo, useState } from "react";
import {
  type OptionSelection,
  orderedOptionGroups,
  quantityChoices,
} from "@/lib/order-items";
import {
  type AdminPriceRowInput,
  type AdminPriceViewRow,
  type AdminViewProduct,
  type PriceSetupChange,
  describePriceRows,
  formatCadPrice,
  formatMarkupMultiplier,
  parseOptionValueFilter,
  parsePriceSetupChange,
  previewPriceSetup,
  quoteRequestForSelection,
  upsertAdminPriceRows,
} from "@/lib/prices/admin-price-view";
import { resolveMarkup } from "@/lib/storefront";

/**
 * Client panel for the per-product admin **Prices** view.
 *
 * Shows each stored price combination as a readable row (option labels, Sina
 * base price, applied markup, our price, recalculated effective markup) and
 * lets the operator set each row to the product's general markup, a per-row
 * markup or a manual price (or reset back to general markup), bulk-apply a
 * price setup by option-value filter with a preview, and check/quote any
 * combination through the operator quote endpoint (which saves the row).
 */

export type ProductPricesPanelProps = {
  product: AdminViewProduct;
  initialRows: AdminPriceRowInput[];
  defaultMarkup: number;
  apiRoute?: string;
};

type ErrorWithMessage = { message?: string };

function errorMessage(caught: unknown, fallback: string): string {
  if (caught && typeof caught === "object" && "message" in caught) {
    const message = (caught as ErrorWithMessage).message;
    if (typeof message === "string" && message.trim() !== "") return message;
  }
  return fallback;
}

async function postJson<T>(
  url: string,
  body: unknown
): Promise<T & { ok?: boolean; message?: string }> {
  const response = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => null)) as
    | (T & { ok?: boolean; message?: string; error?: string })
    | null;
  if (!response.ok || data?.ok === false) {
    const message = data?.message ?? data?.error;
    throw new Error(
      typeof message === "string" && message.trim() !== ""
        ? message
        : `Request failed (${response.status})`
    );
  }
  if (!data) throw new Error(`Request failed (${response.status})`);
  return data;
}

function changePayload(change: PriceSetupChange): Record<string, unknown> {
  if (change.mode === "markup") {
    return { mode: "markup", markup: change.markup };
  }
  if (change.mode === "manual") {
    return { mode: "manual", price: change.price };
  }
  return { mode: "default" };
}

function markupColumnLabel(row: AdminPriceViewRow): string {
  switch (row.source) {
    case "manual":
      return "Manual price";
    case "row-markup":
      return `${formatMarkupMultiplier(row.appliedMarkup)} (per-row)`;
    case "product-markup":
      return `${formatMarkupMultiplier(row.appliedMarkup)} (product)`;
    default:
      return `${formatMarkupMultiplier(row.appliedMarkup)} (default)`;
  }
}

function PriceRowSetup({
  row,
  generalMarkup,
  busy,
  onApply,
}: {
  row: AdminPriceViewRow;
  generalMarkup: number;
  busy: boolean;
  onApply: (change: PriceSetupChange) => Promise<void>;
}) {
  const initialMode: "default" | "markup" | "manual" =
    row.priceOverride != null
      ? "manual"
      : row.markupOverride != null
        ? "markup"
        : "default";
  const [mode, setMode] = useState<"default" | "markup" | "manual">(
    initialMode
  );
  const [markupDraft, setMarkupDraft] = useState(
    row.markupOverride != null ? String(row.markupOverride) : ""
  );
  const [priceDraft, setPriceDraft] = useState(
    row.priceOverride != null ? String(row.priceOverride) : ""
  );
  const [localError, setLocalError] = useState<string | null>(null);

  const apply = async () => {
    setLocalError(null);
    const parsed = parsePriceSetupChange(
      mode === "default"
        ? { mode }
        : mode === "markup"
          ? { mode, markup: markupDraft }
          : { mode, price: priceDraft }
    );
    if (!parsed.ok) {
      setLocalError(parsed.error);
      return;
    }
    await onApply(parsed.change);
  };

  const reset = async () => {
    setLocalError(null);
    await onApply({ mode: "default" });
  };

  const isDefault = row.markupOverride == null && row.priceOverride == null;

  return (
    <div style={styles.rowSetup}>
      <select
        aria-label={`Price setup for ${row.displayLabel}`}
        value={mode}
        onChange={(event) =>
          setMode(event.target.value as "default" | "markup" | "manual")
        }
        style={styles.input}
      >
        <option value="default">
          General markup ({formatMarkupMultiplier(generalMarkup)})
        </option>
        <option value="markup">Per-row markup</option>
        <option value="manual">Manual price</option>
      </select>
      {mode === "markup" ? (
        <input
          aria-label={`Markup for ${row.displayLabel}`}
          type="number"
          min={1}
          step="0.01"
          placeholder="Markup"
          value={markupDraft}
          onChange={(event) => setMarkupDraft(event.target.value)}
          style={styles.input}
        />
      ) : null}
      {mode === "manual" ? (
        <input
          aria-label={`Manual price for ${row.displayLabel}`}
          type="number"
          min={0}
          step="0.01"
          placeholder="Retail price"
          value={priceDraft}
          onChange={(event) => setPriceDraft(event.target.value)}
          style={styles.input}
        />
      ) : null}
      <div style={styles.rowButtons}>
        <button
          type="button"
          onClick={apply}
          disabled={busy}
          style={styles.button}
        >
          {busy ? "Saving…" : "Apply"}
        </button>
        <button
          type="button"
          aria-label={`Reset price setup for ${row.displayLabel}`}
          onClick={reset}
          disabled={busy || isDefault}
          style={styles.buttonSecondary}
        >
          Reset
        </button>
      </div>
      {localError ? (
        <div role="alert" style={styles.errorInline}>
          {localError}
        </div>
      ) : null}
    </div>
  );
}

export function ProductPricesPanel({
  product,
  initialRows,
  defaultMarkup,
  apiRoute = "/api",
}: ProductPricesPanelProps) {
  const [rows, setRows] = useState<AdminPriceRowInput[]>(() =>
    upsertAdminPriceRows([], initialRows)
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rowBusyId, setRowBusyId] = useState<number | string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkSelection, setBulkSelection] = useState<Record<string, number[]>>(
    {}
  );
  const [bulkMode, setBulkMode] = useState<"default" | "markup" | "manual">(
    "markup"
  );
  const [bulkMarkup, setBulkMarkup] = useState("");
  const [bulkPrice, setBulkPrice] = useState("");

  const nonQtyGroups = useMemo(
    () => orderedOptionGroups(product.optionGroups),
    [product.optionGroups]
  );
  const quantitySteps = useMemo(() => quantityChoices(product), [product]);
  const [quoteSelection, setQuoteSelection] = useState<OptionSelection>(() => {
    const selection: OptionSelection = {};
    for (const group of orderedOptionGroups(product.optionGroups)) {
      const values = group.values ?? [];
      if (values.length === 1) selection[group.group] = values[0].optionId;
    }
    return selection;
  });
  const [quoteQuantity, setQuoteQuantity] = useState<number | "">(
    () => quantityChoices(product)[0] ?? ""
  );
  const [quoteBusy, setQuoteBusy] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  const generalMarkup = resolveMarkup(product.markup, defaultMarkup);
  const viewRows = useMemo(
    () =>
      describePriceRows(rows, {
        productMarkup: product.markup,
        defaultMarkup,
      }),
    [rows, product.markup, defaultMarkup]
  );

  const bulkFilter = useMemo(() => {
    const filter: Record<string, number[]> = {};
    for (const [group, ids] of Object.entries(bulkSelection)) {
      if (ids.length > 0) filter[group] = ids;
    }
    return filter;
  }, [bulkSelection]);
  const parsedBulkFilter = useMemo(
    () => parseOptionValueFilter(bulkFilter),
    [bulkFilter]
  );
  const bulkChangeInput =
    bulkMode === "default"
      ? { mode: "default" }
      : bulkMode === "markup"
        ? { mode: "markup", markup: bulkMarkup }
        : { mode: "manual", price: bulkPrice };
  const parsedBulkChange = parsePriceSetupChange(bulkChangeInput);
  const bulkPreview = useMemo(() => {
    if (!parsedBulkFilter.ok || !parsedBulkChange.ok) return null;
    return previewPriceSetup({
      rows,
      filter: parsedBulkFilter.filter,
      change: parsedBulkChange.change,
      productMarkup: product.markup,
      defaultMarkup,
    });
  }, [rows, parsedBulkFilter, parsedBulkChange, product.markup, defaultMarkup]);

  const applyRowChange = async (
    rowId: number | string,
    change: PriceSetupChange
  ) => {
    setRowBusyId(rowId);
    setError(null);
    setNotice(null);
    try {
      const result = await postJson<{
        ok: true;
        row: AdminPriceRowInput;
      }>(`${apiRoute}/product-prices/price-setup`, {
        rowId,
        ...changePayload(change),
      });
      if (result.row) {
        setRows((previous) => upsertAdminPriceRows(previous, [result.row]));
      }
      setNotice("Price setup saved.");
    } catch (caught) {
      setError(errorMessage(caught, "Could not save the price setup"));
    } finally {
      setRowBusyId(null);
    }
  };

  const toggleBulkValue = (group: string, optionId: number) => {
    setBulkSelection((previous) => {
      const current = previous[group] ?? [];
      const next = current.includes(optionId)
        ? current.filter((id) => id !== optionId)
        : [...current, optionId];
      return { ...previous, [group]: next };
    });
  };

  const applyBulk = async () => {
    if (
      !parsedBulkFilter.ok ||
      !parsedBulkChange.ok ||
      !bulkPreview ||
      bulkPreview.matchedCount === 0
    ) {
      return;
    }
    setBulkBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await postJson<{
        ok: true;
        count: number;
        rows: AdminPriceRowInput[];
      }>(`${apiRoute}/product-prices/apply-price-setup`, {
        productId: product.id,
        filter: parsedBulkFilter.filter,
        ...changePayload(parsedBulkChange.change),
      });
      if (Array.isArray(result.rows)) {
        setRows((previous) => upsertAdminPriceRows(previous, result.rows));
      }
      setNotice(
        `Applied price setup to ${result.count} row${result.count === 1 ? "" : "s"}.`
      );
    } catch (caught) {
      setError(errorMessage(caught, "Could not bulk-apply the price setup"));
    } finally {
      setBulkBusy(false);
    }
  };

  const checkPrice = async () => {
    setQuoteError(null);
    setNotice(null);
    const request = quoteRequestForSelection(
      product,
      quoteSelection,
      quoteQuantity === "" ? null : Number(quoteQuantity)
    );
    if (!request.ok) {
      setQuoteError(request.error);
      return;
    }
    setQuoteBusy(true);
    try {
      const quoted = await postJson<{
        ok: true;
        lineTotal?: number;
        unitPrice?: number;
      }>(`${apiRoute}/orders/quote-item`, {
        productId: request.productId,
        optionIds: request.optionIds,
        quantity: request.quantity,
      });
      setNotice(
        `Quoted retail price ${formatCadPrice(quoted.lineTotal ?? null)} (unit ${formatCadPrice(quoted.unitPrice ?? null)}). Combination saved to the list.`
      );
      try {
        const list = await postJson<{
          ok: true;
          rows: AdminPriceRowInput[];
        }>(`${apiRoute}/product-prices/product-rows`, {
          productId: product.id,
        });
        if (Array.isArray(list.rows)) setRows(list.rows);
      } catch {
        // The row was saved by the quote endpoint; the list refresh can be
        // retried by reloading the view.
      }
    } catch (caught) {
      setQuoteError(errorMessage(caught, "Could not quote this combination"));
    } finally {
      setQuoteBusy(false);
    }
  };

  return (
    <div style={styles.page}>
      <header style={styles.header}>
        <div>
          <h1 style={styles.title}>Prices</h1>
          <p style={styles.subtitle}>
            {product.name || "Product"} · {viewRows.length} stored combination
            {viewRows.length === 1 ? "" : "s"}
          </p>
        </div>
        <div style={styles.summary}>
          <div>
            General markup:{" "}
            <strong>{formatMarkupMultiplier(generalMarkup)}</strong> (
            {product.markup != null ? "product markup" : "pricing default"})
          </div>
          <div>
            Pricing global default: {formatMarkupMultiplier(defaultMarkup)}
          </div>
        </div>
      </header>

      {notice ? <output style={styles.notice}>{notice}</output> : null}
      {error ? (
        <p role="alert" style={styles.error}>
          {error}
        </p>
      ) : null}

      <section style={styles.section}>
        <h2 style={styles.sectionTitle}>Stored price combinations</h2>
        {viewRows.length === 0 ? (
          <p style={styles.help}>
            No stored price combinations yet. Use “Check price” below to quote
            and save a combination.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={styles.table}>
              <caption style={styles.caption}>
                Stored price combinations for {product.name || "this product"}
              </caption>
              <thead>
                <tr>
                  <th style={styles.th}>Options</th>
                  <th style={styles.th}>Sina base price</th>
                  <th style={styles.th}>Markup</th>
                  <th style={styles.th}>Our price</th>
                  <th style={styles.th}>Effective markup</th>
                  <th style={styles.th}>Price setup</th>
                </tr>
              </thead>
              <tbody>
                {viewRows.map((row) => (
                  <tr key={row.id} data-testid={`price-row-${row.id}`}>
                    <td style={styles.td}>
                      <div style={styles.rowLabel}>{row.displayLabel}</div>
                      {row.key && row.key !== row.displayLabel ? (
                        <div style={styles.rowKey}>{row.key}</div>
                      ) : null}
                    </td>
                    <td style={styles.td}>{formatCadPrice(row.basePrice)}</td>
                    <td style={styles.td}>{markupColumnLabel(row)}</td>
                    <td style={styles.td}>{formatCadPrice(row.retailPrice)}</td>
                    <td style={styles.td}>
                      {formatMarkupMultiplier(row.effectiveMarkup)}
                    </td>
                    <td style={styles.td}>
                      <PriceRowSetup
                        key={`${String(row.id)}:${row.markupOverride ?? ""}:${row.priceOverride ?? ""}`}
                        row={row}
                        generalMarkup={generalMarkup}
                        busy={rowBusyId === row.id}
                        onApply={(change) => applyRowChange(row.id, change)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section
        style={styles.section}
        aria-label="Bulk apply by option-value filter"
      >
        <h2 style={styles.sectionTitle}>Bulk apply by option-value filter</h2>
        <p style={styles.help}>
          Pick option values to match stored rows (all selected groups must
          match), choose a price setup, review the preview and apply.
        </p>
        <fieldset style={styles.fieldset}>
          <legend style={styles.legend}>Filter by option values</legend>
          {product.optionGroups.length === 0 ? (
            <p style={styles.help}>This product has no option groups.</p>
          ) : (
            product.optionGroups.map((group) => {
              const groupLabel = group.label ?? group.group;
              const selected = bulkSelection[group.group] ?? [];
              return (
                <div key={group.group} style={styles.filterGroup}>
                  <div style={styles.filterGroupLabel}>{groupLabel}</div>
                  <div style={styles.filterValues}>
                    {group.values.map((option) => (
                      <label key={option.optionId} style={styles.checkboxLabel}>
                        <input
                          type="checkbox"
                          aria-label={`Filter ${groupLabel}: ${option.value}`}
                          checked={selected.includes(option.optionId)}
                          onChange={() =>
                            toggleBulkValue(group.group, option.optionId)
                          }
                        />
                        {option.value}
                      </label>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </fieldset>

        <div style={styles.fieldRow}>
          <label style={styles.field}>
            <span>Price setup</span>
            <select
              aria-label="Bulk price setup"
              value={bulkMode}
              onChange={(event) =>
                setBulkMode(
                  event.target.value as "default" | "markup" | "manual"
                )
              }
              style={styles.input}
            >
              <option value="default">
                General markup ({formatMarkupMultiplier(generalMarkup)})
              </option>
              <option value="markup">Per-row markup</option>
              <option value="manual">Manual price</option>
            </select>
          </label>
          {bulkMode === "markup" ? (
            <label style={styles.field}>
              <span>Markup</span>
              <input
                aria-label="Bulk markup"
                type="number"
                min={1}
                step="0.01"
                value={bulkMarkup}
                onChange={(event) => setBulkMarkup(event.target.value)}
                style={styles.input}
              />
            </label>
          ) : null}
          {bulkMode === "manual" ? (
            <label style={styles.field}>
              <span>Manual price</span>
              <input
                aria-label="Bulk manual price"
                type="number"
                min={0}
                step="0.01"
                value={bulkPrice}
                onChange={(event) => setBulkPrice(event.target.value)}
                style={styles.input}
              />
            </label>
          ) : null}
        </div>

        {!parsedBulkFilter.ok ? (
          <p style={styles.help}>{parsedBulkFilter.error} to preview rows.</p>
        ) : !parsedBulkChange.ok ? (
          <p style={styles.help}>{parsedBulkChange.error}.</p>
        ) : bulkPreview ? (
          <div style={styles.preview} data-testid="bulk-preview">
            <p style={styles.previewTitle}>
              Preview: {bulkPreview.matchedCount} matching row
              {bulkPreview.matchedCount === 1 ? "" : "s"}
            </p>
            {bulkPreview.rows.length > 0 ? (
              <div style={{ overflowX: "auto" }}>
                <table style={styles.table}>
                  <thead>
                    <tr>
                      <th style={styles.th}>Options</th>
                      <th style={styles.th}>Current price</th>
                      <th style={styles.th}>New price</th>
                      <th style={styles.th}>Current effective markup</th>
                      <th style={styles.th}>New effective markup</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bulkPreview.rows.slice(0, 25).map((previewRow) => (
                      <tr key={String(previewRow.rowId)}>
                        <td style={styles.td}>{previewRow.label}</td>
                        <td style={styles.td}>
                          {formatCadPrice(previewRow.beforeRetailPrice)}
                        </td>
                        <td style={styles.td}>
                          {formatCadPrice(previewRow.afterRetailPrice)}
                        </td>
                        <td style={styles.td}>
                          {formatMarkupMultiplier(
                            previewRow.beforeEffectiveMarkup
                          )}
                        </td>
                        <td style={styles.td}>
                          {formatMarkupMultiplier(
                            previewRow.afterEffectiveMarkup
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {bulkPreview.matchedCount > 25 ? (
                  <p style={styles.help}>
                    …and {bulkPreview.matchedCount - 25} more matching row
                    {bulkPreview.matchedCount - 25 === 1 ? "" : "s"}.
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        <button
          type="button"
          onClick={applyBulk}
          disabled={
            bulkBusy ||
            !parsedBulkFilter.ok ||
            !parsedBulkChange.ok ||
            !bulkPreview ||
            bulkPreview.matchedCount === 0
          }
          style={styles.button}
        >
          {bulkBusy
            ? "Applying…"
            : `Apply to ${bulkPreview?.matchedCount ?? 0} row${(bulkPreview?.matchedCount ?? 0) === 1 ? "" : "s"}`}
        </button>
      </section>

      <section
        style={styles.section}
        aria-label="Check price for any combination"
      >
        <h2 style={styles.sectionTitle}>Check price for any combination</h2>
        <p style={styles.help}>
          Quotes through the operator quote endpoint and saves the combination
          so it appears in the list above.
        </p>
        <div style={styles.fieldRow}>
          {nonQtyGroups.map((group) => {
            const groupLabel = group.label ?? group.group;
            return (
              <label key={group.group} style={styles.field}>
                <span>{groupLabel}</span>
                <select
                  aria-label={groupLabel}
                  value={quoteSelection[group.group] ?? ""}
                  onChange={(event) => {
                    const raw = event.target.value;
                    setQuoteSelection((previous) => {
                      const next = { ...previous };
                      if (raw === "") {
                        delete next[group.group];
                      } else {
                        next[group.group] = Number(raw);
                      }
                      return next;
                    });
                  }}
                  style={styles.input}
                >
                  <option value="">Choose…</option>
                  {(group.values ?? []).map((option) => (
                    <option key={option.optionId} value={option.optionId}>
                      {option.value}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          <label style={styles.field}>
            <span>Quantity</span>
            <select
              aria-label="Quantity"
              value={quoteQuantity === "" ? "" : String(quoteQuantity)}
              onChange={(event) =>
                setQuoteQuantity(
                  event.target.value === "" ? "" : Number(event.target.value)
                )
              }
              style={styles.input}
            >
              <option value="">Choose…</option>
              {quantitySteps.map((step) => (
                <option key={step} value={step}>
                  {step}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!product.active ? (
          <p style={styles.help}>
            This product is inactive; the quote endpoint only prices active
            products.
          </p>
        ) : null}
        <button
          type="button"
          onClick={checkPrice}
          disabled={quoteBusy}
          style={styles.button}
        >
          {quoteBusy ? "Checking…" : "Check price"}
        </button>
        {quoteError ? (
          <p role="alert" style={styles.error}>
            {quoteError}
          </p>
        ) : null}
      </section>
    </div>
  );
}

const styles = {
  page: {
    padding: "24px 0",
    display: "flex",
    flexDirection: "column" as const,
    gap: "20px",
  },
  header: {
    display: "flex",
    flexWrap: "wrap" as const,
    justifyContent: "space-between",
    gap: "12px",
  },
  title: {
    margin: 0,
    fontSize: "24px",
  },
  subtitle: {
    margin: "4px 0 0",
    fontSize: "13px",
    color: "var(--theme-elevation-600, #475569)",
  },
  summary: {
    fontSize: "13px",
    lineHeight: 1.6,
    color: "var(--theme-elevation-700, #334155)",
  },
  section: {
    border: "1px solid var(--theme-elevation-150, #e2e8f0)",
    borderRadius: "8px",
    padding: "16px",
    display: "flex",
    flexDirection: "column" as const,
    gap: "12px",
  },
  sectionTitle: {
    margin: 0,
    fontSize: "16px",
  },
  help: {
    margin: 0,
    fontSize: "12px",
    lineHeight: 1.5,
    color: "var(--theme-elevation-600, #475569)",
  },
  notice: {
    display: "block",
    margin: 0,
    padding: "8px 12px",
    borderRadius: "6px",
    background: "var(--theme-success-100, #dcfce7)",
    color: "var(--theme-success-800, #166534)",
    fontSize: "13px",
  },
  error: {
    margin: 0,
    padding: "8px 12px",
    borderRadius: "6px",
    background: "var(--theme-error-100, #fee2e2)",
    color: "var(--theme-error-700, #b91c1c)",
    fontSize: "13px",
  },
  errorInline: {
    color: "var(--theme-error-600, #dc2626)",
    fontSize: "12px",
  },
  table: {
    borderCollapse: "collapse" as const,
    width: "100%",
    fontSize: "13px",
  },
  caption: {
    textAlign: "left" as const,
    fontSize: "12px",
    color: "var(--theme-elevation-600, #475569)",
    paddingBottom: "6px",
  },
  th: {
    textAlign: "left" as const,
    padding: "8px",
    borderBottom: "1px solid var(--theme-elevation-200, #cbd5e1)",
    whiteSpace: "nowrap" as const,
  },
  td: {
    padding: "8px",
    borderBottom: "1px solid var(--theme-elevation-100, #f1f5f9)",
    verticalAlign: "top" as const,
  },
  rowLabel: {
    fontWeight: 600,
  },
  rowKey: {
    fontSize: "11px",
    color: "var(--theme-elevation-500, #64748b)",
  },
  rowSetup: {
    display: "flex",
    flexDirection: "column" as const,
    gap: "6px",
    minWidth: "180px",
  },
  rowButtons: {
    display: "flex",
    gap: "6px",
  },
  fieldset: {
    border: "1px solid var(--theme-elevation-150, #e2e8f0)",
    borderRadius: "6px",
    padding: "10px",
    margin: 0,
  },
  legend: {
    fontSize: "12px",
    fontWeight: 600,
    padding: "0 4px",
  },
  filterGroup: {
    marginBottom: "8px",
  },
  filterGroupLabel: {
    fontSize: "12px",
    fontWeight: 600,
  },
  filterValues: {
    display: "flex",
    flexWrap: "wrap" as const,
    gap: "8px",
  },
  checkboxLabel: {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    fontSize: "12px",
  },
  fieldRow: {
    display: "flex",
    flexWrap: "wrap" as const,
    gap: "12px",
    alignItems: "flex-end",
  },
  field: {
    display: "flex",
    flexDirection: "column" as const,
    gap: "4px",
    fontSize: "12px",
  },
  input: {
    padding: "6px 8px",
    fontSize: "13px",
    borderRadius: "4px",
    border: "1px solid var(--theme-elevation-200, #cbd5e1)",
    background: "var(--theme-input-bg, transparent)",
    color: "inherit",
  },
  button: {
    padding: "6px 12px",
    fontSize: "13px",
    borderRadius: "4px",
    border: "1px solid var(--theme-elevation-300, #94a3b8)",
    background: "var(--theme-elevation-100, #f1f5f9)",
    color: "inherit",
    cursor: "pointer",
    alignSelf: "flex-start" as const,
  },
  buttonSecondary: {
    padding: "6px 10px",
    fontSize: "13px",
    borderRadius: "4px",
    border: "1px solid var(--theme-elevation-200, #cbd5e1)",
    background: "transparent",
    color: "inherit",
    cursor: "pointer",
  },
  preview: {
    display: "flex",
    flexDirection: "column" as const,
    gap: "6px",
  },
  previewTitle: {
    margin: 0,
    fontSize: "13px",
    fontWeight: 600,
  },
};

"use client";

import {
  type AdminPriceGroup,
  type AdminPriceGroupRow,
  type AdminPriceRowInput,
  type AdminViewProduct,
  type PriceSetupChange,
  buildPriceGroups,
  formatCadPrice,
  formatMarkupMultiplier,
  parsePriceSetupChange,
  upsertAdminPriceRows,
} from "@/lib/prices/admin-price-view";
import {
  markupFromPrice,
  priceFromMarkup,
  roundMarkup,
} from "@/lib/prices/markup";
import { resolveMarkup } from "@/lib/storefront";
import { useMemo, useState } from "react";

/**
 * Client panel for the per-product admin **Prices** view.
 *
 * Stored price combinations are grouped by their non-quantity option
 * combination (each group is collapsible and labelled with every option in
 * it) and each group lists one row per quantity tier. Every row shows the
 * Sina base price, applied markup (default / per-row / manual), our price and
 * the recalculated effective markup, with linked **New markup** / **New price**
 * fields that recalculate each other. Rows can be synced from SinaLite
 * (`Sync from SinaLite` refreshes basePrice and recalculates our price;
 * `Sync & populate` quotes and saves a never-quoted tier when its combination
 * is still quotable), applied, or reset back to the product's general markup.
 */

export type ProductPricesPanelProps = {
  product: AdminViewProduct;
  initialRows: AdminPriceRowInput[];
  defaultMarkup: number;
  apiRoute?: string;
};

type ErrorWithMessage = { message?: string };

const DEFAULT_QUOTE_UNAVAILABLE_REASON =
  "This combination cannot be quoted for the current product options.";

type SyncCurrentResult = {
  ok?: boolean;
  basePrice?: number;
  fetchedAt?: string;
  optionLabels?: AdminPriceRowInput["optionLabels"];
  displayLabel?: string | null;
  priceOverride?: number | null;
  markupOverride?: number | null;
  message?: string;
  error?: string;
};

type QuoteItemResult = {
  ok?: boolean;
  lineTotal?: number;
  unitPrice?: number;
  message?: string;
  error?: string;
};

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

type RowDraft = {
  markupDraft: string;
  priceDraft: string;
  lastEdit: "markup" | "price" | null;
};

function initialRowDraft(row: AdminPriceGroupRow): RowDraft {
  const markupDraft =
    row.markupOverride != null ? String(row.markupOverride) : "";
  let priceDraft = "";
  if (row.priceOverride != null) {
    priceDraft = String(row.priceOverride);
  } else if (row.markupOverride != null && row.basePrice != null) {
    const computed = priceFromMarkup(row.basePrice, row.markupOverride);
    if (computed != null) priceDraft = String(computed);
  }
  const lastEdit =
    row.priceOverride != null
      ? "price"
      : row.markupOverride != null
        ? "markup"
        : null;
  return { markupDraft, priceDraft, lastEdit };
}

function rebaseRowDraft(draft: RowDraft, basePrice: number): RowDraft {
  if (draft.lastEdit === "markup") {
    const markup = Number(draft.markupDraft);
    if (
      draft.markupDraft.trim() === "" ||
      !Number.isFinite(markup) ||
      markup < 1
    ) {
      return draft;
    }
    const price = priceFromMarkup(basePrice, markup);
    return price == null ? draft : { ...draft, priceDraft: String(price) };
  }
  if (draft.lastEdit === "price") {
    const price = Number(draft.priceDraft);
    if (
      draft.priceDraft.trim() === "" ||
      !Number.isFinite(price) ||
      price < 0
    ) {
      return draft;
    }
    const markup = markupFromPrice(basePrice, price);
    return markup == null ? draft : { ...draft, markupDraft: String(markup) };
  }
  return draft;
}

function draftChangeFrom(
  markupDraft: string,
  priceDraft: string,
  lastEdit: "markup" | "price" | null
): PriceSetupChange {
  if (markupDraft.trim() === "" && priceDraft.trim() === "") {
    return { mode: "default" };
  }
  if (lastEdit === "price" && priceDraft.trim() !== "") {
    return { mode: "manual", price: Number(priceDraft) };
  }
  if (lastEdit === "markup" && markupDraft.trim() !== "") {
    return { mode: "markup", markup: Number(markupDraft) };
  }
  if (priceDraft.trim() !== "") {
    return { mode: "manual", price: Number(priceDraft) };
  }
  return { mode: "markup", markup: Number(markupDraft) };
}

function changeMatchesRow(
  change: PriceSetupChange,
  row: AdminPriceGroupRow
): boolean {
  if (change.mode === "default") {
    return row.markupOverride == null && row.priceOverride == null;
  }
  if (change.mode === "markup") {
    return (
      row.priceOverride == null &&
      row.markupOverride != null &&
      row.markupOverride === change.markup
    );
  }
  return row.priceOverride != null && row.priceOverride === change.price;
}

function markupLabelFor(
  row: AdminPriceGroupRow,
  generalMarkup: number,
  dirty: boolean,
  draftChange: PriceSetupChange,
  markupNumber: number | null
): { main: string; basis: string } {
  if (dirty && draftChange.mode === "manual") {
    return { main: "Manual price", basis: "(unsaved)" };
  }
  if (dirty && draftChange.mode === "markup" && markupNumber != null) {
    return { main: `${roundMarkup(markupNumber)}×`, basis: "(unsaved row)" };
  }
  if (dirty && draftChange.mode === "default") {
    return {
      main: `${roundMarkup(generalMarkup)}×`,
      basis: "(unsaved default)",
    };
  }
  if (row.stored && row.source === "manual") {
    return { main: "Manual price", basis: "" };
  }
  if (row.stored && row.source === "row-markup" && row.markupOverride != null) {
    return {
      main: `${roundMarkup(row.markupOverride)}×`,
      basis: "(row)",
    };
  }
  return {
    main: `${roundMarkup(generalMarkup)}×`,
    basis: "(default)",
  };
}

function PriceGroupRowView({
  row,
  draft,
  onDraftChange,
  generalMarkup,
  busy,
  baseChangedFrom,
  onApply,
  onReset,
  onSync,
}: {
  row: AdminPriceGroupRow;
  draft: RowDraft | undefined;
  onDraftChange: (draft: RowDraft) => void;
  generalMarkup: number;
  busy: boolean;
  baseChangedFrom: number | null;
  onApply: (change: PriceSetupChange) => Promise<unknown>;
  onReset: () => Promise<unknown>;
  onSync: () => Promise<unknown>;
}) {
  const { markupDraft, priceDraft, lastEdit } = draft ?? initialRowDraft(row);
  const [localError, setLocalError] = useState<string | null>(null);

  const base = row.basePrice;
  const markupNumber = markupDraft.trim() === "" ? null : Number(markupDraft);
  const priceNumber = priceDraft.trim() === "" ? null : Number(priceDraft);
  const validMarkup =
    markupNumber != null && Number.isFinite(markupNumber) && markupNumber >= 1;
  const validPrice =
    priceNumber != null && Number.isFinite(priceNumber) && priceNumber >= 0;

  const draftChange = draftChangeFrom(markupDraft, priceDraft, lastEdit);
  const dirty = !changeMatchesRow(draftChange, row);

  let retailPrice = row.retailPrice;
  let effectiveMarkup = row.effectiveMarkup;
  if (dirty && base != null) {
    if (draftChange.mode === "default") {
      retailPrice = priceFromMarkup(base, generalMarkup);
      effectiveMarkup =
        retailPrice != null ? markupFromPrice(base, retailPrice) : null;
    } else if (draftChange.mode === "manual" && validPrice) {
      retailPrice = priceNumber;
      effectiveMarkup = markupFromPrice(base, priceNumber);
    } else if (draftChange.mode === "markup" && validMarkup) {
      retailPrice = priceFromMarkup(base, markupNumber);
      effectiveMarkup =
        retailPrice != null ? markupFromPrice(base, retailPrice) : null;
    }
  }
  const markupLabel = markupLabelFor(
    row,
    generalMarkup,
    dirty,
    draftChange,
    validMarkup ? markupNumber : null
  );

  const inputsDisabled = !row.stored;

  const handleMarkupChange = (raw: string) => {
    setLocalError(null);
    if (raw.trim() === "") {
      onDraftChange({ markupDraft: raw, priceDraft: "", lastEdit: null });
      return;
    }
    const markup = Number(raw);
    if (!Number.isFinite(markup) || markup < 1) {
      onDraftChange({ markupDraft: raw, priceDraft, lastEdit: "markup" });
      return;
    }
    let nextPriceDraft = priceDraft;
    if (base != null) {
      const price = priceFromMarkup(base, markup);
      nextPriceDraft = price != null ? String(price) : "";
    }
    onDraftChange({
      markupDraft: raw,
      priceDraft: nextPriceDraft,
      lastEdit: "markup",
    });
  };

  const handlePriceChange = (raw: string) => {
    setLocalError(null);
    if (raw.trim() === "") {
      onDraftChange({ markupDraft: "", priceDraft: raw, lastEdit: null });
      return;
    }
    const price = Number(raw);
    if (!Number.isFinite(price) || price < 0) {
      onDraftChange({ markupDraft, priceDraft: raw, lastEdit: "price" });
      return;
    }
    let nextMarkupDraft = markupDraft;
    if (base != null) {
      const markup = markupFromPrice(base, price);
      nextMarkupDraft = markup != null ? String(markup) : "";
    }
    onDraftChange({
      markupDraft: nextMarkupDraft,
      priceDraft: raw,
      lastEdit: "price",
    });
  };

  const handleApply = async () => {
    setLocalError(null);
    const parsed = parsePriceSetupChange(draftChange);
    if (!parsed.ok) {
      setLocalError(parsed.error);
      return;
    }
    await onApply(parsed.change);
  };

  const handleReset = async () => {
    setLocalError(null);
    await onReset();
  };

  const isDefault = row.markupOverride == null && row.priceOverride == null;

  return (
    <tr
      data-testid={`price-row-${row.id}`}
      data-stored={row.stored ? "true" : "false"}
    >
      <td style={styles.tdQuantity}>
        <span style={styles.qtyValue}>{row.quantityLabel}</span>
        {row.optionIds.length > 0 && row.quantityOptionId != null ? (
          <span style={styles.subtle}>option {row.quantityOptionId}</span>
        ) : null}
      </td>
      <td style={styles.tdMoney}>
        {row.basePrice != null ? (
          <span style={styles.money}>{formatCadPrice(row.basePrice)}</span>
        ) : (
          <span style={styles.muted}>—</span>
        )}
        {baseChangedFrom != null &&
        row.basePrice != null &&
        baseChangedFrom !== row.basePrice ? (
          <span style={styles.baseWas}>
            was {formatCadPrice(baseChangedFrom)}
          </span>
        ) : null}
        {!row.stored ? <span style={styles.subtle}>Not quoted yet</span> : null}
      </td>
      <td style={styles.tdMarkup}>
        <div style={styles.markupMain}>
          {markupLabel.main}
          {markupLabel.basis ? (
            <span style={styles.basis}>{markupLabel.basis}</span>
          ) : null}
        </div>
        <span style={styles.effective}>
          effective {formatMarkupMultiplier(effectiveMarkup)}
        </span>
      </td>
      <td style={styles.tdMoney}>
        {retailPrice != null ? (
          <span style={styles.money}>{formatCadPrice(retailPrice)}</span>
        ) : (
          <span style={styles.muted}>—</span>
        )}
      </td>
      <td style={styles.tdInput}>
        <input
          aria-label={`New markup for ${row.quantityLabel}`}
          type="number"
          min={1}
          step="0.01"
          value={markupDraft}
          disabled={inputsDisabled}
          placeholder={
            inputsDisabled
              ? "not priced"
              : `default ${roundMarkup(generalMarkup)}`
          }
          onChange={(event) => handleMarkupChange(event.target.value)}
          style={styles.input}
        />
      </td>
      <td style={styles.tdInput}>
        <div style={styles.moneyInputWrap}>
          <span style={styles.moneyPrefix}>$</span>
          <input
            aria-label={`New price for ${row.quantityLabel}`}
            type="number"
            min={0}
            step="0.01"
            value={priceDraft}
            disabled={inputsDisabled}
            placeholder={inputsDisabled ? "not priced" : "auto"}
            onChange={(event) => handlePriceChange(event.target.value)}
            style={{ ...styles.input, paddingLeft: "18px" }}
          />
        </div>
      </td>
      <td style={styles.tdActions}>
        <div style={styles.actions}>
          <button
            type="button"
            onClick={onSync}
            disabled={busy || !(row.stored || row.quotable)}
            title={
              !(row.stored || row.quotable)
                ? (row.quoteUnavailableReason ?? undefined)
                : undefined
            }
            style={styles.syncButton}
          >
            {busy
              ? "Syncing…"
              : row.stored
                ? "Sync from SinaLite"
                : "Sync & populate"}
          </button>
          <button
            type="button"
            onClick={handleReset}
            disabled={busy || !row.stored || (isDefault && !dirty)}
            style={styles.button}
          >
            Reset
          </button>
          <button
            type="button"
            onClick={handleApply}
            disabled={busy || !row.stored}
            style={styles.applyButton}
          >
            Apply
          </button>
          {dirty ? <span style={styles.unsaved}>unsaved</span> : null}
        </div>
        {!(row.stored || row.quotable) ? (
          <div style={styles.quoteUnavailable}>
            {row.quoteUnavailableReason ?? DEFAULT_QUOTE_UNAVAILABLE_REASON}
          </div>
        ) : null}
        {localError ? (
          <div role="alert" style={styles.errorInline}>
            {localError}
          </div>
        ) : null}
      </td>
    </tr>
  );
}

function PriceGroupSection({
  group,
  open,
  generalMarkup,
  busyRowId,
  baseChangedFrom,
  revisions,
  drafts,
  onDraftChange,
  onToggle,
  onApply,
  onReset,
  onSync,
}: {
  group: AdminPriceGroup;
  open: boolean;
  generalMarkup: number;
  busyRowId: string | null;
  baseChangedFrom: Record<string, number>;
  revisions: Record<string, number>;
  drafts: Record<string, RowDraft>;
  onDraftChange: (rowId: string, draft: RowDraft) => void;
  onToggle: () => void;
  onApply: (
    row: AdminPriceGroupRow,
    change: PriceSetupChange
  ) => Promise<unknown>;
  onReset: (row: AdminPriceGroupRow) => Promise<unknown>;
  onSync: (row: AdminPriceGroupRow) => Promise<unknown>;
}) {
  return (
    <section style={styles.group} data-testid={`price-group-${group.key}`}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        style={styles.groupHeader}
      >
        <span style={styles.caret}>{open ? "▾" : "▸"}</span>
        <span style={styles.groupTitle}>{group.label}</span>
        <span style={styles.groupMeta}>
          <span style={styles.chip}>
            {group.counts.quantities} quantit
            {group.counts.quantities === 1 ? "y" : "ies"}
          </span>
          {group.counts.rowMarkup > 0 ? (
            <span style={styles.chipRow}>
              {group.counts.rowMarkup} row markup
            </span>
          ) : null}
          {group.counts.manual > 0 ? (
            <span style={styles.chipManual}>
              {group.counts.manual} manual price
            </span>
          ) : null}
          {group.counts.notQuoted > 0 ? (
            <span style={styles.chipWarn}>
              {group.counts.notQuoted} not quoted
            </span>
          ) : null}
        </span>
      </button>
      {open ? (
        <div style={styles.groupBody}>
          <div style={{ overflowX: "auto" }}>
            <table style={styles.table}>
              <colgroup>
                <col style={{ width: "9%" }} />
                <col style={{ width: "11%" }} />
                <col style={{ width: "15%" }} />
                <col style={{ width: "10%" }} />
                <col style={{ width: "13%" }} />
                <col style={{ width: "13%" }} />
                <col style={{ width: "29%" }} />
              </colgroup>
              <thead>
                <tr>
                  <th style={styles.th}>Quantity</th>
                  <th style={styles.th}>Sina price</th>
                  <th style={styles.th}>Markup</th>
                  <th style={styles.th}>Our price</th>
                  <th style={styles.th}>New markup</th>
                  <th style={styles.th}>New price</th>
                  <th style={{ ...styles.th, textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {group.rows.map((row) => (
                  <PriceGroupRowView
                    key={`${row.id}:${row.basePrice ?? ""}:${row.markupOverride ?? ""}:${row.priceOverride ?? ""}:${row.stored ? "1" : "0"}:${revisions[row.id] ?? 0}`}
                    row={row}
                    draft={drafts[row.id]}
                    onDraftChange={(draft) => onDraftChange(row.id, draft)}
                    generalMarkup={generalMarkup}
                    busy={busyRowId === row.id}
                    baseChangedFrom={
                      row.rowId != null
                        ? (baseChangedFrom[String(row.rowId)] ?? null)
                        : null
                    }
                    onApply={(change) => onApply(row, change)}
                    onReset={() => onReset(row)}
                    onSync={() => onSync(row)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </section>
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
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [baseChangedFrom, setBaseChangedFrom] = useState<
    Record<string, number>
  >({});
  const [rowRevisions, setRowRevisions] = useState<Record<string, number>>({});
  const [rowDrafts, setRowDrafts] = useState<Record<string, RowDraft>>({});

  const bumpRowRevision = (rowId: string) => {
    setRowRevisions((previous) => ({
      ...previous,
      [rowId]: (previous[rowId] ?? 0) + 1,
    }));
  };

  const setRowDraft = (rowId: string, draft: RowDraft) => {
    setRowDrafts((previous) => ({ ...previous, [rowId]: draft }));
  };

  const clearRowDraft = (rowId: string) => {
    setRowDrafts((previous) => {
      if (previous[rowId] === undefined) return previous;
      const next = { ...previous };
      delete next[rowId];
      return next;
    });
  };

  const generalMarkup = resolveMarkup(product.markup, defaultMarkup);
  const groups = useMemo(
    () =>
      buildPriceGroups({
        product,
        rows,
        productMarkup: product.markup,
        defaultMarkup,
      }),
    [product, rows, defaultMarkup]
  );
  const totalRows = groups.reduce((sum, group) => sum + group.rows.length, 0);

  const setGroupOpen = (groupKey: string, open: boolean) => {
    setOpenGroups((previous) => ({ ...previous, [groupKey]: open }));
  };

  const applyRowChange = async (
    row: AdminPriceGroupRow,
    change: PriceSetupChange,
    successNotice: string
  ): Promise<AdminPriceRowInput | null> => {
    if (row.rowId == null) return null;
    setBusyRowId(row.id);
    setError(null);
    setNotice(null);
    try {
      const result = await postJson<{
        ok: true;
        row: AdminPriceRowInput;
      }>(`${apiRoute}/product-prices/price-setup`, {
        rowId: row.rowId,
        ...changePayload(change),
      });
      if (result.row) {
        setRows((previous) => upsertAdminPriceRows(previous, [result.row]));
      }
      clearRowDraft(row.id);
      bumpRowRevision(row.id);
      setNotice(successNotice);
      return result.row ?? null;
    } catch (caught) {
      setError(errorMessage(caught, "Could not save the price setup"));
      return null;
    } finally {
      setBusyRowId(null);
    }
  };

  const handleApply = async (
    row: AdminPriceGroupRow,
    change: PriceSetupChange
  ) => {
    await applyRowChange(row, change, "Price setup saved.");
  };

  const handleReset = async (row: AdminPriceGroupRow) => {
    await applyRowChange(
      row,
      { mode: "default" },
      "Reset to the general markup."
    );
  };

  const handleSync = async (row: AdminPriceGroupRow) => {
    setBusyRowId(row.id);
    setError(null);
    setNotice(null);
    if (row.stored && row.rowId != null) {
      const oldBase = row.basePrice;
      const oldEffective = row.effectiveMarkup;
      try {
        const result = await postJson<SyncCurrentResult>(
          `${apiRoute}/product-prices/sync-current`,
          { id: row.rowId }
        );
        const newBase =
          typeof result.basePrice === "number" &&
          Number.isFinite(result.basePrice)
            ? result.basePrice
            : oldBase;
        setRows((previous) => {
          const existing = previous.find(
            (candidate) => String(candidate.id) === String(row.rowId)
          );
          if (!existing) return previous;
          const updated: AdminPriceRowInput = {
            ...existing,
            basePrice: newBase ?? existing.basePrice,
            fetchedAt:
              typeof result.fetchedAt === "string"
                ? result.fetchedAt
                : existing.fetchedAt,
            optionLabels: Array.isArray(result.optionLabels)
              ? result.optionLabels
              : existing.optionLabels,
            displayLabel:
              typeof result.displayLabel === "string" &&
              result.displayLabel.trim() !== ""
                ? result.displayLabel
                : existing.displayLabel,
            markupOverride:
              result.markupOverride !== undefined
                ? result.markupOverride
                : existing.markupOverride,
            priceOverride:
              result.priceOverride !== undefined
                ? result.priceOverride
                : existing.priceOverride,
          };
          return upsertAdminPriceRows(previous, [updated]);
        });

        if (oldBase != null && newBase != null && newBase !== oldBase) {
          setBaseChangedFrom((previous) => ({
            ...previous,
            [String(row.rowId)]: oldBase,
          }));
        }
        if (newBase != null && newBase !== oldBase) {
          setRowDrafts((previous) => {
            const draft = previous[row.id];
            if (!draft) return previous;
            const nextDraft = rebaseRowDraft(draft, newBase);
            if (nextDraft === draft) return previous;
            return { ...previous, [row.id]: nextDraft };
          });
        }
        bumpRowRevision(row.id);

        if (newBase == null) {
          setNotice("Synced from SinaLite.");
        } else if (oldBase == null) {
          setNotice(
            `Synced SinaLite price ${formatCadPrice(newBase)} and populated our price.`
          );
        } else if (newBase === oldBase) {
          setNotice(`SinaLite price unchanged at ${formatCadPrice(newBase)}.`);
        } else if (row.priceOverride != null) {
          const newEffective = markupFromPrice(newBase, row.priceOverride);
          setNotice(
            `SinaLite base updated ${formatCadPrice(oldBase)} → ${formatCadPrice(newBase)}; manual price kept at ${formatCadPrice(row.priceOverride)} — effective markup recalculated ${formatMarkupMultiplier(oldEffective)} → ${formatMarkupMultiplier(newEffective)}.`
          );
        } else {
          setNotice(
            `SinaLite base updated ${formatCadPrice(oldBase)} → ${formatCadPrice(newBase)}; our price recalculated.`
          );
        }
      } catch (caught) {
        setError(
          errorMessage(caught, "Could not sync this price from SinaLite")
        );
      } finally {
        setBusyRowId(null);
      }
      return;
    }

    if (!row.quotable) {
      setError(row.quoteUnavailableReason ?? DEFAULT_QUOTE_UNAVAILABLE_REASON);
      setBusyRowId(null);
      return;
    }
    if (row.quantity == null) {
      setError("This quantity tier is unknown and cannot be quoted.");
      setBusyRowId(null);
      return;
    }
    try {
      const quoted = await postJson<QuoteItemResult>(
        `${apiRoute}/orders/quote-item`,
        {
          productId: product.id,
          optionIds: row.quoteOptionIds,
          quantity: row.quantity,
        }
      );
      const list = await postJson<{
        ok: true;
        rows: AdminPriceRowInput[];
      }>(`${apiRoute}/product-prices/product-rows`, {
        productId: product.id,
      });
      if (Array.isArray(list.rows)) setRows(list.rows);
      setNotice(
        quoted.lineTotal != null
          ? `Synced SinaLite price and populated our price (${formatCadPrice(quoted.lineTotal)}).`
          : "Synced SinaLite price and populated our price."
      );
    } catch (caught) {
      setError(
        errorMessage(caught, "Could not quote and populate this combination")
      );
    } finally {
      setBusyRowId(null);
    }
  };

  return (
    <div style={styles.page}>
      <header style={styles.header}>
        <div>
          <h1 style={styles.title}>Prices</h1>
          <p style={styles.subtitle}>
            {product.name || "Product"} · {groups.length} option group
            {groups.length === 1 ? "" : "s"} · {totalRows} quantity row
            {totalRows === 1 ? "" : "s"}
          </p>
        </div>
        <div style={styles.summary}>
          <span style={styles.chip}>
            General markup:{" "}
            <strong>{formatMarkupMultiplier(generalMarkup)}</strong> (
            {product.markup != null ? "product markup" : "pricing default"})
          </span>
          <span style={styles.chip}>
            Pricing default:{" "}
            <strong>{formatMarkupMultiplier(defaultMarkup)}</strong>
          </span>
        </div>
      </header>

      <div style={styles.toolbar}>
        <button
          type="button"
          onClick={() =>
            setOpenGroups(
              Object.fromEntries(groups.map((group) => [group.key, true]))
            )
          }
          style={styles.button}
        >
          Expand all
        </button>
        <button
          type="button"
          onClick={() =>
            setOpenGroups(
              Object.fromEntries(groups.map((group) => [group.key, false]))
            )
          }
          style={styles.button}
        >
          Collapse all
        </button>
      </div>

      {notice ? <output style={styles.notice}>{notice}</output> : null}
      {error ? (
        <p role="alert" style={styles.error}>
          {error}
        </p>
      ) : null}

      {groups.length === 0 ? (
        <section style={styles.emptyCard}>
          <p style={styles.help}>
            No stored price combinations yet. Rows appear here once a
            combination has been quoted for this product (storefront, checkout,
            or a manual order).
          </p>
        </section>
      ) : (
        groups.map((group, index) => (
          <PriceGroupSection
            key={group.key}
            group={group}
            open={openGroups[group.key] ?? index === 0}
            generalMarkup={generalMarkup}
            busyRowId={busyRowId}
            baseChangedFrom={baseChangedFrom}
            revisions={rowRevisions}
            drafts={rowDrafts}
            onDraftChange={setRowDraft}
            onToggle={() =>
              setGroupOpen(group.key, !(openGroups[group.key] ?? index === 0))
            }
            onApply={handleApply}
            onReset={handleReset}
            onSync={handleSync}
          />
        ))
      )}
    </div>
  );
}

const styles = {
  page: {
    padding: "24px 0",
    display: "flex",
    flexDirection: "column" as const,
    gap: "14px",
  },
  header: {
    display: "flex",
    flexWrap: "wrap" as const,
    justifyContent: "space-between",
    gap: "12px",
    alignItems: "flex-start",
  },
  title: {
    margin: 0,
    fontSize: "26px",
    fontWeight: 600,
  },
  subtitle: {
    margin: "5px 0 0",
    fontSize: "13px",
    color: "var(--theme-elevation-600, #475569)",
  },
  summary: {
    display: "flex",
    flexWrap: "wrap" as const,
    gap: "6px",
    alignItems: "center",
  },
  toolbar: {
    display: "flex",
    gap: "6px",
    flexWrap: "wrap" as const,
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
    marginTop: "4px",
  },
  quoteUnavailable: {
    color: "var(--theme-elevation-600, #475569)",
    fontSize: "10.5px",
    marginTop: "4px",
  },
  help: {
    margin: 0,
    fontSize: "12px",
    lineHeight: 1.5,
    color: "var(--theme-elevation-600, #475569)",
  },
  emptyCard: {
    border: "1px solid var(--theme-elevation-150, #e2e8f0)",
    borderRadius: "8px",
    padding: "16px",
    background: "var(--theme-elevation-0, #ffffff)",
  },
  group: {
    border: "1px solid var(--theme-elevation-150, #e2e8f0)",
    borderRadius: "8px",
    overflow: "hidden",
    background: "var(--theme-elevation-0, #ffffff)",
  },
  groupHeader: {
    width: "100%",
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap" as const,
    gap: "10px",
    padding: "12px 14px",
    border: 0,
    borderBottom: "1px solid var(--theme-elevation-100, #f1f5f9)",
    background: "transparent",
    color: "inherit",
    cursor: "pointer",
    textAlign: "left" as const,
    fontSize: "13px",
  },
  caret: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "18px",
    height: "18px",
    borderRadius: "4px",
    border: "1px solid var(--theme-elevation-150, #e2e8f0)",
    fontSize: "11px",
    flex: "0 0 auto",
    color: "var(--theme-elevation-700, #334155)",
  },
  groupTitle: {
    fontWeight: 650,
    fontSize: "13.5px",
  },
  groupMeta: {
    display: "inline-flex",
    flexWrap: "wrap" as const,
    gap: "6px",
    marginLeft: "auto",
    alignItems: "center",
  },
  chip: {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    whiteSpace: "nowrap" as const,
    fontSize: "11.5px",
    padding: "3px 9px",
    borderRadius: "999px",
    background: "var(--theme-elevation-0, #ffffff)",
    border: "1px solid var(--theme-elevation-150, #e2e8f0)",
    color: "var(--theme-elevation-600, #475569)",
  },
  chipRow: {
    display: "inline-flex",
    alignItems: "center",
    whiteSpace: "nowrap" as const,
    fontSize: "11.5px",
    padding: "3px 9px",
    borderRadius: "999px",
    background: "var(--theme-warning-100, #fdf1df)",
    border: "1px solid var(--theme-warning-200, #f1dcb8)",
    color: "var(--theme-warning-700, #9a5b10)",
  },
  chipManual: {
    display: "inline-flex",
    alignItems: "center",
    whiteSpace: "nowrap" as const,
    fontSize: "11.5px",
    padding: "3px 9px",
    borderRadius: "999px",
    background: "var(--theme-elevation-100, #f1e8fb)",
    border: "1px solid var(--theme-elevation-200, #dfcdf4)",
    color: "var(--theme-elevation-800, #6d3e9e)",
  },
  chipWarn: {
    display: "inline-flex",
    alignItems: "center",
    whiteSpace: "nowrap" as const,
    fontSize: "11.5px",
    padding: "3px 9px",
    borderRadius: "999px",
    background: "var(--theme-error-100, #fbe9e9)",
    border: "1px solid var(--theme-error-200, #f0caca)",
    color: "var(--theme-error-700, #b33636)",
  },
  groupBody: {
    padding: "0 0 3px",
  },
  table: {
    width: "100%",
    minWidth: "920px",
    borderCollapse: "collapse" as const,
    tableLayout: "fixed" as const,
    fontSize: "12.5px",
  },
  th: {
    textAlign: "left" as const,
    fontSize: "10.5px",
    textTransform: "uppercase" as const,
    letterSpacing: ".08em",
    color: "var(--theme-elevation-500, #5b7283)",
    fontWeight: 650,
    padding: "8px 10px",
    background: "var(--theme-elevation-50, #fbfdff)",
    borderBottom: "1px solid var(--theme-elevation-100, #edf3f8)",
    whiteSpace: "nowrap" as const,
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  tdQuantity: {
    padding: "8px 10px",
    borderBottom: "1px solid var(--theme-elevation-100, #edf3f8)",
    verticalAlign: "top" as const,
  },
  qtyValue: {
    fontWeight: 650,
    display: "block",
    whiteSpace: "nowrap" as const,
  },
  subtle: {
    display: "block",
    fontSize: "10.5px",
    color: "var(--theme-elevation-400, #8ba0af)",
    marginTop: "1px",
    whiteSpace: "nowrap" as const,
  },
  tdMoney: {
    padding: "8px 10px",
    borderBottom: "1px solid var(--theme-elevation-100, #edf3f8)",
    verticalAlign: "top" as const,
    textAlign: "right" as const,
  },
  money: {
    fontWeight: 600,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap" as const,
  },
  muted: {
    color: "var(--theme-elevation-400, #8ba0af)",
  },
  baseWas: {
    display: "block",
    fontSize: "10px",
    color: "var(--theme-elevation-500, #64748b)",
    marginTop: "1px",
    whiteSpace: "nowrap" as const,
  },
  tdMarkup: {
    padding: "8px 10px",
    borderBottom: "1px solid var(--theme-elevation-100, #edf3f8)",
    verticalAlign: "top" as const,
  },
  markupMain: {
    fontWeight: 600,
    whiteSpace: "nowrap" as const,
  },
  basis: {
    fontWeight: 400,
    fontSize: "11px",
    color: "var(--theme-elevation-500, #5b7283)",
    marginLeft: "3px",
  },
  effective: {
    display: "block",
    fontSize: "10.5px",
    color: "var(--theme-elevation-400, #8ba0af)",
    marginTop: "1px",
    whiteSpace: "nowrap" as const,
  },
  tdInput: {
    padding: "8px 10px",
    borderBottom: "1px solid var(--theme-elevation-100, #edf3f8)",
    verticalAlign: "top" as const,
  },
  moneyInputWrap: {
    position: "relative" as const,
    display: "flex",
    alignItems: "center",
    width: "100%",
    minWidth: 0,
  },
  moneyPrefix: {
    position: "absolute" as const,
    left: "6px",
    fontSize: "11px",
    color: "var(--theme-elevation-400, #8ba0af)",
    pointerEvents: "none" as const,
  },
  input: {
    width: "100%",
    minWidth: 0,
    padding: "5px 7px",
    fontSize: "12px",
    textAlign: "right" as const,
    borderRadius: "4px",
    border: "1px solid var(--theme-elevation-200, #cbd5e1)",
    background: "var(--theme-input-bg, transparent)",
    color: "inherit",
    fontVariantNumeric: "tabular-nums",
  },
  tdActions: {
    padding: "8px 10px",
    borderBottom: "1px solid var(--theme-elevation-100, #edf3f8)",
    verticalAlign: "top" as const,
    textAlign: "right" as const,
  },
  actions: {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: "4px",
    flexWrap: "wrap" as const,
  },
  syncButton: {
    padding: "4px 8px",
    fontSize: "11.5px",
    borderRadius: "4px",
    border: "1px solid var(--theme-elevation-200, #bedbea)",
    background: "var(--theme-elevation-50, #f6fcff)",
    color: "var(--theme-elevation-700, #0563a6)",
    cursor: "pointer",
    whiteSpace: "nowrap" as const,
  },
  button: {
    padding: "4px 8px",
    fontSize: "11.5px",
    borderRadius: "4px",
    border: "1px solid var(--theme-elevation-200, #cbd5e1)",
    background: "transparent",
    color: "inherit",
    cursor: "pointer",
    whiteSpace: "nowrap" as const,
  },
  applyButton: {
    padding: "4px 9px",
    fontSize: "11.5px",
    fontWeight: 600,
    borderRadius: "4px",
    border: "1px solid var(--theme-success-500, #0093f4)",
    background: "var(--theme-success-500, #0093f4)",
    color: "#ffffff",
    cursor: "pointer",
    whiteSpace: "nowrap" as const,
  },
  unsaved: {
    fontSize: "10px",
    fontWeight: 650,
    letterSpacing: ".02em",
    padding: "1px 5px",
    borderRadius: "999px",
    background: "var(--theme-elevation-100, #d7f0fc)",
    color: "var(--theme-elevation-800, #0563a6)",
    whiteSpace: "nowrap" as const,
  },
};

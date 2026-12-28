/**
 * Wave invoicing service — the orchestration layer that turns an order into a
 * Wave invoice and records its payment. Pure decision helpers are exported for
 * tests; the async functions perform the actual Wave calls and Payload writes.
 *
 * Safety invariants:
 * - Every Wave call is feature-gated (the `queries.ts` wrappers return
 *   `{ skipped: true }` when invoicing is off/unconfigured), so with the flag
 *   off nothing reaches the network and the storefront/admin behaviour is
 *   unchanged.
 * - `createWaveInvoiceForOrder` is concurrency-safe: an atomic claim sentinel
 *   (a conditional update on `waveInvoiceId`) lets exactly one caller create
 *   an invoice for an order, a stuck claim is reconciled by the invoice number
 *   it stored (never re-created), and a duplicate invoice number is retried
 *   with a freshly derived number.
 * - `recordWavePaymentForOrder` persists payment intent before the remote call
 *   and reconciles a lost response against the now-paid invoice, so a retry
 *   never double-records; only a definitive Wave failure clears the intent.
 */

import { roundMoney } from "@/lib/money";
import { sendInvoiceReady } from "@/lib/emails";
import { clientEmailAddress } from "@/lib/emails/recipient";
import type { Address, Client, Order } from "@/payload-types";
import { getPayload } from "payload";
import config from "../../../payload.config";
import { isWaveEnabled, waveBusinessId, waveConfigured } from "./client";
import { INVOICE_CLAIM_SENTINEL, PAYMENT_INTENT_SENTINEL } from "./sentinels";
import {
  buildInvoiceInputFromOrder,
  business,
  computeNextInvoiceNumber,
  formatInvoiceNumber,
  customerCreate,
  getInvoice,
  invoiceCreate,
  invoicePaymentCreateManual,
  invoiceSend,
  listAllInvoiceEntries,
  listCustomersByEmail,
  listRecentInvoiceNumbers,
  moneyToDecimalString,
  toIsoDate,
} from "./queries";
import type {
  InvoiceCreateData,
  WaveAddressInput,
  WaveInvoice,
  WaveInvoicePaymentCreateManualInput,
  WaveInvoiceSettings,
  WaveInvoiceStatus,
  WavePaymentMethod,
} from "./types";

type Payload = Awaited<ReturnType<typeof getPayload>>;

/** Bound on invoice-number retries when Wave rejects a duplicate number. */
const MAX_INVOICE_NUMBER_ATTEMPTS = 5;

/**
 * How long a payment intent whose payment is not visible on the invoice yet
 * still blocks concurrent callers, so an in-flight record cannot be cleared
 * and repeated. After this window the intent is treated as stale.
 */
export const WAVE_PAYMENT_INTENT_GRACE_MS = 2 * 60 * 1000;

type InvoiceNumberReserveResult =
  | { kind: "reserved" }
  | { kind: "number-taken" }
  | { kind: "lost" };

function isUniqueViolation(error: unknown): boolean {
  const code =
    error && typeof error === "object"
      ? (error as { code?: unknown }).code
      : undefined;
  if (code === "23505") return true;
  const message = error instanceof Error ? error.message : String(error);
  return /duplicate key|unique constraint|already exists|must be unique/i.test(
    message
  );
}

type SlotQueryResult = {
  rows?: unknown[];
  rowCount?: number | null;
};

type SlotPoolClient = {
  query(text: string, values?: unknown[]): Promise<SlotQueryResult>;
  release(): void;
};

type SlotPool = {
  connect(): Promise<SlotPoolClient>;
};

function slotPoolFrom(payload: Payload): SlotPool | null {
  const db = payload.db as unknown as { pool?: SlotPool } | null | undefined;
  const pool = db?.pool;
  return pool && typeof pool.connect === "function" ? pool : null;
}

type SlotStatementResult =
  | { outcome: "changed" }
  | { outcome: "unchanged" }
  | { outcome: "unique-violation" };

/**
 * Run one conditional slot write as a single Postgres statement and report
 * whether it changed a row. The condition and the write are evaluated by the
 * database in the same statement, so two concurrent callers can never both
 * observe an open slot and both write it.
 */
async function runSlotStatement(
  payload: Payload,
  sql: string,
  values: unknown[]
): Promise<SlotStatementResult> {
  const pool = slotPoolFrom(payload);
  if (!pool) {
    throw new Error("Wave slot claims require a Postgres connection pool");
  }
  const client = await pool.connect();
  try {
    const result = await client.query(sql, values);
    const rowCount =
      typeof result.rowCount === "number"
        ? result.rowCount
        : Array.isArray(result.rows)
          ? result.rows.length
          : 0;
    return rowCount > 0 ? { outcome: "changed" } : { outcome: "unchanged" };
  } catch (error) {
    if (isUniqueViolation(error)) return { outcome: "unique-violation" };
    throw error;
  } finally {
    client.release();
  }
}

function nextInvoiceNumberAfter(number: string): string {
  const match = /^GEM-Invoice-(\d+)$/.exec(number);
  if (!match) return number;
  const sequence = Number.parseInt(match[1], 10);
  return formatInvoiceNumber((Number.isInteger(sequence) ? sequence : 0) + 1);
}

/** The `wave-settings` global fields this service reads. */
export type WaveSettingsShape = {
  businessId?: string | null;
  hstSalesTaxId?: string | null;
  productId?: string | null;
  paymentAccountId?: string | null;
  sendEmail?: boolean | null;
  dueDays?: number | null;
};

/** A shape both `markOrderPaid` and the service can use for idempotency guards. */
export type WavePaymentGuardShape = Pick<
  Order,
  "waveInvoiceId" | "wavePaymentId" | "wavePaymentRecordedAt" | "paymentStatus"
>;

export type CreateWaveInvoiceResult =
  | {
      ok: true;
      alreadyInvoiced: boolean;
      invoiceId: string;
      invoiceNumber: string;
      viewUrl: string | null;
      pdfUrl: string | null;
      invoiceStatus: string | null;
      emailed: boolean;
      emailSkippedReason: string | null;
      paymentRecorded: boolean;
      paymentSkippedReason: string | null;
    }
  | { ok: false; error: string };

export type RecordWavePaymentResult =
  | {
      ok: true;
      alreadyRecorded: boolean;
      paymentId: string | null;
      invoiceStatus: string | null;
    }
  | { ok: false; error: string };

export type SyncWaveInvoiceStatusResult =
  | {
      ok: true;
      /** The order's `invoiceStatus` after the sync. */
      invoiceStatus: OrderInvoiceStatus | null;
      /** True only when a mirrored field changed; the sweep cursor write is not counted. */
      changed: boolean;
      /** Why no mirrored field changed, or `null`. */
      reason: string | null;
    }
  | { ok: false; error: string };

export type WaveStatusSweepResult =
  | { active: false }
  | { active: true; checked: number; updated: number; errors: number };

/** The Orders `invoiceStatus` select values. */
export type OrderInvoiceStatus = Order["invoiceStatus"];

/**
 * Small batch cap for the automatic status sweep: Wave's public API has
 * undocumented rate limits, so the cron polls only a handful of orders per run
 * (least-recently-updated first, so every open order still rotates through).
 */
export const MAX_WAVE_STATUS_SWEEP_ORDERS = 20;

/** Wave invoice statuses that never change back; the sweep never re-polls them. */
export const TERMINAL_WAVE_INVOICE_STATUSES = ["PAID", "OVERPAID"] as const;

/**
 * Order `invoiceStatus` values the sweep re-polls: every non-terminal Wave
 * status, plus `none` for an order that already carries a `waveInvoiceId` but
 * has not mirrored a status yet.
 */
export const SWEEPABLE_INVOICE_STATUSES = [
  "none",
  "DRAFT",
  "SAVED",
  "UNSENT",
  "SENT",
  "VIEWED",
  "PARTIAL",
  "UNPAID",
  "OVERDUE",
] as const;

/**
 * Map a Wave invoice `status` to the Orders `invoiceStatus` select value.
 * Every Wave status mirrors 1:1 onto an order option; an unknown/missing
 * status returns `null` so the caller leaves the stored value untouched.
 */
export function orderInvoiceStatusForWaveStatus(
  status: string | null | undefined
): OrderInvoiceStatus | null {
  switch (status) {
    case "DRAFT":
    case "SAVED":
    case "UNSENT":
    case "SENT":
    case "VIEWED":
    case "PARTIAL":
    case "PAID":
    case "UNPAID":
    case "OVERDUE":
    case "OVERPAID":
      return status;
    default:
      return null;
  }
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function waveMoneyToNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Every Wave id the service needs must be filled in for invoicing to run. */
export function isWaveSettingsComplete(
  settings: WaveSettingsShape | null | undefined
): boolean {
  return Boolean(
    settings &&
      nonEmptyString(settings.businessId) &&
      nonEmptyString(settings.hstSalesTaxId) &&
      nonEmptyString(settings.productId) &&
      nonEmptyString(settings.paymentAccountId)
  );
}

/**
 * Operator-visible reason invoicing cannot run, or `null` when it can. Pure
 * except for the env read, which is injectable for tests.
 */
export function waveInvoicingEnabledError(
  settings: WaveSettingsShape | null | undefined,
  env: Record<string, string | undefined> = process.env
): string | null {
  if (!isWaveEnabled(env)) {
    return "Wave invoicing is disabled (WAVE_INVOICING_ENABLED is not set).";
  }
  if (!isWaveSettingsComplete(settings)) {
    return "Wave invoicing is not fully configured — set the Wave Invoicing business, HST tax, product, and payment account ids in the admin.";
  }
  if (!waveConfigured(env, settings?.businessId)) {
    return "Wave invoicing is missing a token or business id (WAVE_ACCESS_TOKEN / WAVE_BUSINESS_ID).";
  }
  return null;
}

/**
 * The Wave business id for a request, preferring the stored settings value and
 * falling back to the env-configured `WAVE_BUSINESS_ID` when it is unset.
 */
function businessIdFromSettings(
  settings: WaveSettingsShape | null | undefined
): string {
  return nonEmptyString(settings?.businessId)
    ? settings.businessId
    : waveBusinessId();
}

/**
 * Map a stored `paymentProvider` id to Wave's `InvoicePaymentMethod` enum.
 * Unknown/manual rails fall back to `OTHER`.
 */
export function wavePaymentMethodForProvider(
  provider?: string | null
): WavePaymentMethod {
  // Stable provider ids (the same strings the payment registry stores on
  // `orders.paymentProvider`). Kept as literals here so this module never
  // imports a provider (which would pull in the Payload config and create an
  // import cycle through the Orders collection).
  switch (provider) {
    case "interac":
      return "BANK_TRANSFER";
    case "stripe":
      return "CREDIT_CARD";
    case "paypal":
      return "PAYPAL";
    default:
      return "OTHER";
  }
}

/** True when the order already has a recorded Wave payment. */
export function hasRecordedWavePayment(
  order: WavePaymentGuardShape | null | undefined
): boolean {
  if (!order) return false;
  return Boolean(
    order.wavePaymentRecordedAt ||
      (nonEmptyString(order.wavePaymentId) &&
        order.wavePaymentId !== PAYMENT_INTENT_SENTINEL)
  );
}

function realWaveInvoiceId(
  order: Pick<Order, "waveInvoiceId"> | null | undefined
): string | null {
  const invoiceId = order?.waveInvoiceId;
  return nonEmptyString(invoiceId) && invoiceId !== INVOICE_CLAIM_SENTINEL
    ? invoiceId
    : null;
}

/** True when the order carries a real (non-sentinel) Wave invoice id. */
export function hasRealWaveInvoice(
  order: Pick<Order, "waveInvoiceId"> | null | undefined
): boolean {
  return realWaveInvoiceId(order) !== null;
}

/** True when creating a Wave invoice for this order is allowed (no id yet). */
export function shouldCreateWaveInvoice(
  order: Pick<Order, "waveInvoiceId"> | null | undefined
): boolean {
  return !hasRealWaveInvoice(order);
}

/** True when a payment should be recorded on the existing Wave invoice. */
export function shouldRecordWavePayment(
  order: WavePaymentGuardShape | null | undefined
): boolean {
  if (!order) return false;
  if (!hasRealWaveInvoice(order)) return false;
  if (order.paymentStatus !== "paid") return false;
  return !hasRecordedWavePayment(order);
}

async function loadOrder(
  payload: Payload,
  orderId: number | string
): Promise<Order | null> {
  return payload
    .findByID({
      collection: "orders",
      id: orderId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    .catch(() => null);
}

async function loadClient(
  payload: Payload,
  client: Order["client"]
): Promise<Client | null> {
  const clientId = typeof client === "number" ? client : client?.id;
  if (!clientId) return null;
  return payload
    .findByID({
      collection: "clients",
      id: clientId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    .catch(() => null);
}

async function loadAddress(
  payload: Payload,
  address: Order["billingAddress"]
): Promise<Address | null> {
  const addressId = typeof address === "number" ? address : address?.id;
  if (!addressId) return null;
  return payload
    .findByID({
      collection: "addresses",
      id: addressId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    .catch(() => null);
}

async function loadWaveSettings(
  payload: Payload
): Promise<WaveSettingsShape | null> {
  return payload
    .findGlobal({
      slug: "wave-settings",
      depth: 0,
      overrideAccess: true,
    })
    .catch(() => null) as Promise<WaveSettingsShape | null>;
}

/** Two-letter country code for Wave's `countryCode`, from a free-text country. */
function countryCode(country?: string | null): string | null {
  const value = country?.trim().toLowerCase();
  if (!value) return null;
  if (value === "canada") return "CA";
  if (value === "united states" || value === "usa" || value === "us")
    return "US";
  return null;
}

/** Map a Gemprint address to Wave's `AddressInput`. */
export function toWaveAddress(
  address: Address | null
): WaveAddressInput | null {
  if (!nonEmptyString(address?.line1)) return null;
  return {
    addressLine1: address.line1,
    addressLine2: address.line2 ?? undefined,
    city: address.city ?? undefined,
    provinceCode: address.province ?? undefined,
    postalCode: address.postalCode ?? undefined,
    countryCode: countryCode(address.country) ?? undefined,
  };
}

async function resolveWaveCustomer(
  businessId: string,
  client: Client,
  billing: Address | null,
  shipping: Address | null
): Promise<{ ok: true; customerId: string } | { ok: false; error: string }> {
  const email = clientEmailAddress(client);
  if (!email) {
    return { ok: false, error: "the client has no email address" };
  }

  const existing = await listCustomersByEmail(businessId, email);
  if (existing.skipped) {
    return { ok: false, error: "Wave invoicing is not enabled/configured" };
  }
  if (!existing.ok) {
    return { ok: false, error: existing.error.message };
  }
  const existingId = existing.data.business?.customers?.edges?.[0]?.node?.id;
  if (existingId) return { ok: true, customerId: existingId };

  const name = nonEmptyString(client.name) ? client.name : email;
  const created = await customerCreate({
    businessId,
    name,
    email,
    phone: client.phone ?? undefined,
    currency: "CAD",
    address: toWaveAddress(billing),
    shippingDetails: shipping
      ? {
          name: nonEmptyString(shipping.recipient) ? shipping.recipient : name,
          address: toWaveAddress(shipping),
          phone: client.phone ?? undefined,
        }
      : null,
  });
  if (created.skipped) {
    return { ok: false, error: "Wave invoicing is not enabled/configured" };
  }
  if (!created.ok) {
    return { ok: false, error: created.error.message };
  }
  if (
    !(
      created.data.customerCreate?.didSucceed &&
      created.data.customerCreate?.customer?.id
    )
  ) {
    const messages = created.data.customerCreate?.inputErrors
      ?.map((error) => error.message)
      .filter(nonEmptyString)
      .join("; ");
    return {
      ok: false,
      error: messages || "Wave failed to create the customer",
    };
  }

  return { ok: true, customerId: created.data.customerCreate.customer.id };
}

function toWaveInvoiceSettings(
  settings: WaveSettingsShape
): WaveInvoiceSettings {
  return {
    businessId: settings.businessId ?? "",
    productId: settings.productId ?? "",
    hstSalesTaxId: settings.hstSalesTaxId ?? "",
    dueDays:
      typeof settings.dueDays === "number" && settings.dueDays >= 0
        ? settings.dueDays
        : 0,
  };
}

/** Extract the non-qty option labels the checkout stored on an order line. */
function readOptionLabels(
  options: Order["items"][number]["options"]
): string[] {
  if (options && typeof options === "object" && !Array.isArray(options)) {
    const labels = (options as { labels?: unknown }).labels;
    if (Array.isArray(labels)) {
      return labels.filter(
        (label): label is string =>
          typeof label === "string" && label.trim().length > 0
      );
    }
  }
  return [];
}

/**
 * Reduce an order to the `WaveOrderLike` shape the invoice builder needs:
 * one line per order item (product name + option labels + quantity), plus the
 * per-line design fee and delivery total.
 */
export async function toWaveOrderLike(
  payload: Payload,
  order: Order
): Promise<{
  orderNumber: string;
  items: { description: string; lineTotal: number; designFee: number | null }[];
  shipping: number | null;
}> {
  const productIds = order.items
    .map((item) =>
      typeof item.product === "number" ? item.product : item.product?.id
    )
    .filter((id): id is number => typeof id === "number");

  const productNameById = new Map<number, string>();
  if (productIds.length > 0) {
    const result = await payload
      .find({
        collection: "products",
        where: { id: { in: productIds } },
        pagination: false,
        depth: 0,
        overrideAccess: true,
      })
      .catch(() => null);
    for (const product of result?.docs ?? []) {
      if (typeof product.name === "string") {
        productNameById.set(product.id, product.name);
      }
    }
  }

  const items = order.items.map((item) => {
    const productId =
      typeof item.product === "number" ? item.product : item.product?.id;
    const productName =
      (productId != null ? productNameById.get(productId) : undefined) ??
      "Print order";
    const labels = readOptionLabels(item.options);
    const description = [productName, ...labels].join(" — ");
    return {
      description,
      lineTotal:
        typeof item.lineTotal === "number" ? roundMoney(item.lineTotal) : 0,
      designFee:
        typeof item.designFee === "number" ? roundMoney(item.designFee) : null,
    };
  });

  return {
    orderNumber: nonEmptyString(order.orderNumber)
      ? order.orderNumber
      : String(order.id),
    items,
    shipping:
      typeof order.totals?.shipping === "number" ? order.totals.shipping : null,
  };
}

async function mirrorInvoiceStatus(
  payload: Payload,
  orderId: number | string,
  businessId: string,
  invoiceId: string
): Promise<string | null> {
  const result = await getInvoice(businessId, invoiceId);
  if (result.skipped || !result.ok) return null;
  const status = orderInvoiceStatusForWaveStatus(result.data.invoice?.status);
  if (status) {
    await payload
      .update({
        collection: "orders",
        id: orderId,
        overrideAccess: true,
        data: { invoiceStatus: status },
      })
      .catch(() => null);
  }
  return status;
}

/**
 * The order fields a Wave invoice refresh would change — empty when Wave
 * already matches what is stored. Links are only refreshed when Wave returns a
 * non-empty value; the stored invoice number is never overwritten.
 */
function waveStatusChangesForOrder(
  order: Order,
  invoice: WaveInvoice,
  invoiceStatus: OrderInvoiceStatus
): Partial<Order> {
  const data: Partial<Order> = {};
  if (invoiceStatus !== order.invoiceStatus) data.invoiceStatus = invoiceStatus;
  if (
    nonEmptyString(invoice.viewUrl) &&
    invoice.viewUrl !== order.waveInvoiceUrl
  ) {
    data.waveInvoiceUrl = invoice.viewUrl;
  }
  if (nonEmptyString(invoice.pdfUrl) && invoice.pdfUrl !== order.wavePdfUrl) {
    data.wavePdfUrl = invoice.pdfUrl;
  }
  if (
    !nonEmptyString(order.waveInvoiceNumber) &&
    nonEmptyString(invoice.invoiceNumber)
  ) {
    data.waveInvoiceNumber = invoice.invoiceNumber;
  }
  return data;
}

/**
 * Read the Wave invoice and mirror its status (and links) back onto the
 * order. A successful read always advances the `waveStatusSyncedAt` sweep
 * cursor, which also bumps `updatedAt` so the sweep rotates unchanged orders;
 * `changed` is true only when a mirrored field actually changed. Wave
 * failures are returned as `{ ok: false }`, never thrown.
 */
async function syncInvoiceStatusFromWave(
  payload: Payload,
  order: Order,
  businessId: string
): Promise<SyncWaveInvoiceStatusResult> {
  const invoiceId = realWaveInvoiceId(order);
  if (!invoiceId) {
    return {
      ok: true,
      invoiceStatus: order.invoiceStatus ?? null,
      changed: false,
      reason: "the order has no Wave invoice",
    };
  }

  const result = await getInvoice(businessId, invoiceId);
  if (result.skipped) {
    return {
      ok: true,
      invoiceStatus: order.invoiceStatus ?? null,
      changed: false,
      reason: "Wave invoicing is disabled or not configured",
    };
  }
  if (!result.ok) return { ok: false, error: result.error.message };

  const invoice = result.data.invoice;
  if (!invoice) {
    return { ok: false, error: "Wave returned no invoice for this order" };
  }

  const invoiceStatus = orderInvoiceStatusForWaveStatus(invoice.status);
  const changes = invoiceStatus
    ? waveStatusChangesForOrder(order, invoice, invoiceStatus)
    : {};
  const changed = Object.keys(changes).length > 0;

  await payload.update({
    collection: "orders",
    id: order.id,
    overrideAccess: true,
    data: {
      waveStatusSyncedAt: new Date().toISOString(),
      ...changes,
    },
  });

  return {
    ok: true,
    invoiceStatus: invoiceStatus ?? order.invoiceStatus ?? null,
    changed,
    reason: invoiceStatus ? null : "Wave returned no recognized invoice status",
  };
}

/**
 * Refresh one order's `invoiceStatus` (and Wave links) from the real Wave
 * invoice. No-op with a clear `reason` when the order has no `waveInvoiceId`
 * or Wave is disabled/unconfigured — no Wave call is made in that case.
 */
export async function syncWaveInvoiceStatusForOrder(
  orderId: number | string
): Promise<SyncWaveInvoiceStatusResult> {
  try {
    const payload = await getPayload({ config });
    const order = await loadOrder(payload, orderId);
    if (!order) return { ok: false, error: "order not found" };

    const currentStatus = order.invoiceStatus ?? null;
    if (!hasRealWaveInvoice(order)) {
      return {
        ok: true,
        invoiceStatus: currentStatus,
        changed: false,
        reason: "the order has no Wave invoice",
      };
    }

    if (!isWaveEnabled()) {
      return {
        ok: true,
        invoiceStatus: currentStatus,
        changed: false,
        reason:
          "Wave invoicing is disabled (WAVE_INVOICING_ENABLED is not set).",
      };
    }

    const settings = await loadWaveSettings(payload);
    if (!waveConfigured(process.env, settings?.businessId)) {
      return {
        ok: true,
        invoiceStatus: currentStatus,
        changed: false,
        reason:
          "Wave invoicing is missing a token or business id (WAVE_ACCESS_TOKEN / WAVE_BUSINESS_ID).",
      };
    }
    const businessId = businessIdFromSettings(settings);

    return await syncInvoiceStatusFromWave(payload, order, businessId);
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "failed to sync the Wave invoice status",
    };
  }
}

/**
 * Poll a bounded batch of orders that carry a Wave invoice id and a
 * non-terminal `invoiceStatus`, refreshing each from Wave. A per-order failure
 * is counted and never aborts the batch. Returns `{ active: false }` when Wave
 * invoicing is off/unconfigured so the cron route can 404.
 */
export async function sweepWaveInvoiceStatuses(
  limit: number = MAX_WAVE_STATUS_SWEEP_ORDERS
): Promise<WaveStatusSweepResult> {
  const payload = await getPayload({ config });
  const settings = await loadWaveSettings(payload);
  if (!(isWaveEnabled() && waveConfigured(process.env, settings?.businessId))) {
    return { active: false };
  }
  const businessId = businessIdFromSettings(settings);

  const found = await payload.find({
    collection: "orders",
    where: {
      and: [
        { waveInvoiceId: { exists: true } },
        { waveInvoiceId: { not_equals: INVOICE_CLAIM_SENTINEL } },
        { invoiceStatus: { in: [...SWEEPABLE_INVOICE_STATUSES] } },
      ],
    },
    limit,
    // Least-recently-updated first. Every successful poll advances the
    // `waveStatusSyncedAt` cursor (which bumps `updatedAt`), so unchanged
    // orders also rotate to the back and every open order is reached.
    sort: "updatedAt",
    depth: 0,
    overrideAccess: true,
  });

  let updated = 0;
  let errors = 0;
  for (const order of found.docs) {
    if (!hasRealWaveInvoice(order)) continue;
    try {
      const result = await syncInvoiceStatusFromWave(
        payload,
        order,
        businessId
      );
      if (!result.ok) {
        errors += 1;
      } else if (result.changed) {
        updated += 1;
      }
    } catch {
      errors += 1;
    }
  }

  return { active: true, checked: found.docs.length, updated, errors };
}

/**
 * Send the invoice email from Wave only when the operator explicitly turned
 * `sendEmail` on (default off) AND Wave's own `emailSendEnabled` is on. Never
 * throws: every failure is reported as `emailed: false` with a reason.
 */
export async function maybeSendInvoiceEmail(
  settings: WaveSettingsShape,
  businessId: string,
  email: string,
  invoiceId: string
): Promise<{ emailed: boolean; reason: string | null }> {
  if (settings.sendEmail !== true) {
    return {
      emailed: false,
      reason: "sendEmail is off in Wave Invoicing settings",
    };
  }

  const businessResult = await business(businessId);
  if (businessResult.skipped) {
    return {
      emailed: false,
      reason: "Wave invoicing is not enabled/configured",
    };
  }
  if (!businessResult.ok) {
    return { emailed: false, reason: businessResult.error.message };
  }
  if (businessResult.data.business?.emailSendEnabled !== true) {
    return {
      emailed: false,
      reason: "Wave email sending is disabled for the business",
    };
  }

  const sent = await invoiceSend(businessId, {
    invoiceId,
    to: [email],
    attachPDF: true,
  });
  if (sent.skipped || !sent.ok) {
    return { emailed: false, reason: "invoiceSend failed or was skipped" };
  }
  if (sent.data.invoiceSend?.didSucceed !== true) {
    return { emailed: false, reason: "invoiceSend reported a failure" };
  }
  return { emailed: true, reason: null };
}

function alreadyInvoicedResult(order: Order): CreateWaveInvoiceResult {
  return {
    ok: true,
    alreadyInvoiced: true,
    invoiceId: order.waveInvoiceId ?? "",
    invoiceNumber: order.waveInvoiceNumber ?? "",
    viewUrl: order.waveInvoiceUrl ?? null,
    pdfUrl: order.wavePdfUrl ?? null,
    invoiceStatus: order.invoiceStatus ?? null,
    emailed: false,
    emailSkippedReason: "invoice already exists",
    paymentRecorded: hasRecordedWavePayment(order),
    paymentSkippedReason:
      order.paymentStatus === "paid" && !hasRecordedWavePayment(order)
        ? "payment not yet recorded — use the record-payment action"
        : null,
  };
}

type PreparedInvoice =
  | { ok: false; error: string }
  | {
      ok: true;
      settings: WaveSettingsShape;
      businessId: string;
      email: string;
      customerId: string;
      orderLike: Awaited<ReturnType<typeof toWaveOrderLike>>;
    };

async function prepareInvoice(
  payload: Payload,
  order: Order
): Promise<PreparedInvoice> {
  const settings = await loadWaveSettings(payload);
  const preconditionError = waveInvoicingEnabledError(settings);
  if (preconditionError) return { ok: false, error: preconditionError };
  if (!settings) {
    return { ok: false, error: "Wave invoicing is not configured" };
  }

  const businessId = settings.businessId ?? "";
  const client = await loadClient(payload, order.client);
  if (!client) return { ok: false, error: "order client not found" };

  const email = clientEmailAddress(client);
  if (!email) {
    return {
      ok: false,
      error:
        "the order's client has no email address — add one before creating the invoice",
    };
  }

  const billing = await loadAddress(payload, order.billingAddress);
  const shipping = await loadAddress(payload, order.shippingAddress);
  const customer = await resolveWaveCustomer(
    businessId,
    client,
    billing,
    shipping
  );
  if (!customer.ok) return { ok: false, error: customer.error };

  const orderLike = await toWaveOrderLike(payload, order);

  return {
    ok: true,
    settings,
    businessId,
    email,
    customerId: customer.customerId,
    orderLike,
  };
}

type CreatedWaveInvoice =
  | { ok: false; error: string; definitive: boolean }
  | {
      ok: true;
      invoiceId: string;
      storedNumber: string;
      viewUrl: string | null;
      pdfUrl: string | null;
      status: WaveInvoiceStatus | null;
    };

type CreatedWaveInvoiceOk = Extract<CreatedWaveInvoice, { ok: true }>;

/**
 * Wave rejects an explicit `invoiceNumber` that is already in use. The exact
 * wording varies (GraphQL error vs `inputErrors`), so detect the shared shape:
 * a message that mentions the invoice number being already taken/duplicated.
 */
function isDuplicateInvoiceNumberError(
  message: string | null | undefined
): boolean {
  if (!nonEmptyString(message)) return false;
  const text = message.toLowerCase();
  return (
    /invoice\s*number/.test(text) &&
    /(already|duplicate|exists|taken|unique|in use|used)/.test(text)
  );
}

async function computeInvoiceCandidate(
  businessId: string
): Promise<{ ok: true; number: string } | { ok: false; error: string }> {
  const numbers = await listRecentInvoiceNumbers(businessId);
  if (numbers.skipped) {
    return { ok: false, error: "Wave invoicing is not enabled/configured" };
  }
  if (!numbers.ok) return { ok: false, error: numbers.error.message };
  return { ok: true, number: computeNextInvoiceNumber(numbers.data) };
}

async function nextInvoiceNumberForRetry(
  businessId: string,
  reserveNumber: (number: string) => Promise<InvoiceNumberReserveResult>
): Promise<{ ok: true; number: string } | { ok: false; error: string }> {
  const numbers = await listRecentInvoiceNumbers(businessId);
  if (numbers.skipped) {
    return { ok: false, error: "Wave invoicing is not enabled/configured" };
  }
  if (!numbers.ok) return { ok: false, error: numbers.error.message };
  let number = computeNextInvoiceNumber(numbers.data);
  for (let attempt = 0; attempt < MAX_INVOICE_NUMBER_ATTEMPTS; attempt += 1) {
    const outcome = await reserveNumber(number);
    if (outcome.kind === "reserved") return { ok: true, number };
    if (outcome.kind === "number-taken") {
      number = nextInvoiceNumberAfter(number);
      continue;
    }
    return {
      ok: false,
      error: "invoice claim lost during invoice-number retry",
    };
  }
  return {
    ok: false,
    error: `could not reserve a unique invoice number after ${MAX_INVOICE_NUMBER_ATTEMPTS} attempts`,
  };
}

type CreateWithUniqueNumberArgs = {
  businessId: string;
  customerId: string;
  orderLike: Awaited<ReturnType<typeof toWaveOrderLike>>;
  settings: WaveSettingsShape;
};

type InvoiceCreateOutcome =
  | { kind: "created"; created: CreatedWaveInvoiceOk }
  | { kind: "duplicate"; lastError: string }
  | { kind: "error"; error: string; definitive: boolean };

/**
 * Turn a successful `invoiceCreate` response into a decision: created, a
 * duplicate invoice number to retry, or a terminal error.
 */
function outcomeForSuccessfulCreate(
  createdResult: InvoiceCreateData["invoiceCreate"],
  fallbackNumber: string
): InvoiceCreateOutcome {
  if (createdResult?.didSucceed && createdResult.invoice) {
    const invoice = createdResult.invoice;
    return {
      kind: "created",
      created: {
        ok: true,
        invoiceId: invoice.id,
        storedNumber: nonEmptyString(invoice.invoiceNumber)
          ? invoice.invoiceNumber
          : fallbackNumber,
        viewUrl: invoice.viewUrl ?? null,
        pdfUrl: invoice.pdfUrl ?? null,
        status: invoice.status ?? null,
      },
    };
  }

  const messages = createdResult?.inputErrors
    ?.map((error) => error.message)
    .filter(nonEmptyString)
    .join("; ");
  if (isDuplicateInvoiceNumberError(messages)) {
    return {
      kind: "duplicate",
      lastError: messages || "Wave rejected a duplicate invoice number",
    };
  }
  return {
    kind: "error",
    error: messages || "Wave failed to create the invoice",
    definitive: createdResult?.didSucceed === false,
  };
}

/**
 * Turn one `invoiceCreate` response into a decision: created, a duplicate
 * invoice number to retry, or a terminal error.
 */
function interpretInvoiceCreate(
  created: Awaited<ReturnType<typeof invoiceCreate>>,
  fallbackNumber: string
): InvoiceCreateOutcome {
  if (created.skipped) {
    return {
      kind: "error",
      error: "Wave invoicing is not enabled/configured",
      definitive: true,
    };
  }
  if (created.ok) {
    return outcomeForSuccessfulCreate(
      created.data.invoiceCreate,
      fallbackNumber
    );
  }

  const message = created.error.message;
  if (isDuplicateInvoiceNumberError(message)) {
    return { kind: "duplicate", lastError: message };
  }
  return { kind: "error", error: message, definitive: false };
}

/**
 * Create the invoice, retrying with a freshly derived number when Wave
 * rejects a duplicate. Each retry re-lists the business's invoice numbers so
 * the next candidate is always the true current max + 1.
 */
async function createInvoiceWithUniqueNumber(
  args: CreateWithUniqueNumberArgs,
  initialNumber: string,
  reserveNumber: (number: string) => Promise<InvoiceNumberReserveResult>
): Promise<CreatedWaveInvoice> {
  const settings = toWaveInvoiceSettings(args.settings);
  let invoiceNumber = initialNumber;
  let lastError = "Wave failed to create the invoice";

  for (let attempt = 0; attempt < MAX_INVOICE_NUMBER_ATTEMPTS; attempt += 1) {
    const input = buildInvoiceInputFromOrder({
      order: args.orderLike,
      customerId: args.customerId,
      settings,
      invoiceNumber,
    });

    const outcome = interpretInvoiceCreate(
      await invoiceCreate(input),
      invoiceNumber
    );
    if (outcome.kind === "created") return outcome.created;
    if (outcome.kind === "error") {
      return {
        ok: false,
        error: outcome.error,
        definitive: outcome.definitive,
      };
    }

    lastError = outcome.lastError;
    const next = await nextInvoiceNumberForRetry(
      args.businessId,
      reserveNumber
    );
    if (!next.ok) return { ok: false, error: next.error, definitive: true };
    invoiceNumber = next.number;
  }

  return {
    ok: false,
    error: `could not assign a unique invoice number after ${MAX_INVOICE_NUMBER_ATTEMPTS} attempts (last error: ${lastError})`,
    definitive: true,
  };
}

type InvoiceFinalization = {
  emailed: boolean;
  emailSkippedReason: string | null;
  paymentRecorded: boolean;
  paymentSkippedReason: string | null;
};

/** Exported for tests (the invoice-ready trigger lives here). */
export async function finalizeInvoice(
  payload: Payload,
  orderId: number | string,
  order: Order,
  settings: WaveSettingsShape,
  businessId: string,
  email: string,
  created: {
    invoiceId: string;
    storedNumber: string;
    viewUrl: string | null;
    pdfUrl: string | null;
    status: WaveInvoiceStatus | null;
  }
): Promise<InvoiceFinalization> {
  // Store the link FIRST — email/payment must never block storing it.
  const updatedOrder = (await payload.update({
    collection: "orders",
    id: orderId,
    overrideAccess: true,
    data: {
      waveInvoiceId: created.invoiceId,
      waveInvoiceNumber: created.storedNumber,
      waveInvoiceNumberClaim: created.storedNumber,
      waveInvoiceUrl: created.viewUrl,
      wavePdfUrl: created.pdfUrl,
      waveInvoicedAt: new Date().toISOString(),
      invoiceStatus: created.status ?? undefined,
    },
  })) as Order | null | undefined;

  const emailResult = await maybeSendInvoiceEmail(
    settings,
    businessId,
    email,
    created.invoiceId
  );

  // Customer invoice email: our own branded template, unless Wave itself
  // emailed the invoice (`emailed === true`). Advisory — never blocks the
  // stored invoice fields.
  if (!emailResult.emailed) {
    try {
      await sendInvoiceReady(payload, updatedOrder ?? order);
    } catch {
      // Advisory only — the invoice fields are already committed.
    }
  }

  if (order.paymentStatus !== "paid") {
    return {
      emailed: emailResult.emailed,
      emailSkippedReason: emailResult.reason,
      paymentRecorded: false,
      paymentSkippedReason: "order is not paid",
    };
  }

  const payment = await recordWavePaymentForOrder(orderId);
  if (!payment.ok) {
    return {
      emailed: emailResult.emailed,
      emailSkippedReason: emailResult.reason,
      paymentRecorded: false,
      paymentSkippedReason: payment.error,
    };
  }

  return {
    emailed: emailResult.emailed,
    emailSkippedReason: emailResult.reason,
    paymentRecorded: true,
    paymentSkippedReason: null,
  };
}

async function reserveInvoiceNumber(
  payload: Payload,
  orderId: number | string,
  invoiceNumber: string,
  mode: "unclaimed" | "claimed"
): Promise<InvoiceNumberReserveResult> {
  const claimedAt = new Date().toISOString();
  const sql =
    mode === "unclaimed"
      ? `UPDATE "orders"
         SET "wave_invoice_id" = $2,
             "wave_invoice_number" = $3,
             "wave_invoice_number_claim" = $3,
             "wave_invoice_claimed_at" = $4
         WHERE "id" = $1
           AND ("wave_invoice_id" IS NULL OR "wave_invoice_id" = '')
         RETURNING "id"`
      : `UPDATE "orders"
         SET "wave_invoice_number" = $2,
             "wave_invoice_number_claim" = $2,
             "wave_invoice_claimed_at" = $3
         WHERE "id" = $1
           AND "wave_invoice_id" = $4
         RETURNING "id"`;
  const values =
    mode === "unclaimed"
      ? [orderId, INVOICE_CLAIM_SENTINEL, invoiceNumber, claimedAt]
      : [orderId, invoiceNumber, claimedAt, INVOICE_CLAIM_SENTINEL];
  const result = await runSlotStatement(payload, sql, values);
  if (result.outcome === "changed") return { kind: "reserved" };
  if (result.outcome === "unique-violation") return { kind: "number-taken" };
  return { kind: "lost" };
}

async function releaseInvoiceClaim(
  payload: Payload,
  orderId: number | string
): Promise<void> {
  // The sentinel guard keeps a release from clobbering a real invoice id
  // written by a finalize that landed concurrently.
  await runSlotStatement(
    payload,
    `UPDATE "orders"
     SET "wave_invoice_id" = '',
         "wave_invoice_number" = '',
         "wave_invoice_number_claim" = NULL,
         "wave_invoice_claimed_at" = NULL
     WHERE "id" = $1
       AND "wave_invoice_id" = $2
     RETURNING "id"`,
    [orderId, INVOICE_CLAIM_SENTINEL]
  );
}

/**
 * Heal an order stuck on the invoice claim sentinel: if a Wave invoice with
 * the stored number exists, it was created by the lost attempt, so adopt its
 * id. Otherwise the claim is stale and is released so the caller can retry.
 */
async function reconcileClaimedInvoice(
  payload: Payload,
  order: Order
): Promise<Order | null> {
  const storedNumber = order.waveInvoiceNumber;
  if (!nonEmptyString(storedNumber)) {
    await releaseInvoiceClaim(payload, order.id);
    return null;
  }

  const settings = await loadWaveSettings(payload);
  const businessId = businessIdFromSettings(settings);

  const entries = await listAllInvoiceEntries(businessId);
  if (entries.skipped || !entries.ok) {
    throw new Error(
      entries.skipped
        ? "Wave invoicing is not enabled/configured"
        : entries.error.message
    );
  }

  const match = entries.data.find(
    (entry) => entry.invoiceNumber === storedNumber
  );
  const ownsInvoice =
    nonEmptyString(order.orderNumber) && match?.poNumber === order.orderNumber;
  if (match && !ownsInvoice) {
    // The number now belongs to a different order — drop the stale claim and
    // let the caller retry with a fresh number.
    await releaseInvoiceClaim(payload, order.id);
    return null;
  }
  if (!match) {
    // Not present in the list yet: Wave's list can lag a just-created invoice,
    // so this is not proof the number was never created. Keep the claim and
    // surface a retry error instead of creating a second invoice.
    const orderLabel = nonEmptyString(order.orderNumber)
      ? order.orderNumber
      : `Order ${order.id}`;
    const claimedAt = nonEmptyString(order.waveInvoiceClaimedAt)
      ? ` (claimed at ${order.waveInvoiceClaimedAt})`
      : "";
    throw new Error(
      `Wave invoice ${storedNumber} for order ${orderLabel}${claimedAt} is still reconciling — it is not in Wave's invoice list yet. Retry in a few minutes; if the invoice was never created, an operator can release the Wave invoice claim from the order.`
    );
  }

  const healed = (await payload.update({
    collection: "orders",
    id: order.id,
    overrideAccess: true,
    data: {
      waveInvoiceId: match.id,
      waveInvoiceNumber: match.invoiceNumber,
      waveInvoiceNumberClaim: match.invoiceNumber,
    },
  })) as Order | null;

  if (!healed) {
    throw new Error(
      "could not reconcile the pending Wave invoice claim — the order update returned no document"
    );
  }

  if (healed.paymentStatus === "paid" && !hasRecordedWavePayment(healed)) {
    await recordWavePaymentForOrder(order.id);
    return (await loadOrder(payload, order.id)) ?? healed;
  }

  return healed;
}

export type ReleaseWaveInvoiceClaimResult =
  | { ok: true; released: true; releasedNumber: string | null }
  | { ok: false; error: string };

/** Keep a claim unreleasable while an invoice creation may still be in flight. */
export const WAVE_INVOICE_CLAIM_RELEASE_GRACE_MS = 10 * 60 * 1000;

/**
 * Operator-confirmed escape hatch for a stuck invoice claim: re-lists Wave by
 * the claim's stored number and releases the claim ONLY when no invoice with
 * that number belongs to this order. If the invoice exists it is adopted
 * instead of released; if Wave's list cannot be read the claim is left intact.
 */
export async function releaseWaveInvoiceClaim(
  orderId: number | string
): Promise<ReleaseWaveInvoiceClaimResult> {
  try {
    const payload = await getPayload({ config });
    const order = await loadOrder(payload, orderId);
    if (!order) return { ok: false, error: "order not found" };
    if (order.waveInvoiceId !== INVOICE_CLAIM_SENTINEL) {
      return {
        ok: false,
        error: "this order has no pending Wave invoice claim to release",
      };
    }

    const storedNumber = order.waveInvoiceNumber;
    if (nonEmptyString(storedNumber)) {
      const settings = await loadWaveSettings(payload);
      const businessId = businessIdFromSettings(settings);
      const entries = await listAllInvoiceEntries(businessId);
      if (entries.skipped) {
        return { ok: false, error: "Wave invoicing is not enabled/configured" };
      }
      if (!entries.ok) return { ok: false, error: entries.error.message };

      const match = entries.data.find(
        (entry) => entry.invoiceNumber === storedNumber
      );
      const ownsInvoice =
        nonEmptyString(order.orderNumber) &&
        match?.poNumber === order.orderNumber;
      if (match && ownsInvoice) {
        const healed = await reconcileClaimedInvoice(payload, order);
        if (healed) {
          return {
            ok: false,
            error: `Wave invoice ${storedNumber} already exists for this order — it was reconciled instead of releasing the claim`,
          };
        }
        return {
          ok: false,
          error: `Wave invoice ${storedNumber} exists in Wave — the claim was not released`,
        };
      }

      const claimedAtMs = nonEmptyString(order.waveInvoiceClaimedAt)
        ? Date.parse(order.waveInvoiceClaimedAt)
        : Number.NaN;
      if (
        Number.isFinite(claimedAtMs) &&
        Date.now() - claimedAtMs < WAVE_INVOICE_CLAIM_RELEASE_GRACE_MS
      ) {
        const graceMinutes = Math.round(
          WAVE_INVOICE_CLAIM_RELEASE_GRACE_MS / 60_000
        );
        return {
          ok: false,
          error: `the Wave invoice claim was stored less than ${graceMinutes} minutes ago (claimed at ${order.waveInvoiceClaimedAt}) and an invoice creation may still be in flight — retry the release after the grace period`,
        };
      }
    }

    await releaseInvoiceClaim(payload, orderId);
    return {
      ok: true,
      released: true,
      releasedNumber: nonEmptyString(storedNumber) ? storedNumber : null,
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "failed to release the Wave invoice claim",
    };
  }
}

type ResolvedOrderForCreate =
  | { kind: "result"; result: CreateWaveInvoiceResult }
  | { kind: "order"; order: Order };

/**
 * Load the order and resolve the already-invoiced / stuck-claim short
 * circuits, returning either a terminal result or the order to proceed with.
 */
async function resolveOrderForCreate(
  payload: Payload,
  orderId: number | string
): Promise<ResolvedOrderForCreate> {
  const order = await loadOrder(payload, orderId);
  if (!order) {
    return { kind: "result", result: { ok: false, error: "order not found" } };
  }

  // Already invoiced (a real Wave id) → short-circuit.
  if (
    nonEmptyString(order.waveInvoiceId) &&
    order.waveInvoiceId !== INVOICE_CLAIM_SENTINEL
  ) {
    return { kind: "result", result: alreadyInvoicedResult(order) };
  }

  if (order.waveInvoiceId !== INVOICE_CLAIM_SENTINEL) {
    return { kind: "order", order };
  }

  // A previous attempt claimed the slot but did not finish. Reconcile it
  // (by the invoice number it stored) before creating anything new.
  const reconciled = await reconcileClaimedInvoice(payload, order);
  if (reconciled) {
    return { kind: "result", result: alreadyInvoicedResult(reconciled) };
  }
  return { kind: "order", order: (await loadOrder(payload, orderId)) ?? order };
}

type PreparedInvoiceOk = Extract<PreparedInvoice, { ok: true }>;

type ClaimedInvoice =
  | { kind: "result"; result: CreateWaveInvoiceResult }
  | { kind: "created"; created: CreatedWaveInvoiceOk };

/**
 * Atomically claim the order's invoice slot and create the Wave invoice with
 * a collision-safe number, returning either a terminal result or the created
 * invoice for finalization.
 */
async function claimAndCreateInvoice(
  payload: Payload,
  orderId: number | string,
  prepared: PreparedInvoiceOk
): Promise<ClaimedInvoice> {
  const candidate = await computeInvoiceCandidate(prepared.businessId);
  if (!candidate.ok) {
    return { kind: "result", result: { ok: false, error: candidate.error } };
  }

  let number = candidate.number;
  let reserved = false;
  for (let attempt = 0; attempt < MAX_INVOICE_NUMBER_ATTEMPTS; attempt += 1) {
    const outcome = await reserveInvoiceNumber(
      payload,
      orderId,
      number,
      "unclaimed"
    );
    if (outcome.kind === "reserved") {
      reserved = true;
      break;
    }
    if (outcome.kind === "number-taken") {
      number = nextInvoiceNumberAfter(number);
      continue;
    }
    const refreshed = await loadOrder(payload, orderId);
    if (
      refreshed &&
      nonEmptyString(refreshed.waveInvoiceId) &&
      refreshed.waveInvoiceId !== INVOICE_CLAIM_SENTINEL
    ) {
      return { kind: "result", result: alreadyInvoicedResult(refreshed) };
    }
    if (refreshed && refreshed.waveInvoiceId === INVOICE_CLAIM_SENTINEL) {
      return {
        kind: "result",
        result: {
          ok: false,
          error:
            "another invoice creation is already in progress for this order",
        },
      };
    }
    number = nextInvoiceNumberAfter(number);
  }
  if (!reserved) {
    return {
      kind: "result",
      result: {
        ok: false,
        error:
          "could not reserve a unique invoice number for this order after retries",
      },
    };
  }

  const created = await createInvoiceWithUniqueNumber(
    {
      businessId: prepared.businessId,
      customerId: prepared.customerId,
      orderLike: prepared.orderLike,
      settings: prepared.settings,
    },
    number,
    async (nextNumber) =>
      reserveInvoiceNumber(payload, orderId, nextNumber, "claimed")
  );

  if (!created.ok) {
    if (created.definitive) {
      await releaseInvoiceClaim(payload, orderId);
    }
    return { kind: "result", result: { ok: false, error: created.error } };
  }

  return { kind: "created", created };
}

/**
 * Create the Wave invoice for an order and store its link. Idempotent and
 * concurrency-safe: an order with a real `waveInvoiceId` never creates a
 * second invoice, a claim sentinel serializes concurrent callers for the same
 * order, and a duplicate invoice number is retried with a fresh number.
 */
export async function createWaveInvoiceForOrder(
  orderId: number | string
): Promise<CreateWaveInvoiceResult> {
  try {
    const payload = await getPayload({ config });

    const resolved = await resolveOrderForCreate(payload, orderId);
    if (resolved.kind === "result") return resolved.result;

    const prepared = await prepareInvoice(payload, resolved.order);
    if (!prepared.ok) return { ok: false, error: prepared.error };

    const claimed = await claimAndCreateInvoice(payload, orderId, prepared);
    if (claimed.kind === "result") return claimed.result;

    const finalization = await finalizeInvoice(
      payload,
      orderId,
      resolved.order,
      prepared.settings,
      prepared.businessId,
      prepared.email,
      claimed.created
    );

    return {
      ok: true,
      alreadyInvoiced: false,
      invoiceId: claimed.created.invoiceId,
      invoiceNumber: claimed.created.storedNumber,
      viewUrl: claimed.created.viewUrl,
      pdfUrl: claimed.created.pdfUrl,
      invoiceStatus: claimed.created.status,
      emailed: finalization.emailed,
      emailSkippedReason: finalization.emailSkippedReason,
      paymentRecorded: finalization.paymentRecorded,
      paymentSkippedReason: finalization.paymentSkippedReason,
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "failed to create the Wave invoice",
    };
  }
}

type ManualPaymentInput =
  | { ok: false; error: string }
  | {
      ok: true;
      businessId: string;
      paymentAccountId: string;
      amount: string;
      paymentDate: string;
      paymentMethod: WavePaymentMethod;
      memo: string | undefined;
    };

function manualPaymentInputForOrder(
  order: Order,
  settings: WaveSettingsShape | null | undefined
): ManualPaymentInput {
  const businessId = settings?.businessId;
  const paymentAccountId = settings?.paymentAccountId;
  if (!nonEmptyString(paymentAccountId)) {
    return {
      ok: false,
      error:
        "Wave invoicing is missing the payment account id — set it in the Wave Invoicing settings",
    };
  }
  if (!nonEmptyString(businessId)) {
    return { ok: false, error: "Wave invoicing is missing the business id" };
  }

  const total = order.totals?.total;
  if (typeof total !== "number" || !Number.isFinite(total)) {
    return {
      ok: false,
      error: "order total is missing; cannot record the payment",
    };
  }

  const paymentDate = order.paidAt
    ? toIsoDate(new Date(order.paidAt))
    : toIsoDate(new Date());
  const memo = [
    nonEmptyString(order.orderNumber) ? order.orderNumber : `Order ${order.id}`,
    nonEmptyString(order.paymentReference) ? order.paymentReference : null,
  ]
    .filter(nonEmptyString)
    .join(" — ");

  return {
    ok: true,
    businessId,
    paymentAccountId,
    amount: moneyToDecimalString(total),
    paymentDate,
    paymentMethod: wavePaymentMethodForProvider(order.paymentProvider),
    memo: memo || undefined,
  };
}

type RecordedWavePayment =
  | { ok: false; error: string; definitive: boolean }
  | { ok: true; paymentId: string | null };

async function performPaymentRecord(
  businessId: string,
  invoiceId: string,
  input: WaveInvoicePaymentCreateManualInput
): Promise<RecordedWavePayment> {
  const result = await invoicePaymentCreateManual(businessId, input);
  if (result.skipped) {
    return {
      ok: false,
      error: "Wave invoicing is not enabled/configured",
      definitive: true,
    };
  }
  if (!result.ok) {
    return { ok: false, error: result.error.message, definitive: false };
  }

  const paymentResult = result.data.invoicePaymentCreateManual;
  if (!paymentResult?.didSucceed) {
    const messages = paymentResult?.inputErrors
      ?.map((error) => error.message)
      .filter(nonEmptyString)
      .join("; ");
    return {
      ok: false,
      error: messages || "Wave failed to record the payment",
      definitive: paymentResult?.didSucceed === false,
    };
  }

  return { ok: true, paymentId: paymentResult.invoicePayment?.id ?? null };
}

async function claimPaymentIntent(
  payload: Payload,
  orderId: number | string,
  attemptedAmount: number
): Promise<boolean> {
  const claimedAt = new Date().toISOString();
  const result = await runSlotStatement(
    payload,
    `UPDATE "orders"
     SET "wave_payment_id" = $2,
         "wave_payment_attempted_amount" = $3,
         "wave_payment_claimed_at" = $4
     WHERE "id" = $1
       AND ("wave_payment_id" IS NULL OR "wave_payment_id" = '')
     RETURNING "id"`,
    [orderId, PAYMENT_INTENT_SENTINEL, attemptedAmount, claimedAt]
  );
  return result.outcome === "changed";
}

async function clearPaymentIntent(
  payload: Payload,
  orderId: number | string
): Promise<void> {
  // The sentinel guard keeps a clear from clobbering a real payment id
  // written by a persist that landed concurrently.
  await runSlotStatement(
    payload,
    `UPDATE "orders"
     SET "wave_payment_id" = '',
         "wave_payment_attempted_amount" = 0,
         "wave_payment_claimed_at" = NULL
     WHERE "id" = $1
       AND "wave_payment_id" = $2
     RETURNING "id"`,
    [orderId, PAYMENT_INTENT_SENTINEL]
  );
}

type PendingPaymentReconciliation =
  | { state: "recorded" }
  | { state: "not-recorded" }
  | { state: "unknown"; error: string };

/**
 * Decide whether a lost payment-record attempt actually landed in Wave.
 * `recordWavePaymentForOrder` always records the order's full total, so a
 * successful (but lost) record leaves the invoice with at least that much
 * paid — even when Wave's own invoice total differs by a cent from the
 * storefront total. Reconcile on the recorded amount, falling back to the
 * terminal status only when Wave returns no amount.
 */
async function reconcilePendingPayment(
  payload: Payload,
  order: Order
): Promise<PendingPaymentReconciliation> {
  const invoiceId = realWaveInvoiceId(order);
  if (!invoiceId) return { state: "not-recorded" };

  const settings = await loadWaveSettings(payload);
  const businessId = businessIdFromSettings(settings);

  const result = await getInvoice(businessId, invoiceId);
  if (result.skipped) {
    return {
      state: "unknown",
      error: "Wave invoicing is not enabled/configured",
    };
  }
  if (!result.ok) return { state: "unknown", error: result.error.message };

  const invoice = result.data.invoice;
  const amountPaid = waveMoneyToNumber(invoice?.amountPaid?.value);
  const storedAttempt = order.wavePaymentAttemptedAmount;
  const attemptTotal =
    typeof storedAttempt === "number" &&
    Number.isFinite(storedAttempt) &&
    storedAttempt > 0
      ? storedAttempt
      : order.totals?.total;

  if (
    amountPaid !== null &&
    typeof attemptTotal === "number" &&
    Number.isFinite(attemptTotal)
  ) {
    return amountPaid >= roundMoney(attemptTotal)
      ? { state: "recorded" }
      : { state: "not-recorded" };
  }

  const status = invoice?.status;
  return status === "PAID" || status === "OVERPAID"
    ? { state: "recorded" }
    : { state: "not-recorded" };
}

/**
 * Reconcile a pending payment intent (a lost attempt may have already
 * recorded the payment). Returns a terminal result when the intent resolved
 * (recorded or unknown), or `null` when it was stale and cleared so the
 * caller can proceed.
 */
async function reconcilePaymentIntent(
  payload: Payload,
  orderId: number | string,
  order: Order
): Promise<RecordWavePaymentResult | null> {
  if (order.wavePaymentId !== PAYMENT_INTENT_SENTINEL) return null;

  const reconciled = await reconcilePendingPayment(payload, order);
  if (reconciled.state === "unknown") {
    return { ok: false, error: reconciled.error };
  }
  if (reconciled.state === "recorded") {
    await payload.update({
      collection: "orders",
      id: orderId,
      overrideAccess: true,
      data: {
        wavePaymentId: "",
        wavePaymentAttemptedAmount: 0,
        wavePaymentClaimedAt: null,
        wavePaymentRecordedAt: new Date().toISOString(),
      },
    });
    return {
      ok: true,
      alreadyRecorded: true,
      paymentId: null,
      invoiceStatus: order.invoiceStatus ?? null,
    };
  }
  const claimedAtMs = nonEmptyString(order.wavePaymentClaimedAt)
    ? Date.parse(order.wavePaymentClaimedAt)
    : Number.NaN;
  if (
    Number.isFinite(claimedAtMs) &&
    Date.now() - claimedAtMs < WAVE_PAYMENT_INTENT_GRACE_MS
  ) {
    return {
      ok: false,
      error:
        "a Wave payment record is already in progress for this order — retry shortly",
    };
  }
  // Stale intent — the lost attempt never recorded it. Clear and continue.
  await clearPaymentIntent(payload, orderId);
  return null;
}

type ManualPaymentInputOk = Extract<ManualPaymentInput, { ok: true }>;

/**
 * Persist intent, record the payment in Wave, then persist the real id +
 * guard. A definitive Wave failure clears the intent so a later retry can
 * record; an ambiguous lost response keeps the intent for reconciliation.
 */
async function recordPaymentToWave(
  payload: Payload,
  orderId: number | string,
  invoiceId: string,
  paymentInput: ManualPaymentInputOk
): Promise<RecordWavePaymentResult> {
  // Persist intent BEFORE the remote call so a retry after a lost response
  // reconciles instead of double-recording.
  const attemptedAmount = roundMoney(Number(paymentInput.amount));
  const claimed = await claimPaymentIntent(payload, orderId, attemptedAmount);
  if (!claimed) {
    const refreshed = await loadOrder(payload, orderId);
    if (refreshed && hasRecordedWavePayment(refreshed)) {
      return {
        ok: true,
        alreadyRecorded: true,
        paymentId: refreshed.wavePaymentId ?? null,
        invoiceStatus: refreshed.invoiceStatus ?? null,
      };
    }
    return {
      ok: false,
      error: "a Wave payment record is already in progress for this order",
    };
  }

  const recorded = await performPaymentRecord(
    paymentInput.businessId,
    invoiceId,
    {
      invoiceId,
      paymentAccountId: paymentInput.paymentAccountId,
      amount: paymentInput.amount,
      paymentDate: paymentInput.paymentDate,
      paymentMethod: paymentInput.paymentMethod,
      exchangeRate: "1",
      memo: paymentInput.memo,
    }
  );
  if (!recorded.ok) {
    if (recorded.definitive) {
      await clearPaymentIntent(payload, orderId);
    }
    return { ok: false, error: recorded.error };
  }

  await payload.update({
    collection: "orders",
    id: orderId,
    overrideAccess: true,
    data: {
      wavePaymentId: recorded.paymentId,
      wavePaymentAttemptedAmount: 0,
      wavePaymentClaimedAt: null,
      wavePaymentRecordedAt: new Date().toISOString(),
    },
  });

  const invoiceStatus = await mirrorInvoiceStatus(
    payload,
    orderId,
    paymentInput.businessId,
    invoiceId
  );

  return {
    ok: true,
    alreadyRecorded: false,
    paymentId: recorded.paymentId,
    invoiceStatus,
  };
}

/**
 * Record the order's payment on its Wave invoice. Idempotent and retry-safe:
 * intent is persisted BEFORE the remote call, so a retry after a lost
 * response reconciles (by reading the now-paid invoice) instead of recording
 * the payment a second time. The order's own `paymentStatus` is never changed
 * here — this only mirrors money onto Wave.
 */
export async function recordWavePaymentForOrder(
  orderId: number | string
): Promise<RecordWavePaymentResult> {
  try {
    const payload = await getPayload({ config });
    const order = await loadOrder(payload, orderId);
    if (!order) return { ok: false, error: "order not found" };

    const invoiceId = realWaveInvoiceId(order);
    if (!invoiceId) {
      return {
        ok: false,
        error: "the order has no Wave invoice to record a payment on",
      };
    }

    if (hasRecordedWavePayment(order)) {
      return {
        ok: true,
        alreadyRecorded: true,
        paymentId: order.wavePaymentId ?? null,
        invoiceStatus: order.invoiceStatus ?? null,
      };
    }

    const reconciled = await reconcilePaymentIntent(payload, orderId, order);
    if (reconciled) return reconciled;

    if (order.paymentStatus !== "paid") {
      return { ok: false, error: "the order is not paid" };
    }

    const settings = await loadWaveSettings(payload);
    const paymentInput = manualPaymentInputForOrder(order, settings);
    if (!paymentInput.ok) return { ok: false, error: paymentInput.error };

    return await recordPaymentToWave(payload, orderId, invoiceId, paymentInput);
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "failed to record the Wave payment",
    };
  }
}

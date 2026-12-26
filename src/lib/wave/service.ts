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
 * - `createWaveInvoiceForOrder` stores nothing partial: the invoice fields are
 *   written only after `invoiceCreate` succeeds. The `waveInvoiceId` guard is
 *   the retry protection — a retry after a lost response cannot create a
 *   second invoice because the order already carries an id.
 * - `recordWavePaymentForOrder` is idempotent via `wavePaymentRecordedAt` /
 *   `wavePaymentId`; a failed payment call never marks the payment recorded.
 */

import { roundMoney } from "@/lib/money";
import { sendInvoiceReady } from "@/lib/emails";
import { clientEmailAddress } from "@/lib/emails/recipient";
import type { Address, Client, Order } from "@/payload-types";
import { getPayload } from "payload";
import config from "../../../payload.config";
import { isWaveEnabled, waveBusinessId, waveConfigured } from "./client";
import {
  buildInvoiceInputFromOrder,
  business,
  computeNextInvoiceNumber,
  customerCreate,
  getInvoice,
  invoiceCreate,
  invoicePaymentCreateManual,
  invoiceSend,
  listCustomersByEmail,
  listRecentInvoiceNumbers,
  moneyToDecimalString,
  toIsoDate,
} from "./queries";
import type {
  WaveAddressInput,
  WaveInvoice,
  WaveInvoiceCreateInput,
  WaveInvoicePaymentCreateManualInput,
  WaveInvoiceSettings,
  WaveInvoiceStatus,
  WavePaymentMethod,
} from "./types";

type Payload = Awaited<ReturnType<typeof getPayload>>;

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
    nonEmptyString(order.wavePaymentId) || order.wavePaymentRecordedAt
  );
}

/** True when creating a Wave invoice for this order is allowed (no id yet). */
export function shouldCreateWaveInvoice(
  order: Pick<Order, "waveInvoiceId"> | null | undefined
): boolean {
  return !nonEmptyString(order?.waveInvoiceId);
}

/** True when a payment should be recorded on the existing Wave invoice. */
export function shouldRecordWavePayment(
  order: WavePaymentGuardShape | null | undefined
): boolean {
  if (!order) return false;
  if (!nonEmptyString(order.waveInvoiceId)) return false;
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
  const invoiceId = order.waveInvoiceId;
  if (!nonEmptyString(invoiceId)) {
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
    if (!nonEmptyString(order.waveInvoiceId)) {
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
    const businessId = nonEmptyString(settings?.businessId)
      ? settings.businessId
      : waveBusinessId();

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
  const businessId = nonEmptyString(settings?.businessId)
    ? settings.businessId
    : waveBusinessId();

  const found = await payload.find({
    collection: "orders",
    where: {
      and: [
        { waveInvoiceId: { exists: true } },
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
    if (!nonEmptyString(order.waveInvoiceId)) continue;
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
      invoiceNumber: string;
      input: WaveInvoiceCreateInput;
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

  const numbers = await listRecentInvoiceNumbers(businessId);
  if (numbers.skipped) {
    return { ok: false, error: "Wave invoicing is not enabled/configured" };
  }
  if (!numbers.ok) return { ok: false, error: numbers.error.message };

  const invoiceNumber = computeNextInvoiceNumber(numbers.data);
  const waveOrder = await toWaveOrderLike(payload, order);
  const input = buildInvoiceInputFromOrder({
    order: waveOrder,
    customerId: customer.customerId,
    settings: toWaveInvoiceSettings(settings),
    invoiceNumber,
  });

  return {
    ok: true,
    settings,
    businessId,
    email,
    customerId: customer.customerId,
    invoiceNumber,
    input,
  };
}

type CreatedWaveInvoice =
  | { ok: false; error: string }
  | {
      ok: true;
      invoiceId: string;
      storedNumber: string;
      viewUrl: string | null;
      pdfUrl: string | null;
      status: WaveInvoiceStatus | null;
    };

async function performInvoiceCreate(
  input: WaveInvoiceCreateInput,
  fallbackNumber: string
): Promise<CreatedWaveInvoice> {
  const created = await invoiceCreate(input);
  if (created.skipped) {
    return { ok: false, error: "Wave invoicing is not enabled/configured" };
  }
  if (!created.ok) return { ok: false, error: created.error.message };

  const createdResult = created.data.invoiceCreate;
  if (!(createdResult?.didSucceed && createdResult.invoice)) {
    const messages = createdResult?.inputErrors
      ?.map((error) => error.message)
      .filter(nonEmptyString)
      .join("; ");
    return {
      ok: false,
      error: messages || "Wave failed to create the invoice",
    };
  }

  const invoice = createdResult.invoice;
  const storedNumber = nonEmptyString(invoice.invoiceNumber)
    ? invoice.invoiceNumber
    : fallbackNumber;
  return {
    ok: true,
    invoiceId: invoice.id,
    storedNumber,
    viewUrl: invoice.viewUrl ?? null,
    pdfUrl: invoice.pdfUrl ?? null,
    status: invoice.status ?? null,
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

/**
 * Create the Wave invoice for an order and store its link. Idempotent: an
 * order that already has a `waveInvoiceId` returns the existing link and never
 * creates a second invoice.
 */
export async function createWaveInvoiceForOrder(
  orderId: number | string
): Promise<CreateWaveInvoiceResult> {
  try {
    const payload = await getPayload({ config });
    const order = await loadOrder(payload, orderId);
    if (!order) return { ok: false, error: "order not found" };

    if (!shouldCreateWaveInvoice(order)) {
      return alreadyInvoicedResult(order);
    }

    const prepared = await prepareInvoice(payload, order);
    if (!prepared.ok) return { ok: false, error: prepared.error };

    const created = await performInvoiceCreate(
      prepared.input,
      prepared.invoiceNumber
    );
    if (!created.ok) return { ok: false, error: created.error };

    const finalization = await finalizeInvoice(
      payload,
      orderId,
      order,
      prepared.settings,
      prepared.businessId,
      prepared.email,
      created
    );

    return {
      ok: true,
      alreadyInvoiced: false,
      invoiceId: created.invoiceId,
      invoiceNumber: created.storedNumber,
      viewUrl: created.viewUrl,
      pdfUrl: created.pdfUrl,
      invoiceStatus: created.status,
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
  | { ok: false; error: string }
  | { ok: true; paymentId: string | null };

async function performPaymentRecord(
  businessId: string,
  invoiceId: string,
  input: WaveInvoicePaymentCreateManualInput
): Promise<RecordedWavePayment> {
  const result = await invoicePaymentCreateManual(businessId, input);
  if (result.skipped) {
    return { ok: false, error: "Wave invoicing is not enabled/configured" };
  }
  if (!result.ok) return { ok: false, error: result.error.message };

  const paymentResult = result.data.invoicePaymentCreateManual;
  if (!paymentResult?.didSucceed) {
    const messages = paymentResult?.inputErrors
      ?.map((error) => error.message)
      .filter(nonEmptyString)
      .join("; ");
    return {
      ok: false,
      error: messages || "Wave failed to record the payment",
    };
  }

  return { ok: true, paymentId: paymentResult.invoicePayment?.id ?? null };
}

/**
 * Record the order's payment on its Wave invoice. Idempotent: an order that
 * already has a recorded Wave payment is a no-op. The order's own
 * `paymentStatus` is never changed here — this only mirrors money onto Wave.
 *
 * `invoicePaymentCreateManual` has no idempotency key: if Wave records the
 * payment but the response is lost (or the follow-up order update fails), the
 * `wavePaymentRecordedAt` / `wavePaymentId` guard is never written, so a
 * retry could double-record the same payment — check Wave before retrying a
 * lost response.
 */
export async function recordWavePaymentForOrder(
  orderId: number | string
): Promise<RecordWavePaymentResult> {
  try {
    const payload = await getPayload({ config });
    const order = await loadOrder(payload, orderId);
    if (!order) return { ok: false, error: "order not found" };

    if (!nonEmptyString(order.waveInvoiceId)) {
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
    if (order.paymentStatus !== "paid") {
      return { ok: false, error: "the order is not paid" };
    }

    const settings = await loadWaveSettings(payload);
    const paymentInput = manualPaymentInputForOrder(order, settings);
    if (!paymentInput.ok) return { ok: false, error: paymentInput.error };

    const recorded = await performPaymentRecord(
      paymentInput.businessId,
      order.waveInvoiceId,
      {
        invoiceId: order.waveInvoiceId,
        paymentAccountId: paymentInput.paymentAccountId,
        amount: paymentInput.amount,
        paymentDate: paymentInput.paymentDate,
        paymentMethod: paymentInput.paymentMethod,
        exchangeRate: "1",
        memo: paymentInput.memo,
      }
    );
    if (!recorded.ok) return { ok: false, error: recorded.error };

    await payload.update({
      collection: "orders",
      id: orderId,
      overrideAccess: true,
      data: {
        wavePaymentId: recorded.paymentId,
        wavePaymentRecordedAt: new Date().toISOString(),
      },
    });

    const invoiceStatus = await mirrorInvoiceStatus(
      payload,
      orderId,
      paymentInput.businessId,
      order.waveInvoiceId
    );

    return {
      ok: true,
      alreadyRecorded: false,
      paymentId: recorded.paymentId,
      invoiceStatus,
    };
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

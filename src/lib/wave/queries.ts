/**
 * Wave GraphQL operations — every document in one place, one typed wrapper
 * per operation, and the pure order -> invoice-input builders.
 *
 * All shapes follow Wave's public GraphQL schema. No operation creates
 * an invoice in this slice; these are the typed call surfaces the next slice
 * wires into the order-confirmed flow. Every wrapper goes through
 * `runWaveOperation`, so with invoicing off/unconfigured each returns
 * `{ skipped: true }` and never hits the network.
 */

import { roundMoney } from "@/lib/checkout";
import {
  type WaveOperationOptions,
  type WaveOperationResult,
  runWaveOperation,
} from "./client";
import type {
  BusinessData,
  CustomerCreateData,
  InvoiceApproveData,
  InvoiceCreateData,
  InvoiceData,
  InvoicePaymentCreateManualData,
  InvoiceSendData,
  ListCustomersByEmailData,
  ListInvoicesData,
  ProductsData,
  SalesTaxesData,
  WaveCustomerCreateInput,
  WaveInvoiceApproveInput,
  WaveInvoiceCreateInput,
  WaveInvoiceItemInput,
  WaveInvoicePaymentCreateManualInput,
  WaveInvoiceSendInput,
  WaveInvoiceSettings,
  WaveOrderLike,
} from "./types";

const DOCUMENTS = {
  listCustomersByEmail: /* GraphQL */ `
    query WaveListCustomersByEmail($businessId: ID!, $email: String) {
      business(id: $businessId) {
        customers(email: $email) {
          edges {
            node {
              id
              name
              email
            }
          }
        }
      }
    }
  `,
  customerCreate: /* GraphQL */ `
    mutation WaveCustomerCreate($input: CustomerCreateInput!) {
      customerCreate(input: $input) {
        didSucceed
        inputErrors {
          message
          code
          path
        }
        customer {
          id
        }
      }
    }
  `,
  products: /* GraphQL */ `
    query WaveProducts($businessId: ID!) {
      business(id: $businessId) {
        products {
          edges {
            node {
              id
              name
              description
              unitPrice
            }
          }
        }
      }
    }
  `,
  salesTaxes: /* GraphQL */ `
    query WaveSalesTaxes($businessId: ID!) {
      business(id: $businessId) {
        salesTaxes {
          edges {
            node {
              id
              name
              abbreviation
              rate
            }
          }
        }
      }
    }
  `,
  invoiceCreate: /* GraphQL */ `
    mutation WaveInvoiceCreate($input: InvoiceCreateInput!) {
      invoiceCreate(input: $input) {
        didSucceed
        inputErrors {
          message
          code
          path
        }
        invoice {
          id
          invoiceNumber
          status
          pdfUrl
          viewUrl
          total {
            value
          }
          taxTotal {
            value
          }
          amountDue {
            value
          }
        }
      }
    }
  `,
  invoiceApprove: /* GraphQL */ `
    mutation WaveInvoiceApprove($input: InvoiceApproveInput!) {
      invoiceApprove(input: $input) {
        didSucceed
        inputErrors {
          message
          code
          path
        }
      }
    }
  `,
  invoiceSend: /* GraphQL */ `
    mutation WaveInvoiceSend($input: InvoiceSendInput!) {
      invoiceSend(input: $input) {
        didSucceed
        inputErrors {
          message
          code
          path
        }
      }
    }
  `,
  invoicePaymentCreateManual: /* GraphQL */ `
    mutation WaveInvoicePaymentCreateManual($input: InvoicePaymentCreateManualInput!) {
      invoicePaymentCreateManual(input: $input) {
        invoicePayment {
          id
        }
        didSucceed
        inputErrors {
          message
          code
          path
        }
      }
    }
  `,
  invoice: /* GraphQL */ `
    query WaveInvoice($id: ID!) {
      invoice(id: $id) {
        id
        invoiceNumber
        status
        pdfUrl
        viewUrl
        total {
          value
        }
        taxTotal {
          value
        }
        amountDue {
          value
        }
        amountPaid {
          value
        }
        lastSentAt
        lastViewedAt
      }
    }
  `,
  listInvoices: /* GraphQL */ `
    query WaveListInvoices($businessId: ID!, $page: Int, $pageSize: Int) {
      business(id: $businessId) {
        invoices(page: $page, pageSize: $pageSize) {
          pageInfo {
            currentPage
            totalPages
            totalCount
          }
          edges {
            node {
              id
              invoiceNumber
            }
          }
        }
      }
    }
  `,
  business: /* GraphQL */ `
    query WaveBusiness($businessId: ID!) {
      business(id: $businessId) {
        id
        emailSendEnabled
      }
    }
  `,
} as const;

/** Find an existing Wave customer by email (dedupe before create). */
export function listCustomersByEmail(
  businessId: string,
  email: string | null | undefined,
  options: WaveOperationOptions = {}
): Promise<WaveOperationResult<ListCustomersByEmailData>> {
  return runWaveOperation(
    DOCUMENTS.listCustomersByEmail,
    { businessId, email },
    { ...options, businessId: options.businessId ?? businessId }
  );
}

/** Create (or upsert by dedupe) a Wave customer. */
export function customerCreate(
  input: WaveCustomerCreateInput,
  options: WaveOperationOptions = {}
): Promise<WaveOperationResult<CustomerCreateData>> {
  return runWaveOperation(
    DOCUMENTS.customerCreate,
    { input },
    { ...options, businessId: options.businessId ?? input.businessId }
  );
}

/** Look up the business's products (the one generic "Print order" product). */
export function products(
  businessId: string,
  options: WaveOperationOptions = {}
): Promise<WaveOperationResult<ProductsData>> {
  return runWaveOperation(
    DOCUMENTS.products,
    { businessId },
    { ...options, businessId: options.businessId ?? businessId }
  );
}

/** Look up the business's sales taxes (HST 13%, GST 5%, …). */
export function salesTaxes(
  businessId: string,
  options: WaveOperationOptions = {}
): Promise<WaveOperationResult<SalesTaxesData>> {
  return runWaveOperation(
    DOCUMENTS.salesTaxes,
    { businessId },
    { ...options, businessId: options.businessId ?? businessId }
  );
}

/** Create the invoice (no invoice is created in this slice — call surface only). */
export function invoiceCreate(
  input: WaveInvoiceCreateInput,
  options: WaveOperationOptions = {}
): Promise<WaveOperationResult<InvoiceCreateData>> {
  return runWaveOperation(
    DOCUMENTS.invoiceCreate,
    { input },
    { ...options, businessId: options.businessId ?? input.businessId }
  );
}

/** Approve a DRAFT invoice. */
export function invoiceApprove(
  businessId: string,
  input: WaveInvoiceApproveInput,
  options: WaveOperationOptions = {}
): Promise<WaveOperationResult<InvoiceApproveData>> {
  return runWaveOperation(
    DOCUMENTS.invoiceApprove,
    { input },
    { ...options, businessId: options.businessId ?? businessId }
  );
}

/** Email the invoice (requires `Business.emailSendEnabled`). */
export function invoiceSend(
  businessId: string,
  input: WaveInvoiceSendInput,
  options: WaveOperationOptions = {}
): Promise<WaveOperationResult<InvoiceSendData>> {
  return runWaveOperation(
    DOCUMENTS.invoiceSend,
    { input },
    { ...options, businessId: options.businessId ?? businessId }
  );
}

/** Record a manual payment (e.g. an e-transfer that landed). */
export function invoicePaymentCreateManual(
  businessId: string,
  input: WaveInvoicePaymentCreateManualInput,
  options: WaveOperationOptions = {}
): Promise<WaveOperationResult<InvoicePaymentCreateManualData>> {
  return runWaveOperation(
    DOCUMENTS.invoicePaymentCreateManual,
    { input },
    { ...options, businessId: options.businessId ?? businessId }
  );
}

/** Read one invoice (status mirror pull). */
export function getInvoice(
  businessId: string,
  id: string,
  options: WaveOperationOptions = {}
): Promise<WaveOperationResult<InvoiceData>> {
  return runWaveOperation(
    DOCUMENTS.invoice,
    { id },
    { ...options, businessId: options.businessId ?? businessId }
  );
}

/** List invoices one page at a time (used to continue the `GEM-Invoice-####` series). */
export function listInvoices(
  businessId: string,
  page: number,
  pageSize: number,
  options: WaveOperationOptions = {}
): Promise<WaveOperationResult<ListInvoicesData>> {
  return runWaveOperation(
    DOCUMENTS.listInvoices,
    { businessId, page, pageSize },
    { ...options, businessId: options.businessId ?? businessId }
  );
}

/** Read the Wave business (for `emailSendEnabled`). */
export function business(
  businessId: string,
  options: WaveOperationOptions = {}
): Promise<WaveOperationResult<BusinessData>> {
  return runWaveOperation(
    DOCUMENTS.business,
    { businessId },
    { ...options, businessId: options.businessId ?? businessId }
  );
}

const INVOICE_LIST_PAGE_SIZE = 100;

/**
 * Collect every invoice number the business has, paginating page by page.
 * Returns the raw strings so the pure `computeNextInvoiceNumber` stays the
 * only place the `GEM-Invoice-####` sequence is decided.
 */
export async function listRecentInvoiceNumbers(
  businessId: string,
  options: WaveOperationOptions = {}
): Promise<WaveOperationResult<string[]>> {
  const numbers: string[] = [];
  let page = 1;
  let totalPages = 1;

  for (let i = 0; i < 100; i += 1) {
    const result = await listInvoices(
      businessId,
      page,
      INVOICE_LIST_PAGE_SIZE,
      options
    );
    if (result.skipped) return { skipped: true };
    if (!result.ok) return result;

    const invoices = result.data.business?.invoices;
    for (const edge of invoices?.edges ?? []) {
      const number = edge.node.invoiceNumber;
      if (typeof number === "string" && number.trim().length > 0) {
        numbers.push(number);
      }
    }

    totalPages = invoices?.pageInfo?.totalPages ?? 1;
    if (page >= totalPages) break;
    page += 1;
  }

  return { skipped: false, ok: true, data: numbers };
}

// ── Order -> invoice input builders (pure, unit-tested) ─────────────────────

/** `YYYY-MM-DD` from a Date (UTC, so the date never shifts across timezones). */
export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` shifted by `days` (UTC). */
export function addDaysToIsoDate(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return toIsoDate(date);
}

/**
 * Wave serializes its `Decimal` scalar as a string. Money is fixed-point with
 * two decimals ("12.34"); quantities keep their natural decimal form ("1").
 */
export function moneyToDecimalString(value: number): string {
  return roundMoney(value).toFixed(2);
}

export function quantityToDecimalString(value: number): string {
  return String(Number.isFinite(value) ? value : 0);
}

/** `GEM-Invoice-0001` from a single sequence number (zero-padded to 4 digits). */
export function formatInvoiceNumber(sequence: number): string {
  return `GEM-Invoice-${String(sequence).padStart(4, "0")}`;
}

/**
 * Next sequence in the `GEM-Invoice-####` series: the maximum existing
 * matching sequence plus one. Numbers that do not match the prefix are
 * ignored. When nothing matches the series starts at `GEM-Invoice-0001`.
 *
 * The series is the captain's decision (see README "Wave invoicing"): the
 * existing Wave invoices are `GEM-Invoice-0526`, `GEM-Invoice-0525`, … and
 * Wave's "largest + 1" auto-numbering cannot parse the prefix, so the number
 * is always passed explicitly on `invoiceCreate`.
 */
export function computeNextInvoiceNumber(
  existingInvoiceNumbers: string[]
): string {
  const pattern = /^GEM-Invoice-(\d+)$/;
  let maxSequence = 0;
  for (const number of existingInvoiceNumbers) {
    const match = pattern.exec(number);
    if (!match) continue;
    const sequence = Number.parseInt(match[1], 10);
    if (Number.isInteger(sequence) && sequence > maxSequence) {
      maxSequence = sequence;
    }
  }
  return formatInvoiceNumber(maxSequence + 1);
}

/**
 * Build the Wave invoice line items from an order: one item per print line
 * (quantity 1 × the server's pre-tax `lineTotal`, so Wave never re-multiplies
 * a number the customer already saw), plus a single "Design service" line for
 * the summed design fees and a "Delivery" line for shipping. Every line
 * carries the HST sales-tax id explicitly so Wave never falls back to a
 * product default.
 */
export function buildInvoiceItems(
  order: WaveOrderLike,
  settings: Pick<WaveInvoiceSettings, "productId" | "hstSalesTaxId">
): WaveInvoiceItemInput[] {
  const tax = [{ salesTaxId: settings.hstSalesTaxId }];

  const items: WaveInvoiceItemInput[] = order.items.map((line) => ({
    productId: settings.productId,
    description: line.description,
    quantity: quantityToDecimalString(1),
    unitPrice: moneyToDecimalString(line.lineTotal),
    taxes: tax,
  }));

  const designFeeTotal = roundMoney(
    order.items.reduce((sum, line) => sum + Math.max(0, line.designFee ?? 0), 0)
  );
  if (designFeeTotal > 0) {
    items.push({
      productId: settings.productId,
      description: "Design service",
      quantity: quantityToDecimalString(1),
      unitPrice: moneyToDecimalString(designFeeTotal),
      taxes: tax,
    });
  }

  const shipping = roundMoney(order.shipping ?? 0);
  if (shipping > 0) {
    items.push({
      productId: settings.productId,
      description: "Delivery",
      quantity: quantityToDecimalString(1),
      unitPrice: moneyToDecimalString(shipping),
      taxes: tax,
    });
  }

  return items;
}

export type BuildInvoiceInputArgs = {
  order: WaveOrderLike;
  customerId: string;
  settings: WaveInvoiceSettings;
  /**
   * The explicit `GEM-Invoice-####` number (from `computeNextInvoiceNumber`).
   * Always passed so Wave never falls back to auto-numbering.
   */
  invoiceNumber: string;
  /** Issue date; defaults to today (UTC). */
  invoiceDate?: string;
  /** Due date; defaults to `invoiceDate + settings.dueDays`. */
  dueDate?: string;
  memo?: string;
  status?: "DRAFT" | "SAVED";
};

/**
 * Build `InvoiceCreateInput` from an order + the `wave-settings` global.
 *
 * - `poNumber` = the order number (the order id is the retry-matching key).
 * - `invoiceNumber` = the explicit next `GEM-Invoice-####` number.
 * - `currency` is "CAD".
 */
export function buildInvoiceInputFromOrder(
  args: BuildInvoiceInputArgs
): WaveInvoiceCreateInput {
  const invoiceDate = args.invoiceDate ?? toIsoDate(new Date());
  const dueDate =
    args.dueDate ?? addDaysToIsoDate(invoiceDate, args.settings.dueDays);

  return {
    businessId: args.settings.businessId,
    customerId: args.customerId,
    status: args.status ?? "SAVED",
    currency: "CAD",
    exchangeRate: "1",
    invoiceNumber: args.invoiceNumber,
    poNumber: args.order.orderNumber,
    invoiceDate,
    dueDate,
    items: buildInvoiceItems(args.order, args.settings),
    memo: args.memo,
  };
}

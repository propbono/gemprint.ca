/**
 * Wave GraphQL domain types.
 *
 * These mirror Wave's public GraphQL schema (documented in Wave's API
 * Reference and dumped live via schema introspection). They are the
 * shapes the `queries.ts` operations send and receive, nothing more. Wave's
 * `ID`s (business, customer, sales tax, product, account) are opaque strings —
 * treat them as-is and never parse them.
 */

/** An opaque Wave GraphQL id (base64-encoded; do not parse). */
export type WaveId = string;

export type WaveCustomer = {
  id: WaveId;
  name?: string | null;
  email?: string | null;
};

export type WaveProduct = {
  id: WaveId;
  name?: string | null;
  description?: string | null;
  /** Pre-tax unit price as Wave reports it. */
  unitPrice?: string | number | null;
};

export type WaveSalesTax = {
  id: WaveId;
  name?: string | null;
  abbreviation?: string | null;
  /** Decimal rate, e.g. 0.13 for HST. */
  rate?: string | number | null;
};

/** Wave's `Money` scalar — `value` is the numeric amount as a string/number. */
export type WaveMoney = {
  value?: string | number | null;
  currency?: string | null;
};

/**
 * `invoice.status` — the single source of truth for the order's INVOICE axis.
 * `orders.invoiceStatus` mirrors these values (plus the local `none`).
 */
export type WaveInvoiceStatus =
  | "DRAFT"
  | "SAVED"
  | "UNSENT"
  | "SENT"
  | "VIEWED"
  | "PARTIAL"
  | "PAID"
  | "UNPAID"
  | "OVERDUE"
  | "OVERPAID";

export type WaveInvoice = {
  id: WaveId;
  invoiceNumber?: string | null;
  status?: WaveInvoiceStatus | null;
  pdfUrl?: string | null;
  viewUrl?: string | null;
  total?: WaveMoney | null;
  taxTotal?: WaveMoney | null;
  amountDue?: WaveMoney | null;
  amountPaid?: WaveMoney | null;
  lastSentAt?: string | null;
  lastViewedAt?: string | null;
};

/** A GraphQL `inputErrors` entry returned by Wave mutations. */
export type WaveInputError = {
  message?: string | null;
  code?: string | null;
  path?: string[] | null;
};

export type WaveConnection<T> = {
  edges?: { node: T }[] | null;
};

export type WaveAddressInput = {
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  provinceCode?: string | null;
  postalCode?: string | null;
  countryCode?: string | null;
};

export type WaveCustomerCreateInput = {
  businessId: WaveId;
  name: string;
  email?: string | null;
  phone?: string | null;
  currency?: string | null;
  address?: WaveAddressInput | null;
  shippingDetails?: {
    name?: string | null;
    address?: WaveAddressInput | null;
    phone?: string | null;
    instructions?: string | null;
  } | null;
};

export type WaveInvoiceItemInput = {
  /** Required by Wave; Gemprint always uses the one generic product. */
  productId: WaveId;
  description?: string | null;
  /** Wave's `Decimal` scalar serializes as a string. */
  quantity?: string | null;
  /** Pre-tax unit price (CAD) — Wave's `Decimal` scalar serializes as a string. */
  unitPrice?: string | null;
  /** `undefined` falls back to the product's default tax — always set explicitly. */
  taxes?: { salesTaxId: WaveId }[] | null;
};

/**
 * `InvoiceCreateInput`. `invoiceNumber` is passed explicitly by Gemprint so
 * the `GEM-Invoice-####` series continues deterministically (Wave's
 * "largest + 1" auto-numbering cannot parse the `GEM-Invoice-` prefix). The
 * order number travels in `poNumber`.
 */
export type WaveInvoiceCreateInput = {
  businessId: WaveId;
  customerId: WaveId;
  status?: "DRAFT" | "SAVED" | null;
  currency?: string | null;
  /** Wave's `Decimal` scalar: "1" for the home currency (CAD). */
  exchangeRate: string;
  invoiceNumber?: string | null;
  poNumber?: string | null;
  invoiceDate?: string | null;
  dueDate?: string | null;
  items: WaveInvoiceItemInput[];
  memo?: string | null;
  footer?: string | null;
};

export type WaveInvoiceApproveInput = {
  invoiceId: WaveId;
};

export type WaveInvoiceSendInput = {
  invoiceId: WaveId;
  to: string[];
  subject?: string | null;
  message?: string | null;
  attachPDF?: boolean | null;
};

export type WavePaymentMethod =
  | "BANK_TRANSFER"
  | "CASH"
  | "CHEQUE"
  | "CREDIT_CARD"
  | "OTHER"
  | "PAYPAL"
  | "UNSPECIFIED";

export type WaveInvoicePaymentCreateManualInput = {
  invoiceId: WaveId;
  paymentAccountId: WaveId;
  /** Gross amount in CAD — Wave's `Decimal` scalar serializes as a string. */
  amount: string;
  /** Payment date — Wave's `Date` scalar (ISO date string). */
  paymentDate: string;
  /** Wave's `InvoicePaymentMethod` enum. */
  paymentMethod: WavePaymentMethod;
  /** Wave's `Decimal` scalar — "1" for the home currency (CAD). */
  exchangeRate: string;
  memo?: string | null;
};

// ── GraphQL response shapes ─────────────────────────────────────────────────

export type ListCustomersByEmailData = {
  business?: {
    customers?: WaveConnection<WaveCustomer> | null;
  } | null;
};

export type CustomerCreateData = {
  customerCreate?: {
    didSucceed?: boolean | null;
    inputErrors?: WaveInputError[] | null;
    customer?: { id: WaveId } | null;
  } | null;
};

export type ProductsData = {
  business?: { products?: WaveConnection<WaveProduct> | null } | null;
};

export type SalesTaxesData = {
  business?: { salesTaxes?: WaveConnection<WaveSalesTax> | null } | null;
};

export type InvoiceCreateData = {
  invoiceCreate?: {
    didSucceed?: boolean | null;
    inputErrors?: WaveInputError[] | null;
    invoice?: WaveInvoice | null;
  } | null;
};

export type InvoiceApproveData = {
  invoiceApprove?: {
    didSucceed?: boolean | null;
    inputErrors?: WaveInputError[] | null;
  } | null;
};

export type InvoiceSendData = {
  invoiceSend?: {
    didSucceed?: boolean | null;
    inputErrors?: WaveInputError[] | null;
  } | null;
};

export type InvoicePaymentCreateManualData = {
  invoicePaymentCreateManual?: {
    didSucceed?: boolean | null;
    inputErrors?: WaveInputError[] | null;
    invoicePayment?: { id: WaveId } | null;
  } | null;
};

export type InvoiceData = {
  invoice?: WaveInvoice | null;
};

export type ListInvoicesData = {
  business?: {
    invoices?: {
      pageInfo?: {
        currentPage?: number | null;
        totalPages?: number | null;
        totalCount?: number | null;
      } | null;
      edges?:
        | {
            node: {
              id: WaveId;
              invoiceNumber?: string | null;
              poNumber?: string | null;
            };
          }[]
        | null;
    } | null;
  } | null;
};

export type BusinessData = {
  business?: {
    id?: WaveId | null;
    emailSendEnabled?: boolean | null;
  } | null;
};

// ── Order -> invoice input builder shapes ───────────────────────────────────

/** One order line, reduced to the fields the invoice builder needs. */
export type WaveOrderLine = {
  /** Human-readable line label shown on the invoice, e.g. "Business Cards". */
  description: string;
  /** Pre-tax print total for this line's quantity, CAD (already rounded). */
  lineTotal: number;
  /** Optional "Design it for me" fee (CAD); invoiced as one separate line. */
  designFee?: number | null;
};

/** The subset of an order the invoice builder needs (server-computed totals). */
export type WaveOrderLike = {
  orderNumber: string;
  items: WaveOrderLine[];
  /** Pre-tax delivery/shipping total, CAD (0/omitted = pickup). */
  shipping?: number | null;
  /** Order-level discount applied to the merchandise subtotal, CAD. */
  discount?: number | null;
};

/** The Wave settings the invoice builder needs (from the `wave-settings` global). */
export type WaveInvoiceSettings = {
  businessId: WaveId;
  productId: WaveId;
  hstSalesTaxId: WaveId;
  dueDays: number;
};

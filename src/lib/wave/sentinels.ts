/**
 * Claim sentinels written to `waveInvoiceId` / `wavePaymentId` to serialize
 * one order's remote create/record across concurrent callers. They are
 * distinct strings that can never collide with a real Wave id (which is
 * base64), and a *released* slot is written back as the empty string (never
 * null, because the `preserveReadOnlyOrderFields` hook restores null → the
 * original value) — the guards read the empty string as unclaimed.
 */
export const INVOICE_CLAIM_SENTINEL = "__wave_invoice_claim__";
export const PAYMENT_INTENT_SENTINEL = "__wave_payment_intent__";

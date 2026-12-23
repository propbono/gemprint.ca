/**
 * Wave invoicing.
 *
 * Public surface: the feature-gated GraphQL client (`client.ts`), the typed
 * operations + invoice-input builders (`queries.ts`), and the domain types
 * (`types.ts`). The create/record-payment orchestration lives in `service.ts`
 * (imported directly, not re-exported here). With `WAVE_INVOICING_ENABLED` off
 * or unconfigured every operation is a `{ skipped: true }` no-op.
 */

export * from "./client";
export * from "./queries";
export * from "./types";

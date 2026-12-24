/**
 * Pure Interac e-Transfer configuration helpers.
 *
 * Kept separate from `providers/interac.ts` (which imports the Payload config
 * for `getPayload`) so customer email templates can read the receiving address
 * without dragging `payload.config` into the template/server-hook import graph.
 */

/** Gemprint's Interac e-Transfer receiving address (auto-deposit is ON). */
export const DEFAULT_INTERAC_ETRANSFER_EMAIL = "maimuna.gabeyre@gemprint.ca";

export function interacReceiverEmail(
  env: Record<string, string | undefined> = process.env
): string {
  const email = (env.INTERAC_ETRANSFER_EMAIL ?? "").trim();
  return email === "" ? DEFAULT_INTERAC_ETRANSFER_EMAIL : email;
}

import { roundMoney } from "@/lib/checkout";
import { getPayload } from "payload";
import config from "../../../../payload.config";
import type {
  PaymentInstructions,
  PaymentOrder,
  PaymentProvider,
  PaymentStartContext,
  PaymentStartResult,
} from "../types";

/**
 * Interac e-Transfer provider — the manual rail.
 *
 * There is no gateway session and no webhook: the customer sends an Interac
 * e-Transfer from their own bank to Gemprint's receiving email, puts the order
 * number in the transfer's message/memo field, and an operator confirms the
 * arrival (the `operatorPaymentConfirmed` checkbox on the order) which calls
 * the shared `markOrderPaid` convergence point.
 *
 * `start()` therefore creates nothing remote: it records the rail on the order
 * (`paymentProvider: "interac"`, `paymentStatus: "pending"`) and returns the
 * instructions the confirmation page renders (recipient, exact amount, memo
 * reference, auto-deposit note, and what happens next).
 */

export const INTERAC_PROVIDER_ID = "interac";

/** Gemprint's Interac e-Transfer receiving address (auto-deposit is ON). */
export const DEFAULT_INTERAC_ETRANSFER_EMAIL = "maimuna.gabeyre@gemprint.ca";

/**
 * Interac e-Transfer is on by default (it needs no third-party credentials —
 * the receiving email is the whole configuration). `INTERAC_ETRANSFER_ENABLED`
 * can turn it off: "false" / "0" disables it, any other non-empty value (or an
 * unset value) keeps it on. The global `PAYMENTS_ENABLED` dark-kill switch also
 * disables it when set to "false" / "0". `INTERAC_ETRANSFER_EMAIL` overrides
 * the receiver.
 */
export function interacEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  const globalFlag = env.PAYMENTS_ENABLED;
  if (globalFlag != null && globalFlag.trim() !== "") {
    const normalizedGlobal = globalFlag.trim().toLowerCase();
    if (normalizedGlobal === "false" || normalizedGlobal === "0") {
      return false;
    }
  }
  const flag = env.INTERAC_ETRANSFER_ENABLED;
  if (flag == null || flag.trim() === "") return true;
  const normalized = flag.trim().toLowerCase();
  return normalized !== "false" && normalized !== "0";
}

export function interacReceiverEmail(
  env: Record<string, string | undefined> = process.env
): string {
  const email = (env.INTERAC_ETRANSFER_EMAIL ?? "").trim();
  return email === "" ? DEFAULT_INTERAC_ETRANSFER_EMAIL : email;
}

/** Format a dollar amount the way the customer should send it. */
export function formatCadAmount(dollars: number): string {
  return `$${roundMoney(dollars).toFixed(2)} CAD`;
}

export type InteracPaymentDetails = {
  /** Where the customer sends the e-Transfer. */
  email: string;
  /** The order number the customer must put in the transfer memo. */
  orderNumber: string;
  /** The exact server-computed order total, or null when it is missing. */
  amount: number | null;
  /** The amount as shown to the customer, e.g. "$150.86 CAD". */
  amountLabel: string;
};

/** The minimal order shape the instructions need (a full Order satisfies it). */
export type InteracOrderInput = {
  orderNumber: string;
  totals?: { total?: number | null } | null;
};

/**
 * The structured Interac instructions for an order. Shared by the provider's
 * `start()` (the plain-text `PaymentInstructions`) and the confirmation page
 * (the rendered instructions block), so both always agree.
 */
export function buildInteracDetails(
  order: InteracOrderInput,
  env: Record<string, string | undefined> = process.env
): InteracPaymentDetails {
  const email = interacReceiverEmail(env);
  const total = order.totals?.total;
  const amount =
    typeof total === "number" && Number.isFinite(total)
      ? roundMoney(total)
      : null;
  return {
    email,
    orderNumber: order.orderNumber,
    amount,
    amountLabel:
      amount == null
        ? "the order total shown on your order"
        : formatCadAmount(amount),
  };
}

/** The full instructions as one plain-text block (copyable / printable). */
export function interacInstructionsText(
  details: InteracPaymentDetails
): string {
  return [
    `Send ${details.amountLabel} by Interac e-Transfer to ${details.email}.`,
    `Put your order number ${details.orderNumber} in the message (memo) field.`,
    "Auto-deposit is on — no security question or answer is needed.",
    "We mark your order paid when your e-Transfer arrives; production starts then.",
  ].join("\n");
}

export function buildInteracInstructions(
  order: PaymentOrder,
  env: Record<string, string | undefined> = process.env
): PaymentInstructions {
  const details = buildInteracDetails(order, env);
  return {
    instructions: interacInstructionsText(details),
    referenceCode: details.orderNumber,
    payee: details.email,
  };
}

/**
 * Record the manual rail on the order: `paymentProvider: "interac"` and (when
 * not already paid) `paymentStatus: "pending"`. No remote session exists.
 */
async function persistPending(order: PaymentOrder): Promise<boolean> {
  try {
    const payload = await getPayload({ config });
    await payload.update({
      collection: "orders",
      id: order.id,
      overrideAccess: true,
      data: {
        paymentProvider: INTERAC_PROVIDER_ID,
        paymentStatus: "pending",
      },
    });
    return true;
  } catch {
    return false;
  }
}

async function start(
  order: PaymentOrder,
  _ctx: PaymentStartContext
): Promise<PaymentStartResult> {
  const total = order.totals?.total;
  if (typeof total !== "number" || !Number.isFinite(total)) {
    return {
      kind: "error",
      message: "Your order total is missing — please contact us.",
    };
  }

  const stored = await persistPending(order);
  if (!stored) {
    return {
      kind: "error",
      message:
        "We could not set up your Interac e-Transfer — please try again.",
    };
  }

  return {
    kind: "instructions",
    reference: order.orderNumber,
    instructions: buildInteracInstructions(order),
  };
}

export const interacProvider: PaymentProvider = {
  id: INTERAC_PROVIDER_ID,
  label: "Interac e-Transfer",
  description:
    "Send an e-Transfer from your online banking. We mark your order paid when it arrives.",
  mode: "manual",
  enabled: () => interacEnabled(),
  start,
  // Manual rail: no webhook. Operators confirm receipt on the order.
};

import type { CollectionBeforeChangeHook } from "payload";
import { ValidationError } from "payload";

/**
 * The intended JOB lifecycle for an order (documented here so the constraint
 * stays readable even though the `jobStatus` select lives on the `orders`
 * collection):
 *
 *   quote -> paid -> sent_to_sinalite -> in_production -> shipped -> delivered
 *
 * Exceptions (matching data/gemprint-order-status-research/report.md §6.5):
 * - `cancelled` is terminal and reachable from any non-terminal, non-cancelled
 *   status.
 * - `on_hold` pauses the job. Entering it stores the previous status in
 *   `statusBeforeHold`; resuming restores that status.
 * - A one-step backward move (e.g. shipped -> in_production) is allowed so an
 *   operator can correct a mis-click. Customers can never update an order.
 */

export type JobStatus =
  | "quote"
  | "paid"
  | "sent_to_sinalite"
  | "in_production"
  | "shipped"
  | "delivered"
  | "on_hold"
  | "cancelled";

const FORWARD_FLOW: JobStatus[] = [
  "quote",
  "paid",
  "sent_to_sinalite",
  "in_production",
  "shipped",
  "delivered",
];

const TERMINAL: JobStatus[] = ["cancelled"];

export type JobStatusTransitionInput = {
  previousStatus?: string | null;
  nextStatus?: string | null;
  /** The status stored when the order was put on hold, if any. */
  statusBeforeHold?: string | null;
  /** `users` (operators) may correct a status by one step backward. */
  actorCollection?: string | null;
};

export type JobStatusTransitionResult =
  | { ok: true; statusBeforeHold?: string | null }
  | { ok: false; message: string };

function validateOnHoldResume(
  statusBeforeHold: string | null | undefined,
  to: JobStatus | null
): JobStatusTransitionResult {
  if (to === "cancelled") {
    return { ok: true, statusBeforeHold: null };
  }

  if (!statusBeforeHold) {
    return {
      ok: false,
      message:
        "Cannot resume an on-hold order without a stored previous status.",
    };
  }

  if (to !== statusBeforeHold) {
    return {
      ok: false,
      message: `Cannot resume an on-hold order to "${to}"; it must return to "${statusBeforeHold}" or be cancelled.`,
    };
  }

  return { ok: true, statusBeforeHold: null };
}

function validateInitialStatus(
  to: JobStatus | null
): JobStatusTransitionResult {
  if (to === "on_hold") {
    return {
      ok: false,
      message:
        'An order cannot be created with status "on_hold"; choose a working status first.',
    };
  }
  return { ok: true };
}

/**
 * Validate a `jobStatus` change. Pure and side-effect free so it can be unit
 * tested independently of Payload.
 */
export function validateJobStatusTransition({
  previousStatus,
  nextStatus,
  statusBeforeHold,
  actorCollection,
}: JobStatusTransitionInput): JobStatusTransitionResult {
  const from = (previousStatus ?? null) as JobStatus | null;
  const to = (nextStatus ?? null) as JobStatus | null;

  if (!from) {
    return validateInitialStatus(to);
  }

  if (!to || from === to) {
    return { ok: true };
  }

  if (TERMINAL.includes(from)) {
    return {
      ok: false,
      message: `Order status "${from}" is terminal and cannot change.`,
    };
  }

  // Entering on_hold pauses the job at whatever non-terminal status it had.
  if (to === "on_hold") {
    return { ok: true, statusBeforeHold: from };
  }

  // Resuming from on_hold restores the stored status (or cancels).
  if (from === "on_hold") {
    return validateOnHoldResume(statusBeforeHold, to);
  }

  const fromIndex = FORWARD_FLOW.indexOf(from);
  const toIndex = FORWARD_FLOW.indexOf(to);

  if (to === "cancelled") {
    return { ok: true };
  }

  if (fromIndex === -1 || toIndex === -1) {
    return {
      ok: false,
      message: `Unknown order status transition "${from}" -> "${to}".`,
    };
  }

  if (toIndex === fromIndex + 1) {
    return { ok: true };
  }

  // Operators only, one step backward.
  if (actorCollection === "users" && toIndex === fromIndex - 1) {
    return { ok: true };
  }

  return {
    ok: false,
    message: `Invalid order status transition "${from}" -> "${to}".`,
  };
}

type OrderDoc = {
  id: number | string;
  jobStatus?: string | null;
  statusBeforeHold?: string | null;
};

/**
 * Payload `beforeChange` hook that enforces the lifecycle and keeps
 * `statusBeforeHold` in sync when an operator pauses or resumes an order.
 *
 * Registered on the `orders` collection (not as a field hook) so it can mutate
 * the whole incoming document and throw a field-level validation error.
 */
export const enforceJobStatusLifecycle: CollectionBeforeChangeHook<
  OrderDoc
> = ({ data, originalDoc, req }) => {
  const nextStatus = data?.jobStatus ?? null;
  const previousStatus = originalDoc?.jobStatus ?? null;

  const result = validateJobStatusTransition({
    previousStatus,
    nextStatus,
    statusBeforeHold: originalDoc?.statusBeforeHold ?? null,
    actorCollection: req.user?.collection,
  });

  if (!result.ok) {
    throw new ValidationError({
      collection: "orders",
      errors: [{ message: result.message, path: "jobStatus" }],
      req,
    });
  }

  if (data && result.statusBeforeHold !== undefined) {
    data.statusBeforeHold = result.statusBeforeHold;
  }

  return data;
};

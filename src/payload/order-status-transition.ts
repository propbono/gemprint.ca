/**
 * Pure job-status transition rules shared by the server lifecycle hook, the
 * operator status endpoint, and the admin action panel.
 *
 * This module deliberately has NO Payload imports so the admin's client-side
 * action panel (`src/components/admin/order-status-panel.tsx`) can import it
 * without dragging the server-only `payload` package into the browser bundle.
 *
 * `validateJobStatusTransition` is the single source of truth for whether a
 * move is legal; `enforceJobStatusLifecycle` (in `order-lifecycle.ts`) wraps it
 * in a Payload `beforeChange` hook, and `legalJobStatusActions` below computes
 * the buttons the operator sees for a given status. Every button the panel
 * offers is therefore one the hook will accept.
 */

export type JobStatus =
  | "quote"
  | "paid"
  | "in_production"
  | "shipped"
  | "delivered"
  | "on_hold"
  | "cancelled";

/** The intended forward flow: quote -> paid -> … -> delivered. */
export const FORWARD_FLOW: JobStatus[] = [
  "quote",
  "paid",
  "in_production",
  "shipped",
  "delivered",
];

/** Every valid `jobStatus` value, in the order the admin select shows them. */
export const JOB_STATUS_VALUES: readonly JobStatus[] = [
  ...FORWARD_FLOW,
  "on_hold",
  "cancelled",
];

/** Display labels for the job-status select and the action buttons. */
export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  quote: "Quote",
  paid: "Paid",
  in_production: "In production",
  shipped: "Shipped",
  delivered: "Delivered",
  on_hold: "On hold",
  cancelled: "Cancelled",
};

/** Button labels for the forward steps (the destination verb, not the noun). */
const FORWARD_ACTION_LABELS: Partial<Record<JobStatus, string>> = {
  paid: "Mark paid",
  in_production: "In production",
  shipped: "Shipped",
  delivered: "Delivered",
};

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

export function isJobStatus(value: unknown): value is JobStatus {
  return (
    typeof value === "string" &&
    (JOB_STATUS_VALUES as readonly string[]).includes(value)
  );
}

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
 * Terminal statuses: `cancelled` never changes; `delivered` only allows an
 * operator's one-step back correction to `shipped`. Returns the result for a
 * terminal `from`, or `null` when `from` is still a workable status.
 */
function validateTerminalMove(
  from: JobStatus,
  to: JobStatus | null,
  actorCollection: string | null | undefined
): JobStatusTransitionResult | null {
  if (from === "cancelled") {
    return {
      ok: false,
      message: `Order status "cancelled" is terminal and cannot change.`,
    };
  }

  if (from === "delivered") {
    return actorCollection === "users" && to === "shipped"
      ? { ok: true }
      : {
          ok: false,
          message: `Order status "delivered" is terminal and cannot change.`,
        };
  }

  return null;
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

  // `cancelled` and `delivered` are terminal (delivered keeps the operator's
  // one-step back correction to `shipped`).
  const terminalMove = validateTerminalMove(from, to, actorCollection);
  if (terminalMove) return terminalMove;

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

export type JobStatusActionKind =
  | "forward"
  | "backward"
  | "hold"
  | "resume"
  | "cancel";

export type JobStatusAction = {
  kind: JobStatusActionKind;
  /** The `jobStatus` value to send to `POST /api/orders/:id/status`. */
  target: JobStatus;
  /** Human label for the button. */
  label: string;
};

function actionLabel(target: JobStatus, kind: JobStatusActionKind): string {
  if (kind === "forward") {
    return FORWARD_ACTION_LABELS[target] ?? JOB_STATUS_LABELS[target];
  }
  if (kind === "backward") {
    return `Move back to ${JOB_STATUS_LABELS[target]}`;
  }
  if (kind === "resume") {
    return `Resume (${JOB_STATUS_LABELS[target]})`;
  }
  return JOB_STATUS_LABELS[target];
}

function addIfLegal(
  actions: JobStatusAction[],
  current: JobStatus,
  target: JobStatus,
  kind: JobStatusActionKind,
  statusBeforeHold?: string | null
): void {
  if (
    validateJobStatusTransition({
      previousStatus: current,
      nextStatus: target,
      statusBeforeHold,
      actorCollection: "users",
    }).ok
  ) {
    actions.push({ kind, target, label: actionLabel(target, kind) });
  }
}

/**
 * The legal job-status actions for a given state, in the order the panel
 * should render them. Every returned target passes `validateJobStatusTransition`
 * (with `actorCollection: "users"` so one-step backward corrections count).
 *
 * - `cancelled` → no actions (terminal).
 * - `delivered` → only the operator's one-step back correction to `shipped`.
 * - `on_hold` → resume to the stored status (when present) and cancel.
 * - a working status → forward step, one-step back, put on hold, cancel.
 */
export function legalJobStatusActions(
  current: JobStatus | null | undefined,
  statusBeforeHold?: string | null
): JobStatusAction[] {
  if (!current || current === "cancelled") return [];

  const actions: JobStatusAction[] = [];

  if (current === "delivered") {
    addIfLegal(actions, current, "shipped", "backward");
    return actions;
  }

  if (current === "on_hold") {
    if (statusBeforeHold && isJobStatus(statusBeforeHold)) {
      addIfLegal(
        actions,
        current,
        statusBeforeHold,
        "resume",
        statusBeforeHold
      );
    }
    addIfLegal(actions, current, "cancelled", "cancel", statusBeforeHold);
    return actions;
  }

  const index = FORWARD_FLOW.indexOf(current);
  if (index === -1) return [];

  const forward = FORWARD_FLOW[index + 1];
  if (forward) addIfLegal(actions, current, forward, "forward");

  const backward = FORWARD_FLOW[index - 1];
  if (backward) addIfLegal(actions, current, backward, "backward");

  addIfLegal(actions, current, "on_hold", "hold");
  addIfLegal(actions, current, "cancelled", "cancel");

  return actions;
}

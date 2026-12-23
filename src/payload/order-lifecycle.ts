import type { CollectionBeforeChangeHook } from "payload";
import { ValidationError } from "payload";
import { validateJobStatusTransition } from "./order-status-transition";

export {
  FORWARD_FLOW,
  JOB_STATUS_LABELS,
  JOB_STATUS_VALUES,
  isJobStatus,
  legalJobStatusActions,
  validateJobStatusTransition,
} from "./order-status-transition";
export type {
  JobStatus,
  JobStatusAction,
  JobStatusActionKind,
  JobStatusTransitionInput,
  JobStatusTransitionResult,
} from "./order-status-transition";

/**
 * The intended JOB lifecycle for an order (documented here so the constraint
 * stays readable even though the `jobStatus` select lives on the `orders`
 * collection):
 *
 *   quote -> paid -> in_production -> shipped -> delivered
 *
 * Exceptions:
 * - `cancelled` is terminal and reachable from any non-terminal, non-cancelled
 *   status.
 * - `delivered` is terminal: no forward move, no hold, no cancel — only an
 *   operator's one-step back correction to `shipped`.
 * - `on_hold` pauses the job. Entering it stores the previous status in
 *   `statusBeforeHold`; resuming restores that status.
 * - A one-step backward move (e.g. shipped -> in_production) is allowed so an
 *   operator can correct a mis-click. Customers can never update an order.
 *
 * The pure transition rules live in `order-status-transition.ts` so the admin
 * action panel can import them without pulling Payload into the client bundle.
 */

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

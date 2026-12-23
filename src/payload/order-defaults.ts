import type { CollectionBeforeValidateHook } from "payload";

/**
 * Defaults the system owns for a manual (admin-created) order.
 *
 * The create form hides the later-stage Payment / Invoice / Status sections so
 * the operator only sees intake fields. Payload's field `defaultValue`s already
 * fill these on create, and this hook makes the contract explicit (and
 * testable) — a create that supplies only intake fields still ends up with
 * `channel: "manual"`, `jobStatus: "quote"`, `invoiceStatus: "none"`,
 * `paymentStatus: "unpaid"` and the creating operator in `createdBy`.
 *
 * Existing site orders already pass every field explicitly, so this is a
 * no-op for them.
 */
export const applyOrderCreateDefaults: CollectionBeforeValidateHook = ({
  data,
  operation,
  req,
}) => {
  if (operation !== "create" || !data) return data;

  if (data.channel == null) data.channel = "manual";
  if (data.jobStatus == null) data.jobStatus = "quote";
  if (data.invoiceStatus == null) data.invoiceStatus = "none";
  if (data.paymentStatus == null) data.paymentStatus = "unpaid";

  if (data.createdBy == null && req.user?.collection === "users") {
    const userId = (req.user as { id?: number | string }).id;
    if (userId != null) data.createdBy = userId;
  }

  return data;
};

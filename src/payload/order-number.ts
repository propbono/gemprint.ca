import { computeNextOrderNumber } from "@/lib/checkout";
import type { Order } from "@/payload-types";
import type { CollectionBeforeValidateHook } from "payload";

/**
 * Auto-assign the next `GEM-####` number to orders created without one.
 *
 * Manual orders entered in the Payload admin are routine (phone / email /
 * walk-in), and the operator should not have to work out which number is next.
 * When an order is created with a blank/missing `orderNumber`, this
 * `beforeValidate` hook computes the next number with the SAME shared helper
 * the storefront uses (`computeNextOrderNumber` — single series, floored at
 * `ORDER_NUMBER_FLOOR`, default `1529`, so the first order is `GEM-1530`) over
 * the existing `GEM-%` numbers and assigns it before field validation runs.
 *
 * Rules:
 * - Create only. An update never rewrites an existing order's number.
 * - A number the operator typed (or the storefront already allocated) is left
 *   untouched.
 * - An empty orders table (or only legacy `GP-…` numbers) yields `GEM-1530`.
 * - Race safety comes from the `orderNumber` unique index, not a lock: if two
 *   saves compute the same number at once, one wins and the other gets
 *   Payload's normal unique-validation error; saving again recomputes the next
 *   free number.
 */

/** True for a missing, `null`, empty or whitespace-only order number. */
export function isBlankOrderNumber(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value !== "string") return false;
  return value.trim().length === 0;
}

/**
 * Field-level validator: accepts a non-empty, trimmed order number and
 * otherwise explains how to get one. On create the `beforeValidate` hook
 * fills a blank field first; this rejects any update that tries to blank it.
 */
export function validateOrderNumber(value: unknown): true | string {
  if (typeof value === "string" && value.trim().length > 0) return true;
  return "An order number is required. Leave it blank when creating an order to auto-assign the next GEM number.";
}

export const assignOrderNumberBeforeValidate: CollectionBeforeValidateHook<
  Order
> = async ({ data, operation, req }) => {
  // Existing documents keep their number, even if the incoming payload is
  // blank: never rewrite an order number on update.
  if (operation !== "create" || !data) return data;

  // Respect a number the operator typed (or the storefront allocated).
  if (!isBlankOrderNumber(data.orderNumber)) return data;

  const existing = await req.payload.find({
    collection: "orders",
    where: { orderNumber: { like: "GEM-%" } },
    select: { orderNumber: true },
    pagination: false,
    depth: 0,
    overrideAccess: true,
    req,
  });

  data.orderNumber = computeNextOrderNumber(
    existing.docs
      .map((doc) => doc.orderNumber)
      .filter((value): value is string => typeof value === "string")
  );

  return data;
};

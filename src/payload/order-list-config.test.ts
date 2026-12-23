import { describe, expect, it } from "vitest";
// Import the config first: `Orders` statically imports the payment-confirm hook,
// which imports `markOrderPaid` -> `wave/service` -> `payload.config`, and
// `payload.config` imports `Orders`. Evaluating the config first breaks that
// cycle the same way the app does (payload.config is the app's entry point).
import "../../payload.config";
import { Orders } from "../collections/Orders";

/**
 * The operator cockpit's list defaults: an at-a-glance row, search over the
 * order number, and newest-first sorting. These are declarative admin config
 * (no runtime), so they are asserted directly against the collection config.
 */
describe("orders list view defaults", () => {
  it("shows the at-a-glance operator columns", () => {
    expect(Orders.admin?.defaultColumns).toEqual([
      "orderNumber",
      "client",
      "channel",
      "jobStatus",
      "paymentStatus",
      "invoiceStatus",
      "totals.total",
      "createdAt",
    ]);
  });

  it("searches over the order number", () => {
    expect(Orders.admin?.listSearchableFields).toEqual(["orderNumber"]);
  });

  it("sorts newest-first by default", () => {
    expect(Orders.defaultSort).toBe("-createdAt");
  });
});

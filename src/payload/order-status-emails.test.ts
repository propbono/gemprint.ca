// @vitest-environment node
import type { Order } from "@/payload-types";
import type { Payload } from "payload";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendOrderShipped: vi.fn(),
  sendOrderCancelled: vi.fn(),
}));

vi.mock("@/lib/emails", () => ({
  sendOrderShipped: mocks.sendOrderShipped,
  sendOrderCancelled: mocks.sendOrderCancelled,
}));

import { EmailLogWriteError } from "@/lib/emails/email-log";
import { sendOrderStatusEmails } from "./order-status-emails";

function makeOrder(
  jobStatus: Order["jobStatus"],
  overrides: Partial<Order> = {}
): Order {
  return {
    id: 1530,
    orderNumber: "GEM-1530",
    channel: "site",
    client: 42,
    jobStatus,
    invoiceStatus: "none",
    paymentStatus: "unpaid",
    items: [],
    totals: { subtotal: 0, shipping: 0, tax: 0, total: 0 },
    createdAt: "2026-12-19T15:00:00.000Z",
    updatedAt: "2026-12-29T15:00:00.000Z",
    ...overrides,
  } as Order;
}

function runHook(args: {
  doc: Order;
  previousDoc?: Order | null;
  context?: Record<string, unknown>;
}) {
  const logger = { info: vi.fn(), warn: vi.fn() };
  const payload = { logger } as unknown as Payload;
  const req = { payload, context: args.context } as never;
  return {
    logger,
    result: sendOrderStatusEmails({
      doc: args.doc,
      previousDoc: args.previousDoc,
      operation: args.previousDoc ? "update" : "create",
      req,
    } as never),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sendOrderShipped.mockResolvedValue({ status: "sent" });
  mocks.sendOrderCancelled.mockResolvedValue({ status: "sent" });
});

describe("sendOrderStatusEmails afterChange hook", () => {
  it("sends shipped-tracking only on the transition into shipped", async () => {
    const doc = makeOrder("shipped");
    const { result } = runHook({
      doc,
      previousDoc: makeOrder("in_production"),
    });
    await expect(result).resolves.toBe(doc);
    expect(mocks.sendOrderShipped).toHaveBeenCalledTimes(1);
    expect(mocks.sendOrderShipped).toHaveBeenCalledWith(
      expect.objectContaining({ logger: expect.anything() }),
      doc,
      expect.objectContaining({ req: expect.anything() })
    );
    expect(mocks.sendOrderCancelled).not.toHaveBeenCalled();
  });

  it("passes the hook's req so the email-log writes join the update transaction", async () => {
    // The hook runs inside the order update's transaction: without `req` the
    // email-log insert opens a second connection whose FK check on the locked
    // order row deadlocks until the function times out.
    const doc = makeOrder("shipped");
    const logger = { info: vi.fn(), warn: vi.fn() };
    const payload = { logger } as unknown as Payload;
    const req = { payload, context: {}, transactionID: "tx-1" } as never;

    await sendOrderStatusEmails({
      doc,
      previousDoc: makeOrder("in_production"),
      operation: "update",
      req,
    } as never);

    expect(mocks.sendOrderShipped).toHaveBeenCalledWith(payload, doc, { req });
  });

  it("passes the hook's req to the cancelled notifier too", async () => {
    const doc = makeOrder("cancelled");
    const logger = { info: vi.fn(), warn: vi.fn() };
    const payload = { logger } as unknown as Payload;
    const req = { payload, context: {}, transactionID: "tx-2" } as never;

    await sendOrderStatusEmails({
      doc,
      previousDoc: makeOrder("paid"),
      operation: "update",
      req,
    } as never);

    expect(mocks.sendOrderCancelled).toHaveBeenCalledWith(payload, doc, {
      req,
    });
  });

  it("sends order-cancelled only on the transition into cancelled", async () => {
    const doc = makeOrder("cancelled");
    const { result } = runHook({
      doc,
      previousDoc: makeOrder("on_hold"),
    });
    await expect(result).resolves.toBe(doc);
    expect(mocks.sendOrderCancelled).toHaveBeenCalledTimes(1);
    expect(mocks.sendOrderShipped).not.toHaveBeenCalled();
  });

  it("ignores creates (no previousDoc)", async () => {
    runHook({ doc: makeOrder("shipped"), previousDoc: null });
    runHook({ doc: makeOrder("cancelled"), previousDoc: null });
    expect(mocks.sendOrderShipped).not.toHaveBeenCalled();
    expect(mocks.sendOrderCancelled).not.toHaveBeenCalled();
  });

  it("ignores non-transition edits and silent statuses", async () => {
    const cases: [Order["jobStatus"], Order["jobStatus"]][] = [
      ["shipped", "shipped"],
      ["shipped", "delivered"],
      ["paid", "in_production"],
      ["in_production", "on_hold"],
      ["quote", "paid"],
    ];
    for (const [from, to] of cases) {
      runHook({ doc: makeOrder(to), previousDoc: makeOrder(from) });
    }
    expect(mocks.sendOrderShipped).not.toHaveBeenCalled();
    expect(mocks.sendOrderCancelled).not.toHaveBeenCalled();
  });

  it("respects req.context.skipOrderEmails", async () => {
    runHook({
      doc: makeOrder("shipped"),
      previousDoc: makeOrder("in_production"),
      context: { skipOrderEmails: true },
    });
    runHook({
      doc: makeOrder("cancelled"),
      previousDoc: makeOrder("paid"),
      context: { skipOrderEmails: true },
    });
    expect(mocks.sendOrderShipped).not.toHaveBeenCalled();
    expect(mocks.sendOrderCancelled).not.toHaveBeenCalled();
  });

  it("never throws and always returns doc when the notifier rejects", async () => {
    const doc = makeOrder("shipped");
    mocks.sendOrderShipped.mockRejectedValueOnce(new Error("email down"));
    const { result, logger } = runHook({
      doc,
      previousDoc: makeOrder("in_production"),
    });
    await expect(result).resolves.toBe(doc);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("[emails] order status email failed")
    );

    const cancelled = makeOrder("cancelled");
    mocks.sendOrderCancelled.mockRejectedValueOnce(new Error("email down"));
    const second = runHook({
      doc: cancelled,
      previousDoc: makeOrder("paid"),
    });
    await expect(second.result).resolves.toBe(cancelled);
  });

  it("rethrows EmailLogWriteError so a rolled-back order update is not reported as success", async () => {
    const doc = makeOrder("shipped");
    mocks.sendOrderShipped.mockRejectedValueOnce(
      new EmailLogWriteError(new Error("db down"))
    );
    const { result } = runHook({
      doc,
      previousDoc: makeOrder("in_production"),
    });
    await expect(result).rejects.toBeInstanceOf(EmailLogWriteError);
  });
});

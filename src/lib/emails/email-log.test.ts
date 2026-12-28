// @vitest-environment node
import type { Payload } from "payload";
import { describe, expect, it, vi } from "vitest";
import {
  claimEmail,
  EmailLogWriteError,
  emailLogKey,
  isUniqueViolation,
  markFailed,
  markSent,
  markSkipped,
} from "./email-log";

function fakePayload() {
  const create = vi.fn(async (_args: Record<string, unknown>) => ({
    id: 11,
  }));
  const update = vi.fn(async (_args: Record<string, unknown>) => ({
    id: 11,
  }));
  const find = vi.fn(async (_args: Record<string, unknown>) => ({
    docs: [],
  }));
  const payload = { create, update, find } as unknown as Payload;
  return { payload, create, update, find };
}

describe("emailLogKey", () => {
  it("builds order:<orderId>:<emailType> keys", () => {
    expect(emailLogKey(1530, "payment-receipt")).toBe(
      "order:1530:payment-receipt"
    );
    expect(emailLogKey(1530, "order-confirmation")).not.toBe(
      emailLogKey(1530, "payment-receipt")
    );
  });
});

describe("claimEmail", () => {
  it("claims a pending row with attempts = 1", async () => {
    const { payload, create } = fakePayload();
    const result = await claimEmail(payload, {
      key: "order:1530:order-confirmation",
      order: 1530,
      type: "order-confirmation",
      recipient: "amina@harbourline.example",
      subject: "Order GEM-1530 received",
    });

    expect(result).toEqual({ claimed: true, id: 11 });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "email-log",
        overrideAccess: true,
        data: expect.objectContaining({
          key: "order:1530:order-confirmation",
          order: 1530,
          type: "order-confirmation",
          recipient: "amina@harbourline.example",
          subject: "Order GEM-1530 received",
          status: "pending",
          attempts: 1,
        }),
      })
    );
  });

  it("returns duplicate when the unique key is already taken", async () => {
    const { payload } = fakePayload();
    (
      payload.create as unknown as ReturnType<typeof vi.fn>
    ).mockRejectedValueOnce(
      new Error(
        'duplicate key value violates unique constraint "email_log_key_idx"'
      )
    );

    const result = await claimEmail(payload, {
      key: "order:1530:order-confirmation",
      order: 1530,
      type: "order-confirmation",
    });
    expect(result).toEqual({ claimed: false, duplicate: true });
  });

  it("rethrows non-duplicate database errors", async () => {
    const { payload } = fakePayload();
    (
      payload.create as unknown as ReturnType<typeof vi.fn>
    ).mockRejectedValueOnce(new Error("connection terminated unexpectedly"));
    await expect(
      claimEmail(payload, {
        key: "order:1:payment-receipt",
        type: "payment-receipt",
      })
    ).rejects.toThrow("connection terminated");
  });

  it("forwards the caller's req so the insert joins its transaction", async () => {
    const { payload, create, find } = fakePayload();
    const req = { transactionID: "tx-1" } as never;

    await claimEmail(
      payload,
      {
        key: "order:1530:shipped-tracking",
        order: 1530,
        type: "shipped-tracking",
      },
      req
    );

    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({ collection: "email-log", req })
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ collection: "email-log", req })
    );
  });

  it("returns duplicate without inserting when a claim already exists in the caller's transaction", async () => {
    const { payload, create, find } = fakePayload();
    find.mockResolvedValueOnce({ docs: [{ id: 11 }] } as never);
    const req = { transactionID: "tx-1" } as never;

    const result = await claimEmail(
      payload,
      {
        key: "order:1530:shipped-tracking",
        order: 1530,
        type: "shipped-tracking",
      },
      req
    );

    expect(result).toEqual({ claimed: false, duplicate: true });
    expect(create).not.toHaveBeenCalled();
  });

  it("surfaces write failures in a caller's transaction as EmailLogWriteError", async () => {
    const { payload, create, find } = fakePayload();
    const req = { transactionID: "tx-1" } as never;
    create.mockRejectedValueOnce(new Error("db down"));

    await expect(
      claimEmail(
        payload,
        { key: "order:1530:shipped-tracking", type: "shipped-tracking" },
        req
      )
    ).rejects.toBeInstanceOf(EmailLogWriteError);

    find.mockRejectedValueOnce(new Error("db down"));
    await expect(
      claimEmail(
        payload,
        { key: "order:1530:shipped-tracking", type: "shipped-tracking" },
        req
      )
    ).rejects.toBeInstanceOf(EmailLogWriteError);
  });

  it("surfaces a unique violation in a caller's transaction as EmailLogWriteError", async () => {
    const { payload, create } = fakePayload();
    const req = { transactionID: "tx-1" } as never;
    create.mockRejectedValueOnce(
      new Error(
        'duplicate key value violates unique constraint "email_log_key_idx"'
      )
    );

    await expect(
      claimEmail(
        payload,
        { key: "order:1530:shipped-tracking", type: "shipped-tracking" },
        req
      )
    ).rejects.toBeInstanceOf(EmailLogWriteError);
  });

  it("leaves req off the write when none is supplied", async () => {
    const { payload, create } = fakePayload();
    await claimEmail(payload, {
      key: "order:1530:shipped-tracking",
      order: 1530,
      type: "shipped-tracking",
    });
    expect(create.mock.calls[0][0]).not.toHaveProperty("req");
  });
});

describe("mark helpers", () => {
  it("surfaces a write failure in a caller's transaction as EmailLogWriteError", async () => {
    const { payload, update } = fakePayload();
    const req = { transactionID: "tx-1" } as never;
    update.mockRejectedValueOnce(new Error("db down"));
    await expect(markSent(payload, 11, "msg_1", req)).rejects.toBeInstanceOf(
      EmailLogWriteError
    );
    update.mockRejectedValueOnce(new Error("db down"));
    await expect(markFailed(payload, 11, "boom", req)).rejects.toThrow(
      "db down"
    );
    update.mockRejectedValueOnce(new Error("db down"));
    await expect(markSkipped(payload, 11, "no recipient", req)).rejects.toThrow(
      "db down"
    );
  });

  it("records a sent row with provider id and timestamp", async () => {
    const { payload, update } = fakePayload();
    await markSent(payload, 11, "msg_123");
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "email-log",
        id: 11,
        overrideAccess: true,
        data: expect.objectContaining({
          status: "sent",
          providerId: "msg_123",
          error: null,
        }),
      })
    );
    const data = update.mock.calls[0][0].data as { sentAt: string };
    expect(Number.isNaN(new Date(data.sentAt).getTime())).toBe(false);
  });

  it("sanitizes bearer URLs and keys out of failure/skip reasons", async () => {
    const { payload, update } = fakePayload();
    await markFailed(
      payload,
      11,
      "provider rejected https://wave.example/pdf/inv.pdf?token=secret Bearer abc123 re_abcdef123456"
    );
    const failedData = update.mock.calls[0][0].data as { error: string };
    expect(failedData.error).not.toContain("wave.example");
    expect(failedData.error).not.toContain("secret");
    expect(failedData.error).not.toContain("abc123");
    expect(failedData.error).not.toContain("re_abcdef123456");
    expect(failedData.error).toContain("[link]");

    await markSkipped(payload, 11, "no valid recipient email on file");
    expect(update.mock.calls[1][0].data).toMatchObject({
      status: "skipped",
      error: "no valid recipient email on file",
    });
  });

  it("forwards the caller's req on every outcome write", async () => {
    const { payload, update } = fakePayload();
    const req = { transactionID: "tx-1" } as never;

    await markSent(payload, 11, "msg_1", req);
    await markFailed(payload, 11, "boom", req);
    await markSkipped(payload, 11, "ORDER_EMAILS_ENABLED is off", req);

    expect(update).toHaveBeenCalledTimes(3);
    for (const call of update.mock.calls) {
      expect(call[0]).toEqual(expect.objectContaining({ req }));
    }
  });
});

describe("isUniqueViolation", () => {
  it("matches Postgres duplicate/unique errors", () => {
    expect(isUniqueViolation(new Error("duplicate key value"))).toBe(true);
    expect(isUniqueViolation(new Error("already exists"))).toBe(true);
    expect(isUniqueViolation(new Error("timeout"))).toBe(false);
  });
});

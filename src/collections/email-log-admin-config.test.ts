// @vitest-environment node
import { describe, expect, it } from "vitest";
import { EmailLog } from "./EmailLog";

describe("email-log admin list config", () => {
  it("shows the useful columns, newest first, searchable by key/recipient", () => {
    expect(EmailLog.admin?.group).toBe("Orders");
    expect(EmailLog.admin?.defaultColumns).toEqual([
      "type",
      "status",
      "recipient",
      "order",
      "sentAt",
      "attempts",
      "updatedAt",
    ]);
    expect(EmailLog.admin?.listSearchableFields).toEqual(["key", "recipient"]);
    expect(EmailLog.defaultSort).toBe("-createdAt");
  });

  it("keeps the log operator-readable but not hand-editable in the admin", () => {
    const req = { req: { user: { collection: "users", role: "operator" } } };
    expect(EmailLog.access?.read?.(req as never)).toBe(true);
    expect(EmailLog.access?.create?.(req as never)).toBe(false);
    expect(EmailLog.access?.update?.(req as never)).toBe(false);
    expect(EmailLog.access?.delete?.(req as never)).toBe(false);

    const anonymous = { req: { user: null } };
    expect(EmailLog.access?.read?.(anonymous as never)).toBe(false);
  });

  it("exposes select options for all five email types and four statuses", () => {
    const byName = new Map(
      (EmailLog.fields ?? []).map((field) => [
        (field as { name?: string }).name,
        field,
      ])
    );
    const typeField = byName.get("type") as {
      type: string;
      options?: { value: string }[];
    };
    expect(typeField.type).toBe("select");
    expect(typeField.options?.map((option) => option.value)).toEqual([
      "order-confirmation",
      "payment-receipt",
      "invoice-ready",
      "shipped-tracking",
      "order-cancelled",
    ]);

    const statusField = byName.get("status") as {
      type: string;
      options?: { value: string }[];
    };
    expect(statusField.type).toBe("select");
    expect(statusField.options?.map((option) => option.value)).toEqual([
      "pending",
      "sent",
      "failed",
      "skipped",
    ]);
  });
});

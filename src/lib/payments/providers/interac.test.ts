import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaymentOrder } from "../types";

const mocks = vi.hoisted(() => ({ getPayload: vi.fn() }));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

import {
  DEFAULT_INTERAC_ETRANSFER_EMAIL,
  INTERAC_PROVIDER_ID,
  buildInteracDetails,
  buildInteracInstructions,
  formatCadAmount,
  interacEnabled,
  interacProvider,
  interacReceiverEmail,
} from "./interac";
import { createFakeOrdersPool } from "./pending-write.testkit";

function makeOrder(overrides: Partial<PaymentOrder> = {}): PaymentOrder {
  return {
    id: 7,
    orderNumber: "GP-2026-0007",
    totals: { subtotal: 133.5, tax: 17.36, shipping: 0, total: 150.86 },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("interac provider metadata", () => {
  it("is a manual rail with the expected id and label", () => {
    expect(interacProvider.id).toBe("interac");
    expect(INTERAC_PROVIDER_ID).toBe("interac");
    expect(interacProvider.label).toBe("Interac e-Transfer");
    expect(interacProvider.mode).toBe("manual");
    expect(interacProvider.verifyAndParseWebhook).toBeUndefined();
  });
});

describe("interac enabled() switch", () => {
  it("is on by default, including when the flag is unset or blank", () => {
    expect(interacEnabled({})).toBe(true);
    expect(interacEnabled({ INTERAC_ETRANSFER_ENABLED: "" })).toBe(true);
    expect(interacEnabled({ INTERAC_ETRANSFER_ENABLED: "  " })).toBe(true);
  });

  it("opts out on false/0 and stays on for true/1", () => {
    expect(interacEnabled({ INTERAC_ETRANSFER_ENABLED: "false" })).toBe(false);
    expect(interacEnabled({ INTERAC_ETRANSFER_ENABLED: "FALSE" })).toBe(false);
    expect(interacEnabled({ INTERAC_ETRANSFER_ENABLED: "0" })).toBe(false);
    expect(interacEnabled({ INTERAC_ETRANSFER_ENABLED: "true" })).toBe(true);
    expect(interacEnabled({ INTERAC_ETRANSFER_ENABLED: "1" })).toBe(true);
  });

  it("fails closed on off/no/typo values", () => {
    for (const value of ["off", "OFF", "no", "NO", "disabled", "yes", "on"]) {
      expect(interacEnabled({ INTERAC_ETRANSFER_ENABLED: value })).toBe(false);
    }
  });

  it("respects the global PAYMENTS_ENABLED dark-kill switch", () => {
    expect(interacEnabled({ PAYMENTS_ENABLED: "false" })).toBe(false);
    expect(interacEnabled({ PAYMENTS_ENABLED: "FALSE" })).toBe(false);
    expect(interacEnabled({ PAYMENTS_ENABLED: "0" })).toBe(false);
    expect(interacEnabled({ PAYMENTS_ENABLED: "true" })).toBe(true);
    expect(interacEnabled({ PAYMENTS_ENABLED: "" })).toBe(true);
    expect(
      interacEnabled({
        PAYMENTS_ENABLED: "false",
        INTERAC_ETRANSFER_ENABLED: "true",
      })
    ).toBe(false);
    expect(
      interacEnabled({
        PAYMENTS_ENABLED: "0",
        INTERAC_ETRANSFER_ENABLED: "1",
      })
    ).toBe(false);
    expect(interacEnabled({ PAYMENTS_ENABLED: "off" })).toBe(false);
    expect(interacEnabled({ PAYMENTS_ENABLED: "no" })).toBe(false);
    expect(interacEnabled({ PAYMENTS_ENABLED: "disabled" })).toBe(false);
    expect(
      interacEnabled({
        PAYMENTS_ENABLED: "off",
        INTERAC_ETRANSFER_ENABLED: "true",
      })
    ).toBe(false);
  });

  it("reads the receiving email from env with the captain's address as default", () => {
    expect(interacReceiverEmail({})).toBe(DEFAULT_INTERAC_ETRANSFER_EMAIL);
    expect(DEFAULT_INTERAC_ETRANSFER_EMAIL).toBe("maimuna.gabeyre@gemprint.ca");
    expect(
      interacReceiverEmail({ INTERAC_ETRANSFER_EMAIL: "pay@gemprint.ca" })
    ).toBe("pay@gemprint.ca");
  });
});

describe("interac instructions", () => {
  it("names the receiving email, the exact CAD amount, the order number, and auto-deposit", () => {
    const details = buildInteracDetails(makeOrder(), {});
    expect(details).toEqual({
      email: "maimuna.gabeyre@gemprint.ca",
      orderNumber: "GP-2026-0007",
      amount: 150.86,
      amountLabel: "$150.86 CAD",
    });

    const instructions = buildInteracInstructions(makeOrder(), {});
    expect(instructions.payee).toBe("maimuna.gabeyre@gemprint.ca");
    expect(instructions.referenceCode).toBe("GP-2026-0007");
    expect(instructions.instructions).toContain("maimuna.gabeyre@gemprint.ca");
    expect(instructions.instructions).toContain("$150.86 CAD");
    expect(instructions.instructions).toContain("GP-2026-0007");
    expect(instructions.instructions).toMatch(/memo/i);
    expect(instructions.instructions).toMatch(/auto-deposit is on/i);
    expect(instructions.instructions).toMatch(/no security question/i);
    expect(instructions.instructions).toMatch(/production starts then/i);
  });

  it("formats amounts to two decimals and rounds float noise", () => {
    expect(formatCadAmount(150.9)).toBe("$150.90 CAD");
    expect(formatCadAmount(33.333333)).toBe("$33.33 CAD");
  });
});

describe("interac start()", () => {
  it("sets the order to pending with provider interac and returns instructions", async () => {
    const fake = createFakeOrdersPool([{ id: 7, paymentStatus: "unpaid" }]);
    mocks.getPayload.mockResolvedValue({ db: { pool: fake.pool } });

    const result = await interacProvider.start(makeOrder(), {});

    expect(fake.queries).toHaveLength(1);
    expect(fake.queries[0].text).toContain('UPDATE "orders"');
    // The pending write is conditional on the order still being unpaid/pending.
    expect(fake.queries[0].text).toMatch(
      /"payment_status"\s+IN\s*\(\s*'unpaid'\s*,\s*'pending'\s*\)/
    );
    expect(fake.queries[0].values).toEqual([7, "interac", null]);
    expect(fake.rows.get(7)).toMatchObject({
      paymentStatus: "pending",
      paymentProvider: "interac",
    });
    expect(result).toEqual({
      kind: "instructions",
      reference: "GP-2026-0007",
      instructions: expect.objectContaining({
        payee: "maimuna.gabeyre@gemprint.ca",
        referenceCode: "GP-2026-0007",
        instructions: expect.stringContaining("$150.86 CAD"),
      }),
    });
  });

  it("keeps a pending order pending (a retry) and leaves any existing reference alone", async () => {
    const fake = createFakeOrdersPool([
      { id: 7, paymentStatus: "pending", paymentReference: "cs_previous" },
    ]);
    mocks.getPayload.mockResolvedValue({ db: { pool: fake.pool } });

    const result = await interacProvider.start(makeOrder(), {});

    expect(result.kind).toBe("instructions");
    expect(fake.rows.get(7)).toMatchObject({
      paymentStatus: "pending",
      paymentProvider: "interac",
      paymentReference: "cs_previous",
    });
  });

  it("errors without creating anything when the order total is missing", async () => {
    const update = vi.fn();
    mocks.getPayload.mockResolvedValue({ update });

    const result = await interacProvider.start(
      makeOrder({ totals: { subtotal: 10, tax: 0, shipping: 0, total: null } }),
      {}
    );

    expect(result).toEqual({
      kind: "error",
      message: "Your order total is missing — please contact us.",
    });
    expect(update).not.toHaveBeenCalled();
  });

  it("errors when the order could not be recorded as pending", async () => {
    mocks.getPayload.mockRejectedValue(new Error("db down"));

    const result = await interacProvider.start(makeOrder(), {});

    expect(result.kind).toBe("error");
  });

  it.each(["paid", "refunded", "failed"])(
    "errors and does not regress an order that is already %s",
    async (paymentStatus) => {
      const fake = createFakeOrdersPool([
        {
          id: 7,
          paymentStatus,
          paymentProvider: "stripe",
          paymentReference: "pi_existing",
        },
      ]);
      mocks.getPayload.mockResolvedValue({ db: { pool: fake.pool } });

      const result = await interacProvider.start(makeOrder(), {});

      expect(result).toEqual({
        kind: "error",
        message:
          "We could not set up your Interac e-Transfer — please try again.",
      });
      // Nothing was written: the paid/refunded status and its reference survive.
      expect(fake.rows.get(7)).toEqual({
        id: 7,
        paymentStatus,
        paymentProvider: "stripe",
        paymentReference: "pi_existing",
      });
    }
  );
});

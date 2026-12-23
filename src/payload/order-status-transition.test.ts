import { describe, expect, it } from "vitest";
import {
  isJobStatus,
  legalJobStatusActions,
  validateJobStatusTransition,
  type JobStatus,
} from "./order-status-transition";

describe("isJobStatus", () => {
  it("accepts every valid job status", () => {
    for (const value of [
      "quote",
      "paid",
      "in_production",
      "shipped",
      "delivered",
      "on_hold",
      "cancelled",
    ]) {
      expect(isJobStatus(value)).toBe(true);
    }
  });

  it("rejects unknown values", () => {
    expect(isJobStatus("nonsense")).toBe(false);
    expect(isJobStatus(undefined)).toBe(false);
    expect(isJobStatus(null)).toBe(false);
    expect(isJobStatus("")).toBe(false);
  });
});

describe("validateJobStatusTransition (shared source of truth)", () => {
  it("allows a one-step forward move", () => {
    expect(
      validateJobStatusTransition({
        previousStatus: "quote",
        nextStatus: "paid",
      })
    ).toEqual({ ok: true });
  });

  it("rejects a multi-step forward move", () => {
    const result = validateJobStatusTransition({
      previousStatus: "quote",
      nextStatus: "in_production",
    });
    expect(result.ok).toBe(false);
  });

  it("moves paid straight into production (no sent_to_sinalite step)", () => {
    expect(
      validateJobStatusTransition({
        previousStatus: "paid",
        nextStatus: "in_production",
      })
    ).toEqual({ ok: true });
  });

  it("treats delivered as terminal: no hold or cancel", () => {
    for (const target of ["on_hold", "cancelled", "paid"] as const) {
      const result = validateJobStatusTransition({
        previousStatus: "delivered",
        nextStatus: target,
        actorCollection: "users",
      });
      expect(result.ok).toBe(false);
    }
  });

  it("allows an operator to correct delivered one step back to shipped", () => {
    expect(
      validateJobStatusTransition({
        previousStatus: "delivered",
        nextStatus: "shipped",
        actorCollection: "users",
      })
    ).toEqual({ ok: true });
  });

  it("rejects a customer moving a delivered order back to shipped", () => {
    const result = validateJobStatusTransition({
      previousStatus: "delivered",
      nextStatus: "shipped",
      actorCollection: "customers",
    });
    expect(result.ok).toBe(false);
  });

  it("allows an operator to correct one step backward", () => {
    expect(
      validateJobStatusTransition({
        previousStatus: "shipped",
        nextStatus: "in_production",
        actorCollection: "users",
      })
    ).toEqual({ ok: true });
  });

  it("rejects a customer moving backward", () => {
    const result = validateJobStatusTransition({
      previousStatus: "shipped",
      nextStatus: "in_production",
      actorCollection: "customers",
    });
    expect(result.ok).toBe(false);
  });
});

describe("legalJobStatusActions", () => {
  it("offers forward, hold and cancel for the first working status (no backward)", () => {
    expect(legalJobStatusActions("quote")).toEqual([
      { kind: "forward", target: "paid", label: "Mark paid" },
      { kind: "hold", target: "on_hold", label: "On hold" },
      { kind: "cancel", target: "cancelled", label: "Cancelled" },
    ]);
  });

  it("offers forward, backward, hold and cancel mid-flow", () => {
    expect(legalJobStatusActions("paid")).toEqual([
      {
        kind: "forward",
        target: "in_production",
        label: "In production",
      },
      { kind: "backward", target: "quote", label: "Move back to Quote" },
      { kind: "hold", target: "on_hold", label: "On hold" },
      { kind: "cancel", target: "cancelled", label: "Cancelled" },
    ]);
  });

  it("offers only the one-step back correction for a delivered order", () => {
    expect(legalJobStatusActions("delivered")).toEqual([
      { kind: "backward", target: "shipped", label: "Move back to Shipped" },
    ]);
  });

  it("resumes an on-hold order to its stored status and allows cancel", () => {
    expect(legalJobStatusActions("on_hold", "paid")).toEqual([
      { kind: "resume", target: "paid", label: "Resume (Paid)" },
      { kind: "cancel", target: "cancelled", label: "Cancelled" },
    ]);
  });

  it("only allows cancel for an on-hold order with no stored status", () => {
    expect(legalJobStatusActions("on_hold", null)).toEqual([
      { kind: "cancel", target: "cancelled", label: "Cancelled" },
    ]);
  });

  it("offers nothing for a cancelled (terminal) order", () => {
    expect(legalJobStatusActions("cancelled")).toEqual([]);
  });

  it("offers nothing when there is no current status (new order)", () => {
    expect(legalJobStatusActions(undefined)).toEqual([]);
  });

  it("every offered target is one the hook accepts", () => {
    for (const current of [
      "quote",
      "paid",
      "in_production",
      "shipped",
      "delivered",
    ] as JobStatus[]) {
      for (const action of legalJobStatusActions(current)) {
        expect(
          validateJobStatusTransition({
            previousStatus: current,
            nextStatus: action.target,
            actorCollection: "users",
          }).ok
        ).toBe(true);
      }
    }
  });
});

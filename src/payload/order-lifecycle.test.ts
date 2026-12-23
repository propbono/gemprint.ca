import { describe, expect, it } from "vitest";
import { validateJobStatusTransition } from "./order-lifecycle";

describe("validateJobStatusTransition", () => {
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

  it("stores the previous status when entering on_hold", () => {
    expect(
      validateJobStatusTransition({
        previousStatus: "paid",
        nextStatus: "on_hold",
      })
    ).toEqual({ ok: true, statusBeforeHold: "paid" });
  });

  it("resumes an on-hold order to its stored status", () => {
    expect(
      validateJobStatusTransition({
        previousStatus: "on_hold",
        nextStatus: "paid",
        statusBeforeHold: "paid",
      })
    ).toEqual({ ok: true, statusBeforeHold: null });
  });

  it("rejects resuming an on-hold order to a different status", () => {
    const result = validateJobStatusTransition({
      previousStatus: "on_hold",
      nextStatus: "delivered",
      statusBeforeHold: "paid",
    });
    expect(result.ok).toBe(false);
  });

  it("rejects resuming an on-hold order without a stored status", () => {
    const result = validateJobStatusTransition({
      previousStatus: "on_hold",
      nextStatus: "paid",
      statusBeforeHold: null,
    });
    expect(result.ok).toBe(false);
  });

  it("allows cancelling an on-hold order without a stored status", () => {
    expect(
      validateJobStatusTransition({
        previousStatus: "on_hold",
        nextStatus: "cancelled",
        statusBeforeHold: null,
      })
    ).toEqual({ ok: true, statusBeforeHold: null });
  });

  it("rejects creating an order directly in on_hold", () => {
    const result = validateJobStatusTransition({
      previousStatus: null,
      nextStatus: "on_hold",
    });
    expect(result.ok).toBe(false);
  });

  it("allows creating an order in a working status", () => {
    expect(
      validateJobStatusTransition({
        previousStatus: null,
        nextStatus: "quote",
      })
    ).toEqual({ ok: true });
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

  it("treats delivered as terminal except an operator one-step back", () => {
    expect(
      validateJobStatusTransition({
        previousStatus: "delivered",
        nextStatus: "on_hold",
        actorCollection: "users",
      }).ok
    ).toBe(false);
    expect(
      validateJobStatusTransition({
        previousStatus: "delivered",
        nextStatus: "cancelled",
        actorCollection: "users",
      }).ok
    ).toBe(false);
    expect(
      validateJobStatusTransition({
        previousStatus: "delivered",
        nextStatus: "shipped",
        actorCollection: "users",
      })
    ).toEqual({ ok: true });
  });
});

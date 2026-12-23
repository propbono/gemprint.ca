import { describe, expect, it } from "vitest";
import {
  formatCad,
  formatOrderDate,
  invoiceStatusLabel,
  jobStatusLabel,
  orderDetailHref,
  paymentStatusLabel,
  storedOptionLabels,
} from "./account-orders";

describe("storedOptionLabels", () => {
  it("returns labels from stored order item options", () => {
    expect(
      storedOptionLabels({ optionIds: [4], labels: ["3.5 x 2", "Matte"] })
    ).toEqual(["3.5 x 2", "Matte"]);
  });

  it("tolerates missing or malformed options", () => {
    expect(storedOptionLabels(null)).toEqual([]);
    expect(storedOptionLabels(undefined)).toEqual([]);
    expect(storedOptionLabels({})).toEqual([]);
    expect(storedOptionLabels({ labels: "nope" })).toEqual([]);
    expect(storedOptionLabels({ labels: ["ok", 42, "", null] })).toEqual([
      "ok",
    ]);
  });
});

describe("account order labels", () => {
  it("labels job, payment and invoice statuses in customer-friendly text", () => {
    expect(jobStatusLabel("in_production")).toBe("In production");
    expect(jobStatusLabel("delivered")).toBe("Delivered");
    expect(paymentStatusLabel("pending")).toBe("Payment pending");
    expect(invoiceStatusLabel("PARTIAL")).toBe("Partially paid");
    expect(invoiceStatusLabel("none")).toBe("Not invoiced");
  });

  it("encodes order detail paths and formats dates/money", () => {
    expect(orderDetailHref("GEM-1530")).toBe("/account/orders/GEM-1530");
    expect(orderDetailHref("GEM 1/2")).toBe("/account/orders/GEM%201%2F2");
    expect(formatCad(12.5)).toBe("$12.50");
    expect(formatCad(null)).toBe("$0.00");
    expect(formatOrderDate("2026-12-26T12:00:00.000Z")).toContain("2026");
  });
});

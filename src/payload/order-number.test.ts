import { describe, expect, it, vi } from "vitest";

vi.mock("@/payload/order-payment-confirm", () => ({
  confirmManualPaymentAfterChange: vi.fn(),
}));

import { Orders } from "@/collections/Orders";
import {
  assignOrderNumberBeforeValidate,
  isBlankOrderNumber,
  validateOrderNumber,
} from "./order-number";

type HookArgs = Parameters<typeof assignOrderNumberBeforeValidate>[0];

function runHook(args: {
  data?: { orderNumber?: string | null };
  operation?: "create" | "update";
  existingOrderNumbers?: string[];
}) {
  const find = vi.fn(async () => ({
    docs: (args.existingOrderNumbers ?? []).map((orderNumber) => ({
      orderNumber,
    })),
  }));
  const req = { payload: { find } };
  const data = args.data ?? {};
  const promise = assignOrderNumberBeforeValidate({
    data,
    operation: args.operation ?? "create",
    req,
  } as unknown as HookArgs);
  return { promise, find, data };
}

describe("isBlankOrderNumber", () => {
  it("treats missing, null, empty and whitespace-only values as blank", () => {
    expect(isBlankOrderNumber(undefined)).toBe(true);
    expect(isBlankOrderNumber(null)).toBe(true);
    expect(isBlankOrderNumber("")).toBe(true);
    expect(isBlankOrderNumber("   ")).toBe(true);
  });

  it("treats any other value as a provided number", () => {
    expect(isBlankOrderNumber("GEM-1530")).toBe(false);
    expect(isBlankOrderNumber(" GEM-1530 ")).toBe(false);
    expect(isBlankOrderNumber("GP-2026-0001")).toBe(false);
  });
});

describe("validateOrderNumber", () => {
  it("accepts a non-empty trimmed order number", () => {
    expect(validateOrderNumber("GEM-1530")).toBe(true);
    expect(validateOrderNumber(" GEM-1530 ")).toBe(true);
  });

  it("rejects missing, null, empty and whitespace-only values with a clear message", () => {
    const message =
      "An order number is required. Leave it blank when creating an order to auto-assign the next GEM number.";
    expect(validateOrderNumber(undefined)).toBe(message);
    expect(validateOrderNumber(null)).toBe(message);
    expect(validateOrderNumber("")).toBe(message);
    expect(validateOrderNumber("   ")).toBe(message);
  });
});

describe("assignOrderNumberBeforeValidate", () => {
  it("assigns GEM-1530 to the first manual order on an empty table", async () => {
    const { promise, find, data } = runHook({ data: {} });
    const result = await promise;

    expect(data.orderNumber).toBe("GEM-1530");
    expect(result).toBe(data);
    expect(find).toHaveBeenCalledWith({
      collection: "orders",
      where: { orderNumber: { like: "GEM-%" } },
      select: { orderNumber: true },
      pagination: false,
      depth: 0,
      overrideAccess: true,
      req: expect.anything(),
    });
  });

  it("continues the single GEM series from the highest existing number", async () => {
    const { promise, data } = runHook({
      data: { orderNumber: "" },
      existingOrderNumbers: ["GEM-1530", "GEM-1533", "GEM-1531"],
    });
    await promise;
    expect(data.orderNumber).toBe("GEM-1534");
  });

  it("ignores legacy GP numbers and whitespace-only input", async () => {
    const { promise, data } = runHook({
      data: { orderNumber: "   " },
      existingOrderNumbers: ["GP-2026-0001", "GP-2026-0002"],
    });
    await promise;
    expect(data.orderNumber).toBe("GEM-1530");
  });

  it("treats a null orderNumber as blank", async () => {
    const { promise, data } = runHook({
      data: { orderNumber: null },
      existingOrderNumbers: ["GEM-1529"],
    });
    await promise;
    expect(data.orderNumber).toBe("GEM-1530");
  });

  it("does not touch a number the operator typed", async () => {
    const { promise, find, data } = runHook({
      data: { orderNumber: "GEM-2000" },
      existingOrderNumbers: ["GEM-1530"],
    });
    await promise;
    expect(data.orderNumber).toBe("GEM-2000");
    expect(find).not.toHaveBeenCalled();
  });

  it("does not touch the number the storefront already allocated", async () => {
    const { promise, find, data } = runHook({
      data: { orderNumber: "GEM-1530" },
    });
    await promise;
    expect(data.orderNumber).toBe("GEM-1530");
    expect(find).not.toHaveBeenCalled();
  });

  it("never rewrites an existing document's number on update", async () => {
    const { promise, find, data } = runHook({
      data: { orderNumber: "" },
      operation: "update",
      existingOrderNumbers: ["GEM-1530"],
    });
    await promise;
    expect(data.orderNumber).toBe("");
    expect(find).not.toHaveBeenCalled();
  });
});

describe("Orders collection wiring", () => {
  it("registers the auto-number beforeValidate hook and the delete guard", () => {
    expect(Orders.hooks?.beforeValidate).toContain(
      assignOrderNumberBeforeValidate
    );
    expect(Orders.hooks?.beforeDelete?.length).toBe(1);
    expect(Orders.hooks?.beforeChange?.length).toBe(1);
  });

  it("keeps orderNumber optional on the admin form with a validator", () => {
    const field = Orders.fields?.find(
      (candidate) => "name" in candidate && candidate.name === "orderNumber"
    );
    expect(field).toMatchObject({
      required: false,
      validate: validateOrderNumber,
    });
  });
});

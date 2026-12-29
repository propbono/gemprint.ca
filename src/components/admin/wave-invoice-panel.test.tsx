import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PAYMENT_INTENT_SENTINEL } from "@/lib/wave/sentinels";
import { WaveInvoicePanel } from "./wave-invoice-panel";

const ui = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
  formData: {} as Record<string, unknown>,
}));

vi.mock("@payloadcms/ui", async () => {
  const React = await import("react");
  return {
    Button: ({
      children,
      onClick,
      disabled,
    }: {
      children?: React.ReactNode;
      onClick?: () => void;
      disabled?: boolean;
    }) => (
      <button type="button" onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
    toast: ui.toast,
    useConfig: () => ({ config: { routes: { api: "/api" } } }),
    useDocumentInfo: () => ({ id: 1530 }),
    useForm: () => ({ getData: () => ui.formData }),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  ui.formData = {
    waveInvoiceId: "inv-1",
    waveInvoiceNumber: "GEM-1001",
    paymentStatus: "paid",
  };
});

describe("WaveInvoicePanel claim sentinels", () => {
  it("does not treat the in-flight payment intent sentinel as a recorded payment", () => {
    ui.formData.wavePaymentId = PAYMENT_INTENT_SENTINEL;

    render(<WaveInvoicePanel />);

    expect(screen.queryByText(/payment recorded/i)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Record payment on Wave" })
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  });

  it("treats a real Wave payment id as a recorded payment", () => {
    ui.formData.wavePaymentId = "cGF5LTE=";

    render(<WaveInvoicePanel />);

    expect(screen.getByText(/payment recorded/i)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Record payment on Wave (retry)" })
    ).toBeTruthy();
  });
});

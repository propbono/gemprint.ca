import { EMAIL_TYPES, EMAIL_TYPE_LABELS } from "@/lib/emails/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrderEmailsPanel } from "./order-emails-panel";
import {
  ORDER_EMAIL_TYPES,
  emailsEndpoint,
  formatSentAt,
  isManualConfirmationToSend,
  mergeEmailRows,
  resendButtonLabel,
  resendEndpoint,
} from "./order-emails-panel-helpers";

const ui = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
  formData: { channel: "manual" } as { channel?: string | null },
}));

vi.mock("@payloadcms/ui", async () => {
  const React = await import("react");
  return {
    Button: ({
      children,
      onClick,
      disabled,
      buttonStyle,
    }: {
      children?: React.ReactNode;
      onClick?: () => void;
      disabled?: boolean;
      buttonStyle?: string;
    }) => (
      <button
        type="button"
        data-style={buttonStyle}
        onClick={onClick}
        disabled={disabled}
      >
        {children}
      </button>
    ),
    toast: ui.toast,
    useConfig: () => ({ config: { routes: { api: "/api" } } }),
    useDocumentInfo: () => ({ id: 1530 }),
    useForm: () => ({ getData: () => ui.formData }),
  };
});

type FetchResponse = { ok: boolean; json: () => Promise<unknown> };

function jsonResponse(body: unknown, ok = true): FetchResponse {
  return { ok, json: async () => body };
}

function mockFetch(handlers: {
  get: () => FetchResponse | Promise<FetchResponse>;
  post?: (url: string) => FetchResponse | Promise<FetchResponse>;
}) {
  const fetchMock = vi.fn(async (url: string, init?: { method?: string }) => {
    if (init?.method === "POST") {
      if (!handlers.post) throw new Error(`unexpected POST ${url}`);
      return handlers.post(url);
    }
    return handlers.get();
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.clearAllMocks();
  ui.formData = { channel: "manual" };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("order emails panel helpers", () => {
  it("derives the panel catalogue from the shared email-type source", () => {
    expect(ORDER_EMAIL_TYPES.map((entry) => entry.type)).toEqual(EMAIL_TYPES);
    for (const entry of ORDER_EMAIL_TYPES) {
      expect(entry.label).toBe(EMAIL_TYPE_LABELS[entry.type]);
    }
  });

  it("shows all five email types even when no log rows exist", () => {
    const rows = mergeEmailRows([]);
    expect(rows.map((row) => row.type)).toEqual([
      "order-confirmation",
      "payment-receipt",
      "invoice-ready",
      "shipped-tracking",
      "order-cancelled",
    ]);
    expect(rows.every((row) => row.status === "never")).toBe(true);
  });

  it("merges log rows onto the catalogue and keeps the latest per type", () => {
    const rows = mergeEmailRows([
      {
        id: 1,
        type: "payment-receipt",
        status: "sent",
        recipient: "amina@harbourline.example",
        sentAt: "2026-12-24T15:48:00.000Z",
        attempts: 1,
      },
      { id: 2, type: "payment-receipt", status: "failed", attempts: 2 },
    ]);
    const receipt = rows.find((row) => row.type === "payment-receipt");
    expect(receipt).toMatchObject({
      id: 1,
      status: "sent",
      recipient: "amina@harbourline.example",
      attempts: 1,
    });
    expect(rows.find((row) => row.type === "invoice-ready")?.status).toBe(
      "never"
    );
  });

  it("labels the manual never-sent order confirmation as Send order confirmation", () => {
    expect(resendButtonLabel("order-confirmation", "never", "manual")).toBe(
      "Send order confirmation"
    );
    expect(
      isManualConfirmationToSend("order-confirmation", "never", "manual")
    ).toBe(true);
    expect(
      isManualConfirmationToSend("order-confirmation", "sent", "manual")
    ).toBe(false);
    expect(
      isManualConfirmationToSend("order-confirmation", "never", "site")
    ).toBe(false);
    expect(resendButtonLabel("order-confirmation", "never", "site")).toBe(
      "Send email"
    );
    expect(resendButtonLabel("payment-receipt", "sent", "manual")).toBe(
      "Resend"
    );
  });

  it("builds endpoint URLs and formats timestamps", () => {
    expect(emailsEndpoint("/api", 1530)).toBe("/api/orders/1530/emails");
    expect(resendEndpoint("/api", 1530, "shipped-tracking")).toBe(
      "/api/orders/1530/emails/shipped-tracking/resend"
    );
    expect(formatSentAt("2026-12-24T15:48:00.000Z")).toBe(
      "2026-12-24 15:48 UTC"
    );
    expect(formatSentAt(null)).toBe("");
    expect(formatSentAt("not a date")).toBe("");
  });
});

describe("OrderEmailsPanel", () => {
  it("lists the five email types and offers Send order confirmation for a manual order", async () => {
    const fetchMock = mockFetch({
      get: () => jsonResponse({ ok: true, emails: [] }),
    });

    render(<OrderEmailsPanel />);

    expect(
      await screen.findByRole("button", { name: "Send order confirmation" })
    ).toBeInTheDocument();
    const confirmationButton = screen.getByRole("button", {
      name: "Send order confirmation",
    });
    expect(confirmationButton).toHaveAttribute("data-style", "primary");
    // Four other types, each with a send action.
    expect(screen.getAllByRole("button", { name: "Send email" })).toHaveLength(
      4
    );
    expect(screen.getByText("Payment receipt")).toBeInTheDocument();
    expect(screen.getByText("Invoice ready")).toBeInTheDocument();
    expect(screen.getByText("Shipped / tracking")).toBeInTheDocument();
    expect(screen.getByText("Order cancelled")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/orders/1530/emails",
      expect.objectContaining({ method: "GET", credentials: "same-origin" })
    );
  });

  it("uses the plain Send email label for a site order's confirmation", async () => {
    ui.formData = { channel: "site" };
    mockFetch({ get: () => jsonResponse({ ok: true, emails: [] }) });

    render(<OrderEmailsPanel />);

    expect(
      (await screen.findAllByRole("button", { name: "Send email" })).length
    ).toBeGreaterThan(0);
    expect(
      screen.queryByRole("button", { name: "Send order confirmation" })
    ).toBeNull();
  });

  it("resends through the guarded endpoint, toasts and refreshes the list", async () => {
    let emails: unknown[] = [];
    const fetchMock = mockFetch({
      get: () => jsonResponse({ ok: true, emails }),
      post: () => {
        emails = [
          {
            id: 55,
            type: "order-confirmation",
            status: "sent",
            recipient: "amina@harbourline.example",
            sentAt: "2026-12-24T15:48:00.000Z",
            attempts: 1,
          },
        ];
        return jsonResponse({
          ok: true,
          message: "Order confirmation sent to amina@harbourline.example",
        });
      },
    });

    render(<OrderEmailsPanel />);
    const button = await screen.findByRole("button", {
      name: "Send order confirmation",
    });
    fireEvent.click(button);

    await waitFor(() => {
      expect(ui.toast.success).toHaveBeenCalledWith(
        "Order confirmation sent to amina@harbourline.example"
      );
    });
    const postCall = fetchMock.mock.calls.find(
      (call) => (call[1] as { method?: string } | undefined)?.method === "POST"
    );
    expect(postCall?.[0]).toBe(
      "/api/orders/1530/emails/order-confirmation/resend"
    );
    expect(postCall?.[1]).toMatchObject({
      method: "POST",
      credentials: "same-origin",
      body: JSON.stringify({ type: "order-confirmation" }),
    });
    // Refreshed list shows the sent status + recipient.
    expect(await screen.findByText("Sent")).toBeInTheDocument();
    expect(screen.getByText(/amina@harbourline\.example/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resend" })).toBeInTheDocument();
  });

  it("shows the error toast and message when a resend fails", async () => {
    mockFetch({
      get: () =>
        jsonResponse({
          ok: true,
          emails: [
            {
              id: 55,
              type: "order-confirmation",
              status: "failed",
              recipient: "amina@harbourline.example",
              error: "No email address on file for this client",
              attempts: 2,
            },
          ],
        }),
      post: () =>
        jsonResponse(
          { ok: false, message: "No email address on file for this client" },
          false
        ),
    });

    render(<OrderEmailsPanel />);
    const button = await screen.findByRole("button", { name: "Resend" });
    fireEvent.click(button);

    await waitFor(() => {
      expect(ui.toast.error).toHaveBeenCalledWith(
        "No email address on file for this client"
      );
    });
    // The error is visible in the panel (row error + panel error).
    expect(
      screen.getAllByText("No email address on file for this client").length
    ).toBeGreaterThan(0);
    // Failed row shows attempts.
    expect(screen.getByText(/2 attempts/)).toBeInTheDocument();
  });

  it("disables the actions while a resend is in flight", async () => {
    const deferred: { resolve?: (value: FetchResponse) => void } = {};
    mockFetch({
      get: () => jsonResponse({ ok: true, emails: [] }),
      post: () =>
        new Promise<FetchResponse>((resolve) => {
          deferred.resolve = resolve;
        }),
    });

    render(<OrderEmailsPanel />);
    const button = await screen.findByRole("button", {
      name: "Send order confirmation",
    });
    fireEvent.click(button);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();
    });
    expect(
      screen.getAllByRole("button", { name: "Send email" })[0]
    ).toBeDisabled();

    deferred.resolve?.(
      jsonResponse({ ok: true, message: "Order confirmation sent" })
    );
    await waitFor(() => {
      expect(ui.toast.success).toHaveBeenCalledWith("Order confirmation sent");
    });
  });
});

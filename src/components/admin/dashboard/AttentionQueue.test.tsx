import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { AttentionCount } from "@/lib/admin/dashboard-data";
import { ATTENTION_BUCKETS } from "@/lib/admin/dashboard-stats";
import { AttentionQueue } from "./AttentionQueue";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children?: ReactNode;
  } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

function bucket(key: string) {
  const found = ATTENTION_BUCKETS.find((entry) => entry.key === key);
  if (!found) throw new Error(`missing bucket ${key}`);
  return found;
}

function entriesWith(counts: Partial<Record<string, number | null>>) {
  const entries: AttentionCount[] = ATTENTION_BUCKETS.map((entry) => ({
    bucket: entry,
    count:
      entry.key in counts
        ? (counts[entry.key] as number | null)
        : (0 as number),
  }));
  return entries;
}

describe("AttentionQueue", () => {
  it("renders counts, labels and whole-row links derived from the bucket", () => {
    const entries = entriesWith({
      interac_pending: 2,
      paid_no_wave_invoice: 4,
      failed_payment: 1,
    });

    render(<AttentionQueue entries={entries} />);

    const interac = screen.getByRole("link", {
      name: /Interac pending — confirm payment/,
    });
    expect(interac).toHaveAttribute("href", bucket("interac_pending").href);
    expect(within(interac).getByText("2")).toBeInTheDocument();
    expect(interac.getAttribute("href")).toContain(
      "where%5BpaymentStatus%5D%5Bequals%5D=pending"
    );

    const wave = screen.getByRole("link", {
      name: /Paid, no Wave invoice yet/,
    });
    expect(wave).toHaveAttribute("href", bucket("paid_no_wave_invoice").href);
    expect(within(wave).getByText("4")).toBeInTheDocument();

    const failed = screen.getByRole("link", { name: /Failed payment/ });
    expect(failed).toHaveAttribute("href", bucket("failed_payment").href);
  });

  it("hides zero-count buckets beyond the top three", () => {
    const entries = entriesWith({
      interac_pending: 0,
      unpaid_quotes: 0,
      paid_not_in_production: 0,
      shipped_awaiting_delivery: 0,
      paid_no_wave_invoice: 3,
      wave_mismatch: 0,
      on_hold: 0,
      failed_payment: 0,
    });

    render(<AttentionQueue entries={entries} />);

    // Top three stay visible at zero so the operator learns the queue is clear.
    expect(
      screen.getByRole("link", { name: /Interac pending/ })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Unpaid quotes awaiting payment/ })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Paid — not yet in production/ })
    ).toBeInTheDocument();

    // Zero-count buckets past the top three disappear.
    expect(
      screen.queryByRole("link", { name: /Shipped — awaiting delivery/ })
    ).toBeNull();
    expect(
      screen.queryByRole("link", { name: /Wave invoice mismatch/ })
    ).toBeNull();
    expect(screen.queryByRole("link", { name: /On hold/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Failed payment/ })).toBeNull();

    // The one non-zero bucket past the top three is shown.
    expect(
      screen.getByRole("link", { name: /Paid, no Wave invoice yet/ })
    ).toBeInTheDocument();
  });

  it("renders a clear zero state when nothing is waiting", () => {
    const entries = entriesWith({});

    render(<AttentionQueue entries={entries} />);

    expect(
      screen.getByText("All clear — nothing waiting.")
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Nothing waiting\./)).toHaveLength(3);
  });

  it("never hides a bucket whose count query failed and marks it unavailable", () => {
    const entries = entriesWith({ failed_payment: null });

    render(<AttentionQueue entries={entries} />);

    const failed = screen.getByRole("link", {
      name: /Failed payment: count unavailable/,
    });
    expect(failed).toBeInTheDocument();
    expect(failed).toHaveAttribute("data-count", "unavailable");
    expect(within(failed).getByText("—")).toBeInTheDocument();
    expect(within(failed).getByText(/Count unavailable/)).toBeInTheDocument();
  });

  it("uses red only for urgent payment/Wave/failed buckets", () => {
    const entries = entriesWith({
      interac_pending: 1,
      unpaid_quotes: 1,
      wave_mismatch: 1,
      failed_payment: 1,
    });

    render(<AttentionQueue entries={entries} />);

    const urgent = screen.getByRole("link", { name: /Wave invoice mismatch/ });
    expect(urgent.getAttribute("style")).toContain("--theme-error-500");

    const failed = screen.getByRole("link", { name: /Failed payment/ });
    expect(failed.getAttribute("style")).toContain("--theme-error-500");

    const warning = screen.getByRole("link", {
      name: /Unpaid quotes awaiting payment/,
    });
    expect(warning.getAttribute("style")).toContain("--theme-warning-500");
    expect(warning.getAttribute("style")).not.toContain("--theme-error-500");
  });

  it("shows an unavailable placeholder when the queue is empty", () => {
    render(<AttentionQueue entries={[]} />);
    expect(
      screen.getByText("Attention queue unavailable right now.")
    ).toBeInTheDocument();
  });
});

import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentStatusPoller } from "./payment-status-poller";

const mocks = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

beforeEach(() => {
  vi.useFakeTimers();
  mocks.refresh.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("PaymentStatusPoller", () => {
  it("does nothing while inactive", () => {
    render(
      <PaymentStatusPoller
        active={false}
        intervalMs={2500}
        maxDurationMs={10_000}
      />
    );

    act(() => {
      vi.advanceTimersByTime(20_000);
    });

    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("refreshes every interval while active and stops at the max duration", () => {
    render(
      <PaymentStatusPoller active intervalMs={2500} maxDurationMs={10_000} />
    );

    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(3);
  });

  it("stops refreshing when unmounted", () => {
    const { unmount } = render(
      <PaymentStatusPoller active intervalMs={2500} maxDurationMs={30_000} />
    );

    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);

    unmount();
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

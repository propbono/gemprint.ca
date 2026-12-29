import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useCancellablePrefetch } from "./use-cancellable-prefetch";

describe("useCancellablePrefetch", () => {
  it("aborts the previous in-flight prefetch when the href changes", () => {
    const signals: AbortSignal[] = [];
    const prefetch = vi.fn((_href: string, signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve());
      });
    });

    const { rerender, unmount } = renderHook(
      ({ href }) => useCancellablePrefetch(href, prefetch),
      { initialProps: { href: "/search?q=b" as string | null } }
    );

    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch).toHaveBeenCalledWith(
      "/search?q=b",
      expect.any(AbortSignal)
    );
    expect(signals[0].aborted).toBe(false);

    rerender({ href: "/search?q=bu" });
    expect(signals[0].aborted).toBe(true);
    expect(prefetch).toHaveBeenCalledTimes(2);
    expect(prefetch).toHaveBeenLastCalledWith(
      "/search?q=bu",
      expect.any(AbortSignal)
    );
    expect(signals[1].aborted).toBe(false);

    unmount();
    expect(signals[1].aborted).toBe(true);
  });

  it("skips null hrefs and repeated prefetches of the same href", () => {
    const prefetch = vi.fn();
    const { rerender } = renderHook(
      ({ href }) => useCancellablePrefetch(href, prefetch),
      { initialProps: { href: null as string | null } }
    );
    expect(prefetch).not.toHaveBeenCalled();

    rerender({ href: "/search?q=flyers" });
    rerender({ href: "/search?q=flyers" });
    expect(prefetch).toHaveBeenCalledTimes(1);

    rerender({ href: null });
    rerender({ href: "/search?q=flyers" });
    // Already prefetched, so reopening the same query does not repeat it.
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it("ignores rejected prefetches", async () => {
    const prefetch = vi.fn(async () => {
      throw new Error("network offline");
    });
    expect(() =>
      renderHook(() => useCancellablePrefetch("/search?q=flyers", prefetch))
    ).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
  });
});

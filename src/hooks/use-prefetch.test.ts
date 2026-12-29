import { renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";
import { usePrefetch } from "./use-prefetch";

describe("usePrefetch", () => {
  it("prefetches each new href once and skips null hrefs", () => {
    const prefetch = vi.fn();
    const { rerender } = renderHook(({ href }) => usePrefetch(href, prefetch), {
      initialProps: { href: null as string | null },
    });
    expect(prefetch).not.toHaveBeenCalled();

    rerender({ href: "/search?q=b" });
    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch).toHaveBeenCalledWith("/search?q=b");

    rerender({ href: "/search?q=b" });
    expect(prefetch).toHaveBeenCalledTimes(1);

    rerender({ href: "/search?q=bu" });
    expect(prefetch).toHaveBeenCalledTimes(2);
    expect(prefetch).toHaveBeenLastCalledWith("/search?q=bu");

    rerender({ href: null });
    rerender({ href: "/search?q=bu" });
    // Already prefetched, so reopening the same href does not repeat it.
    expect(prefetch).toHaveBeenCalledTimes(2);
  });

  it("still prefetches once under StrictMode effects", () => {
    const prefetch = vi.fn();
    renderHook(() => usePrefetch("/search?q=flyers", prefetch), {
      wrapper: StrictMode,
    });
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it("ignores rejected and synchronously thrown prefetches", async () => {
    const rejecting = vi.fn(async () => {
      throw new Error("network offline");
    });
    expect(() =>
      renderHook(() => usePrefetch("/search?q=flyers", rejecting))
    ).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();

    const throwing = vi.fn(() => {
      throw new Error("router unavailable");
    });
    expect(() =>
      renderHook(() => usePrefetch("/search?q=flyers", throwing))
    ).not.toThrow();
  });
});

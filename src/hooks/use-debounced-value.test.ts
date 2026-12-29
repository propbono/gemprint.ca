import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDebouncedValue } from "./use-debounced-value";

const DELAY_MS = 150;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("useDebouncedValue", () => {
  it("collapses rapid updates into a single settled value", () => {
    const { result, rerender } = renderHook(
      ({ value }) => useDebouncedValue(value, DELAY_MS),
      { initialProps: { value: "" } }
    );

    for (const value of [
      "b",
      "bu",
      "bus",
      "busi",
      "busin",
      "busines",
      "business",
    ]) {
      rerender({ value });
      act(() => {
        vi.advanceTimersByTime(20);
      });
      expect(result.current).toBe("");
    }

    act(() => {
      vi.advanceTimersByTime(DELAY_MS - 20);
    });
    expect(result.current).toBe("business");
  });

  it("cancels the pending update when the value changes again", () => {
    const { result, rerender } = renderHook(
      ({ value }) => useDebouncedValue(value, DELAY_MS),
      { initialProps: { value: "" } }
    );

    rerender({ value: "b" });
    act(() => {
      vi.advanceTimersByTime(DELAY_MS - 10);
    });
    rerender({ value: "bu" });
    act(() => {
      vi.advanceTimersByTime(20);
    });
    // The original "b" deadline has passed, but its timer was cancelled.
    expect(result.current).toBe("");

    act(() => {
      vi.advanceTimersByTime(DELAY_MS - 20);
    });
    expect(result.current).toBe("bu");
  });

  it("clears the pending timer on unmount", () => {
    const { unmount } = renderHook(
      ({ value }) => useDebouncedValue(value, DELAY_MS),
      { initialProps: { value: "business" } }
    );

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

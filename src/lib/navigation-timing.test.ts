import { afterEach, describe, expect, it } from "vitest";
import {
  markSoftNavigationStart,
  peekSoftNavigationStart,
  resetSoftNavigationStart,
  takeSoftNavigationStart,
} from "./navigation-timing";

afterEach(() => {
  resetSoftNavigationStart();
});

describe("soft-navigation start marker", () => {
  it("records the trigger and timestamp, then clears it on take", () => {
    markSoftNavigationStart("search_select");
    const mark = peekSoftNavigationStart();
    expect(mark?.trigger).toBe("search_select");
    expect(typeof mark?.at).toBe("number");

    expect(takeSoftNavigationStart()).toEqual(mark);
    expect(peekSoftNavigationStart()).toBeNull();
    expect(takeSoftNavigationStart()).toBeNull();
  });

  it("a newer mark replaces the previous one", () => {
    markSoftNavigationStart("interaction");
    markSoftNavigationStart("search_submit");
    expect(takeSoftNavigationStart()?.trigger).toBe("search_submit");
  });
});

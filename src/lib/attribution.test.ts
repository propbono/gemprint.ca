import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FIRST_TOUCH_KEY,
  SESSION_KEY,
  type StorageLike,
  captureAttribution,
  clearAttribution,
  parseAttribution,
  readAttribution,
  sanitizeAttribution,
  withAttribution,
} from "./attribution";

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

function throwingStorage(): StorageLike {
  return {
    getItem: () => {
      throw new Error("storage disabled");
    },
    setItem: () => {
      throw new Error("storage disabled");
    },
    removeItem: () => {
      throw new Error("storage disabled");
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("parseAttribution", () => {
  it("extracts every utm_* param and gclid from a query string", () => {
    expect(
      parseAttribution(
        "?utm_source=google&utm_medium=cpc&utm_campaign=spring-sale&utm_content=ad-a&utm_term=business+cards&gclid=Cj0abc"
      )
    ).toEqual({
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "spring-sale",
      utm_content: "ad-a",
      utm_term: "business cards",
      gclid: "Cj0abc",
    });
  });

  it("accepts a query string without the leading question mark", () => {
    expect(parseAttribution("utm_source=instagram")).toEqual({
      utm_source: "instagram",
    });
  });

  it("trims values and omits empty, absent and unknown params", () => {
    expect(
      parseAttribution("?utm_source=%20google%20&utm_medium=&foo=bar&ref=x")
    ).toEqual({ utm_source: "google" });
    expect(parseAttribution("")).toEqual({});
    expect(parseAttribution("?foo=bar")).toEqual({});
    expect(parseAttribution(null)).toEqual({});
    expect(parseAttribution(undefined)).toEqual({});
  });

  it("accepts URLSearchParams and ReadonlyURLSearchParams-like objects", () => {
    expect(
      parseAttribution(new URLSearchParams("utm_source=x&utm_campaign=y"))
    ).toEqual({ utm_source: "x", utm_campaign: "y" });

    const params = new URLSearchParams("?utm_medium=email");
    expect(
      parseAttribution({ get: (name: string) => params.get(name) })
    ).toEqual({ utm_medium: "email" });
  });

  it("truncates oversized values", () => {
    const long = "a".repeat(500);
    expect(parseAttribution(`?utm_source=${long}`).utm_source).toHaveLength(
      200
    );
  });
});

describe("sanitizeAttribution", () => {
  it("keeps only known non-empty string keys", () => {
    expect(
      sanitizeAttribution({
        utm_source: " google ",
        utm_medium: "",
        gclid: 123,
        unknown: "x",
      })
    ).toEqual({ utm_source: "google" });
    expect(sanitizeAttribution("nope")).toEqual({});
    expect(sanitizeAttribution(null)).toEqual({});
  });
});

describe("captureAttribution / readAttribution", () => {
  it("returns an empty object when nothing has been captured", () => {
    const storage = memoryStorage();
    expect(readAttribution(storage)).toEqual({});
    expect(captureAttribution("", storage)).toEqual({});
    expect(readAttribution(storage)).toEqual({});
  });

  it("persists a first-touch record and a session record on the first tagged URL", () => {
    const storage = memoryStorage();
    const incoming = captureAttribution(
      "?utm_source=google&utm_medium=cpc",
      storage
    );
    expect(incoming).toEqual({ utm_source: "google", utm_medium: "cpc" });
    const first = JSON.parse(storage.data.get(FIRST_TOUCH_KEY) ?? "{}");
    expect(first.v).toEqual({ utm_source: "google", utm_medium: "cpc" });
    expect(typeof first.exp).toBe("number");
    const session = JSON.parse(storage.data.get(SESSION_KEY) ?? "{}");
    expect(session.v).toEqual({ utm_source: "google", utm_medium: "cpc" });
    expect(typeof session.exp).toBe("number");
    expect(readAttribution(storage)).toEqual({
      utm_source: "google",
      utm_medium: "cpc",
    });
  });

  it("updates the session touch on a newer tagged URL but keeps first touch", () => {
    const storage = memoryStorage();
    captureAttribution("?utm_source=google&utm_medium=cpc", storage);
    captureAttribution("?utm_source=facebook&utm_campaign=fall", storage);

    expect(readAttribution(storage)).toEqual({
      utm_source: "facebook",
      utm_campaign: "fall",
    });
    expect(JSON.parse(storage.data.get(FIRST_TOUCH_KEY) ?? "{}").v).toEqual({
      utm_source: "google",
      utm_medium: "cpc",
    });
  });

  it("keeps the stored attribution on untagged page loads", () => {
    const storage = memoryStorage();
    captureAttribution("?utm_source=google&gclid=abc123", storage);
    expect(captureAttribution("?page=2", storage)).toEqual({
      utm_source: "google",
      gclid: "abc123",
    });
    expect(captureAttribution("", storage)).toEqual({
      utm_source: "google",
      gclid: "abc123",
    });
  });

  it("falls back to first touch when the session record is gone", () => {
    const storage = memoryStorage();
    captureAttribution("?utm_source=google", storage);
    storage.removeItem(SESSION_KEY);
    expect(readAttribution(storage)).toEqual({ utm_source: "google" });
  });

  it("degrades to empty values instead of throwing when storage is unavailable", () => {
    const storage = throwingStorage();
    expect(() =>
      captureAttribution("?utm_source=google", storage)
    ).not.toThrow();
    expect(captureAttribution("?utm_source=google", storage)).toEqual({
      utm_source: "google",
    });
    expect(readAttribution(storage)).toEqual({});
    expect(() => clearAttribution(storage)).not.toThrow();
    expect(readAttribution(null)).toEqual({});
  });

  it("clears both records", () => {
    const storage = memoryStorage();
    captureAttribution("?utm_source=google", storage);
    clearAttribution(storage);
    expect(readAttribution(storage)).toEqual({});
    expect(storage.data.size).toBe(0);
  });

  it("expires the session last-touch after 30 minutes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2025-01-01T00:00:00Z"));
    const storage = memoryStorage();
    captureAttribution("?utm_source=google", storage);
    vi.setSystemTime(new Date("2025-01-01T00:10:00Z"));
    captureAttribution("?utm_source=facebook", storage);

    expect(readAttribution(storage)).toEqual({ utm_source: "facebook" });

    vi.setSystemTime(new Date("2025-01-01T00:40:01Z"));
    expect(readAttribution(storage)).toEqual({ utm_source: "google" });
    expect(storage.data.get(SESSION_KEY)).toBeUndefined();
  });

  it("expires the first-touch record after 90 days", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2025-01-01T00:00:00Z"));
    const storage = memoryStorage();
    captureAttribution("?utm_source=google", storage);

    vi.setSystemTime(new Date("2025-04-01T00:00:01Z"));
    expect(readAttribution(storage)).toEqual({});
    expect(storage.data.size).toBe(0);
  });
});

describe("withAttribution", () => {
  it("merges stored attribution without overriding the event's own props", () => {
    expect(
      withAttribution(
        { product_id: 7, utm_source: "event-wins" },
        { utm_source: "google", utm_campaign: "spring" }
      )
    ).toEqual({
      utm_source: "event-wins",
      utm_campaign: "spring",
      product_id: 7,
    });
  });

  it("returns the event props untouched when attribution is empty", () => {
    expect(withAttribution({ price: 19 }, {})).toEqual({ price: 19 });
  });
});

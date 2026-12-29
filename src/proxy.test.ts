import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { config, proxy } from "./proxy";

function request(url: string): NextRequest {
  return new NextRequest(url);
}

describe("proxy — legacy /print-products?q= redirect", () => {
  it("redirects `/print-products?q=` to /search with the query preserved", () => {
    const response = proxy(
      request("https://gemprint.ca/print-products?q=business%20cards")
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://gemprint.ca/search?q=business+cards"
    );
  });

  it("takes the first value of a repeated q param (no 500)", () => {
    const response = proxy(
      request("https://gemprint.ca/print-products?q=flyers&q=cards")
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://gemprint.ca/search?q=flyers"
    );
  });

  it("passes the browse page and blank queries through untouched", () => {
    for (const url of [
      "https://gemprint.ca/print-products",
      "https://gemprint.ca/print-products?q=",
      "https://gemprint.ca/print-products?q=%20%20",
    ]) {
      const response = proxy(request(url));
      expect(response.status).toBe(200);
      expect(response.headers.get("location")).toBeNull();
    }
  });

  it("drops any other query params on the redirect (search only reads q)", () => {
    const response = proxy(
      request("https://gemprint.ca/print-products?utm_source=x&q=flyers")
    );
    expect(response.headers.get("location")).toBe(
      "https://gemprint.ca/search?q=flyers"
    );
  });

  it("matches the trailing-slash legacy URL too (skipTrailingSlashRedirect is on)", () => {
    expect(config.matcher).toContain("/print-products");
    expect(config.matcher).toContain("/print-products/");
  });

  it("redirects `/print-products/?q=` to /search without the trailing slash", () => {
    const response = proxy(
      request("https://gemprint.ca/print-products/?q=flyers")
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://gemprint.ca/search?q=flyers"
    );
  });

  it("decodes an encoded q and re-encodes it for /search", () => {
    for (const [url, expected] of [
      ["https://gemprint.ca/print-products?q=a%20b", "a+b"],
      ["https://gemprint.ca/print-products/?q=a%20b", "a+b"],
      ["https://gemprint.ca/print-products?q=a%2Bb", "a%2Bb"],
      ["https://gemprint.ca/print-products?q=a%26b", "a%26b"],
      ["https://gemprint.ca/print-products?q=a%20b&q=c", "a+b"],
    ] as const) {
      const response = proxy(request(url));
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(
        `https://gemprint.ca/search?q=${expected}`
      );
    }
  });
});

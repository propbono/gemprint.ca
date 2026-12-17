import { describe, expect, it } from "vitest";
import { POST as finalizePost } from "./finalize/route";
import { POST as initPost } from "./init/route";
import { PUT as localPut } from "./local/[...key]/route";

/**
 * With `STOREFRONT_ENABLED` unset (the default), every storefront upload route
 * behaves as if it does not exist — the same flag gate as the product pages
 * and the price endpoint.
 */
describe("storefront upload routes are flag-gated", () => {
  it("init returns 404 with the flag off", async () => {
    const response = await initPost(
      new Request("http://localhost/api/storefront/uploads/init", {
        method: "POST",
        body: JSON.stringify({}),
      })
    );
    expect(response.status).toBe(404);
  });

  it("finalize returns 404 with the flag off", async () => {
    const response = await finalizePost(
      new Request("http://localhost/api/storefront/uploads/finalize", {
        method: "POST",
        body: JSON.stringify({}),
      })
    );
    expect(response.status).toBe(404);
  });

  it("local PUT returns 404 with the flag off", async () => {
    const response = await localPut(
      new Request("http://localhost/api/storefront/uploads/local", {
        method: "PUT",
        body: "",
      }),
      {
        params: Promise.resolve({
          key: ["print-files", "2026", "12", "x.pdf"],
        }),
      }
    );
    expect(response.status).toBe(404);
  });
});

// @vitest-environment node
import { gunzipSync, gzipSync, strFromU8, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";

describe("fflate 0.8.x override compatibility (posthog-js)", () => {
  it("exports the three APIs posthog-js consumes", () => {
    expect(typeof gzipSync).toBe("function");
    expect(typeof strToU8).toBe("function");
    expect(typeof strFromU8).toBe("function");
  });

  it("round-trips the JSON payload posthog-js gzips before sending", () => {
    const payload = JSON.stringify({
      event: "checkout_completed",
      properties: { total: 12345 },
    });

    const gzipped = gzipSync(strToU8(payload), { mtime: 0 });
    const body = gzipped.buffer.slice(
      gzipped.byteOffset,
      gzipped.byteOffset + gzipped.byteLength
    );

    expect(strFromU8(gunzipSync(new Uint8Array(body)))).toBe(payload);
  });

  it("supports the gzip-to-latin1 binary-string path used by the session recorder", () => {
    const serialized = '{"type":3,"data":[0,1,2]}';

    const binaryString = strFromU8(gzipSync(strToU8(serialized)), true);

    expect(typeof binaryString).toBe("string");
    expect(binaryString.length).toBeGreaterThan(0);
    expect(strFromU8(gunzipSync(strToU8(binaryString, true)))).toBe(serialized);
  });
});

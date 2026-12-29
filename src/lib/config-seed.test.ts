import { describe, expect, it } from "vitest";
import { parseConfigSeed } from "./config-seed";

describe("parseConfigSeed", () => {
  it("parses a legacy JSON seed's option ids and quantity", () => {
    expect(
      parseConfigSeed(
        JSON.stringify({ options: { size: 542, Stock: 7 }, quantity: 500 })
      )
    ).toEqual({ options: { size: 542, Stock: 7 }, quantity: 500 });
  });

  it("returns an empty seed when absent or malformed", () => {
    expect(parseConfigSeed(undefined)).toEqual({});
    expect(parseConfigSeed("")).toEqual({});
    expect(parseConfigSeed("{not json")).toEqual({});
    expect(parseConfigSeed("42")).toEqual({});
  });

  it("keeps only finite numeric option ids and ignores invalid quantity", () => {
    expect(
      parseConfigSeed(
        JSON.stringify({
          options: { size: 542, bogus: "x", infinite: null },
          quantity: "500",
        })
      )
    ).toEqual({ options: { size: 542 }, quantity: null });
  });
});

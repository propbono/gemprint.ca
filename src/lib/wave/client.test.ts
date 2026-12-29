import { describe, expect, it } from "vitest";
import {
  WaveError,
  isWaveEnabled,
  runWaveOperation,
  waveActive,
  waveApiUrl,
  waveConfigured,
  waveGraphQLRequest,
} from "./client";

type FetchInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal | null;
};

function fakeFetch(body: unknown, ok = true, status = 200) {
  const calls: { url: string; init: FetchInit }[] = [];
  const fetchFn = async (url: string, init: FetchInit) => {
    calls.push({ url, init });
    return {
      ok,
      status,
      json: async () => body,
    } as unknown as Response;
  };
  return {
    fetchFn: fetchFn as unknown as typeof fetch,
    calls,
  };
}

const ENABLED_ENV = {
  WAVE_INVOICING_ENABLED: "true",
  WAVE_ACCESS_TOKEN: "secret-token",
  WAVE_BUSINESS_ID: "business-123",
};

describe("env configuration helpers", () => {
  it("is off by default (flag absent)", () => {
    expect(isWaveEnabled({})).toBe(false);
  });

  it("accepts true and 1 as on", () => {
    expect(isWaveEnabled({ WAVE_INVOICING_ENABLED: "true" })).toBe(true);
    expect(isWaveEnabled({ WAVE_INVOICING_ENABLED: "1" })).toBe(true);
    expect(isWaveEnabled({ WAVE_INVOICING_ENABLED: "yes" })).toBe(false);
    expect(isWaveEnabled({ WAVE_INVOICING_ENABLED: "false" })).toBe(false);
  });

  it("is always off on non-develop preview deployments", () => {
    const previewEnv = {
      ...ENABLED_ENV,
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "fm/preview-origin",
    };
    expect(isWaveEnabled(previewEnv)).toBe(false);
    expect(waveActive(previewEnv)).toBe(false);
    expect(
      isWaveEnabled({ ...previewEnv, VERCEL_GIT_COMMIT_REF: "develop" })
    ).toBe(true);
    expect(isWaveEnabled({ ...previewEnv, VERCEL_ENV: "production" })).toBe(
      true
    );
  });

  it("is configured only with both token and business id", () => {
    expect(waveConfigured({})).toBe(false);
    expect(
      waveConfigured({ WAVE_ACCESS_TOKEN: "t", WAVE_BUSINESS_ID: "b" })
    ).toBe(true);
    expect(waveConfigured({ WAVE_ACCESS_TOKEN: "t" }, "from-settings")).toBe(
      true
    );
    expect(waveConfigured({ WAVE_ACCESS_TOKEN: "t" })).toBe(false);
    expect(waveConfigured({ WAVE_BUSINESS_ID: "b" })).toBe(false);
  });

  it("is active only when enabled AND configured", () => {
    expect(waveActive(ENABLED_ENV)).toBe(true);
    expect(
      waveActive({ ...ENABLED_ENV, WAVE_INVOICING_ENABLED: "false" })
    ).toBe(false);
    expect(waveActive({ WAVE_ACCESS_TOKEN: "t", WAVE_BUSINESS_ID: "b" })).toBe(
      false
    );
  });

  it("defaults the API url and honours WAVE_API_URL", () => {
    expect(waveApiUrl({})).toBe("https://gql.waveapps.com/graphql/public");
    expect(waveApiUrl({ WAVE_API_URL: "https://example.test/graphql" })).toBe(
      "https://example.test/graphql"
    );
  });
});

describe("waveGraphQLRequest", () => {
  it("posts the query with the bearer header and returns data", async () => {
    const { fetchFn, calls } = fakeFetch({ data: { invoice: { id: "i1" } } });

    const data = await waveGraphQLRequest<{ invoice: { id: string } }>(
      "query WaveInvoice($id: ID!) { invoice(id: $id) { id } }",
      { id: "i1" },
      { fetchFn, env: ENABLED_ENV }
    );

    expect(data.invoice.id).toBe("i1");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://gql.waveapps.com/graphql/public");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers?.Authorization).toBe("Bearer secret-token");

    const body = JSON.parse(calls[0].init.body ?? "{}");
    expect(body.query).toContain("invoice(id: $id)");
    expect(body.variables).toEqual({ id: "i1" });
    // The token must only ever travel in the Authorization header.
    expect(JSON.stringify(body)).not.toContain("secret-token");
  });

  it("normalises a GraphQL error into a WaveError with the messages", async () => {
    const { fetchFn } = fakeFetch(
      { errors: [{ message: "Boom" }, { message: "Also bad" }] },
      true,
      200
    );

    const error = await waveGraphQLRequest(
      "query {}",
      {},
      { fetchFn, env: ENABLED_ENV }
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(WaveError);
    expect((error as WaveError).code).toBe("graphql");
    expect((error as WaveError).message).toContain("Boom");
    expect((error as WaveError).message).toContain("Also bad");
  });

  it("normalises an HTTP error status", async () => {
    const { fetchFn } = fakeFetch({}, false, 500);

    const error = await waveGraphQLRequest(
      "query {}",
      {},
      { fetchFn, env: ENABLED_ENV }
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(WaveError);
    expect((error as WaveError).code).toBe("http");
    expect((error as WaveError).message).toContain("500");
  });

  it("throws when the token is missing", async () => {
    const error = await waveGraphQLRequest("query {}", {}, { env: {} }).catch(
      (e: unknown) => e
    );

    expect(error).toBeInstanceOf(WaveError);
    expect((error as WaveError).message).toContain("WAVE_ACCESS_TOKEN");
  });

  it("times out when the request hangs", async () => {
    const hanging = (_url: string, init: FetchInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });

    const error = await waveGraphQLRequest(
      "query {}",
      {},
      { fetchFn: hanging as unknown as typeof fetch, token: "t", timeoutMs: 5 }
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(WaveError);
    expect((error as WaveError).code).toBe("timeout");
  });
});

describe("runWaveOperation (feature gate)", () => {
  it("skips when the flag is off", async () => {
    const result = await runWaveOperation<unknown>(
      "query {}",
      {},
      { env: { WAVE_ACCESS_TOKEN: "t", WAVE_BUSINESS_ID: "b" } }
    );
    expect(result).toEqual({ skipped: true });
  });

  it("skips when the token is missing", async () => {
    const result = await runWaveOperation<unknown>(
      "query {}",
      {},
      { env: { WAVE_INVOICING_ENABLED: "true", WAVE_BUSINESS_ID: "b" } }
    );
    expect(result).toEqual({ skipped: true });
  });

  it("skips when the business id is missing", async () => {
    const result = await runWaveOperation<unknown>(
      "query {}",
      {},
      { env: { WAVE_INVOICING_ENABLED: "true", WAVE_ACCESS_TOKEN: "t" } }
    );
    expect(result).toEqual({ skipped: true });
  });

  it("runs when enabled and configured", async () => {
    const { fetchFn } = fakeFetch({ data: { business: { id: "b" } } });

    const result = await runWaveOperation<{ business: { id: string } }>(
      "query {}",
      {},
      { env: ENABLED_ENV, fetchFn }
    );

    expect(result).toEqual({
      skipped: false,
      ok: true,
      data: { business: { id: "b" } },
    });
  });

  it("returns a normalised failure instead of throwing", async () => {
    const { fetchFn } = fakeFetch({ errors: [{ message: "nope" }] });

    const result = await runWaveOperation<unknown>(
      "query {}",
      {},
      {
        env: ENABLED_ENV,
        fetchFn,
      }
    );

    expect(result).toMatchObject({
      skipped: false,
      ok: false,
      error: { code: "graphql", message: "nope" },
    });
  });
});

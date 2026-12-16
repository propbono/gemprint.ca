// Self-tests for scripts/gsc-report.mjs — dependency-free, run with:
//   node --test scripts/gsc-report.selftest.mjs

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import {
  LOGIN_COMMAND,
  buildCsvFiles,
  computeDelta,
  computePeriods,
  countryLabel,
  csvEscape,
  csvPercent,
  csvPosition,
  describeApiError,
  deviceLabel,
  findLowCtr,
  findStrikingDistance,
  formatReportText,
  normalizeRows,
  parseArgs,
  pickSite,
  runCli,
} from "./gsc-report.mjs";

const tempDirs = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop(), { recursive: true, force: true });
  }
});

function fakeResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (payload === undefined ? "" : JSON.stringify(payload)),
  };
}

const SITE = "sc-domain:gemprint.ca";

function makeFakeFetch(overrides = {}) {
  const calls = [];
  const handler = async (url, init) => {
    calls.push({ url, init });
    if (overrides[url]) return overrides[url](url, init);
    if (url.endsWith("/sites")) {
      return fakeResponse(200, {
        siteEntry: [
          { siteUrl: "sc-domain:other.example", permissionLevel: "siteOwner" },
          { siteUrl: SITE, permissionLevel: "siteOwner" },
        ],
      });
    }
    if (url.endsWith("/sitemaps")) {
      return fakeResponse(200, {
        sitemap: [
          {
            path: "https://gemprint.ca/sitemap.xml",
            lastSubmitted: "2026-12-05T23:42:36.137Z",
            lastDownloaded: "2026-12-10T20:03:25.776Z",
            isPending: false,
            errors: "0",
            warnings: "0",
            contents: [{ type: "web", submitted: "14", indexed: "0" }],
          },
        ],
      });
    }
    if (url.includes("/searchAnalytics/query")) {
      const body = JSON.parse(init.body);
      const isCurrent = body.startDate === "2026-11-16";
      const dimension = body.dimensions?.[0] ?? "totals";
      if (!isCurrent) {
        return fakeResponse(200, { rows: [] });
      }
      if (dimension === "totals") {
        return fakeResponse(200, {
          rows: [{ clicks: 0, impressions: 22, ctr: 0, position: 16.59 }],
        });
      }
      const rowsByDimension = {
        query: [
          {
            keys: ["gemprint"],
            clicks: 0,
            impressions: 4,
            ctr: 0,
            position: 3.75,
          },
          {
            keys: ["gem printers"],
            clicks: 0,
            impressions: 1,
            ctr: 0,
            position: 12,
          },
        ],
        page: [
          {
            keys: ["https://gemprint.ca/"],
            clicks: 0,
            impressions: 22,
            ctr: 0,
            position: 16.59,
          },
        ],
        country: [
          {
            keys: ["can"],
            clicks: 0,
            impressions: 18,
            ctr: 0,
            position: 19.17,
          },
          {
            keys: ["tto"],
            clicks: 0,
            impressions: 1,
            ctr: 0,
            position: 2,
          },
        ],
        device: [
          {
            keys: ["DESKTOP"],
            clicks: 0,
            impressions: 14,
            ctr: 0,
            position: 22.86,
          },
          {
            keys: ["MOBILE"],
            clicks: 0,
            impressions: 8,
            ctr: 0,
            position: 5.62,
          },
        ],
      };
      return fakeResponse(200, { rows: rowsByDimension[dimension] ?? [] });
    }
    throw new Error(`Unexpected URL in test: ${url}`);
  };
  return { fetch: handler, calls };
}

function captureStreams() {
  let out = "";
  let err = "";
  return {
    stdout: {
      write: (chunk) => {
        out += chunk;
      },
    },
    stderr: {
      write: (chunk) => {
        err += chunk;
      },
    },
    get out() {
      return out;
    },
    get err() {
      return err;
    },
  };
}

const FIXED_NOW = new Date(2026, 11, 15, 12, 0, 0);

test("parseArgs applies defaults", () => {
  assert.deepEqual(parseArgs([]), {
    site: null,
    days: 28,
    end: null,
    top: 10,
    minImpressions: 100,
    json: false,
    csvDir: null,
    help: false,
  });
});

test("parseArgs parses flags, inline values and --flag=value", () => {
  assert.deepEqual(
    parseArgs([
      "--site",
      SITE,
      "--days=14",
      "--end",
      "2026-12-13",
      "--top",
      "5",
      "--min-impressions=25",
      "--json",
      "--csv",
      "/tmp/out",
    ]),
    {
      site: SITE,
      days: 14,
      end: "2026-12-13",
      top: 5,
      minImpressions: 25,
      json: true,
      csvDir: "/tmp/out",
      help: false,
    }
  );
});

test("parseArgs rejects unknown flags, bad values and missing values", () => {
  assert.throws(() => parseArgs(["--bogus"]), /Unknown option/);
  assert.throws(() => parseArgs(["--days", "abc"]), /positive integer/);
  assert.throws(() => parseArgs(["--days", "0"]), /positive integer/);
  assert.throws(() => parseArgs(["--csv"]), /Missing value/);
  assert.throws(() => parseArgs(["--end", "12-13-2026"]), /must be a date/);
});

test("computePeriods splits 28-day current and previous periods", () => {
  const periods = computePeriods({ now: FIXED_NOW });
  assert.deepEqual(periods.current, {
    startDate: "2026-11-16",
    endDate: "2026-12-13",
  });
  assert.deepEqual(periods.previous, {
    startDate: "2026-10-19",
    endDate: "2026-11-15",
  });
});

test("computePeriods honours --days and --end", () => {
  const periods = computePeriods({ days: 7, endDate: "2026-12-13" });
  assert.deepEqual(periods.current, {
    startDate: "2026-12-07",
    endDate: "2026-12-13",
  });
  assert.deepEqual(periods.previous, {
    startDate: "2026-11-30",
    endDate: "2026-12-06",
  });
});

test("pickSite prefers sc-domain:gemprint.ca", () => {
  assert.equal(
    pickSite([{ siteUrl: "https://gemprint.ca/" }, { siteUrl: SITE }]),
    SITE
  );
});

test("pickSite falls back to https://gemprint.ca/", () => {
  assert.equal(
    pickSite([{ siteUrl: "https://gemprint.ca/" }]),
    "https://gemprint.ca/"
  );
});

test("pickSite honours --site and errors clearly when missing", () => {
  assert.equal(pickSite([{ siteUrl: SITE }], SITE), SITE);
  assert.throws(
    () => pickSite([{ siteUrl: SITE }], "sc-domain:nope"),
    /not found/
  );
  assert.throws(() => pickSite([], null), /gemprint\.ca/);
});

test("normalizeRows labels countries and devices", () => {
  const rows = normalizeRows(
    [{ keys: ["can"], clicks: 0, impressions: 18, ctr: 0, position: 19.17 }],
    "country"
  );
  assert.deepEqual(rows[0], {
    key: "Canada",
    clicks: 0,
    impressions: 18,
    ctr: 0,
    position: 19.17,
  });
  const devices = normalizeRows(
    [{ keys: ["MOBILE"], clicks: 0, impressions: 8, ctr: 0, position: 5.62 }],
    "device"
  );
  assert.equal(devices[0].key, "Mobile");
  assert.equal(countryLabel("tto"), "Trinidad & Tobago");
  assert.equal(countryLabel(""), "");
  assert.equal(deviceLabel("DESKTOP"), "Desktop");
});

test("normalizeRows falls back to computed CTR", () => {
  const rows = normalizeRows(
    [{ keys: ["x"], clicks: 1, impressions: 4, position: 3 }],
    "query"
  );
  assert.equal(rows[0].ctr, 0.25);
});

test("findStrikingDistance keeps positions 8-20 with impressions", () => {
  const rows = [
    { key: "a", clicks: 0, impressions: 4, ctr: 0, position: 3.75 },
    { key: "b", clicks: 0, impressions: 3, ctr: 0, position: 8 },
    { key: "c", clicks: 0, impressions: 2, ctr: 0, position: 20 },
    { key: "d", clicks: 0, impressions: 9, ctr: 0, position: 20.1 },
    { key: "e", clicks: 0, impressions: 0, ctr: 0, position: 12 },
  ];
  assert.deepEqual(
    findStrikingDistance(rows).map((row) => row.key),
    ["b", "c"]
  );
});

test("findLowCtr applies the impressions floor and 2% ceiling", () => {
  const rows = [
    { key: "a", clicks: 1, impressions: 500, ctr: 0.002, position: 5 },
    { key: "b", clicks: 0, impressions: 100, ctr: 0, position: 5 },
    { key: "c", clicks: 0, impressions: 99, ctr: 0, position: 5 },
    { key: "d", clicks: 5, impressions: 500, ctr: 0.01, position: 5 },
    { key: "e", clicks: 10, impressions: 500, ctr: 0.02, position: 5 },
  ];
  assert.deepEqual(
    findLowCtr(rows).map((row) => row.key),
    ["d", "a", "b"]
  );
  assert.deepEqual(
    findLowCtr(rows, { minImpressions: 50 }).map((row) => row.key),
    ["d", "a", "b", "c"]
  );
});

test("computeDelta handles an empty previous period", () => {
  const current = { clicks: 2, impressions: 100, ctr: 0.02, position: 10 };
  const previous = { clicks: 1, impressions: 50, ctr: 0.02, position: 12 };
  const delta = computeDelta(current, previous);
  assert.equal(delta.clicks, 1);
  assert.equal(delta.clicksPct, 1);
  assert.equal(delta.impressionsPct, 1);
  assert.equal(delta.ctrPoints, 0);
  assert.equal(delta.position, -2);
  assert.equal(delta.hasPrevious, true);
  const empty = computeDelta(current, {
    clicks: 0,
    impressions: 0,
    ctr: 0,
    position: 0,
  });
  assert.equal(empty.impressionsPct, null);
  assert.equal(empty.position, null);
  assert.equal(empty.hasPrevious, false);
});

test("CSV helpers format like the Search Console UI export", () => {
  assert.equal(csvPercent(0), "0%");
  assert.equal(csvPercent(0.025), "2.5%");
  assert.equal(csvPercent(0.05), "5%");
  assert.equal(csvPercent(0.0001), "0.01%");
  assert.equal(csvPosition(68.5), "68.5");
  assert.equal(csvPosition(2), "2");
  assert.equal(csvPosition(19.1666), "19.17");
  assert.equal(csvEscape("a,b"), '"a,b"');
  assert.equal(csvEscape('say "hi"'), '"say ""hi"""');
});

test("buildCsvFiles uses UI-compatible headers and no trailing newline", () => {
  const report = {
    queries: [
      { key: "gemprint", clicks: 0, impressions: 4, ctr: 0, position: 3.75 },
      {
        key: "gmg printing",
        clicks: 0,
        impressions: 2,
        ctr: 0,
        position: 68.5,
      },
    ],
    pages: [
      {
        key: "https://gemprint.ca/",
        clicks: 0,
        impressions: 22,
        ctr: 0,
        position: 16.59,
      },
    ],
    countries: [
      { key: "Canada", clicks: 0, impressions: 18, ctr: 0, position: 19.17 },
      {
        key: "Trinidad & Tobago",
        clicks: 0,
        impressions: 1,
        ctr: 0,
        position: 2,
      },
    ],
    devices: [
      { key: "Desktop", clicks: 0, impressions: 14, ctr: 0, position: 22.86 },
      { key: "Mobile", clicks: 0, impressions: 8, ctr: 0, position: 5.62 },
    ],
  };
  const files = buildCsvFiles(report);
  assert.deepEqual(Object.keys(files), [
    "Queries.csv",
    "Pages.csv",
    "Countries.csv",
    "Devices.csv",
  ]);
  assert.equal(
    files["Queries.csv"],
    "Top queries,Clicks,Impressions,CTR,Position\n" +
      "gemprint,0,4,0%,3.75\n" +
      "gmg printing,0,2,0%,68.5"
  );
  assert.equal(
    files["Pages.csv"],
    "Top pages,Clicks,Impressions,CTR,Position\n" +
      "https://gemprint.ca/,0,22,0%,16.59"
  );
  assert.ok(files["Countries.csv"].includes("Trinidad & Tobago,0,1,0%,2"));
  assert.equal(
    files["Devices.csv"],
    "Device,Clicks,Impressions,CTR,Position\n" +
      "Desktop,0,14,0%,22.86\n" +
      "Mobile,0,8,0%,5.62"
  );
  for (const contents of Object.values(files)) {
    assert.equal(contents.endsWith("\n"), false);
  }
});

test("describeApiError tells the user how to log in for 401", () => {
  const error = describeApiError(401, {
    error: { message: "Invalid Credentials" },
  });
  assert.match(error.message, /401/);
  assert.ok(error.hint.includes(LOGIN_COMMAND));
  assert.ok(error.hint.includes("webmasters.readonly"));
});

test("describeApiError explains the quota project fix for 403", () => {
  const error = describeApiError(403, {
    error: {
      message:
        "The searchconsole.googleapis.com API requires a quota project, which is not set by default.",
    },
  });
  assert.match(error.hint, /set-quota-project/);
  assert.ok(error.hint.includes("GSC_QUOTA_PROJECT"));
  assert.ok(error.hint.includes(LOGIN_COMMAND));
});

test("describeApiError mentions enabling the API when it is disabled", () => {
  const error = describeApiError(403, {
    error: {
      message: "Search Console API has not been used in project 123 before",
      errors: [{ reason: "accessNotConfigured" }],
    },
  });
  assert.match(error.hint, /Enable it/);
  assert.ok(error.hint.includes(LOGIN_COMMAND));
});

test("runCli fails clearly when gcloud has no login", async () => {
  const streams = captureStreams();
  const code = await runCli([], {
    ...streams,
    env: {},
    runGcloud: async () => {
      throw new Error("no credentials");
    },
    quotaProject: null,
  });
  assert.equal(code, 1);
  assert.ok(streams.err.includes("Could not get a Google access token"));
  assert.ok(streams.err.includes(LOGIN_COMMAND));
});

test("runCli fails clearly on a 401 from the API", async () => {
  const streams = captureStreams();
  const code = await runCli([], {
    ...streams,
    env: { GSC_ACCESS_TOKEN: "bad-token" },
    quotaProject: "test-project",
    now: FIXED_NOW,
    fetch: async () =>
      fakeResponse(401, { error: { message: "Invalid Credentials" } }),
  });
  assert.equal(code, 1);
  assert.ok(streams.err.includes("401"));
  assert.ok(streams.err.includes(LOGIN_COMMAND));
});

test("runCli prints the readable report and writes CSVs", async () => {
  const streams = captureStreams();
  const { fetch, calls } = makeFakeFetch();
  const dir = await mkdtemp(join(tmpdir(), "gsc-report-test-"));
  tempDirs.push(dir);
  const code = await runCli(["--csv", dir], {
    ...streams,
    env: { GSC_ACCESS_TOKEN: "ok-token" },
    quotaProject: "test-project",
    now: FIXED_NOW,
    fetch,
  });
  assert.equal(code, 0);
  assert.ok(streams.out.includes("Google Search Console report"));
  assert.ok(streams.out.includes("Impressions         22"));
  assert.ok(streams.out.includes("Striking-distance opportunities"));
  assert.ok(streams.out.includes("gem printers"));
  assert.ok(streams.out.includes("Low-CTR opportunities"));
  assert.ok(
    streams.out.includes("Indexing report is not available in the API")
  );
  assert.ok(streams.out.includes("14 submitted, 0 indexed"));
  assert.ok(streams.err.includes("Queries.csv"));
  const firstQueryCall = calls.find((call) =>
    call.url.includes("/searchAnalytics/query")
  );
  assert.equal(
    firstQueryCall.init.headers["x-goog-user-project"],
    "test-project"
  );
  assert.equal(firstQueryCall.init.headers.Authorization, "Bearer ok-token");
  const queriesCsv = await readFile(join(dir, "Queries.csv"), "utf8");
  assert.equal(
    queriesCsv.split("\n")[0],
    "Top queries,Clicks,Impressions,CTR,Position"
  );
  const countriesCsv = await readFile(join(dir, "Countries.csv"), "utf8");
  assert.ok(countriesCsv.includes("Canada,0,18,0%,19.17"));
  assert.ok(countriesCsv.includes("Trinidad & Tobago,0,1,0%,2"));
  const devicesCsv = await readFile(join(dir, "Devices.csv"), "utf8");
  assert.ok(devicesCsv.includes("Desktop,0,14,0%,22.86"));
});

test("runCli prints JSON only on stdout when --json is passed", async () => {
  const streams = captureStreams();
  const { fetch } = makeFakeFetch();
  const code = await runCli(["--json", "--days", "28"], {
    ...streams,
    env: { GSC_ACCESS_TOKEN: "ok-token" },
    quotaProject: "test-project",
    now: FIXED_NOW,
    fetch,
  });
  assert.equal(code, 0);
  const parsed = JSON.parse(streams.out);
  assert.equal(parsed.site, SITE);
  assert.equal(parsed.totals.current.impressions, 22);
  assert.equal(parsed.totals.previous.impressions, 0);
  assert.ok(parsed.queries.some((row) => row.key === "gemprint"));
  assert.equal(parsed.opportunities.strikingDistance[0].key, "gem printers");
  assert.equal(parsed.sitemaps[0].path, "https://gemprint.ca/sitemap.xml");
});

test("runCli errors clearly when the requested property is unknown", async () => {
  const streams = captureStreams();
  const { fetch } = makeFakeFetch();
  const code = await runCli(["--site", "sc-domain:nope"], {
    ...streams,
    env: { GSC_ACCESS_TOKEN: "ok-token" },
    quotaProject: "test-project",
    now: FIXED_NOW,
    fetch,
  });
  assert.equal(code, 1);
  assert.ok(
    streams.err.includes('Search Console property "sc-domain:nope" not found')
  );
  assert.ok(streams.err.includes(SITE));
});

test("formatReportText keeps table headers and rows aligned", () => {
  const report = {
    site: SITE,
    days: 28,
    periods: {
      current: { startDate: "2026-11-16", endDate: "2026-12-13" },
      previous: { startDate: "2026-10-19", endDate: "2026-11-15" },
    },
    totals: {
      current: { clicks: 0, impressions: 22, ctr: 0, position: 16.59 },
      previous: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
      delta: computeDelta(
        { clicks: 0, impressions: 22, ctr: 0, position: 16.59 },
        { clicks: 0, impressions: 0, ctr: 0, position: 0 }
      ),
    },
    queries: [
      {
        key: "gemtron canada corporation",
        clicks: 0,
        impressions: 1,
        ctr: 0,
        position: 66,
      },
    ],
    pages: [],
    countries: [],
    devices: [],
    opportunities: {
      strikingDistance: [],
      lowCtrQueries: [],
      lowCtrPages: [],
    },
    sitemaps: [],
  };
  const text = formatReportText(report);
  const lines = text.split("\n");
  const headerIndex = lines.findIndex((line) => line.includes("Query"));
  assert.ok(lines[headerIndex + 1].includes("gemtron canada corporation"));
  assert.ok(text.includes("Indexing report is not available in the API"));
});

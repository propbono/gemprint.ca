#!/usr/bin/env node
// Google Search Console report for gemprint.ca.
// Dependency-free Node ESM: uses gcloud Application Default Credentials (or
// GSC_ACCESS_TOKEN) plus the Search Console REST API via fetch.

import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const WEBMASTERS_BASE = "https://www.googleapis.com/webmasters/v3";
const SEARCH_ANALYTICS_BASE =
  "https://searchconsole.googleapis.com/webmasters/v3";
const SITE_CANDIDATES = ["sc-domain:gemprint.ca", "https://gemprint.ca/"];
// Search Console returns country dimension keys as lowercase ISO alpha-3
// codes; the UI export (and the existing CSVs) use English country names.
const COUNTRY_NAMES = {
  abw: "Aruba",
  afg: "Afghanistan",
  ago: "Angola",
  aia: "Anguilla",
  ala: "Åland Islands",
  alb: "Albania",
  and: "Andorra",
  are: "United Arab Emirates",
  arg: "Argentina",
  arm: "Armenia",
  asm: "American Samoa",
  ata: "Antarctica",
  atf: "French Southern Territories",
  atg: "Antigua and Barbuda",
  aus: "Australia",
  aut: "Austria",
  aze: "Azerbaijan",
  bdi: "Burundi",
  bel: "Belgium",
  ben: "Benin",
  bes: "Bonaire",
  bfa: "Burkina Faso",
  bgd: "Bangladesh",
  bgr: "Bulgaria",
  bhr: "Bahrain",
  bhs: "Bahamas",
  bih: "Bosnia and Herzegovina",
  blm: "Saint Barthélemy",
  blr: "Belarus",
  blz: "Belize",
  bmu: "Bermuda",
  bol: "Bolivia",
  bra: "Brazil",
  brb: "Barbados",
  brn: "Brunei",
  btn: "Bhutan",
  bvt: "Bouvet Island",
  bwa: "Botswana",
  caf: "Central African Republic",
  can: "Canada",
  cck: "Cocos (Keeling) Islands",
  che: "Switzerland",
  chl: "Chile",
  chn: "China",
  civ: "Côte d'Ivoire",
  cmr: "Cameroon",
  cod: "DR Congo",
  cog: "Congo",
  cok: "Cook Islands",
  col: "Colombia",
  com: "Comoros",
  cpv: "Cabo Verde",
  cri: "Costa Rica",
  cub: "Cuba",
  cuw: "Curaçao",
  cxr: "Christmas Island",
  cym: "Cayman Islands",
  cyp: "Cyprus",
  cze: "Czechia",
  deu: "Germany",
  dji: "Djibouti",
  dma: "Dominica",
  dnk: "Denmark",
  dom: "Dominican Republic",
  dza: "Algeria",
  ecu: "Ecuador",
  egy: "Egypt",
  eri: "Eritrea",
  esh: "Western Sahara",
  esp: "Spain",
  est: "Estonia",
  eth: "Ethiopia",
  fin: "Finland",
  fji: "Fiji",
  flk: "Falkland Islands (Malvinas)",
  fra: "France",
  fro: "Faroe Islands",
  fsm: "Micronesia",
  gab: "Gabon",
  gbr: "United Kingdom",
  geo: "Georgia",
  ggy: "Guernsey",
  gha: "Ghana",
  gib: "Gibraltar",
  gin: "Guinea",
  glp: "Guadeloupe",
  gmb: "Gambia",
  gnb: "Guinea-Bissau",
  gnq: "Equatorial Guinea",
  grc: "Greece",
  grd: "Grenada",
  grl: "Greenland",
  gtm: "Guatemala",
  guf: "French Guiana",
  gum: "Guam",
  guy: "Guyana",
  hkg: "Hong Kong",
  hmd: "Heard Island and McDonald Islands",
  hnd: "Honduras",
  hrv: "Croatia",
  hti: "Haiti",
  hun: "Hungary",
  idn: "Indonesia",
  imn: "Isle of Man",
  ind: "India",
  iot: "British Indian Ocean Territory",
  irl: "Ireland",
  irn: "Iran",
  irq: "Iraq",
  isl: "Iceland",
  isr: "Israel",
  ita: "Italy",
  jam: "Jamaica",
  jey: "Jersey",
  jor: "Jordan",
  jpn: "Japan",
  kaz: "Kazakhstan",
  ken: "Kenya",
  kgz: "Kyrgyzstan",
  khm: "Cambodia",
  kir: "Kiribati",
  kna: "Saint Kitts and Nevis",
  kor: "South Korea",
  kwt: "Kuwait",
  lao: "Laos",
  lbn: "Lebanon",
  lbr: "Liberia",
  lby: "Libya",
  lca: "Saint Lucia",
  lie: "Liechtenstein",
  lka: "Sri Lanka",
  lso: "Lesotho",
  ltu: "Lithuania",
  lux: "Luxembourg",
  lva: "Latvia",
  mac: "Macao",
  maf: "Saint Martin (French part)",
  mar: "Morocco",
  mco: "Monaco",
  mda: "Moldova",
  mdg: "Madagascar",
  mdv: "Maldives",
  mex: "Mexico",
  mhl: "Marshall Islands",
  mkd: "North Macedonia",
  mli: "Mali",
  mlt: "Malta",
  mmr: "Myanmar",
  mne: "Montenegro",
  mng: "Mongolia",
  mnp: "Northern Mariana Islands",
  moz: "Mozambique",
  mrt: "Mauritania",
  msr: "Montserrat",
  mtq: "Martinique",
  mus: "Mauritius",
  mwi: "Malawi",
  mys: "Malaysia",
  myt: "Mayotte",
  nam: "Namibia",
  ncl: "New Caledonia",
  ner: "Niger",
  nfk: "Norfolk Island",
  nga: "Nigeria",
  nic: "Nicaragua",
  niu: "Niue",
  nld: "Netherlands",
  nor: "Norway",
  npl: "Nepal",
  nru: "Nauru",
  nzl: "New Zealand",
  omn: "Oman",
  pak: "Pakistan",
  pan: "Panama",
  pcn: "Pitcairn",
  per: "Peru",
  phl: "Philippines",
  plw: "Palau",
  png: "Papua New Guinea",
  pol: "Poland",
  pri: "Puerto Rico",
  prk: "North Korea",
  prt: "Portugal",
  pry: "Paraguay",
  pse: "Palestine",
  pyf: "French Polynesia",
  qat: "Qatar",
  reu: "Réunion",
  rou: "Romania",
  rus: "Russia",
  rwa: "Rwanda",
  sau: "Saudi Arabia",
  sdn: "Sudan",
  sen: "Senegal",
  sgp: "Singapore",
  sgs: "South Georgia and the South Sandwich Islands",
  shn: "Saint Helena",
  sjm: "Svalbard and Jan Mayen",
  slb: "Solomon Islands",
  sle: "Sierra Leone",
  slv: "El Salvador",
  smr: "San Marino",
  som: "Somalia",
  spm: "Saint Pierre and Miquelon",
  srb: "Serbia",
  ssd: "South Sudan",
  stp: "Sao Tome and Principe",
  sur: "Suriname",
  svk: "Slovakia",
  svn: "Slovenia",
  swe: "Sweden",
  swz: "Eswatini",
  sxm: "Sint Maarten (Dutch part)",
  syc: "Seychelles",
  syr: "Syria",
  tca: "Turks and Caicos Islands",
  tcd: "Chad",
  tgo: "Togo",
  tha: "Thailand",
  tjk: "Tajikistan",
  tkl: "Tokelau",
  tkm: "Turkmenistan",
  tls: "Timor-Leste",
  ton: "Tonga",
  tto: "Trinidad & Tobago",
  tun: "Tunisia",
  tur: "Turkey",
  tuv: "Tuvalu",
  twn: "Taiwan",
  tza: "Tanzania",
  uga: "Uganda",
  ukr: "Ukraine",
  umi: "United States Minor Outlying Islands",
  ury: "Uruguay",
  usa: "United States",
  uzb: "Uzbekistan",
  vat: "Holy See",
  vct: "Saint Vincent and the Grenadines",
  ven: "Venezuela",
  vgb: "Virgin Islands (British)",
  vir: "Virgin Islands (U.S.)",
  vnm: "Vietnam",
  vut: "Vanuatu",
  wlf: "Wallis and Futuna",
  wsm: "Samoa",
  yem: "Yemen",
  zaf: "South Africa",
  zmb: "Zambia",
  zwe: "Zimbabwe",
};

const AUTH_SCOPES = [
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/webmasters.readonly",
].join(",");
export const LOGIN_COMMAND = `gcloud auth application-default login --scopes=${AUTH_SCOPES}`;
const ENABLE_API_URL =
  "https://console.cloud.google.com/apis/library/searchconsole.googleapis.com";
const DEFAULT_DAYS = 28;
const DEFAULT_LAG_DAYS = 2;
const DEFAULT_ROW_LIMIT = 25000;
const TABLE_KEY_WIDTH = 52;

export const USAGE = `Usage: node scripts/gsc-report.mjs [options]

Reports Search Console search analytics (last N days vs the previous N days)
and sitemap status for gemprint.ca.

Options:
  --site <name>          Search Console property (default: auto-detect gemprint.ca)
  --days <n>             Days per period (default: ${DEFAULT_DAYS})
  --end <YYYY-MM-DD>     Last day of the current period (default: today minus ${DEFAULT_LAG_DAYS} days)
  --top <n>              Rows in the top queries/pages tables (default: 10)
  --min-impressions <n>  Impressions floor for low-CTR opportunities (default: 100)
  --json                 Print the full report as JSON instead of text
  --csv <dir>            Also write Queries.csv, Pages.csv, Countries.csv, Devices.csv
  -h, --help             Show this help

Environment:
  GSC_ACCESS_TOKEN       Use this access token instead of calling gcloud
  GSC_QUOTA_PROJECT      Override the quota project sent as x-goog-user-project
                         (default: quota_project_id from the ADC credentials file)

One-time setup:
  1. Enable the Search Console API in a Google Cloud project: ${ENABLE_API_URL}
  2. ${LOGIN_COMMAND}
  3. gcloud auth application-default set-quota-project <PROJECT_ID>

Note: the Search Console UI's Indexing report (pages indexed / not indexed) is
not available through the API. This report covers search analytics + sitemaps.`;

export class GscError extends Error {
  constructor(message, { hint = "", exitCode = 1 } = {}) {
    super(message);
    this.name = "GscError";
    this.hint = hint;
    this.exitCode = exitCode;
  }
}

function parsePositiveInt(value, name) {
  if (!/^\d+$/.test(value)) {
    throw new GscError(`${name} must be a positive integer (got "${value}")`, {
      hint: USAGE,
      exitCode: 2,
    });
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new GscError(`${name} must be a positive integer (got "${value}")`, {
      hint: USAGE,
      exitCode: 2,
    });
  }
  return parsed;
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function splitFlag(raw) {
  if (raw.startsWith("--") && raw.includes("=")) {
    const index = raw.indexOf("=");
    return { flag: raw.slice(0, index), inlineValue: raw.slice(index + 1) };
  }
  return { flag: raw, inlineValue: null };
}

function readOptionValue(args, inlineValue, name) {
  const value = inlineValue ?? args.shift();
  if (value === undefined || value === "") {
    throw new GscError(`Missing value for ${name}`, {
      hint: USAGE,
      exitCode: 2,
    });
  }
  return value;
}

function applyOption(options, flag, inlineValue, args, raw) {
  if (flag === "-h" || flag === "--help") {
    options.help = true;
    return;
  }
  if (flag === "--json") {
    options.json = true;
    return;
  }
  if (flag === "--site") {
    options.site = readOptionValue(args, inlineValue, "--site");
    return;
  }
  if (flag === "--days") {
    options.days = parsePositiveInt(
      readOptionValue(args, inlineValue, "--days"),
      "--days"
    );
    return;
  }
  if (flag === "--end") {
    const end = readOptionValue(args, inlineValue, "--end");
    if (!isIsoDate(end)) {
      throw new GscError(
        `--end must be a date like 2026-12-13 (got "${end}")`,
        {
          hint: USAGE,
          exitCode: 2,
        }
      );
    }
    options.end = end;
    return;
  }
  if (flag === "--top") {
    options.top = parsePositiveInt(
      readOptionValue(args, inlineValue, "--top"),
      "--top"
    );
    return;
  }
  if (flag === "--min-impressions") {
    options.minImpressions = parsePositiveInt(
      readOptionValue(args, inlineValue, "--min-impressions"),
      "--min-impressions"
    );
    return;
  }
  if (flag === "--csv") {
    options.csvDir = readOptionValue(args, inlineValue, "--csv");
    return;
  }
  throw new GscError(`Unknown option: ${raw}`, {
    hint: USAGE,
    exitCode: 2,
  });
}

export function parseArgs(argv) {
  const options = {
    site: null,
    days: DEFAULT_DAYS,
    end: null,
    top: 10,
    minImpressions: 100,
    json: false,
    csvDir: null,
    help: false,
  };
  const args = [...argv];
  while (args.length > 0) {
    const raw = args.shift();
    const { flag, inlineValue } = splitFlag(raw);
    applyOption(options, flag, inlineValue, args, raw);
  }
  return options;
}

export function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDays(isoDate, delta) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

export function computePeriods({
  days = DEFAULT_DAYS,
  endDate,
  now = new Date(),
  lagDays = DEFAULT_LAG_DAYS,
} = {}) {
  const end = endDate ?? addDays(formatLocalDate(now), -lagDays);
  const start = addDays(end, -(days - 1));
  const previousEnd = addDays(start, -1);
  const previousStart = addDays(previousEnd, -(days - 1));
  return {
    current: { startDate: start, endDate: end },
    previous: { startDate: previousStart, endDate: previousEnd },
  };
}

function parseJsonSafe(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function execGcloudToken() {
  return new Promise((resolve, reject) => {
    execFile(
      "gcloud",
      ["auth", "application-default", "print-access-token"],
      { encoding: "utf8" },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || error.message || "").trim();
          reject(new Error(detail || "gcloud auth failed"));
          return;
        }
        resolve(String(stdout || "").trim());
      }
    );
  });
}

export async function getAccessToken({ env = process.env, runGcloud } = {}) {
  const fromEnv = (env.GSC_ACCESS_TOKEN || "").trim();
  if (fromEnv) return fromEnv;
  const runner = runGcloud ?? execGcloudToken;
  let token = "";
  try {
    token = (await runner()).trim();
  } catch (error) {
    throw new GscError(
      `Could not get a Google access token from gcloud: ${error.message}`,
      {
        hint: `Log in with the Search Console scopes:\n  ${LOGIN_COMMAND}\nOr set GSC_ACCESS_TOKEN to a valid access token.`,
      }
    );
  }
  if (!token) {
    throw new GscError("gcloud returned an empty access token", {
      hint: `Log in with the Search Console scopes:\n  ${LOGIN_COMMAND}`,
    });
  }
  return token;
}

export async function readQuotaProjectId({
  env = process.env,
  readFileImpl = readFile,
  homeDir = homedir(),
} = {}) {
  const override = (env.GSC_QUOTA_PROJECT || "").trim();
  if (override) return override;
  const adcPath =
    env.GOOGLE_APPLICATION_CREDENTIALS ||
    join(homeDir, ".config", "gcloud", "application_default_credentials.json");
  try {
    const parsed = JSON.parse(await readFileImpl(adcPath, "utf8"));
    const quota = String(parsed?.quota_project_id || "").trim();
    return quota || null;
  } catch {
    return null;
  }
}

export function pickSite(sites, preferredSite) {
  const names = (sites || [])
    .map((entry) => entry?.siteUrl)
    .filter((value) => typeof value === "string" && value.length > 0);
  if (preferredSite) {
    if (names.includes(preferredSite)) return preferredSite;
    throw new GscError(`Search Console property "${preferredSite}" not found`, {
      hint: `Available properties:\n  ${names.join("\n  ") || "(none)"}\nPass one with --site <name>.`,
    });
  }
  for (const candidate of SITE_CANDIDATES) {
    if (names.includes(candidate)) return candidate;
  }
  const loose = names.find((name) => name.includes("gemprint.ca"));
  if (loose) return loose;
  throw new GscError(
    "Could not find a gemprint.ca property in Search Console",
    {
      hint: `Available properties:\n  ${names.join("\n  ") || "(none)"}\nPass one with --site <name>.`,
    }
  );
}

export function describeApiError(status, payload) {
  const apiMessage = payload?.error?.message || `HTTP ${status}`;
  const reason = payload?.error?.errors?.[0]?.reason || "";
  const lower = `${apiMessage} ${reason}`.toLowerCase();
  if (status === 401) {
    return new GscError(
      `Search Console API rejected the token (401): ${apiMessage}`,
      {
        hint: `Re-authenticate (scopes: cloud-platform + webmasters.readonly):\n  ${LOGIN_COMMAND}\nThen retry, or set GSC_ACCESS_TOKEN to a valid access token.`,
      }
    );
  }
  if (status === 403) {
    return new GscError(
      `Search Console API denied access (403): ${apiMessage}`,
      {
        hint: quotaHint(lower),
      }
    );
  }
  if (status === 404) {
    return new GscError(`Search Console API returned 404: ${apiMessage}`, {
      hint: "Check the property with --site (for example --site sc-domain:gemprint.ca).",
    });
  }
  return new GscError(
    `Search Console API request failed (${status}): ${apiMessage}`
  );
}

function quotaHint(lowerMessage) {
  const loginHint = `If the token itself is the problem, re-authenticate:\n  ${LOGIN_COMMAND}`;
  if (lowerMessage.includes("quota project")) {
    return [
      "The Search Console API requires a quota project for local ADC.",
      "Set one and make sure the Search Console API is enabled in it:",
      "  gcloud auth application-default set-quota-project <PROJECT_ID>",
      "  GSC_QUOTA_PROJECT=<PROJECT_ID> node scripts/gsc-report.mjs",
      `  ${ENABLE_API_URL}`,
      loginHint,
    ].join("\n");
  }
  if (
    lowerMessage.includes("has not been used") ||
    lowerMessage.includes("service_disabled") ||
    lowerMessage.includes("disabled")
  ) {
    return [
      "The Search Console API is not enabled for the quota project.",
      `Enable it: ${ENABLE_API_URL}`,
      "Then set the quota project: gcloud auth application-default set-quota-project <PROJECT_ID>",
      loginHint,
    ].join("\n");
  }
  return [
    "The signed-in Google account may not have access to this Search Console property.",
    "Check the property name with --site, then make sure the account owns it.",
    loginHint,
  ].join("\n");
}

function buildHeaders(token, quotaProject) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };
  if (quotaProject) headers["x-goog-user-project"] = quotaProject;
  return headers;
}

async function requestJson(fetchImpl, { url, method = "GET", headers, body }) {
  const init = { method, headers };
  if (body !== undefined) {
    init.headers = { ...headers, "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetchImpl(url, init);
  } catch (error) {
    throw new GscError(
      `Network error calling the Search Console API: ${error.message}`
    );
  }
  const text = await response.text();
  const payload = parseJsonSafe(text);
  if (!response.ok) {
    throw describeApiError(response.status, payload);
  }
  return payload;
}

export function normalizeRows(rows, dimension) {
  const list = Array.isArray(rows) ? rows : [];
  return list.map((row) => {
    let key = dimension ? String(row?.keys?.[0] ?? "") : "";
    if (dimension === "country") key = countryLabel(key);
    if (dimension === "device") key = deviceLabel(key);
    const clicks = Number(row?.clicks ?? 0);
    const impressions = Number(row?.impressions ?? 0);
    const ctr = Number.isFinite(Number(row?.ctr))
      ? Number(row.ctr)
      : impressions > 0
        ? clicks / impressions
        : 0;
    const position = Number(row?.position ?? 0);
    return { key, clicks, impressions, ctr, position };
  });
}

export function sortRows(rows, sortBy = "clicks") {
  const rowsCopy = [...rows];
  rowsCopy.sort((a, b) => {
    if (sortBy === "impressions") {
      return (
        b.impressions - a.impressions ||
        b.clicks - a.clicks ||
        a.position - b.position ||
        a.key.localeCompare(b.key)
      );
    }
    return (
      b.clicks - a.clicks ||
      b.impressions - a.impressions ||
      a.position - b.position ||
      a.key.localeCompare(b.key)
    );
  });
  return rowsCopy;
}

export function findStrikingDistance(rows, { limit = 20 } = {}) {
  return sortRows(
    rows.filter(
      (row) => row.impressions > 0 && row.position >= 8 && row.position <= 20
    ),
    "impressions"
  ).slice(0, limit);
}

export function findLowCtr(
  rows,
  { minImpressions = 100, maxCtr = 0.02, limit = 20 } = {}
) {
  return sortRows(
    rows.filter((row) => row.impressions >= minImpressions && row.ctr < maxCtr),
    "impressions"
  ).slice(0, limit);
}

export function computeDelta(current, previous) {
  const cur = current || zeroTotals();
  const prev = previous || zeroTotals();
  const pctChange = (now, before) =>
    before > 0 ? (now - before) / before : null;
  return {
    clicks: cur.clicks - prev.clicks,
    clicksPct: pctChange(cur.clicks, prev.clicks),
    impressions: cur.impressions - prev.impressions,
    impressionsPct: pctChange(cur.impressions, prev.impressions),
    ctrPoints: cur.ctr - prev.ctr,
    position: prev.impressions > 0 ? cur.position - prev.position : null,
    hasPrevious: prev.impressions > 0 || prev.clicks > 0,
  };
}

function zeroTotals() {
  return { clicks: 0, impressions: 0, ctr: 0, position: 0 };
}

function totalsFromRow(row) {
  if (!row) return zeroTotals();
  const clicks = Number(row.clicks ?? 0);
  const impressions = Number(row.impressions ?? 0);
  const ctr = impressions > 0 ? clicks / impressions : 0;
  return {
    clicks,
    impressions,
    ctr,
    position: Number(row.position ?? 0),
  };
}

function totalsFromRows(rows) {
  let clicks = 0;
  let impressions = 0;
  let weightedPosition = 0;
  for (const row of rows) {
    clicks += row.clicks;
    impressions += row.impressions;
    weightedPosition += row.position * row.impressions;
  }
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    position: impressions > 0 ? weightedPosition / impressions : 0,
  };
}

export function csvEscape(value) {
  const text = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

export function rowsToCsv(header, rows) {
  const lines = [header.map(csvEscape).join(",")];
  for (const row of rows) {
    lines.push(row.map(csvEscape).join(","));
  }
  // No trailing newline: matches the Search Console UI export files.
  return lines.join("\n");
}

export function csvPercent(ratio) {
  const rounded = Math.round(Number(ratio || 0) * 10000) / 100;
  if (rounded === 0) return "0%";
  const text = rounded.toFixed(2).replace(/\.?0+$/, "");
  return `${text}%`;
}

export function csvPosition(position) {
  const rounded = Math.round(Number(position || 0) * 100) / 100;
  return String(rounded);
}

export function deviceLabel(key) {
  const lower = String(key || "").toLowerCase();
  if (lower === "desktop") return "Desktop";
  if (lower === "mobile") return "Mobile";
  if (lower === "tablet") return "Tablet";
  if (!lower) return String(key || "");
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function countryLabel(key) {
  const code = String(key || "").toLowerCase();
  if (!code) return "";
  return COUNTRY_NAMES[code] ?? String(key).toUpperCase();
}

function standardCsvRows(rows) {
  return rows.map((row) => [
    row.key,
    row.clicks,
    row.impressions,
    csvPercent(row.ctr),
    csvPosition(row.position),
  ]);
}

export function buildCsvFiles(report) {
  return {
    "Queries.csv": rowsToCsv(
      ["Top queries", "Clicks", "Impressions", "CTR", "Position"],
      standardCsvRows(sortRows(report.queries, "clicks"))
    ),
    "Pages.csv": rowsToCsv(
      ["Top pages", "Clicks", "Impressions", "CTR", "Position"],
      standardCsvRows(sortRows(report.pages, "clicks"))
    ),
    "Countries.csv": rowsToCsv(
      ["Country", "Clicks", "Impressions", "CTR", "Position"],
      standardCsvRows(sortRows(report.countries, "clicks"))
    ),
    "Devices.csv": rowsToCsv(
      ["Device", "Clicks", "Impressions", "CTR", "Position"],
      standardCsvRows(sortRows(report.devices, "clicks"))
    ),
  };
}

export async function writeCsvFiles(
  report,
  directory,
  writeFileImpl = writeFile
) {
  const files = buildCsvFiles(report);
  await mkdir(directory, { recursive: true });
  const written = [];
  for (const [name, contents] of Object.entries(files)) {
    const path = join(directory, name);
    await writeFileImpl(path, contents, "utf8");
    written.push(path);
  }
  return written;
}

function formatNumber(value) {
  const rounded = Math.round(Number(value || 0));
  return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatPercentRatio(ratio) {
  return `${(Number(ratio || 0) * 100).toFixed(2)}%`;
}

function formatPosition(position) {
  return Number(position || 0).toFixed(2);
}

function truncate(text, maxLength) {
  const value = String(text ?? "");
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength - 3)}...`;
}

function signed(value) {
  if (value > 0) return `+${value}`;
  return String(value);
}

function formatCountDelta(delta, pct) {
  if (delta === 0) return "no change";
  const base = signed(formatNumber(delta));
  if (pct === null || pct === undefined) return `${base} (new)`;
  return `${base} (${signed((pct * 100).toFixed(1))}%)`;
}

function formatTotalsLines(totals, delta) {
  const cur = totals.current;
  const prev = totals.previous;
  const lines = [];
  lines.push(
    `  Clicks        ${formatNumber(cur.clicks).padStart(8)}  (prev ${formatNumber(prev.clicks)}; ${formatCountDelta(delta.clicks, delta.clicksPct)})`
  );
  lines.push(
    `  Impressions   ${formatNumber(cur.impressions).padStart(8)}  (prev ${formatNumber(prev.impressions)}; ${formatCountDelta(delta.impressions, delta.impressionsPct)})`
  );
  lines.push(
    `  CTR           ${formatPercentRatio(cur.ctr).padStart(8)}  (prev ${formatPercentRatio(prev.ctr)}; ${signed((delta.ctrPoints * 100).toFixed(2))} pp)`
  );
  const positionDelta =
    delta.position === null
      ? "no previous data"
      : delta.position <= 0
        ? `${Math.abs(delta.position).toFixed(2)} places better`
        : `${delta.position.toFixed(2)} places worse`;
  lines.push(
    `  Avg position  ${formatPosition(cur.position).padStart(8)}  (prev ${delta.hasPrevious ? formatPosition(prev.position) : "n/a"}; ${delta.hasPrevious ? positionDelta : "n/a"})`
  );
  return lines;
}

function formatRowTable(rows, limit, keyHeader) {
  const selected = rows.slice(0, limit);
  const longest = Math.max(
    0,
    ...selected.map((row) => truncate(row.key, TABLE_KEY_WIDTH).length)
  );
  const keyWidth = Math.max(20, Math.min(TABLE_KEY_WIDTH, longest));
  const header =
    `  ${"#".padStart(3)}  ${keyHeader.padEnd(keyWidth)}  ` +
    `${"Clicks".padStart(6)}  ${"Impr.".padStart(6)}  ${"CTR".padStart(7)}  ${"Pos".padStart(7)}`;
  const lines = [header];
  selected.forEach((row, index) => {
    const key = truncate(row.key, TABLE_KEY_WIDTH).padEnd(keyWidth);
    lines.push(
      `  ${String(index + 1).padStart(3)}  ${key}  ` +
        `${String(row.clicks).padStart(6)}  ${String(row.impressions).padStart(6)}  ` +
        `${formatPercentRatio(row.ctr).padStart(7)}  ${formatPosition(row.position).padStart(7)}`
    );
  });
  return lines;
}

function tableSection(
  title,
  rows,
  limit,
  emptyText,
  keyHeader = "Query / key"
) {
  const lines = [title];
  if (!rows || rows.length === 0) {
    lines.push(`  ${emptyText}`);
    return lines;
  }
  return lines.concat(formatRowTable(rows, limit, keyHeader));
}

function formatSitemapTimestamps(sitemap) {
  const submitted = sitemap.lastSubmitted
    ? String(sitemap.lastSubmitted).slice(0, 10)
    : "n/a";
  const downloaded = sitemap.lastDownloaded
    ? String(sitemap.lastDownloaded).slice(0, 10)
    : "n/a";
  return (
    `    last submitted: ${submitted}  last downloaded: ${downloaded}  ` +
    `pending: ${sitemap.isPending ? "yes" : "no"}  ` +
    `errors: ${sitemap.errors ?? 0}  warnings: ${sitemap.warnings ?? 0}`
  );
}

function formatSitemapContents(sitemap) {
  return (sitemap.contents || []).map(
    (content) =>
      `    urls (${content.type || "web"}): ${content.submitted ?? 0} submitted, ${content.indexed ?? 0} indexed`
  );
}

function formatSitemaps(sitemaps) {
  if (!Array.isArray(sitemaps) || sitemaps.length === 0) {
    return ["Sitemaps", "  (none)"];
  }
  const lines = ["Sitemaps"];
  for (const sitemap of sitemaps) {
    lines.push(`  ${sitemap.path || "(unknown path)"}`);
    lines.push(formatSitemapTimestamps(sitemap));
    lines.push(...formatSitemapContents(sitemap));
  }
  return lines;
}

export function formatReportText(report, options = {}) {
  const top = options.top ?? 10;
  const minImpressions = options.minImpressions ?? 100;
  const lines = [];
  lines.push(`Google Search Console report - ${report.site}`);
  lines.push(
    `Current period:  ${report.periods.current.startDate} -> ${report.periods.current.endDate} (${report.days} days)`
  );
  lines.push(
    `Previous period: ${report.periods.previous.startDate} -> ${report.periods.previous.endDate} (${report.days} days)`
  );
  lines.push("");
  lines.push("Totals (change vs previous period)");
  lines.push(...formatTotalsLines(report.totals, report.totals.delta));
  lines.push("");
  lines.push(
    ...tableSection(
      `Top ${top} queries (by impressions)`,
      sortRows(report.queries, "impressions"),
      top,
      "(no query data in this period)",
      "Query"
    )
  );
  lines.push("");
  lines.push(
    ...tableSection(
      `Top ${top} pages (by impressions)`,
      sortRows(report.pages, "impressions"),
      top,
      "(no page data in this period)",
      "Page"
    )
  );
  lines.push("");
  lines.push(
    ...tableSection(
      `Countries (top ${Math.min(top, 5)})`,
      sortRows(report.countries, "impressions"),
      Math.min(top, 5),
      "(no country data in this period)",
      "Country"
    )
  );
  lines.push("");
  lines.push(
    ...tableSection(
      "Devices",
      sortRows(report.devices, "impressions"),
      Math.max(top, 5),
      "(no device data in this period)",
      "Device"
    )
  );
  lines.push("");
  lines.push(
    ...tableSection(
      "Striking-distance opportunities (avg position 8-20, impressions > 0)",
      report.opportunities.strikingDistance,
      20,
      "(none in this period)",
      "Query"
    )
  );
  lines.push("");
  lines.push(
    ...tableSection(
      `Low-CTR opportunities (CTR < 2%, impressions >= ${minImpressions})`,
      report.opportunities.lowCtrQueries,
      20,
      `(no queries with >= ${minImpressions} impressions and CTR < 2%; try a lower --min-impressions)`,
      "Query"
    )
  );
  if (report.opportunities.lowCtrPages.length > 0) {
    lines.push("");
    lines.push(
      ...tableSection(
        `Low-CTR pages (CTR < 2%, impressions >= ${minImpressions})`,
        report.opportunities.lowCtrPages,
        20,
        "(none in this period)",
        "Page"
      )
    );
  }
  lines.push("");
  lines.push(...formatSitemaps(report.sitemaps));
  lines.push("");
  lines.push(
    "Note: the Search Console UI's Indexing report is not available in the API;"
  );
  lines.push("this report covers search analytics + sitemaps only.");
  return `${lines.join("\n")}\n`;
}

async function queryAnalytics({
  fetchImpl,
  headers,
  site,
  range,
  dimension,
  rowLimit,
}) {
  const body = {
    startDate: range.startDate,
    endDate: range.endDate,
    rowLimit,
  };
  if (dimension) body.dimensions = [dimension];
  const url = `${SEARCH_ANALYTICS_BASE}/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
  const payload = await requestJson(fetchImpl, {
    url,
    method: "POST",
    headers,
    body,
  });
  return Array.isArray(payload?.rows) ? payload.rows : [];
}

async function fetchTotals({ fetchImpl, headers, site, range }) {
  const rows = await queryAnalytics({
    fetchImpl,
    headers,
    site,
    range,
    dimension: null,
    rowLimit: 1,
  });
  if (rows.length > 0) return totalsFromRow(rows[0]);
  return null;
}

async function fetchDimension({ fetchImpl, headers, site, range, dimension }) {
  const rows = await queryAnalytics({
    fetchImpl,
    headers,
    site,
    range,
    dimension,
    rowLimit: DEFAULT_ROW_LIMIT,
  });
  return normalizeRows(rows, dimension);
}

async function listSites({ fetchImpl, headers }) {
  const payload = await requestJson(fetchImpl, {
    url: `${WEBMASTERS_BASE}/sites`,
    headers,
  });
  return Array.isArray(payload?.siteEntry) ? payload.siteEntry : [];
}

async function listSitemaps({ fetchImpl, headers, site }) {
  const url = `${WEBMASTERS_BASE}/sites/${encodeURIComponent(site)}/sitemaps`;
  const payload = await requestJson(fetchImpl, { url, headers });
  return Array.isArray(payload?.sitemap) ? payload.sitemap : [];
}

export async function collectReport({
  site,
  days = DEFAULT_DAYS,
  endDate,
  now = new Date(),
  token,
  quotaProject,
  fetchImpl = fetch,
  minImpressions = 100,
}) {
  const headers = buildHeaders(token, quotaProject);
  const sites = await listSites({ fetchImpl, headers });
  const resolvedSite = pickSite(sites, site);
  const periods = computePeriods({ days, endDate, now });
  const dimensionList = ["query", "page", "country", "device"];
  const results = await Promise.all([
    fetchTotals({
      fetchImpl,
      headers,
      site: resolvedSite,
      range: periods.current,
    }),
    fetchTotals({
      fetchImpl,
      headers,
      site: resolvedSite,
      range: periods.previous,
    }),
    ...dimensionList.map((dimension) =>
      fetchDimension({
        fetchImpl,
        headers,
        site: resolvedSite,
        range: periods.current,
        dimension,
      })
    ),
    ...dimensionList.map((dimension) =>
      fetchDimension({
        fetchImpl,
        headers,
        site: resolvedSite,
        range: periods.previous,
        dimension,
      })
    ),
    listSitemaps({ fetchImpl, headers, site: resolvedSite }),
  ]);
  const currentTotalsRow = results[0];
  const previousTotalsRow = results[1];
  const [queries, pages, countries, devices] = results.slice(2, 6);
  const [prevQueries, prevPages, prevCountries, prevDevices] = results.slice(
    6,
    10
  );
  const sitemaps = results[10];
  const currentTotals = currentTotalsRow ?? totalsFromRows(queries);
  const previousTotals = previousTotalsRow ?? totalsFromRows(prevQueries);
  return {
    site: resolvedSite,
    generatedAt: now.toISOString(),
    days,
    periods,
    totals: {
      current: currentTotals,
      previous: previousTotals,
      delta: computeDelta(currentTotals, previousTotals),
    },
    queries: sortRows(queries, "clicks"),
    pages: sortRows(pages, "clicks"),
    countries: sortRows(countries, "clicks"),
    devices: sortRows(devices, "clicks"),
    previous: {
      queries: sortRows(prevQueries, "clicks"),
      pages: sortRows(prevPages, "clicks"),
      countries: sortRows(prevCountries, "clicks"),
      devices: sortRows(prevDevices, "clicks"),
    },
    opportunities: {
      strikingDistance: findStrikingDistance(queries),
      lowCtrQueries: findLowCtr(queries, { minImpressions }),
      lowCtrPages: findLowCtr(pages, { minImpressions }),
    },
    sitemaps,
  };
}

export async function runCli(argv, deps = {}) {
  const writeOut = (text) => (deps.stdout ?? process.stdout).write(text);
  const writeErr = (text) => (deps.stderr ?? process.stderr).write(text);
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    return writeCliError(error, writeErr);
  }
  if (options.help) {
    writeOut(`${USAGE}\n`);
    return 0;
  }
  try {
    await executeReport(options, deps, writeOut, writeErr);
    return 0;
  } catch (error) {
    return writeCliError(error, writeErr);
  }
}

function writeCliError(error, writeErr) {
  if (error instanceof GscError) {
    writeErr(`Error: ${error.message}\n`);
    if (error.hint) writeErr(`\n${error.hint}\n`);
    return error.exitCode;
  }
  writeErr(`Error: ${error?.stack || error}\n`);
  return 1;
}

async function executeReport(options, deps, writeOut, writeErr) {
  const env = deps.env ?? process.env;
  const token = await getAccessToken({ env, runGcloud: deps.runGcloud });
  const quotaProject =
    deps.quotaProject !== undefined
      ? deps.quotaProject
      : await readQuotaProjectId({ env });
  const report = await collectReport({
    site: options.site,
    days: options.days,
    endDate: options.end,
    now: deps.now ?? new Date(),
    token,
    quotaProject,
    fetchImpl: deps.fetch ?? fetch,
    minImpressions: options.minImpressions,
  });
  if (options.csvDir) {
    const written = await writeCsvFiles(report, options.csvDir, deps.writeFile);
    writeErr(`CSV written:\n  ${written.join("\n  ")}\n`);
  }
  if (options.json) {
    writeOut(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  writeOut(
    formatReportText(report, {
      top: options.top,
      minImpressions: options.minImpressions,
    })
  );
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}

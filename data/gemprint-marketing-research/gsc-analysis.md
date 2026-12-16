# Gemprint — Google Search Console analysis

**Data:** Search Console UI export in `data/gemprint-marketing-research/gsc/` (pulled 2026-12-15,
last 3 months) verified against the live API via `node scripts/gsc-report.mjs` (28 days ending
2026-12-13, previous 28 days empty). Growth findings are from
`data/gemprint-marketing-growth-research/report.md`; task ids are from `data/gemprint-build-plan.md`.

## Baseline at a glance

| Metric | Value (2026-12-15) |
|---|---|
| Clicks / Impressions (28 days) | **0 / 22** (previous 28 days: no data) |
| CTR / Avg position | 0% / 16.59 |
| Pages with any impression | **1** — `https://gemprint.ca/` only |
| Queries | **7**, all brand or brand misspellings |
| Indexing | **3 indexed, 15 not indexed** (of 18 known URLs) |
| Indexing issues | Page with redirect 3 · Not found (404) 1 · Discovered – currently not indexed 7 · Crawled – currently not indexed 4 |
| Search appearance | **empty** — zero rich results |
| Countries / devices | Canada 18 of 22; Desktop 14 (pos 22.86), Mobile 8 (pos 5.63) |
| Sitemap | `sitemap.xml` submitted 2026-12-05, downloaded 2026-12-10, 14 URLs, 0 errors, 0 warnings |

Queries (all of them):

| Query | Impressions | Position |
|---|---|---|
| gemprint | 4 | 3.75 |
| gem print | 3 | 2.67 |
| gmg printing | 2 | 68.5 |
| gem printers | 1 | 12 |
| print experts | 1 | 12 |
| gemini print | 1 | 66 |
| gemtron canada corporation | 1 | 66 |

Two date series make the story concrete:

- `Chart.csv`: impressions are trickling in (1–5/day since 2026-12-05) at wildly swinging positions
  (3 to 66) — Google is showing the homepage for brand-ish terms only.
- `Chart 2.csv`: indexed pages went 2 → 3 on 2026-12-04; **not-indexed jumped 8 → 15 on 2026-12-07**,
  two days after the sitemap was submitted (2026-12-05). Google discovered the full 18-URL set and
  left 15 of them out. The sitemap submission worked; the pages did not earn indexing.

## 1. What the data says is broken (ranked by impact on indexing and clicks)

### 1. Fifteen of eighteen URLs are not indexed — the category pages are thin placeholders

**Evidence.** 11 of the 15 unindexed URLs are Google *choosing* not to index after crawling
(Discovered – currently not indexed 7, Crawled – currently not indexed 4). Sitemap health is clean
(0 errors, downloaded 2026-12-10), and there are no server/robots problems in the issue list, so this
is not a crawl-access failure. It matches the site content exactly: 8 of 9 category pages render
"We are adding more products. In the meantime Email us for a quote", and none has prices,
turnaround, or unique city copy (growth report §2.2).

**Why it ranks first.** Nothing else can move clicks: the only URL getting impressions is the
homepage, and only for the brand's own name. Google has indexed 3 pages and decided the rest are not
worth ranking.

**Fix.** Build real category/product pages: starting prices, turnaround, specs, and Toronto-specific
copy on each of the 9 categories. This is the same work as the storefront — content is the
prerequisite for indexation, not a separate SEO chore.

**Owner / task.** `gemprint-storefront` (build plan A5, storefront with real product pages) delivers
the content; build plan A8 ("Content for indexation") names this as the goal. Gated behind
`gemprint-nextjs-upgrade` (U1) and the captain's launch-shortlist decision.

### 2. Four days of crawl budget go to URLs that can never index — 3 redirects + 1 hard 404

**Evidence.** *Page with redirect* 3 and *Not found (404)* 1 in the critical issues export. The
growth report found the source of the 404s: four dead product hrefs in `src/utils/constants.tsx`
(`./aq-business-cards`, `./uv-business-cards`, `./matte-laminated-business-cards`,
`./1matte-laminated-business-cards`); the carousel renders them as images, not links, so users never
see them but Google knows the URLs. The redirects are old URL variants still being crawled.

**Fix.** Delete the dead product hrefs (or point them at the real product pages once built), and add
301 redirects for the three redirected source URLs. In the GSC UI, mark the 404/redirect issues
fixed and re-validate after deploy. Re-submit the sitemap (already healthy).

**Owner / task.** `gemprint-seo-technical-fixes` (build plan A1: "delete the dead product hrefs
(4 × 404) and add redirects for the 3 redirect pages ... fix the 404 and 'Discovered/Crawled – not
indexed' sources"); gated behind the upgrade.

### 3. Structured data is invisible to Google — Search appearance is empty

**Evidence.** The *Search appearance* export has a header and zero rows: no rich results at all.
The site ships Organization / LocalBusiness / FAQPage / Review JSON-LD, but the growth report §2.1-C
verified the served HTML contains **zero** `<script type="application/ld+json">` tags — the markup is
injected client-side through `next/script`. Google never sees it during the initial crawl. It also
still carries a hardcoded 5-star `AggregateRating` and no `Product`/`BreadcrumbList`.

**Fix.** Move the JSON-LD into static inline `<script type="application/ld+json">` tags (or Next
metadata), add `Product` + `BreadcrumbList`, drop the hardcoded 5-star rating. Then use the GSC UI's
URL Inspection / rich-results test to confirm it parses.

**Owner / task.** `gemprint-seo-technical-fixes` (build plan A1).

### 4. Brand impressions convert to zero clicks — the homepage snippet wastes what little visibility exists

**Evidence.** 22 impressions, **0 clicks** (CTR 0%), despite brand queries sitting at positions 2.7–3.8
(`gemprint`, `gem print`). The homepage title is 79 characters with "Gemprint" twice
("Gemprint | Premium Print Solutions for Your Business | Gemprint - Professional Printing Services"),
and the description sells national "printing services ... across Canada" with no Toronto, no prices,
no offer. Growth report §2.1-A/E; the `Chart.csv` positions show the page flapping between page 1 and
page 6.

**Fix.** Remove the duplicated `%s | Gemprint - Professional Printing Services` title template (or
strip "Gemprint" from the inner page titles), write one 50–60 character title + description per page
with "Toronto" and the product in it, and add the missing `<h1>` to the category, `/print-products`
and `/faq` pages so Google can tell what each page is about.

**Owner / task.** `gemprint-seo-technical-fixes` (build plan A1 + A3, "Titles/H1s/copy say Toronto,
not Canada; Toronto in every title").

### 5. Misspelling queries sit at positions 66–68 and pull in stray international impressions

**Evidence.** `gmg printing` (2 impressions, 68.5), `gemini print` (66), `gemtron canada corporation`
(66) — 4 of 22 impressions are brand confusion, and they account for three of the four non-Canadian
impressions (Trinidad & Tobago, Japan, United States, Brazil all at position 2–7 with 1 impression
each). No page should chase these terms; they resolve when Google has a confident, consistent entity
for the business.

**Fix.** No page change. Strengthen brand/local signals: fixed Google Business Profile pin + hours,
consistent NAP (one phone number, street address visible), citations, reviews. Then watch whether
these misspellings consolidate into `gemprint`/`gem print`.

**Owner / task.** Captain action **B1** (Google Business Profile pin + hours — `gemprint-captain-actions.md`
§1, and the first thing to do); then `gemprint-marketing-execution` (build plan A9: GBP posts/reviews,
citations).

### 6. Zero commercial-query impressions — the site only exists for its own name

**Evidence.** The query table has 7 rows and not one is a product or city query. Growth report §3.1
shows the demand that should exist (`business card printing toronto`, `flyer printing toronto`,
`yard signs toronto`, `same day printing toronto`, ...). The growth report's keyword research also
found the current on-page copy never puts "Toronto" in a `<title>` or `<h1>`, and 8 categories offer
just a `mailto:`.

**Fix.** Same content work as #1, plus local-positioning copy (#4) and clickable product cards so the
category pages have internal link equity.

**Owner / task.** `gemprint-storefront` (A5/A8) + `gemprint-seo-technical-fixes` (A3); local
positioning decision is captain action **B4** (launch shortlist / local positioning).

### 7. Sample-size noise, not a bug (watch, don't fix)

- **Mobile position (5.6) looks better than desktop (22.9)** on 8 vs 14 impressions — meaningless at
  this volume; do not optimise for a device yet.
- **Canada 18 of 22** is healthy; the 4 foreign impressions are brand misspellings (#5).
- **The sitemap API's `indexed: 0`** on 14 submitted URLs is a known lagging/incomplete signal, not a
  separate defect — the UI's Indexing report (3 indexed / 15 not indexed) is the number to trust.

## 2. Fixes mapped to tasks

| # | Issue | Concrete fix | Task in `gemprint-build-plan.md` |
|---|---|---|---|
| 1 | 15/18 URLs not indexed (thin category pages) | Real category/product pages with prices, turnaround, specs, Toronto copy | `gemprint-storefront` (A5, A8) — after `gemprint-nextjs-upgrade` + captain decision B4 |
| 2 | 3 redirects + 1 404 | Delete dead product hrefs (`constants.tsx`), 301 the 3 redirected URLs, re-validate in GSC UI | `gemprint-seo-technical-fixes` (A1) |
| 3 | Empty Search appearance (client-side JSON-LD) | Static inline JSON-LD, add `Product` + `BreadcrumbList`, drop hardcoded 5-star rating | `gemprint-seo-technical-fixes` (A1) |
| 4 | 0% CTR, duplicated national homepage title/description, no H1s | Fix title template, add Toronto + product to titles/descriptions, add H1s | `gemprint-seo-technical-fixes` (A1, A3) |
| 5 | Brand misspellings at pos 66–68, foreign stray impressions | No page work: fix GBP pin/hours, NAP, citations, reviews | Captain action **B1** → `gemprint-marketing-execution` (A9) |
| 6 | No product/city query impressions | Storefront content + local copy + clickable product cards | `gemprint-storefront` (A5, A8), `gemprint-seo-technical-fixes` (A3); captain decision **B4** |
| 7 | Noise (device split, sitemap `indexed`) | No action — monitor only | — |

One thing that is **not** broken: crawling and the sitemap. Submitted 2026-12-05, downloaded
2026-12-10, 0 errors/warnings, 14 URLs — do not spend time on robots/sitemap plumbing.

## 3. What to watch after the fixes land

Baseline to compare against: **0 clicks, 22 impressions, 16.59 avg position, 7 brand-only queries,
1 page with impressions, 3 indexed / 15 not indexed, empty Search appearance.**

Watch in this order — each stage is the gate for the next:

1. **Indexing first (days 1–14 after deploy + Request indexing).** In the GSC UI Indexing report:
   indexed pages **3 → toward 14–18**; *Page with redirect* **3 → 0**, *Not found (404)* **1 → 0**,
   *Crawled – currently not indexed* **4 → 0**, *Discovered – currently not indexed* **7 → 0**.
   After the technical fixes and the storefront content both ship, use URL Inspection → **Request
   indexing** for the non-indexed URLs (a UI action — the API cannot do it and the Indexing report is
   not in the API). If pages still sit in *Crawled – currently not indexed* after content lands, the
   content is still too thin; if they sit in *Discovered*, internal links/sitemap freshness are the
   next suspect.
2. **Pages with impressions next (weeks 2–6).** `node scripts/gsc-report.mjs` → *Top pages* should
   stop being a one-row table (`https://gemprint.ca/` only). Target: 9+ category URLs with
   impressions and the homepage no longer carrying 100% of them.
3. **Query mix leaves brand-only.** Distinct queries beyond the 7 brand/misspelling terms; product +
   city queries (`business card printing toronto`, `flyer printing toronto`, `yard signs toronto`,
   `same day printing toronto`) should show up first in the *Striking-distance opportunities* section
   (avg position 8–20) — those are the titles/H1s working; clicks follow when position moves to page 1.
4. **Impressions and average position (weeks 3–8).** Total 28-day impressions **22 → hundreds**; avg
   position should settle rather than flap between 3 and 66 (small denominators — compare 28-day
   totals, never daily rows). *Search appearance* (UI) should go from empty to rich-result rows once
   the static JSON-LD is crawled (2–4 weeks).
5. **CTR last.** Brand queries (`gemprint`, `gem print`) at positions 2–4 should be the first to move
   off **0% CTR** after the duplicate title/description rewrite; *Low-CTR opportunities* only becomes
   useful once a query clears ~100 impressions (the script's `--min-impressions` floor is 100 by
   default — lower it to inspect early data).
6. **Local signals (after B1 + A9).** Canada share stays high; `near me` / Toronto impressions and
   GBP website clicks/calls start appearing in GBP Insights, and the brand-misspelling rows (pos 66–68)
   should shrink as the entity consolidates.

Re-run the check with:

```bash
node scripts/gsc-report.mjs                # totals + top queries/pages + opportunities + sitemaps
node scripts/gsc-report.mjs --csv /tmp/gsc # UI-shaped CSVs for comparison with data/.../gsc/
```

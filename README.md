This is a [Next.js](https://nextjs.org/) project bootstrapped with [`create-next-app`](https://github.com/vercel/next.js/tree/canary/packages/create-next-app).

## Getting Started

Copy the environment variables template and fill in the required values:

```bash
cp .env.example .env.local
```

Then run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/basic-features/font-optimization) to automatically optimize and load Inter, a custom Google Font.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js/) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/deployment) for more details.

## Google Search Console report

`scripts/gsc-report.mjs` pulls Search Console search analytics and sitemap status for gemprint.ca and
prints a readable report (totals vs the previous period, top queries, top pages, striking-distance
and low-CTR opportunities). It is a standalone, dependency-free Node script — it is not part of the
build or CI because it needs a Google login.

### One-time setup

1. Create (or pick) a Google Cloud project and enable the **Search Console API**:
   <https://console.cloud.google.com/apis/library/searchconsole.googleapis.com>
2. Log in with Application Default Credentials and the Search Console scopes (a service account
   cannot be added to Search Console, so this uses your own account):

   ```bash
   gcloud auth application-default login \
     --scopes=https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/webmasters.readonly
   ```

3. Point ADC at the quota project (the Search Console API rejects local credentials without one):

   ```bash
   gcloud auth application-default set-quota-project <PROJECT_ID>
   ```

### Usage

```bash
node scripts/gsc-report.mjs                     # auto-detects the gemprint.ca property
node scripts/gsc-report.mjs --days 28           # period length (default 28)
node scripts/gsc-report.mjs --site sc-domain:gemprint.ca
node scripts/gsc-report.mjs --json              # full report as JSON
node scripts/gsc-report.mjs --csv /tmp/gsc      # also write Queries.csv, Pages.csv, Countries.csv, Devices.csv
```

The CSV files use the same columns and number formatting as the Search Console UI export (compatible
with the exports in `data/gemprint-marketing-research/gsc/`).

Environment overrides:

- `GSC_ACCESS_TOKEN` — use this token instead of calling `gcloud auth application-default print-access-token`.
- `GSC_QUOTA_PROJECT` — override the quota project sent as `x-goog-user-project` (defaults to the
  `quota_project_id` in the ADC credentials file).

If the token is missing or the API returns 401/403, the script prints the exact `gcloud` login command
to run (including both scopes above) and what to fix.

**Note:** the Search Console UI's **Indexing report** (pages indexed / not indexed, redirect/404
issues) is **not available in the API**. The script reports search analytics + sitemaps only; use the
Search Console UI for indexing status. The script's self-tests run with
`node --test scripts/gsc-report.selftest.mjs`.

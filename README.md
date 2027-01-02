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

This project uses [`next/font`](https://nextjs.org/docs/basic-features/font-optimization) to automatically optimize and load Ubuntu and Ubuntu Mono, the brand's Google Fonts.

## Payload CMS (admin panel)

The repo embeds [Payload 3](https://payloadcms.com/) in the same Next app. The admin
panel lives at `/admin` and the REST/GraphQL API at `/api`; every existing public page
is untouched.

Admin branding is Gemprint's, not Payload's: the login page wordmark and the
navigation gem icon are inlined SVGs wired through `admin.components.graphics`
(`src/components/admin/gemprint-logo.tsx`, `gemprint-icon.tsx`), drawn with
`currentColor` so they follow the admin light/dark theme.

`/admin` **always requires a normal operator login** — there is no auto-login and no
admin user is ever created automatically. Seed the first operator with
`npm run create-first-user` (see [Common commands](#common-commands)).

- Node: **24** is required (see `.nvmrc` / `engines`). Payload 3.97 expects
  Node `^22.23.5 || ^24.22.3 || >=26.13.1`.
- The project is ESM (`"type": "module"` in `package.json`); `postcss.config.js` was
  renamed to `postcss.config.cjs` for that reason.

### Configuration

`payload.config.ts` wires the Postgres adapter and the collections. Set these env vars
(also in `.env.example`):

| Variable | Purpose |
| --- | --- |
| `DATABASE_URI` | Postgres connection string (a Neon branch or a local Postgres). |
| `PAYLOAD_SECRET` | Encryption/JWT secret; required in production (at least 32 characters). Generate with `openssl rand -base64 32`. |
| `PAYLOAD_SERVER_URL` | Absolute app URL; required in production, defaults to `http://localhost:3000` in development. Staging (`develop`) uses its branch-scoped `https://staging.gemprint.ca`; every other preview deployment ignores it and resolves its own origin from Vercel (see [PR / feature preview deployments](#pr--feature-preview-deployments)). |
| `ORDER_NUMBER_FLOOR` | Legacy order number the single `GEM-####` series continues from (default `1529`); the first online order is `GEM-1530` on an empty orders table. |

Local Postgres options: a local `postgres`/Docker container, or a free Neon branch.
The public site still **builds and serves without `DATABASE_URI`** — only the `/admin`
and `/api` routes fail at request time when the database is unreachable. When
`DATABASE_URI` **is** set, `npm run build` (and therefore Vercel preview/production
builds) applies pending Payload migrations and runs a non-destructive bootstrap seed
before `next build` — see [Migrations](#migrations).

### Email & admin password reset

Payload sends its own transactional emails (the admin `/admin/forgot-password`
reset link) through a Resend adapter (`@payloadcms/email-resend`), configured in
`payload.config.ts` when `RESEND_API_KEY` is set. `EMAIL_FROM` (format
`Name <address>`, default `Gemprint <orders@gemprint.ca>`) supplies the from
name/address through the pure helpers in `src/lib/email.ts`; the sending domain
must be verified in Resend. The reset link is built from the resolved site origin
(`PAYLOAD_SERVER_URL` — e.g. `https://gemprint.ca/admin/reset-password/<token>` — or
the deployment's own origin on a PR preview; see
[PR / feature preview deployments](#pr--feature-preview-deployments)), so set it to
the public site URL in production.

When `RESEND_API_KEY` is missing (local dev, CI, builds without runtime envs),
Payload falls back to its console adapter: `/admin` still works and the forgot
password request succeeds, but the email is only logged
(`Email attempted without being configured`) and nothing is sent. The same
`RESEND_API_KEY` / `EMAIL_FROM` pair powers the contact form
(`src/actions/contact.ts`).

### Customer password reset

Signed-out customers request a reset at `/account/forgot-password`; the emailed
link points at `/account/reset-password?token=…&email=…`, never at Payload's
admin reset page. The flow uses Payload's own forgot/reset-password operations
for the `customers` collection (token generation, 1-hour expiry and single use),
with the branded email template configured in `Customers.auth.forgotPassword`
and the URL/HTML builders in `src/lib/password-reset.ts`. Requests always return
the same neutral message whether or not an account exists.

Delivery goes through the same Resend adapter, so **`RESEND_API_KEY` (and a
verified `EMAIL_FROM` sending domain) is required for reset emails to actually
send**; without it Payload's console adapter only logs the email. The link is
built from the resolved site origin (`PAYLOAD_SERVER_URL`, falling back to
`NEXT_PUBLIC_BASE_URL`, and the deployment's own origin on a PR preview — see
[PR / feature preview deployments](#pr--feature-preview-deployments)), so set it
to the public site URL in production.

### Customer email verification

New self-signups (`signupCustomer` in `src/actions/account.ts`) start with
`emailVerified: false` and are sent one branded verification email through the
same Resend path (`sendEmail`). The link points at
`/account/verify-email?token=…&email=…` (never `/admin`); the random 256-bit
token is emailed and only its SHA-256 hash is stored on the customer row, the
link's `email` binds the token to the address, and confirming the address flips
`emailVerified` so a replayed link resolves idempotently (the token hash is
retained, not cleared) — the link expires after 24 hours. URL/HTML builders
and constants live in `src/lib/email-verification.ts`, and the verification and
resend server actions are `verifyCustomerEmail` / `resendCustomerVerification`.
The email's HTML and plain-text alternative come from a single
`renderEmailLayout` call (`src/lib/emails/templates/layout.ts`), so the wordmark
header, cyan bar, palette and transactional footer match the order emails.

Existing and operator-created customers default to `emailVerified: true` (the
`20270104_000000_customer_email_verification` migration adds the column with
`DEFAULT true`, backfilling every pre-existing row), so nobody is locked out.
Unverified customers can still sign in and view `/account` (which shows a
resend notice), but the checkout order-placement action (`placeOrder`) refuses
the order until the email is confirmed and offers a resend. Manual/admin-created
orders are unaffected, and the admin `users` session is untouched.

Signup and resend stay neutral (the same response whether or not an account
exists), and verification returns the same neutral error for invalid, expired
and unknown tokens — accounts cannot be enumerated without a valid link. Resend
is rate limited per IP (5 / 15 min by default, override with
`EMAIL_VERIFICATION_RESEND_RATE_LIMIT_MAX` / `_WINDOW_MS`).

### Order emails

Customer transactional emails live in `src/lib/emails/` (sender, idempotency
log, recipient resolution and plain inline-styled templates). **All five
emails ship now**: **order confirmation**, **payment receipt**,
**invoice-ready**, **shipped-tracking** and **order-cancelled**. Operators get an
**Email Log** admin list (`email-log`) and an **Emails** panel on the admin order
view with per-type status and a **Resend** action (see "Operator visibility &
resend" below). Every
email is rendered from plain TypeScript builders (no React/Tailwind, no SVG)
with a shared 600px table layout (same layout module the customer verification
email uses — see [Customer email verification](#customer-email-verification)):
hosted PNG wordmark
(`/images/gemprint-logo-email.png`), cyan bar, mono uppercase kicker, rounded
cards, and the business details from `src/utils/constants.tsx` in the
transactional footer. Every template returns `{ subject, html, text }` — the
plain-text alternative carries the same content and links.

**Triggers (exact call sites):**

| Email | Where | Rule |
| --- | --- | --- |
| `order-confirmation` | `src/actions/checkout.ts` `placeOrder()`, right after `createOrderWithUniqueNumber()` returns | Site orders only — this action is the only site-order creation path; manual admin orders never auto-send a confirmation. |
| `payment-receipt` | `src/lib/payments/mark-order-paid.ts` `markOrderPaid()`, after the atomic unpaid -> paid claim wins | Only on the real unpaid -> paid transition (the winning atomic claim); `alreadyPaid` repeats and concurrent losers return early and never send. Passes the method label (`interac` -> "Interac e-Transfer", `stripe` -> "Credit card", `paypal` -> "PayPal"). Requires a real positive payment amount (`paymentGross`, else `totals.total`); when missing/zero/negative the send is skipped with a warning (no email and no `email-log` row) instead of printing `$0.00`. The paid date is rendered only from a valid `paidAt`; when absent it is omitted (never substitutes `updatedAt` or the email-build time). Order number and subject/preheader are CR/LF-stripped to prevent header injection. Renders the invoice PDF link only when `wavePdfUrl` already exists; otherwise it links to the account (when the client has a customer login). |
| `invoice-ready` | `src/lib/wave/service.ts` `finalizeInvoice()`, after the Wave invoice fields are stored and after `maybeSendInvoiceEmail()` | Sent for site **and** manual orders. Skipped when Wave itself emailed the invoice (`emailed === true`). Two variants chosen at render time from the order's current `paymentStatus`: **unpaid** (Amount due + How-to-pay box with Interac e-Transfer receiver, amount, order-number memo and auto-deposit note, plus online-payment instructions for each enabled automatic rail) or **paid** (PAID badge, paid date (when recorded) + method label, amount, no How-to-pay box). Only the customer-readable `wavePdfUrl` (http/https only) is ever linked; the operator-only `waveInvoiceUrl` is never included. Site-order-first and paid-first ordering both produce the right variant because the template reads current payment state and the `email-log` key is per type. |
| `shipped-tracking` | `src/payload/order-status-emails.ts` guarded `Orders.hooks.afterChange`, on the transition `previousDoc.jobStatus !== "shipped" && doc.jobStatus === "shipped"` | Carrier + tracking number; the **Track shipment** button and copyable link appear only when `safeTrackingUrl(trackingUrl)` returns a safe http/https URL (otherwise the number is shown as plain text). Includes items/total, delivery address and the account link when the client has a customer login. Still sends (without the tracking card) when tracking fields are all empty. |
| `order-cancelled` | Same `afterChange` hook, on the transition `previousDoc.jobStatus !== "cancelled" && doc.jobStatus === "cancelled"` | Order number, placed/cancelled dates, payment state and items. **Paid** orders get the refund paragraph (default "full refund within 5–10 business days" + payment-method note); already-**refunded** orders get the "already been refunded" wording; **unpaid** orders get the "nothing was charged" wording with no refund promise. |

**Deliberately silent statuses:** `in_production`, `delivered`, `on_hold` (and
`quote` / `paid` job-status edits — the payment receipt covers the real
payment). The status hook fires only on an update with a `previousDoc` whose
`jobStatus` actually changed into `shipped` or `cancelled`; creates, backfills
and ordinary edits to already-shipped/cancelled orders are ignored.

**Log, idempotency & failure model.** Every automatic email is recorded in the
`email-log` collection (operator-readable, admin group Orders). `key` is
`order:<orderId>:<emailType>` and is **unique**: the row is claimed with
`status: "pending"` BEFORE the send (the same claim pattern as
`payment-events`), so a duplicate key skips the send and returns
`duplicate` — at-most-once, no duplicate customer email from a webhook replay,
double confirm or repeated status edit. After the send the row is updated to
`sent` (with the Resend message id in `providerId` and `sentAt`), `failed`
(sanitized `error`) or `skipped` (no valid recipient on file,
`ORDER_EMAILS_ENABLED` off, or `RESEND_API_KEY` unset). A payment receipt with
no real positive payment amount is also skipped pre-claim (before the
`email-log` row is claimed), so no row is written — the warn-only reason is
"order has no positive payment amount; payment receipt not sent". `error` never
contains API keys, bearer tokens or Wave URLs. Sends go
through the Resend SDK with a
~5s timeout; every notifier wraps everything in `try/catch` and never throws on
a send problem, and the status hook returns `doc` for those, so an email
provider problem can never fail checkout, payment confirmation, invoice
creation, a webhook response or an order status update. The one exception is an
`email-log` write failing inside a caller-owned transaction (the status hook
forwards the order update's `req`, so its log writes join that transaction):
the failed write has already rolled the transaction back, so the error is
rethrown and the status update fails loudly instead of reporting an
unpersisted change as success. A process crash between claim and send leaves
the row `pending` (deliberate at-most-once; the operator **Resend** action is
the recovery path — see below).

**Operator visibility & resend (slice 3).**

- **Email Log admin list** — the `email-log` collection lives under the admin
  **Orders** group, newest first (`defaultSort: -createdAt`), with useful list
  columns (`type`, `status`, `recipient`, `order`, `sentAt`, `attempts`,
  `updatedAt`) and list search over `key` / `recipient`; the `type` and
  `status` select fields are filterable in the list UI. The `order`
  relationship resolves to its `orderNumber` (`useAsTitle`) so each row is
  readable. Operators can **read** the log but cannot create, hand-edit or
  delete rows (collection access denies all writes; rows are written only by
  `src/lib/emails/` and the guarded resend endpoint through the local API).
- **Order "Emails" panel** (`src/components/admin/order-emails-panel.tsx`,
  sidebar `ui` field `emailActions` in `Orders.ts`, shown on update) — loads
  `GET /api/orders/:id/emails` (guard `isAdminOrOperator`) and renders all five
  email types (order-confirmation, payment-receipt, invoice-ready,
  shipped-tracking, order-cancelled) with status badge
  (`sent` / `failed` / `skipped` / `pending` / `never`), recipient, sent time
  and the sanitized error/attempt count. Each row has a **Resend** action that
  calls `POST /api/orders/:id/emails/:type/resend` (guard
  `isAdminOrOperator`), disables all buttons while the request is in flight,
  shows a success/error toast and refreshes the list. Failures never throw;
  the endpoint returns a clear `{ ok: false, message }` with 400 (unknown
  type / order not found / **"No email address on file for this client"**),
  503 (`ORDER_EMAILS_ENABLED` off or `RESEND_API_KEY` unset — nothing is sent
  and the existing log row is left untouched) or 502 (Resend provider failure,
  with the log row recorded `failed` and the error sanitized). `waveInvoiceUrl`
  and secrets are never returned to the panel.
- **Resend semantics** — resend rebuilds the email **fresh from the order's
  current state** (current tracking fields, current `wavePdfUrl`, current
  paid/unpaid wording, current contact email via `resolveOrderRecipient`) and
  sends it to the order's **current** contact address. It **bypasses the
  automatic at-most-once claim**: the existing `email-log` row (same unique
  `key`) is reused, `attempts` is incremented, `status`/`sentAt`/`providerId`/
  `error`/`recipient`/`subject` are updated, and no duplicate row is ever
  created (a missing row is created once with `attempts: 1`). Automatic
  triggers are untouched — they still claim the unique key first and skip on
  a duplicate.
- **Manual orders** never auto-send an order confirmation. On a manual order's
  Emails panel the never-sent `order-confirmation` row offers a prominent
  **"Send order confirmation"** button — it is the same resend endpoint for
  type `order-confirmation`, so it sends the confirmation to the current
  contact email and records/increments the `email-log` row.

**Escape hatch.** Programmatic callers can pass `{ skipOrderEmails: true }` to
`markOrderPaid` (migrations/seeds), set `req.context.skipOrderEmails = true` on
an order update to suppress status emails, or pass `{ skip: true }` to any
notifier helper (`sendOrderConfirmation`, `sendPaymentReceipt`,
`sendInvoiceReady`, `sendOrderShipped`, `sendOrderCancelled`).

**Configuration** (all optional — missing envs never break the site):

| Variable | Purpose |
| --- | --- |
| `RESEND_API_KEY` | Resend key. When unset, order emails resolve to `skipped` (a `skipped` log row is recorded) and nothing is sent. |
| `EMAIL_FROM` | From header (default `Gemprint <orders@gemprint.ca>`); the sending domain must be verified in Resend. |
| `EMAIL_TO` | Reply-To on order emails (default `orders@gemprint.ca`). |
| `ORDER_EMAILS_ENABLED` | Kill switch for all customer order emails; on by default, `false` / `0` disables (skipped rows). Always off on a non-`develop` preview deployment (see [PR / feature preview deployments](#pr--feature-preview-deployments)). Password resets and the contact form are unaffected. |
| `ORDER_EMAIL_REDIRECT_TO` | Optional staging-safety override: when set, every customer order email is **delivered** to this address instead of the real recipient, while the `email-log` row keeps the intended customer as `recipient` and records the real send status. Unset → behaviour unchanged. Lets staging run `ORDER_EMAILS_ENABLED=true` against a Resend test inbox (e.g. `delivered@resend.dev`) without emailing real customers. |
| `PAYLOAD_SERVER_URL` / `NEXT_PUBLIC_BASE_URL` | Public site origin for absolute links and the hosted logo URL. Resolution order (including the preview-deployment override) lives in [Configuration](#configuration) and [PR / feature preview deployments](#pr--feature-preview-deployments). |

**How to verify.** `npx vitest run src/lib/emails src/actions/checkout.emails.test.ts src/lib/payments/mark-order-paid.email.test.ts src/lib/wave/service-invoice-email.test.ts src/payload/order-status-emails.test.ts src/payload/order-email-endpoints.test.ts src/components/admin/order-emails-panel.test.tsx src/collections/email-log-admin-config.test.ts`
covers the template builders (logo URL, order number, totals, HTML escaping,
invoice unpaid/paid variants, tracking safe-URL gating, cancellation
paid/refunded/unpaid wording), recipient resolution, the claim-then-send log,
failure/timeout safety, the `ORDER_EMAILS_ENABLED` flag and every trigger call
site with Resend mocked (no real emails in tests). In production: place a real
(or test) site order -> one confirmation email and one
`order:<id>:order-confirmation` row; confirm payment -> one receipt and one
`order:<id>:payment-receipt` row; create a Wave invoice -> one invoice-ready
email (paid variant if the order was already paid); move the job to shipped ->
one tracking email; cancel -> one cancellation email. Repeating any of these
creates no second email. In the admin: open the order -> the **Emails** sidebar
panel lists the five types with their log status; **Resend** re-sends the
currently-relevant email to the client's current contact address and bumps
`attempts` on the same `email-log` row; a manual order shows **Send order
confirmation** until its confirmation has been sent; the **Orders -> Email Log**
admin list shows every row (newest first) and is searchable by key/recipient.

### Collections

`users` (operators, `role: admin | operator`), `customers` (buyer login, scoped to a
`clients` row), `clients`, `addresses`, `products`,
`orders` (one table for site + manual intake, with
`jobStatus`/`invoiceStatus`/`paymentStatus` axes and an enforced `jobStatus` lifecycle
in `src/payload/order-lifecycle.ts`), `product-categories` (each with an editable
`designFee`, CAD), `print-files` (artwork uploads),
`payment-events` (operator-readable webhook dedupe/audit store for the payments
foundation), `email-log` (operator-readable customer order email audit +
idempotency store — see "Order emails"), `product-prices` (the SinaLite price cache, one sparse row per
product × option combination actually quoted — see "Price catalogue" below),
and `pending-uploads` (hidden from the admin nav, surfaced by the operator
dashboard launcher; DB-backed quota/sweep state for the upload flow — see
"Print-file storage" below). A `pricing` global stores the default markup, the GTA/Ontario/outside-Ontario
flat-rate shipping numbers and the price-refresh cadence/status. Access control is in `src/payload/access.ts` — operators see
everything; customers may only read their own client's orders.

`orders.orderNumber` is the single `GEM-####` series for both site and manual
intake, continuing from `ORDER_NUMBER_FLOOR` (default `1529`) so the next order
is `GEM-1530`. Both paths allocate from the same helper (`computeNextOrderNumber`
in `src/lib/checkout.ts`) by scanning the whole orders table for existing
`GEM-%` numbers (legacy `GP-…` numbers are ignored), so manual orders entered in
the Payload admin share the storefront's sequence.

**Manual orders in Payload admin.** `orderNumber` is optional on the admin form
(`required: false`) so an operator can leave it blank when creating an order; a
`beforeValidate` hook (`src/payload/order-number.ts`) fills in the next
`GEM-####` (e.g. `GEM-1530`) before field validation runs. The operator can
still type a specific number to override it, and a field-level validator
(`validateOrderNumber`) rejects blanking the number on update. Existing orders
are never renumbered. The unique index is the concurrency guard: if two saves
race for the same computed number, one wins and the other gets Payload's
normal unique validation error — saving again picks the next free number.

**Deleting orders.** A `beforeDelete` hook (`src/payload/order-delete-guard.ts`)
refuses to hard-delete an order that has a recorded payment (`paymentStatus`
other than `unpaid`/`pending`/`failed`, or a `paidAt` timestamp) or a Wave invoice
(`waveInvoiceId` / `waveInvoiceNumber` / `waveInvoicedAt` present, or
`invoiceStatus` other than `none`), because that would silently release a
customer-facing number. Set `jobStatus` to `cancelled` instead. Unpaid,
un-invoiced orders can still be deleted.

### Orders (operator cockpit)

The order admin is the operator's daily cockpit: scan and find orders in the
list, then work a single order without leaving its edit view.

**List view.** `orders.admin.defaultColumns` shows the at-a-glance row — order
number, client, intake `channel`, `jobStatus`, `paymentStatus`, `invoiceStatus`,
the grand total (`totals.total`), and the created date — sorted newest-first
(`defaultSort: "-createdAt"`). The four status/select fields (`jobStatus`,
`paymentStatus`, `invoiceStatus`, `channel`) are filterable through Payload's
built-in filter UI, so no custom list component is needed. List search
(`admin.listSearchableFields`) covers `orderNumber`. Payload's built-in search
builds a `{ like }` query per listed field, which only works for text-like
fields stored **on `orders`** — so a relationship (`client`) cannot be searched
by name or email (it stores an id and Payload does not traverse into
`clients.name` / `clients.email`); filter by client instead.

**Order edit view.** Fields are grouped into collapsible sections read top to
bottom: **Customer & delivery** (client, billing/shipping addresses, notes),
**Shipping & tracking** (operator-entered `trackingCarrier` / `trackingNumber` /
optional `trackingUrl`, shown to the customer once the order ships),
**Items & artwork** (the catalogue cascade described below), **Status & system**
(`jobStatus`, read-only `statusBeforeHold` / `createdBy`), **Payment** (provider,
status, read-only reference/gross/fee/`paidAt`, and the read-only Interac
confirmation flag `operatorPaymentConfirmed`), **Totals** (the read-only
`totals.subtotal` / `discount` / `tax` / `shipping` / `total` values in the
normal main-column flow), and **Invoice
(Wave)** (the read-only Wave link/status fields, including `invoiceStatus`).
The Payload **sidebar** carries the action panels on update — **Job
status** (`OrderStatusPanel`), **Wave invoice** (`WaveInvoicePanel`, with
Create Wave invoice / Record payment on Wave / Refresh status, the Release
Wave invoice claim escape hatch shown while a claim is pending, and the invoice
PDF link), **Emails** (see "Order emails") and **Payment attempts** (see
"Payments") — plus the **Discount & shipping** collapsible on create and edit:
the single editable shipping price input (`SidebarShippingField`, a sidebar
`ui` field bound to `totals.shipping` via `useField`, since `totals.shipping`
is nested in the main-column Totals group) and the order-level `discountType` /
`discountValue` / `discountReason` inputs. Every existing field is kept
addressable — no field was renamed or dropped. All sidebar sections (the four
custom panels plus the **Discount & shipping** collapsible) share the same
vertical gap via `ORDER_SIDEBAR_SECTION_GAP`
(`src/components/admin/sidebar-section-style.ts`), so they are visually
separated instead of sitting flush.

**Create vs edit.** On create the form shows intake plus the **Discount & shipping** sidebar
section — `orderNumber`, `channel`, `client`, addresses, `notes`, `items`, and
in the sidebar the operator-editable shipping price + order-level discount fields —
so an operator can set a discount (and shipping) while creating a manual order.
The later-stage sections (**Shipping & tracking**, **Status & system**, **Payment**,
**Invoice (Wave)**, plus the sidebar panels) are wrapped in
`admin.condition: (_data, _sibling, { operation }) => operation !== "create"`,
so they appear only when managing an existing order. Every required field in a
hidden section has a default, and `applyOrderCreateDefaults`
(`src/payload/order-defaults.ts`) fills `channel: "manual"`,
`jobStatus: "quote"`, `invoiceStatus: "none"`, `paymentStatus: "unpaid"` and
the creating operator in `createdBy` before validation, so an intake-only
create succeeds. Payload's own `beforeChange` condition handling skips
validation for fields inside a hidden section.

**Read-only system fields.** System-populated fields are `admin.readOnly`:
`invoiceStatus`, all Wave invoice/payment/sync fields, `paymentReference`,
`paymentGross`, `paymentFee`, `paidAt`, derived `totals.subtotal` / `discount` /
`tax` / `total`, `statusBeforeHold`, `createdBy`, and the per-item
`sinaLiteOrderId` / `sinaLiteStatus`. The main-column `totals.shipping`
value is also `admin.readOnly` — the operator edits shipping through the
sidebar **Discount & shipping** shipping input — so it is deliberately not
in `preserveReadOnlyOrderFields`. `preserveReadOnlyOrderFields`
(`src/payload/order-items-pricing.ts`) restores any missing/cleared value from
its preserved read-only field list on update, so an admin save never wipes that
Wave/payment/system data. The operator-editable discount inputs
(`discountType` / `discountValue` / `discountReason`) are deliberately not in
that list, so they are never clobbered on update; only the computed
`totals.discount` is restored/recomputed. `operatorPaymentConfirmed` stays
read-only and is set only by the Confirm payment endpoint.

**Manual item entry (catalogue cascade).** The `items` array uses a custom
field component (`src/components/admin/order-items.tsx`) that feels like the
storefront configurator: **Category → Product → one select per option group →
Quantity**, plus **Design it for me** when the category has a design fee > 0.
On mount it fetches ONE compact snapshot from the operator-only
`GET /api/orders/order-catalogue` (`src/payload/order-catalogue-endpoints.ts`,
guarded by `isAdminOrOperator`, 401 for anonymous/customers): categories,
active products with their `optionGroups`, the operator-attachable print files
(id + display name), the stored `product-prices` rows grouped by product, and
the pricing global's `defaultMarkup`. The snapshot is built in five queries
(no cascading N+1) and the browser cascades/prices locally with the shared
pure helpers in `src/lib/order-items.ts`
(`productsForCategory`, `optionSelectionFromOptionIds`,
`selectedOptionIdsFromSelection`, `priceSnapshotItem`). Single-option steps in
the cascade are preselected automatically by the pure
`applySingletonSelections` helper on new rows and whenever a parent changes:
a category/product list with exactly one entry, any option group with a single
value, and a quantity step list with a single break are filled in; multi-value
steps are left for the operator and saved existing picks are kept when still
valid. Existing rows loaded with saved values keep those values. The live price line
looks up the cached row by option-id set via `storefront-prices.ts` (same
retail rules as **Price catalogue**) and shows line total, unit price and
design fee; when a combination has no cached row it shows a
**Quote price** button that calls the operator-only
`POST /api/orders/quote-item` (see "Price catalogue"), which runs the shared
write-through quote service and returns the price. Stored rows keep the
checkout item shape
(`product`, `quantity`, `options: { optionIds, labels }`, `unitPrice`,
`lineTotal`, `designFee`, `priceSource: "catalog"`); existing `printFile` and
`sinaLite*` values are preserved and the row still shows the artwork download
link.

**New artwork from the order form.** Each item row's artwork picker keeps the
existing print-files select (including **No artwork** to clear it) and adds an
**Upload new artwork (PDF)** file input. It uploads straight to storage
(mirroring the customer direct-upload flow so large PDFs never pass through a
serverless function body): `POST /api/orders/artwork-upload/init`
(`src/payload/order-artwork-endpoints.ts`, guarded by `isAdminOrOperator`, 401
for anonymous/customers) validates the PDF MIME type and size (≤ 64 MB) and
returns a short-lived PUT URL plus a signed session token; the browser PUTs the
bytes to that URL (presigned S3/R2 or the local route in dev); then
`POST /api/orders/artwork-upload/finalize` verifies the token, the stored
object's real size and `%PDF-` magic bytes, creates the `print-files` record
(sanitised `displayName`, `uploadedBy`, no customer claim token) and returns
`{ ok, id, displayName }`. On success the new file is added to the row's
select, attached to `items.N.printFile` and the row's **Download artwork** link
works for it immediately; upload failures show an inline error. This is
separate from — and does not weaken — the customer direct-upload flow, sharing
the same driver, limits, session-token and validation helpers.

**Server authority for order items.** `recalculateOrderItems`
(`src/payload/order-items-pricing.ts`, `beforeChange`) re-validates every
changed catalog item on save: the product must exist and be active, the option
ids must be valid members of its option groups with one option per non-qty
group plus a valid quantity break, and the price is recomputed through the
shared write-through quote service (`src/lib/prices/quote.ts`): a cached row is
used, and a not-yet-cached combination is quoted once from SinaLite and stored
— client-submitted `unitPrice` / `lineTotal` / `designFee` are never trusted. A
combination SinaLite cannot price is rejected with a `ValidationError` telling
the operator to contact us for a quote. `designFee` is the category's flat fee
when the design add-on is chosen (0 otherwise), `unitPrice = lineTotal /
quantity`, and `priceSource` is set to `catalog`. `totals.subtotal` = sum of
`lineTotal` + `designFee`, the operator order-level discount is subtracted before
HST, HST 13% on the discounted subtotal + shipping via the shared
`computeTotalsWithDiscount` math, and `totals.total` = subtotal − discount +
tax + shipping are recomputed; `totals.shipping` stays the operator's value
(0 when blank). Items with `priceSource: "manual"`
are preserved untouched, unchanged historical lines are not revalidated by
partial status/payment updates, and storefront checkout creates (no operator
user on the local-API request) are skipped so storefront checkout behaviour is
unchanged.

**Order-level discount (operator/admin only).** Manual orders carry three
operator-editable fields in the **Discount & shipping** sidebar section — `discountType`
(`none` | `amount` | `percent`, default `none`), `discountValue` (number ≥ 0:
a CAD amount or a percent 0–100) and `discountReason` (optional operator note,
shown in admin only) — plus the computed read-only `totals.discount`. All three
inputs are `access`-restricted to operators/admins (`isAdminOrOperator`), so a
customer can never read or set them. The server is the single source of truth
(`computeDiscountAmount` + `computeTotalsWithDiscount`):
- `none` → discount 0; `amount` → `min(value, subtotal)`; `percent` →
  `round(subtotal × value / 100)`; all rounded with `roundMoney`.
- The discount reduces the merchandise subtotal only — **shipping is never
discounted** and is always added after the discount.
- HST 13% is charged on `(subtotal − discount + shipping)`; total =
  `subtotal − discount + tax + shipping`, clamped so it never goes negative
  (discount capped at the subtotal).
- `discountValue` is validated: a missing value (when a type is chosen),
  negative, non-numeric and percent > 100 are rejected with a field error;
  `none` ignores a stray value.
The computed amount is persisted as `totals.discount` and shown anywhere order
totals appear — the admin order view, the customer account order detail page,
the checkout confirmation page and the order-confirmation / invoice-ready
emails (a `Discount −$X` line, omitted when zero). The Wave invoice carries a
taxable negative `Discount` line (capped at the merchandise subtotal) and the
Stripe Checkout session applies a one-time `amount_off` coupon so charges and
the invoice match `order.totals.total`. Storefront checkout never sets these
fields (they default to `none` / null) and checkout-created orders always have
zero discount.

**Artwork download.** Each item's `printFile` relationship shows the file's
`displayName` (the `print-files` collection's `useAsTitle`, including files
just uploaded from the row), not the private storage key, with a per-line
**Download artwork** link to the operator-only
`GET /api/storefront/uploads/download/[id]` route — see "Print-file storage".
The route authenticates the operator by reading the admin `payload-token`
cookie straight from the request and verifying it as a `JWT` Authorization
header (falling back to an explicit `Authorization` header), so a plain
browser navigation works regardless of `Origin` / `Sec-Fetch-Site`; a missing,
invalid or customer token still gets 401.

**Job-status actions.** A sidebar panel (`src/components/admin/order-status-panel.tsx`)
offers only the legal moves for the current `jobStatus`, computed from the same
pure rules the lifecycle hook enforces (`src/payload/order-status-transition.ts`):
the next forward step, a one-step back correction, put on hold / resume (via
`statusBeforeHold`), and cancel. The forward flow is
`quote → paid → in_production → shipped → delivered`; `delivered` is terminal
(operators keep only the one-step back correction to `shipped`) and
`cancelled` is terminal. For a pending Interac order it also shows
**Confirm payment received**, which calls the shared `markOrderPaid` payment
path and then sets `operatorPaymentConfirmed`. Job-status buttons post to the
guarded `POST /api/orders/:id/status` endpoint
(`src/payload/order-status-endpoints.ts`), which performs a normal Payload
update so `enforceJobStatusLifecycle` stays the single source of truth — a
refusal is returned verbatim and shown as a toast. Buttons that don't apply to
the current state are not shown.

### Admin dashboard

`/admin` renders a custom server-component dashboard view
(`admin.components.views.dashboard` in `payload.config.ts`) instead of Payload's
default collection-card grid. It is read-only (no mutations), has zero new
dependencies and ships no client JS:

- **Needs attention** first: one linked row per queue bucket (Interac pending,
  unpaid quotes, paid-not-in-production, shipped awaiting delivery, missing
  Wave invoice, Wave mismatch, on hold, failed payment). Each row links to the
  Orders list filtered by the same `where` that produced its count; zero-count
  buckets are hidden except the top three.
- **Today / 7 days / 30 days stats**: new orders, paid revenue (bucketed by
  `paidAt`), AOV per paid order, and the 30-day site-vs-manual channel split.
- **30-day trend**: one server-rendered inline-SVG bar chart of daily paid
  revenue, with `<title>` tooltips, an accessible label, a faded “today
  (partial)” bar and a friendly empty state.
- **Recent orders**: the latest 8 with order link, client, channel, job
  **Status**, payment status, total and relative created time.
- **Ops & catalogue health**: on-demand price self-heal cadence and last
  manual refresh run, stale price rows still eligible for self-heal (rows with
  a manual `priceOverride` are excluded), pending uploads, active products and
  last Wave status sync.
- **Quick actions** and **Collections & settings**: the launcher is generated
  from the running `payload.config.collections` / `globals`, so every operator
  collection and settings global (Orders, Products, Product Categories, Product
  Prices, Clients, Customers, Addresses, Print Files, Pending Uploads, Payment
  Events, Operators, Pricing & Shipping, Wave Invoicing) stays one click away.

All dashboard day boundaries use `America/Toronto`. Data is loaded through the
request's own Payload instance with `overrideAccess: false`, and every section
degrades independently (unavailable placeholder) instead of taking down
`/admin`.

Source files: `src/lib/admin/dashboard-stats.ts` (pure helpers, buckets, ops
math), `src/lib/admin/dashboard-data.ts` (server loader) and
`src/components/admin/dashboard/*` (`OperatorDashboard.tsx` plus the section
components, `styles.ts`, `format.ts`). After changing admin component wiring,
run `npm run generate:importmap` and commit
`src/app/(payload)/admin/importMap.js` — a stale import map silently falls back
to Payload's default admin components (dashboard and graphics).

### SinaLite catalogue snapshot & product seed

The storefront catalogue (8 launch categories) is sourced from SinaLite's public pricing
API and cached in `src/data/sinalite-catalog.json`. The snapshot only **seeds** the
`products` collection (each SKU's option groups plus its `basePrice`, the
minimum-configuration "from" price) — runtime prices come from the sparse
write-through `product-prices` cache (see "Price catalogue"), so the snapshot
is never read at request time.

```bash
npm run sync:catalog     # re-fetch the curated snapshot from https://liveapi.sinalite.com (store 6 = Canada)
npm run seed:products    # idempotently upsert products + product-categories into Payload from the snapshot
```

- `sync:catalog` runs `scripts/sync-sinalite-catalog.mjs` (plain Node, no runtime
  deps). It fetches `GET /product`, `GET /product/{id}/6` (option lists) and
  `POST /price/{id}/6` (the minimum-configuration "from" price per SKU), then
  writes the snapshot. The snapshot is
  **curated**: only the 8 launch categories (20 SKUs) and only the sizes / finishes the site shows
  (not all 192 SKUs, not all 16 flyer sizes). Re-run it and commit the result whenever
  the catalogue changes.
- `seed:products` runs `src/payload/seed-products.mjs` through Payload's local API
  (`overrideAccess: true`, like `create-first-user`). It needs a reachable `DATABASE_URI`
  and `PAYLOAD_SECRET`. It matches categories and products by `slug` and updates in
  place, so re-running is safe. Run `npm run migrate` **first** so the schema matches
  the collection (schema changes are never auto-pushed in dev). This is the
  deliberate **full sync**: it overwrites existing rows, so run it after `sync:catalog`
  changes the catalogue. The build-time bootstrap seed (`npm run db:setup`) shares the
  same module (`src/payload/product-seed.mjs`) but runs only when the catalogue is
  empty, so deploys never overwrite admin edits (markups, titles, descriptions,
  images) or resurrect rows an operator deleted in admin.
- Each product's `optionGroups` array is seeded in the captain's **display order**
  (per category), with a human-readable `label` on every group (e.g. `Size`,
  `Printed Sides`, `Round Corners`, `Variable Numbering`). The configurator renders
  the groups in that stored order, so drag-reordering the array in admin changes the
  on-page step order. The product's `paperFinish` field (e.g. `14pt + AQ`) becomes the
  Paper & Finish step, inserted right after Size. The SinaLite `Stock` group values
  are normalised to `Front only` / `Front and Back` and bare `YES`/`NO` to `Yes`/`No`
  at seed time.
- **Wipe & reseed the corrected catalogue.** To replace the catalogue outright (e.g.
  after a seed/ordering fix), delete the `products` and `product-categories` rows
  (from admin, or via SQL `DELETE FROM products; DELETE FROM product_categories;`)
  and run `npm run seed:products`. Alternatively let `npm run db:setup` run
  `bootstrap-seed`, which creates the full catalogue only when it is empty.
- **16pt business cards alongside the 14pt ones.** Business Cards now offers four
  stock/finish variants across 14pt and 16pt from SinaLite (plus the unchanged
  18pt products): the original 14pt products (SKUs 2 `14pt + AQ` and 7
  `14pt + UV (High Gloss)`) and the new 16pt products (SKU 15, product
  `Business cards 16pt + AQ`, slug `business-cards-16pt-aq`; SKU 16, product
  `Business cards 16pt + UV`, slug `business-cards-16pt-uv`), each with its own
  dedicated 16pt product photography; the 14pt products keep the original
  business-cards photography. The 14pt products and URLs stay live — nothing is
  deactivated, deleted, or redirected. Rolling this out to an environment that
  already has the catalogue: deploying leaves the existing 14pt rows untouched
  (the build-time `bootstrap-seed` never overwrites an existing catalogue), so run
  `npm run seed:products` once after deploy (the `upsert` full sync) to create the
  two new 16pt products with their 16pt option groups, Stock/Coating values and
  `basePrice` from the committed snapshot (prices are authoritative from the live
  SinaLite API, never hardcoded). On a fresh/empty database, or a wipe & reseed,
  the new snapshot seeds all business-card products directly. The 16pt products
  start with no cached prices; the on-demand write-through price cache populates
  their `product_prices` rows from SinaLite as combinations are quoted (cached
  prices are keyed per product, never reused from the 14pt products).
- **Door Hangers category (8th launch category).** Door Hangers (SKUs 69–72:
  `14pt + AQ`, `14pt + UV (High Gloss)`, `14pt + Matte Finish`, `13pt Enviro
  Uncoated`) are seeded like the other categories — two sizes (8.5 x 3.5 and
  4.25 x 11), printed sides, coating, bindery (doorknob hole/slit), bundling
  (no-bundling only) and turnaround. The category seeds a per-product `markup`
  of **1.9** (`SEED_MARKUPS` in `src/payload/product-seed.mjs`), applied when a
  door-hanger product is created and on upsert only when the product has no
  explicit markup yet, so an operator's per-product markup edit is never
  clobbered. Business Cards seed their own markup (below) and every other
  category keeps the `pricing` global's `defaultMarkup`.
  Each door-hanger SKU has its own 1024x1024 product photo and the category has
  1152x864 hero and card photos, mapped in `src/lib/product-images.data.json`.
  The product photos show SinaLite's actual die-cut (per
  `sinalite.com/media/guides/pdf/35_x_85_doorhanga_pg1.pdf` and
  `425_X_11_DOORHANGAR.pdf`): a 1.25" round doorknob hole centred horizontally
  with its centre 1.0" below the top cut edge (1.2" on the 4.25 x 11 size) and
  one horizontal slit at the hole's vertical centre running from the hole to a
  side edge (left or right depending on front/back) — not a slot from the top
  edge.
- **Business Cards seeded markup (2.5, 18pt = 2).** `src/payload/product-seed.mjs`
  carries a per-category `SEED_MARKUPS` map and a per-product
  `SEED_PRODUCT_MARKUPS` override map: Business Cards are seeded with
  `markup: 2.5` (14pt and 16pt products, `retail = round(basePrice × 2.5)`), while
  the 18pt products (`business-cards-18pt-gloss-lamination`,
  `business-cards-18pt-matte-silk-lamination`, SinaLite SKUs 9 and 10) seed
  `markup: 2`. Every other category (except Door Hangers at 1.9) gets no seeded
  markup and keeps the pricing global's `defaultMarkup` (1.6). The create path
  always applies the seeded markup; the upsert path only applies it when the
  product has no explicit markup yet, so an operator's per-product markup edit is
  never clobbered. On an existing database the migration
  `src/migrations/20270109_000000_business_cards_markup.ts` sets 2 on the 18pt
  business-card rows and 2.5 on the rest of the business-cards rows (and
  `npm run seed:products` writes it too). No `product_prices` cache wipe is
  needed — the markup is applied at read time — and operator
  `product_prices.priceOverride` rows remain authoritative.
- If SinaLite's API is down when you run `sync:catalog`, it fails loudly and leaves the
  existing snapshot untouched — this only affects re-seeding products/`basePrice`;
  runtime prices keep coming from the sparse `product-prices` cache (see
  "Price catalogue"). If the API's shape changes (new options, new price keys), fix
  the sync script, re-run it, and re-run `seed:products`.

### Storefront & rebuild-kit design system

The public site is always in the rebuild-kit look: the header, home hero +
"Shop by category" rail, product pages, live price configurator, cart, artwork
upload, customer accounts and checkout, plus the remaining marketing pages
(about, FAQ, contact-us, print-products) and the shared primitives. There is no
pre-storefront layout; every route renders the rebuild look unconditionally.
The Vercel env var `STOREFRONT_ENABLED` is no longer read by any code and can be
deleted.

- Product pages live at `/print-products/<category>/<product>` and read the
  seeded `products` collection (active products only). Category pages list
  those products with a "from" price and plain product links (no
  `?config=<JSON>` query is embedded in card hrefs).
- **Catalogue search** lives on its own `/search` results page (inside the
  `(public)` group, so the site header/nav are unchanged): a large prefilled
  field (autofocused on fine-pointer devices), `h1` echoing the query, an
  `aria-live` result count,
  `All · Products · Categories` filter tabs, product cards linking straight to
  `/print-products/<category>/<product>` and category cards — no marketing hero.
  Empty results show every category as a suggestion plus a "Browse all
  products" link. `/print-products` is a pure browse page again; an old
  `/print-products?q=…` link (with or without a trailing slash, and with an
  encoded `q` like `?q=a%20b`) redirects to `/search?q=…` (query preserved).
  The header pill, the mobile header search row (always visible below `md`, so
  phones get search without opening the drawer) and the drawer search are all
  an accessible WAI-ARIA combobox/listbox typeahead: matched products first
  (thumbnail, name, `Category · from $X`) then categories, capped at 6 rows,
  plus a `See all results for “…”` row to `/search?q=…`. Arrow keys move the
  active row, Enter opens it (or submits to `/search?q=…` with no active row),
  Escape or moving focus out of the field closes the dropdown, and
  Cmd/Ctrl/Shift-click keeps native new-tab link behaviour. Every header
  typeahead reads one slim searchable catalogue from a single client
  `SearchCatalogueProvider` (derived once from the already-serialised header
  categories via `toSearchIndex`), and only the combobox for the active
  breakpoint mounts (desktop pill or mobile header row; SSR renders the static
  GET form in both slots), so a page never hydrates two header comboboxes. The
  combobox keeps its `useSearchParams()` `q` echo behind a tiny inner Suspense
  boundary, so the mounted combobox never suspends the slot's upgrade.
  `/search` autofocus runs only on fine-pointer (`matchMedia("(pointer: fine)")`)
  devices with `preventScroll`, so a phone does not open the soft keyboard on
  mount. Typeahead matches, the dropdown and keyboard navigation update live
  from the local catalogue on every keystroke; only the network warm-up of the
  top result route is debounced (150 ms quiet period). Each keystroke cancels
  the pending timer, so rapid typing fires no per-keystroke prefetch and at most
  one prefetch fires after typing pauses. Next's `router.prefetch` is
  fire-and-forget, so a prefetch that has already been dispatched runs to
  completion. The `/search`
  page matches on the server from a slim search index (`toSearchIndex` — only
  the fields search reads, no price option groups), only the first result image
  loads eagerly at high priority as the route's LCP candidate and every later
  card is lazy. One pure matcher
  (`src/lib/search.ts`) serves the page and the typeahead: trim/lowercase/
  collapse whitespace, token AND-match over product name + description +
  category name and category name + description + blurb, ranked name-prefix >
  name-contains > all tokens in the name > description/blurb, ties keep
  catalogue order. URL and input queries are capped at 100 chars
  (`maxLength=100` also bounds the `title` attribute and the prefilled field,
  so an overlong `?q=` never inflates the response), headings/copy echo up to
  60 chars + ellipsis, and repeated params (`?q=a&q=b`) take their first value
  instead of crashing. Choosing a typeahead row emits `search_select` (see
  "Storefront conversion funnel analytics").
- **Responsive card images.** `scripts/optimize-images.mjs`
  (`npm run optimize:images`, idempotent) writes `-160` / `-240` / `-400` /
  `-600` / `-800.webp` variants next to every master under
  `public/images/products/` and `public/images/categories/`; card, menu,
  category hero, product gallery/detail, search and typeahead `<img>` tags get
  their `srcSet`/`sizes` from `responsiveImage()` in
  `src/lib/responsive-image.ts` (non-card hero art and remote URLs pass through
  unchanged). The 160/240 variants cover 40–48 px thumbnails and mobile card
  `sizes` are capped at 240 px so DPR-3 phones pick the 600/800w variants
  instead of full 1024/1152w masters. `next.config.mjs` caches
  `/images/:path*` for a week (`public, max-age=604800,
  stale-while-revalidate=86400`) instead of Next's default `max-age=0`.
- **Performance guards.** `next.config.mjs` strips the global `Accept-CH`,
  `Critical-CH` and `Vary: Sec-CH-Prefers-Color-Scheme` headers that
  `@payloadcms/next`'s `withPayload` adds (the storefront theme is client-side;
  `Critical-CH` forced Chrome to restart the first navigation). Storefront
  links use `StorefrontLink`, which disables viewport prefetching and
  prefetches on hover/focus instead, so destination RSC payloads and their
  hero-image preloads are not fetched until the user shows intent. The
  `(public)` and `(checkout)` layouts preload only Ubuntu 400/700 (Ubuntu 500
  and Ubuntu Mono — 400/700 — are configured with `preload: false` and
  `display: "swap"`; `.font-medium` in `globals.css` maps to the
  `--font-ubuntu-medium` variable so the real 500 weight still renders), and the
  desktop-only QuickQuote hero photo preloads behind
  `media="(min-width: 768px)"` so mobile does not fetch a hidden image.
  `font-semibold` (600, not a loaded weight) is not used in `src/`; strong
  emphasis uses `font-bold` (700) so the rendered weight matches what the font
  files actually contain. `scroll-behavior: smooth` is scoped to `html` (not
  `*`) and falls back to `auto` under `prefers-reduced-motion: reduce`;
  `scroll-mt-36` still offsets anchored jumps.
  **QuickQuote default price is server-rendered:** the home page computes the
  default product/options/quantity price through the same
  `src/lib/storefront-quote.ts` path as `POST /api/storefront/price` and passes
  it to the widget, so the price is in the initial HTML with no hydration-time
  fetch. Only option, quantity or product-tab changes call the price endpoint
  (debounced); the server-seeded default still emits `price_quoted` once after
  hydration so the funnel event semantics are unchanged. When the server
  cannot resolve a price (upstream failure/timeout), no initial quote is seeded
  and the widget falls back to its client fetch/retry path.
- **Caching & session.** The `(public)` shell is cacheable
  (`export const revalidate = 300` in `src/app/(public)/layout.tsx`): the
  header no longer reads the session cookie during SSR. `HeaderAccountProvider`
  (`src/components/rebuild-header/header-account.tsx`) fetches
  `/api/account/me` (no-store) after paint, re-reads it after client-side
  navigations, and refreshes when an auth flow emits `ACCOUNT_CHANGED_EVENT`
  (`src/lib/account-events.ts` — sign-in/sign-up on `/account` keeps the same
  pathname, so the route-change effect alone would miss it), so the
  `/account` sign-in/out flows update the header menu immediately. The same
  signal is mirrored to `localStorage` (and the provider also re-reads on
  `visibilitychange` → visible and on a bfcache `pageshow` restore), so a
  sign-in/out in one tab updates the header in the customer's other open tabs
  too.
  Operator edits in Payload admin invalidate the cached pages immediately via
  `revalidateStorefrontCache()` in the `Products`, `ProductCategories`,
  `ProductPrices` (operator `priceOverride` edits, not write-through quote
  inserts/refreshes) and `Pricing` hooks. The invalidation is scoped to the
  catalogue surfaces — the home page (`revalidatePath("/", "page")`) and the
  `/print-products` layout (browse + every nested category/product page) —
  instead of the root layout, so a catalogue edit does not also purge `/about`,
  `/faq`, `/contact-us` or the sitemap (those still refresh on their own 300 s /
  hourly ISR windows). The `Pricing` hook skips bookkeeping-only writes (the
  retired price refresh's bookkeeping fields (`lastPriceRefreshAt`, summary and
  cursors)) and only
  revalidates when a storefront-facing field changes. Payload runs `afterChange`
  inside the update transaction with no post-commit hook, but in Next 16.5.3
  `revalidatePath` only enqueues the path in `store.pendingRevalidatedTags`,
  which is flushed after the route handler or local-API call finishes, so admin
  REST/local-API saves are already effectively post-commit; only a transaction
  that stays open across that flush leaves a tiny window where a request can
  re-cache pre-edit data, which the next revalidate (or the 5-minute window)
  fixes. Unexpected revalidation failures are logged at warn level (a missing
  Next request context in CLI/seeding stays a silent no-op). Product pages are
  ISR-cached too: `[product]/page.tsx` exports `revalidate = 300` and
  `generateStaticParams()` over the active catalogue, and the optional
  `?config=<JSON>` configurator seed is read client-side by
  `ProductConfiguratorWithSeed` inside a `Suspense` boundary (the fallback
  renders the default configurator for SSR) instead of via server
  `searchParams`, with legacy JSON seeds still parsed client-side.
  Routes that read per-request state stay dynamic on their own: `/search`
  (`searchParams`), `/cart`, `/account/*`, `/checkout/*`
  (`cookies()`/`force-dynamic`). `/search` remains dynamic per query so its
  noindex/canonical metadata is exact, but the catalogue index loads behind a
  `Suspense` boundary: the page shell streams immediately and the client
  `SearchResultsStream` unwraps the result promise once the catalogue read
  resolves. Storefront links prefetch only on hover/focus (see
  **Performance guards**), so no link fires an RSC prefetch on page load.
- Prices come from the sparse write-through `product-prices` cache via the
  shared quote path behind `POST /api/storefront/price` (server-rendered for
  the home QuickQuote default — see **Performance guards**; see "Price
  catalogue") — both the live quote used by the configurator/cart and the
  "From $X" prices on product, category, home and mega-menu surfaces. The
  endpoint validates the combination and returns the retail price:
  `priceOverride` if set (already a final retail unit price, never multiplied
  by markup), otherwise `round(basePrice × markup)` where the row's
  `markupOverride` wins over the product's per-product override or the
  `pricing` global's `defaultMarkup`.
  "From $X" is `basePrice × markup` (never the sparse stored rows) —
  `products.basePrice` stays at its seeded/operator-edited wholesale value
  (editable in admin; there is no scheduled min scan anymore); a category's
  cheapest is the min of its products' from prices.
- **Fallback:** a combination with no cached row is quoted once through the
  live SinaLite `POST /price/{id}/6` engine and the row is stored, so the
  storefront never breaks and later lookups hit Payload. When SinaLite is down
  or returns no price, the configurator shows "Price on request" with a
  contact link — it never fabricates a number.
- `POST /api/storefront/price` is unauthenticated, so it is rate limited per
  client IP (the first hop of `x-vercel-forwarded-for`, else
  the first hop of `x-forwarded-for`, else `x-real-ip` — Vercel's client-first
  ordering puts the visitor IP leftmost and the platform edge hop is never
  chosen, and only real IPv4/IPv6 addresses are accepted): 60 requests/minute
  by default, batch quotes count as
  one request, and excess requests get **429** with a `Retry-After` header.
  Override with
  `STOREFRONT_PRICE_RATE_LIMIT_MAX` / `STOREFRONT_PRICE_RATE_LIMIT_WINDOW_MS`.
  The rate limiter and the in-process live-quote cache are **per serverless
  instance** (in-memory), so each warm instance keeps its own counters and
  repeats an occasional live quote. Both are bounded — the cache by a 500-entry
  LRU cap plus the 10-minute TTL, the limiter by a 5000-client cap — so a
  hostile caller cannot grow memory without bound, and concurrent identical
  quotes are single-flighted so a burst costs SinaLite one call. (Stored
  `product-prices` rows instead use the optional shared Upstash read cache
  described under **Price catalogue**.)
- The public server actions use the same bounded in-memory limiter, per client
  IP: `sendContactEmail` 5 requests / 15 min (plus a payload/message size cap;
  the honeypot still answers a silent success without sending), `signupCustomer`
  10 / hour, `requestCustomerPasswordReset` 5 / 15 min, and
  `resendCustomerVerification` 5 / 15 min. Override with
  `CONTACT_FORM_RATE_LIMIT_MAX` / `_WINDOW_MS`, `SIGNUP_RATE_LIMIT_MAX` /
  `_WINDOW_MS`, `PASSWORD_RESET_RATE_LIMIT_MAX` / `_WINDOW_MS`, and
  `EMAIL_VERIFICATION_RESEND_RATE_LIMIT_MAX` / `_WINDOW_MS`. Signup is
  neutral about whether an email already has an account: an existing email
  returns the same success shape as a new one (no duplicate rows, no leak of
  the existing customer id) and the client then signs in normally, while
  forgot-password already returns the same neutral message for known and
  unknown emails.
- `GET /api/og` bounds and sanitizes every query param (`title`,
  `description`, `cta1`, `cta2` fall back to defaults when blank or oversized)
  and only accepts a same-origin local `img` path under `/images/` ending in
  `.png`/`.jpg`/`.jpeg` — external URLs, protocol-relative URLs, backslashes,
  encoded tricks and traversal are rejected and fall back to the local default
  background. The Ubuntu fonts are vendored in `public/fonts/` (Ubuntu Font
  Licence 1.0) and loaded from the request's own origin, so the route has no
  external network dependency at module load or render time.
- The cart is client-side (localStorage) and survives reloads. Distinct option
  selections fork a new line; re-adding the same selection increments its
  quantity. `/cart` shows each line's product, thumbnail, variant, options,
  turnaround, quantity, unit price and line total, plus an order summary with
  the subtotal, an estimated 13% HST and an estimated total (delivery shows as
  free pickup until a shipping option is chosen at checkout). The
  server-returned quote (`unitPrice`, `currency`, `quotedAt`) is stored per
  line; a client price is never trusted.
- Artwork: one print-ready PDF per line is uploaded directly from the browser
  to storage via the presigned flow in `/api/storefront/uploads/*` — see
  "Print-file storage" below. A PDF over 64 MB is never uploaded: the cart
  marks the line instead and shows instructions to place the order, then email
  the file to `orders@gemprint.ca` with the order number.
- Signed-in customers check out at `/checkout` and place an order as a
  `channel: site` row with `jobStatus: quote`. When a payment provider is
  enabled, checkout continues to a payment step and the customer pays by card
  via Stripe Checkout, by PayPal via PayPal Checkout, or by Interac e-Transfer
  before the order is marked paid (see [Payments](#payments)); when no provider
  is enabled, no payment is taken online and an invoice follows. Checkout (and the cart's checkout button)
  refuses to place an order until every line has artwork attached, "Design it
  for me" chosen, or the over-64-MB email marker set — and the order-placement
  action refuses until the customer's email is verified (see
  [Customer email verification](#customer-email-verification)). It re-verifies each
  attached artwork's ownership before linking the file — the cart's upload
  token against the stored `claimToken` hash, or proof the file is already
  attached to an order for the signed-in customer's `client` (reorder reuse) —
  so a customer cannot attach someone else's artwork by guessing its id. Accounts
  live at `/account` and use Payload's own `customers` auth; sign-up creates the
  customer plus a `clients` row. `/account` lists the signed-in customer's own
  orders (scoped by their `client`) and links each to
  `/account/orders/[orderNumber]`, an ownership-checked detail view with items,
  statuses, totals, shipping address, the invoice PDF link and — once the
  operator fills in tracking — a **Tracking** block (carrier, tracking number
  and a safe **Track shipment** link when a tracking URL is set; operator-only
  fields such as order notes are never returned or rendered there). **Order
  again** rebuilds cart lines from the current catalogue, re-quotes every line
  through `/api/storefront/price` (never the old order prices), reuses the
  order's prior artwork (its `printFile` id + display name) on each rebuilt
  line, and skips items whose product or option combination no longer exists. Forgot password
  at `/account/forgot-password` emails a link to `/account/reset-password`
  (Payload's own reset token, 1-hour expiry, single use). Checkout asks for a
  delivery method —
  free in-shop pickup in Toronto, or standard Canada-wide shipping — and
  collects a billing address, plus a shipping address for delivery (with a
  "same as shipping" checkbox); every address is Canada-only (a Canadian
  postal code and a province/territory picked from a dropdown of the 13
  options). It stores each address as its own `addresses` row, and pre-fills
  the form from the customer's most recent saved addresses after their first
  order. It re-quotes every line server-side, computes 13% HST and
  GTA/Ontario/outside-Ontario flat-rate shipping (with the free-shipping threshold) for
  delivery — pickup is free — and dedupes the shipping and billing addresses
  per client.

  **Customer session cookie.** Payload 3 signs every auth collection with the
  same `${cookiePrefix}-token` cookie (default `payload-token`), and
  `auth.cookies` has no per-collection name override — so a customer login
  would otherwise overwrite the `/admin` operator session (and `/admin` would
  authenticate the customer and deny access). The storefront therefore keeps
  two independent cookies:
  - `payload-token` — Payload's default cookie for the admin `users`
    collection. Admin login/logout and `/admin` are unchanged.
  - `gemprint-customer-token` — the storefront `customers` session
    (`httpOnly`, `sameSite=lax`, `secure` in production, path `/`, 14-day
    `maxAge` matching `Customers.auth.tokenExpiration`).

  Payload stays the token authority: `loginCustomer` in
  `src/actions/account.ts` (with the other account actions) and
  `logoutCustomer` in `src/actions/account-session.ts` (delegated from
  `account.ts`; kept zod-free so the header does not pull zod into the
  client bundle) are server actions that call Payload's local `login`
  operation (or just clear this cookie) and only ever touch
  `gemprint-customer-token`; `src/lib/customer-auth.ts` reads that cookie and
  verifies the JWT through `payload.auth({ headers: { Authorization: "JWT …" } })`,
  requiring `user.collection === "customers"`. Signing in as a customer never
  affects an existing admin session, and vice versa.

### Design-service fee ("Design it for me")

Design is a flat add-on, not a quote. Every category carries an editable
`designFee` (number, CAD) in `product-categories` (seed values: business cards
**$25**; flyers, real estate signs and banners/signage **$40**; everything else
**$49**). Where a category has no fee set, `src/lib/design-service.ts` falls back to
the standard launch fee for its slug, then to `$49`. The add rule is additive and
idempotent (`src/migrations/20261224_000000_design_service_fee.ts`), which also
backfills the launch fees on existing categories.

- On the product page's **Artwork** step, "Design it for me" is a real radio option
  showing the category fee. Selecting it adds the fee to the price panel total and
  carries `designService: true` (+ the displayed `designFee`) onto the cart line;
  lines with and without design service are distinct cart lines (`selectionKey`).
- Checkout sends only the `designService` boolean — never an amount. The server
  re-quotes the line and computes the fee from the category record (falling back to
  `$49`), adds it to the taxable **subtotal** (HST applies to subtotal + shipping as
  before), and the cart/checkout summaries show a separate "Design service" line.
- On the order, `orders.items[].unitPrice` / `lineTotal` stay the **print** price and
  `orders.items[].designFee` (CAD, 0 when not chosen) is stored separately. The
  design fee is included in `orders.totals.subtotal`, so
  `subtotal = Σ lineTotal + Σ designFee` — both the Wave invoice and the Stripe
  Checkout session (see [Payments](#payments)) bill `Σ designFee` as its own
  "Design service" line. The add-on is storefront-only.

### Price catalogue

The SinaLite price matrix is far too large to mirror fully in Payload —
`GET /variants/{id}/{offset}` returns 1,000 rows per page and several launch
products have ~21,000 variants each (~250k combinations across the catalogue).
The `product-prices` collection is therefore a **sparse write-through cache**,
not a full mirror: one row per (product × option combination) that has actually
been quoted, keyed by the SinaLite option key (`4-5-30-79-93-540` etc.) and
unique on `(product, key)` (enforced by a migration index). Each row stores
`optionIds` (the key split into ids), `basePrice` (wholesale CAD, 2dp),
`fetchedAt`, an optional `markupOverride` (per-combination markup), an optional
`priceOverride` (a final retail unit price in CAD), `productName` (a product
name snapshot for admin search), and human-readable labels resolved from the
product's `optionGroups`: `optionLabels` (JSON array of
`{ group, label, optionId, value }`) and `displayLabel` (a one-line summary
such as `Size: 3.5 x 2, Quantity: 250`). Existing rows get their labels and
product name backfilled by the `20270111` migration, and any row saved/synced
without labels has them regenerated from the product. `basePrice`, `fetchedAt`,
`optionIds`, `optionLabels`, `displayLabel` and `productName` are read-only in
admin; `markupOverride` and `priceOverride` are independent editable overrides
(a final retail `priceOverride` still wins over markup). `manuallyEdited` is
derived from `priceOverride != null` by a `beforeChange` hook. Access is
admin/operator only for every operation.

**Write-through quote service** (`src/lib/prices/quote.ts`, server-only):

- `resolveCombinationRetailPrice({ product, optionIds, markup, now?,
  priceRefreshDays?, useSharedCache?, deps? })` is the single pricing algorithm
  shared by the storefront price endpoint, the checkout re-quote, the
  manual-order server recompute and the guarded admin quote endpoint.
- A stored row with an operator `priceOverride` wins as-is (`source:
  "override"`) and is never recomputed or overwritten. Otherwise the row is
  served from the cache (`source: "cache"`): `round(basePrice × markup)` where
  the row's `markupOverride` wins over the product markup
  (`resolveMarkup(product.markup, defaultMarkup)`).
- A row without a manual `priceOverride` older than `priceRefreshDays`
  self-heals on use: it is re-quoted once through `POST /price/{id}/6`
  (single-flight in-process) and only `basePrice`/`fetchedAt` (plus
  labels/product name when resolved) are updated — never
  `priceOverride`/`markupOverride`/`manuallyEdited`. Rows with a manual
  `priceOverride` never self-heal. On failure/null the stored price is used
  as-is.
- No stored row → one live `POST /price/{id}/6` quote (`source: "sina"`), and a
  new sparse row is inserted (`basePrice`, `optionIds`, `key`, `fetchedAt`,
  `optionLabels`, `displayLabel`, `productName`). A `(product, key)` unique
  race is resolved by re-reading + updating the existing row (never an operator
  override). An unpriceable combination returns `{ price: null, source: null }`
  and callers keep "Price on request".
- **Request-scoped row reads:** a batch quote (the configurator sends every
  quantity tier in one request) shares one `createRequestPriceRowLoader()`
  across all tiers — so a product's rows are read once per request instead of
  once per quantity tier (up to 38 reads → 1).
- **Shared Upstash read cache** (`src/lib/prices/cache.ts`): the public read
  path checks a versioned per-product JSON map in Upstash
  (`prices:version:{productId}` + `prices:{productId}:v{version}`, TTL 1 hour)
  before querying Payload, and populates it on a miss. `ProductPrices`
  `afterChange`/`afterDelete` hooks queue the product's version-key bump (INCR)
  and the database adapter publishes it only after the write transaction
  commits, so a store under an older version is simply unreachable and a reader
  can never cache pre-commit rows under the new version. The
  cache is configured with `KV_REST_API_URL` / `KV_REST_API_TOKEN`; when either
  is unset (or on any network/HTTP error) it degrades to a cache miss and the
  DB is read normally. Cache work shares one short per-request time budget
  (`PRICE_CACHE_TIMEOUT_MS`, 1.5s), after which remaining cache commands are
  skipped so a slow cache cannot stall a quote. The database stays
  authoritative: checkout re-quotes pass `useSharedCache: false`, and admin
  paths pass an explicit Payload client — both read `product-prices` directly.
- **Human-readable labels:** on insert, stale self-heal, manual sync and
  admin save, option ids are resolved through the product's `optionGroups` into
  `optionLabels` JSON and the `displayLabel` string (falling back to the raw
  option key when a product has no matching groups). The migration backfills
  existing rows; rows without labels keep working.
- The manual-order admin form (`src/components/admin/order-items.tsx`) shows
  cached prices from the preloaded snapshot; when the chosen combination has no
  cached row it calls `POST /api/orders/quote-item` (operator-only,
  `isAdminOrOperator`) which runs the same service, writes the row and returns
  the retail price — the storefront price route is never used from the admin.
- **Product Prices collection:** the standalone admin list is **hidden from the
  admin nav** (`admin.hidden: true`) now that operators edit prices inside each
  product; the collection itself remains — fields, hooks, cache invalidation,
  access rules, the unique `(product, key)` index, the collection's existing
  REST endpoints and search configuration are unchanged (the Prices view adds
  the operator-only `price-setup` / `product-rows` endpoints below), and the
  data is still edited/read through the collection. Its row fields still render
  as before (`displayLabel`,
  plain-text `optionIds`/`optionLabels`, independent `markupOverride` /
  `priceOverride` inputs with equivalent-value previews, `manuallyEdited`
  derived from `priceOverride != null`, and a per-row **Sync from SinaLite**
  action through `POST /api/product-prices/sync-current`, operator-only).
- **Per-product Prices view** (`src/components/admin/ProductPricesView.tsx`,
  admin **Prices** tab at `/admin/collections/products/:id/prices`): the
  operator's price sheet for one product. Stored combinations are grouped into
  collapsible option groups — one group per stored non-quantity option
  combination, with the full option description as the header (every option in
  the group, e.g. `Size · Sides · Coating · Turnaround`). Inside a group, one
  row per quantity tier from the product's quantity price breaks; tiers that
  have never been quoted are shown with `—` and a **Sync & populate** action.
  If a stored option group no longer matches the product's current non-quantity
  options (a value was removed, two values map to one group, or a new required
  group was added), its stored rows still render but **Sync & populate** is
  disabled and the row explains which options must be chosen to quote it.
  Columns: Quantity · Sina price · Markup · Our price · New markup · New price ·
  Actions. `Markup` shows the applied rule (`2.5× (default)` when nothing is
  stored on the row, `1.9× (row)` for `markupOverride`, `Manual price` for
  `priceOverride`) with the recalculated effective markup (`our price ÷ Sina
  base`) as a subline. **New markup** and **New price** are linked: typing in
  either recalculates the other and previews Our price/effective markup as
  unsaved; **Apply** saves the row's exclusive mode (per-row markup sets
  `markupOverride`, manual price sets `priceOverride` and clears the other
  override) through operator-only `POST /api/product-prices/price-setup`.
  **Reset** clears both overrides back to the product's general markup (its
  `markup` field, else the `pricing` global's `defaultMarkup`). **Sync from
  SinaLite** re-quotes a stored row through `POST
  /api/product-prices/sync-current`, updates its wholesale base price and
  labels, and recalculates Our price (or, for a manual-price row, preserves the
  manual price, shows a `was $…` base-change marker, and recalculates effective
  markup from the new base so the operator sees it). **Sync & populate** on a
  quotable never-quoted tier quotes it through the operator quote endpoint
  `POST /api/orders/quote-item` (which also works for inactive products), saves
  the row, and reloads the product's rows via `POST
  /api/product-prices/product-rows`. Storefront/checkout resolution order is
  unchanged (`priceOverride` wins, then row `markupOverride`, then product
  `markup`, then global `defaultMarkup`) and sync/self-heal still never
  overwrite overrides. The view reuses the existing `markupOverride` /
  `priceOverride` fields — no new migration.

**No scheduled price sync (stale rows self-heal on use):** the nightly
`/api/prices/refresh` cron was removed from `vercel.json`. The endpoint stays in
the repo, CRON_SECRET-protected and dormant; it still runs the same two
budget-bounded phases if invoked manually (stale stored rows via
`pricing.priceRefreshCursor`; from-price min scan via `pricing.priceFromCursor`
— see `src/lib/prices/refresh.ts`). With the cron gone:

- Stale rows keep **self-healing on use** through the existing quote path
  (`isStaleRow` in `quote.ts`): a row without a manual `priceOverride` older
  than the cadence (`pricing.priceRefreshDays`, default 1 day) is re-priced
  only when someone requests it (a row with a `markupOverride` still refreshes
  its wholesale `basePrice`, preserving both overrides). Rows with a manual
  `priceOverride` never expire or self-heal.
- `products.basePrice` ("from $X") is no longer refreshed nightly; it stays at
  its seeded or operator-edited value (editable in admin), and the catalogue
  "From $X" price is `basePrice × markup` (`productFromPrice`).
- In the `pricing` global, `priceRefreshDays` remains stored but is disabled in
  admin, and `lastPriceRefreshAt`, `lastPriceRefreshSummary`,
  `priceRefreshCursor` and `priceFromCursor` remain stored but are hidden from
  admin (read-only, no data loss).

**Migrations:** the price catalogue migrations are additive and idempotent —
`src/migrations/20261229_000000_product_prices.ts` (`product_prices` table +
unique `(product_id, key)` index + `pricing` columns),
`src/migrations/20261231_000000_price_from_cursor.ts` (`pricing
price_from_cursor`), `src/migrations/20270110_000000_product_price_labels.ts`
(`product_prices.option_labels`, `product_prices.display_label`) and
`src/migrations/20270111_000000_product_price_markup_and_search.ts`
(`product_prices.markup_override`, `product_prices.product_name`, plus the
idempotent label/product-name backfill for existing rows).

**Storefront reads:** `POST /api/storefront/price`, the server-rendered home
QuickQuote default (`src/lib/quick-quote-server.ts`), the checkout line
re-quote (`src/lib/order-pricing.ts`) and the manual-order recompute all price
through the shared write-through quote service. The "From $X" catalogue price
is **not** computed from stored rows (the cache is sparse) — it is always
`basePrice × markup` (`productFromPrice`), and `products.basePrice` stays at
its seeded/operator-edited value now that the nightly min scan is retired.

### Payments

**Card — Stripe (automatic).** Card payments go through **Stripe Checkout** — Stripe's hosted payment page
(SAQ A PCI scope), so the customer's card number is typed only on Stripe's
domain and never touches this server. There is no Stripe catalogue: the server
creates one `mode: "payment"` Checkout Session per order with per-line
`price_data` built entirely from the server-computed order totals (`product` +
options as the line name, the quantity + options as the description, and the
server's line total as a quantity-1 line). A non-zero summed design fee
(`items[].designFee`, kept separate from the print `lineTotal`) adds a
"Design service" line, a non-zero shipping total adds a "Delivery" line and a
non-zero tax total adds an "HST (13%)" line; a non-zero order-level discount
is applied as a one-time `amount_off` coupon, so the net of the Checkout line
items always equals `order.totals.total`. Stripe
**Automatic Tax is disabled** (`automatic_tax: { enabled: false }`) because the
server already adds the HST line item — leaving it on would add a second 13%.
The session carries `metadata.orderId` / `metadata.orderNumber` /
`metadata.brand: "gemprint"` / `metadata.checkoutFingerprint`. A still-open
session recorded in `paymentReference` is reused when its fingerprint, order id,
amount and currency all match the current order, so a double click cannot create
two sessions; otherwise a fresh session is minted with an idempotency key
scoped to the order content, revision and prior attempt
(`order-<orderId>-<sha256>`), the stale previous session is expired best-effort,
and the discount coupon is created with `order-<orderId>-discount-<cents>`. The
customer is redirected to
`session.url`, then back to `/checkout/confirmation?order=<orderNumber>` on
success (or `/checkout/confirmation?order=<orderNumber>&cancelled=1` on
cancel, which offers a "Pay now" retry). On return the confirmation page
reconciles the Checkout Session server-side (`reconcileStripeCheckoutSession`)
and shows the order **paid** immediately when the session is `paid` for this
exact order id, brand and amount; otherwise it stays **pending** and polls
briefly while the webhook remains the eventual backstop.

The Checkout Session also carries `custom_text.submit.message` (a short note
before paying) and `custom_text.after_submit.message` (shown after the customer
submits payment, telling them their payment is being confirmed and that they
are being redirected back to Gemprint, and what to do if they are not).
**Hosted Checkout limitation:** Stripe's hosted Checkout accepts only plain
text in `custom_text` (max 1200 characters, no markup and no arbitrary
clickable link or button) — Stripe renders its own return-to-merchant control.
A custom clickable post-payment link/button would require switching to embedded
Checkout in a future task.

**Stripe webhook.** `POST /api/payments/webhook/stripe` reads the raw request
body and verifies the `Stripe-Signature` header with
`stripe.webhooks.constructEvent` against `STRIPE_WEBHOOK_SECRET`. A missing or
invalid signature (or a missing secret) answers 400 and is never accepted; a
valid `checkout.session.completed` / `checkout.session.async_payment_succeeded`
with `payment_status: paid` **and** our `metadata.orderId` **and**
`metadata.brand: "gemprint"` reduces to the shared `NormalizedPaymentEvent` and
routes through `markOrderPaid`, which re-reconciles the reported gross
(`amount_total / 100`) and currency against the order and fails closed on
mismatch. Sessions without the brand marker (e.g. another site on the shared
Stripe account) are ignored, and the order id never falls back to
`client_reference_id`. Replays are deduped by `(provider, eventId)` in the
`payment-events` collection, claimed BEFORE the paid outcome is applied: an
already-`applied` redelivery is a 200 no-op that never double-marks an order
paid, while a `claimed`-but-unapplied row (a previous apply failed) re-attempts
the apply instead of being dropped.

**Failed and expired attempts are audited, never terminal.** The same webhook
also reduces `payment_intent.payment_failed`,
`checkout.session.async_payment_failed`, and `checkout.session.expired` to a
non-paid (`failed`) event when they carry our trusted order identity
(`metadata.orderId` + `metadata.brand: "gemprint"` — the same validation the
paid path uses; a `payment_intent` carries that identity only because `start()`
sets it in `payment_intent_data.metadata`, since Checkout does not copy Session
metadata onto the PaymentIntent). The router records the event in
`payment-events` (`type` = raw event type, `orderId` when known) **without**
calling `markOrderPaid` and **without** changing the order's `paymentStatus`,
so the order stays `pending` and the customer can retry from the order page
(a `failed` order would block that pending write). When the latest attempt
was declined, the confirmation page shows the failure state and the
**Pay now** retry button instead of "Confirming…". Operators see these attempts
on the order's **Payment attempts** sidebar panel; the raw rows are also
visible in the `payment-events` admin list under their raw `type` (filterable
by that column). A failure event with missing or untrusted metadata (another
site on the shared account) is `ignored` (200, recorded with no `orderId`).
Every other event type is likewise `ignored` (200).

**Stripe Dashboard subscription.** In the Stripe Dashboard (Developers >
Webhooks) create/update the endpoint pointing at
`https://gemprint.ca/api/payments/webhook/stripe` and subscribe it to
**`checkout.session.completed`**, **`checkout.session.async_payment_succeeded`**,
**`payment_intent.payment_failed`**, **`checkout.session.async_payment_failed`**,
and **`checkout.session.expired`**. Subscribe the same five events on the
staging test-mode endpoint (`https://staging.gemprint.ca/api/payments/webhook/stripe`,
with the Vercel protection-bypass query parameter — see below). The failure
subscriptions are what make declined/expired card attempts visible to
operators.

**PayPal Checkout (automatic).** PayPal payments go through **PayPal Checkout**
(Orders v2, `intent: CAPTURE`), using PayPal's hosted approval page — no card
or bank credentials touch this server. There is no PayPal SDK dependency: the
server calls PayPal's REST API with native `fetch`, `POST /v1/oauth2/token`
(`grant_type=client_credentials`, HTTP Basic with `PAYPAL_CLIENT_ID` /
`PAYPAL_CLIENT_SECRET`) and then `POST /v2/checkout/orders` with an idempotency
key scoped to the order content, revision and prior attempt
(`order-<orderId>-<sha256>`). The order amount is built **only** from the
server-computed `order.totals.total` (formatted 2dp, CAD), with
`purchase_units[0].custom_id = String(order.id)` and `invoice_id =
order.orderNumber`. When `paymentReference` already holds a PayPal Order for
this order, that Order is reused only if PayPal still reports it `CREATED` and
its `custom_id`/`invoice_id`, currency and amount match the current order; an
edited order mints a fresh Order instead of replaying a stale approve link.
The PayPal Order id is stored in `paymentReference` with
`paymentProvider: "paypal"` and `paymentStatus: "pending"` — but only while the
order is still `unpaid`/`pending` (the conditional pending write in
`src/lib/payments/providers/pending-write.ts`); an order that is already paid,
refunded or failed is left untouched and the start fails cleanly. The customer is
redirected to the approve link and returns to
`/checkout/confirmation?order=<orderNumber>` (cancel: `&cancelled=1`, which
offers a retry).

On that return trip the confirmation page runs a server-side **capture +
reconciliation** (`reconcilePaypalOrder`): it GETs the PayPal Order, and when it
is APPROVED it POSTs the capture with idempotency key `capture-<orderId>` (an
already-captured order — HTTP 422 / `ORDER_ALREADY_CAPTURED` — is re-read with
GET instead). Only when the order is `COMPLETED`, the capture is `COMPLETED` in
CAD, the gross matches `order.totals.total` (via `roundMoney`), and the purchase
unit's `custom_id` (or `invoice_id`) matches this order does it call the shared
`markOrderPaid` convergence point. Client-supplied amounts are never trusted;
any mismatch or error leaves the order pending and the webhook remains the
backstop. A permanent 4xx capture decline on this return trip records a
terminal `failed` payment-event (deterministic synthetic event id, order id,
PayPal order reference, attempted amount/currency) so it is auditable on the
**Payment attempts** panel without marking the order paid. The confirmation
page reads the order's latest PayPal attempt from `payment-events`
(`latestPaypalAttemptDeclined`): when the order is still `pending` and the
latest attempt was declined (a failed/denied capture), the page shows the
failure state and offers a **Pay now** retry (the order stays retryable); a
paid/refunded/failed order never offers a retry. The whole capture/reconcile
sequence shares one 8s overall deadline, so the confirmation page render stays
bounded even when PayPal is slow.

**Abandoned return is still captured.** The same capture helper
(`captureAndVerifyPaypalOrder`) is also triggered server-side by the verified
`CHECKOUT.ORDER.APPROVED` webhook, so a buyer who approves on PayPal and closes
the tab before landing back on `/checkout/confirmation` is still captured —
capture no longer depends on the browser. Both triggers use the same
idempotency key (`capture-<orderId>`) and the already-captured race is handled
by re-reading the order (GET), so the return trip and webhook can run
concurrently without double-capturing.

**PayPal webhook.** `POST /api/payments/webhook/paypal` requires
`PAYPAL_WEBHOOK_ID` plus the five `paypal-transmission-*`/`paypal-cert-url`/
`paypal-auth-algo` headers and verifies every delivery server-side through
`POST /v1/notifications/verify-webhook-signature`. Missing config/headers, a
non-`SUCCESS` verification status, or a failing verify call answers 400 (fail
closed). Subscribe the webhook to **`PAYMENT.CAPTURE.COMPLETED`,
`CHECKOUT.ORDER.APPROVED`, `PAYMENT.CAPTURE.PENDING` and
`PAYMENT.CAPTURE.DENIED`** (in the PayPal Developer Dashboard, edit the webhook
and add each of these events under **Event subscriptions** — the dashboards
must be subscribed to all four):

- `PAYMENT.CAPTURE.COMPLETED` carrying our `resource.custom_id` as a valid
  Gemprint order id reduces to a `paid` event (capture id as reference, amount
  parsed from `resource.amount.value`, currency lowercased) and routes through
  `markOrderPaid`, which reconciles amount and currency and returns 500 on
  mismatch so PayPal retries.
- `PAYMENT.CAPTURE.PENDING` and `PAYMENT.CAPTURE.DENIED` carrying our
  `resource.custom_id` reduce to **non-paid** events (denied → `failed`,
  pending → `ignored`, both with the capture id as reference and the
  amount/currency when present). The router records them in `payment-events`
  (type = the raw PayPal event type, `orderId` when known, plus the capture
  reference, gross, currency and normalized outcome, with terminal status
  `recorded`) **without** calling `markOrderPaid` and **without** changing the
  order's `paymentStatus`, so a failed or still-pending attempt is auditable
  while the order stays pending and the customer can still retry payment. Each
  attempt (reference, amount, currency and event id) is listed on the order's
  **Payment attempts** sidebar panel; the raw rows are also visible in the
  **Payment Events** admin list. A capture without our order id still reduces
  to `ignored`.
- `CHECKOUT.ORDER.APPROVED` identifies the Gemprint order from
  `purchase_units[0].custom_id` (falling back to `invoice_id` / order number
  lookup), loads the server order, and runs the same idempotent capture +
  verification (`capture-<orderId>`) as the return trip before calling
  `markOrderPaid` with the verified capture id/gross/CAD. A pre-capture
  amount/currency/identity or non-approved-order mismatch is **ignored**
  (200, never captured, never retried). A permanent 4xx capture decline
  (e.g. `TRANSACTION_REFUSED`/`INSTRUMENT_DECLINED`/
  `PAYER_CANNOT_PAY`/`ORDER_NOT_APPROVED`, or any non-408/429 4xx capture
  error) is recorded as a **failed** non-paid attempt (order id, PayPal order
  reference and amount) shown on the **Payment attempts** panel, leaving the
  order pending (the confirmation page shows the failed state and offers a
  retry when the latest PayPal attempt was declined). A transient capture
  failure (token/network/408/429/5xx)
  throws in the provider hook, so the router answers a **retryable 500** and
  records nothing (PayPal redelivers). An already-captured order (422 /
  `ORDER_ALREADY_CAPTURED`) is re-read and reconciled instead of failing.
- Approved orders with no Gemprint identity and foreign/unknown orders are
  `ignored` (200, never retried); capture events without our order id and
  every other event type are likewise `ignored` (200).

Replays are deduped by `(provider, eventId)` in `payment-events` with the same
claim-before-apply pattern as the Stripe webhook above: an already-`applied`
redelivery never re-applies or double-sends a receipt, and a `claimed`-but-
unapplied one retries. The rail is hidden until `PAYPAL_CLIENT_ID`,
`PAYPAL_CLIENT_SECRET` and
`PAYPAL_WEBHOOK_ID` are all set, so a captured payment always has the
verified-webhook backstop.

**Interac e-Transfer (manual).** The customer sends an Interac e-Transfer from
their own bank to the receiving email, puts the order number (`GEM-####`)
in the transfer's message/memo field, and the confirmation page shows the
instructions. There is no gateway session and no webhook: the order stays
**pending** until an operator clicks **Confirm payment received** on the order
in Payload admin, which routes through the same `markOrderPaid` convergence
point as the webhook and marks it paid. Interac is on by default (it needs no
credentials — only the receiving email); set `INTERAC_ETRANSFER_ENABLED` to a
non-truthy value (e.g. `false`/`0`/`off`) to hide it.

Payment providers plug into the registry in `src/lib/payments/`
(`types.ts`, `registry.ts`, `providers/stripe.ts`, `providers/paypal.ts`,
`providers/interac.ts`). The checkout page reads `getPaymentMethodOptions()`
and renders one radio card per enabled provider, so a new rail just shows up
when it is registered and its env is set. With no provider enabled the checkout
keeps its old quote-only behaviour and never breaks.

| Variable | Purpose |
| --- | --- |
| `STRIPE_SECRET_KEY` | Stripe secret key (server-only). When unset, the "Card — Stripe" option does not appear. |
| `STRIPE_PAYMENTS_ENABLED` | Stripe-only dark-kill switch. With `STRIPE_SECRET_KEY` set the rail is enabled by default (`true`/`1` or blank); any other non-empty value (e.g. `false`/`0`/`off`) hides the option without removing the key. |
| `PAYMENTS_ENABLED` | Global dark-kill switch for every payment rail, checked **first**: only `true`/`1` or blank keeps payments on; any other non-empty value (e.g. `false`/`0`/`off`) hides all payment options (Stripe, PayPal and Interac) even when a per-rail flag is `true` and the credentials are set. |
| `STRIPE_STATEMENT_SUFFIX` | Card-statement descriptor suffix (default `GEMPRINT`). Stripe prepends the account-level prefix, so the statement reads `<account prefix>* GEMPRINT`. Must be 1–22 Latin letters/digits with at least one letter; an invalid value falls back to `GEMPRINT`. The **prefix itself is set in the Stripe Dashboard** (the Stripe account belongs to Gabeyre Global Inc) and is not configured in code — never pass a full static descriptor per charge. |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook signing secret (`whsec_...`). Required for `/api/payments/webhook/stripe` to verify deliveries; missing secret or an invalid signature answers 400 and is never accepted. Create it in the Stripe Dashboard (Developers > Webhooks) and point the endpoint at `https://gemprint.ca/api/payments/webhook/stripe` for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `payment_intent.payment_failed`, `checkout.session.async_payment_failed`, and `checkout.session.expired`. |
| `INTERAC_ETRANSFER_ENABLED` | Interac-only dark-kill switch (default on — no credentials needed). `true`/`1` or blank keeps it on; any other non-empty value (e.g. `false`/`0`/`off`) hides the option; also disabled when `PAYMENTS_ENABLED` is not `true`/`1`/blank. |
| `INTERAC_ETRANSFER_EMAIL` | Interac e-Transfer receiving address (default `maimuna.gabeyre@gemprint.ca`; auto-deposit is ON). |
| `PAYPAL_CLIENT_ID` / `PAYPAL_CLIENT_SECRET` | PayPal REST app credentials (server-only, from the PayPal Developer Dashboard > Apps & Credentials). When either is unset the "PayPal" option does not appear at checkout and the PayPal webhook route answers 404. |
| `PAYPAL_PAYMENTS_ENABLED` | PayPal-only dark-kill switch. With both credentials and the webhook id set the rail is enabled by default (`true`/`1` or blank); any other non-empty value (e.g. `false`/`0`/`off`) hides it without removing the credentials; also disabled when `PAYMENTS_ENABLED` is not `true`/`1`/blank. |
| `PAYPAL_ENVIRONMENT` | PayPal REST environment: `sandbox` (default, `https://api-m.sandbox.paypal.com`) or `live` (`https://api-m.paypal.com`). Staging uses sandbox test credentials. |
| `PAYPAL_WEBHOOK_ID` | PayPal webhook id from the Developer Dashboard webhook pointing at `https://gemprint.ca/api/payments/webhook/paypal` subscribed to `PAYMENT.CAPTURE.COMPLETED`, `CHECKOUT.ORDER.APPROVED`, `PAYMENT.CAPTURE.PENDING` and `PAYMENT.CAPTURE.DENIED`. Required for the "PayPal" option to appear and for `/api/payments/webhook/paypal` to verify deliveries; missing id, credentials, transmission headers or a non-`SUCCESS` verification answers 400 (fail closed). |

### Wave invoicing

Invoicing is issued from **Wave Accounting** through its public GraphQL API. An
operator turns an order into a real Wave invoice from the order edit view, its
payment is mirrored onto Wave when the order is paid, and the invoice PDF is
downloadable from both the customer account page and the admin.

`src/lib/wave/` holds: `client.ts` (plain-`fetch` GraphQL transport, bearer auth,
timeout, normalised errors), `queries.ts` (the typed operations +
`buildInvoiceInputFromOrder` + `computeNextInvoiceNumber`), `service.ts` (the
create/record-payment orchestration), `sentinels.ts` (the claim sentinels that
serialize remote creates/records), and `types.ts` (Wave schema shapes). The
token is used **only** in the `Authorization` header and is never logged or stored.

**Safety switch.** Every Wave operation is a no-op returning `{ skipped: true }`
unless `WAVE_INVOICING_ENABLED` is set **and** a token + business id are present **and**
the deployment is not a non-`develop` preview (those force the flag off — see
[PR / feature preview deployments](#pr--feature-preview-deployments)) — so nothing
breaks while the flag is off, and the storefront/account/admin behaviour is
unchanged. `WAVE_BUSINESS_ID` is only a fallback for the
`waveConfigured()` check; the authoritative ids live in the `wave-settings`
global (Admin → Payments → Wave Invoicing):

| Field | What it is |
| --- | --- |
| `businessId` | The Wave business id (opaque GraphQL ID). Falls back to `WAVE_BUSINESS_ID`. |
| `hstSalesTaxId` | The Wave SalesTax id for **HST 13%** (Ontario; place of supply = delivery province). |
| `productId` | The one generic Wave product **"Print order"** used for every invoice line. |
| `paymentAccountId` | The Wave account (CASH_AND_BANK or a clearing account) to record payments against. |
| `sendEmail` | Off by default (**false**): Wave does not email invoices — Gemprint sends its own branded invoice-ready email instead (see "Order emails") and the customer can also download the PDF from `/account`. Enable only if Wave's `Business.emailSendEnabled` is also turned on; when Wave emails the invoice, our own invoice-ready email is skipped. |
| `dueDays` | Due in N days from the invoice date (default **0** = due on receipt). |

No secrets are stored in the DB — the API token lives only in
`WAVE_ACCESS_TOKEN`. The order fields `waveInvoiceId` / `waveInvoiceNumber` /
`waveInvoiceUrl` / `wavePdfUrl` / `waveInvoicedAt` mirror the created invoice,
and `wavePaymentId` / `wavePaymentRecordedAt` record when its payment was
mirrored onto Wave; while a remote create/record is in flight the read-only
bookkeeping fields `waveInvoiceNumberClaim` / `waveInvoiceClaimedAt` /
`wavePaymentAttemptedAmount` / `wavePaymentClaimedAt` hold the reservation
marker and attempted payment amount (see the claim notes below).
`invoiceStatus` (already on `orders`) is the mirror of Wave's
invoice `status` (`none` / `DRAFT` / `SAVED` / `UNSENT` / `SENT` / `VIEWED` /
`PARTIAL` / `PAID` / `UNPAID` / `OVERDUE` / `OVERPAID`).

**Invoice numbering.** Gemprint continues the existing `GEM-Invoice-####` series
(`GEM-Invoice-0526`, `GEM-Invoice-0525`, …). The next number is computed from the
largest matching Wave invoice number plus one (starting at `GEM-Invoice-0001`
when none matches) and passed explicitly on `invoiceCreate` — Wave's
"largest + 1" auto-numbering cannot parse the `GEM-Invoice-` prefix, so it is
never allowed to auto-number. The order number still travels in `poNumber`.

The number is reserved **before** `invoiceCreate` by an atomic conditional SQL
update that writes the unique `waveInvoiceNumberClaim` column (and the
`__wave_invoice_claim__` sentinel into `waveInvoiceId`), so two nearby orders
cannot land on the same number: a unique violation bumps the candidate to the
next number and retries the reservation (up to 5 attempts), and a
duplicate-number rejection from Wave re-reserves the next number on the
still-claimed order. Invoice listing is paginated in full (100 per page) and an
explicit error — never a silently truncated number list — is returned if the
10,000-page safety cap is hit.

**Creating the invoice (operator, idempotent).** The order edit view's sidebar
"Wave invoice" panel calls the operator-only `POST /api/orders/:id/wave-invoice`
endpoint, which resolves (or creates) the Wave customer by email, creates a
`SAVED` invoice with one line per checkout line plus the design-service, the
negative `Discount` line (when the order has an order-level discount) and the
delivery line (HST 13% on each), and stores the invoice id/number/URLs on the
order. **Wave does not email invoices by default**: `sendEmail` defaults to
`false`, so `invoiceSend` is never called unless an operator explicitly turns
the checkbox on (and the Wave business has `emailSendEnabled`). Gemprint sends
its own branded invoice-ready email (see "Order emails") unless
Wave emailed the invoice; the customer can also download the PDF from
`/account`. A skipped send never blocks storing the link. An order that already has
a real `waveInvoiceId` (not the claim sentinel) returns the existing link and
never creates a second invoice; concurrent callers lose the atomic claim and are
told a creation is already in progress. A lost response leaves the claim in
place with the reserved number in `waveInvoiceNumber`, and a retry first
reconciles against Wave's invoice list: it adopts the invoice when that number
exists and its `poNumber` matches this order's order number, releases the claim
when the number belongs to another order, and otherwise refuses to create a
second invoice and reports the claim as still reconciling. An operator escape
hatch for a stuck claim is the panel's "Release Wave invoice claim" button —
`POST /api/orders/:id/wave-release-claim` with `{ confirm: true }` — which
re-checks Wave and releases the claim only when no matching invoice exists for
the order, and only after a 10-minute grace window
(`WAVE_INVOICE_CLAIM_RELEASE_GRACE_MS`).

**Recording the payment (idempotent).** When an order that already has a Wave
invoice becomes paid — through the Interac operator confirmation, the Stripe
webhook, or the PayPal webhook/capture, all via `markOrderPaid` — or when the
invoice is created on an
already-paid order, the payment is recorded on Wave via
`invoicePaymentCreateManual` (amount = order total, payment date = paid date,
method mapped from the provider: interac → `BANK_TRANSFER`, stripe →
`CREDIT_CARD`, paypal → `PAYPAL`, otherwise `OTHER`). The `markOrderPaid`
unpaid/pending -> paid transition is a single atomic conditional UPDATE
(`claim-order-paid.ts`) whose predicate only matches legal pre-paid states, so
of two concurrent paid deliveries for the same order only the winning one
records the Wave payment — the loser treats the order as already paid and
records nothing. `refunded` and `failed` are terminal non-payable states, so a
stale or replayed paid event on such an order is a no-op (no receipt, no Wave
record). The order's own paid status is never rolled
back by a Wave failure; the operator retries with the panel's "Record payment on
Wave" action.

**Retry note.** Neither `invoiceCreate` nor `invoicePaymentCreateManual` has an
idempotency key, so both paths persist durable intent before the remote call.
For invoices, the `waveInvoiceId` guard plus the claim sentinel/reconcile flow
above means a retry never creates a second invoice: it returns the stored
invoice, adopts the invoice Wave already created under the reserved number, or
fails with an explicit "still reconciling" message. For payments,
`recordWavePaymentForOrder` claims the slot by writing the
`__wave_payment_intent__` sentinel into `wavePaymentId` together with
`wavePaymentAttemptedAmount` and `wavePaymentClaimedAt`; a lost response leaves
that intent in place and the next retry reads the Wave invoice and reconciles
against the attempted amount — when Wave already shows at least that much paid
the order is marked recorded (`wavePaymentRecordedAt`) instead of recording the
payment twice, and only a definitive Wave failure clears the intent. While a
not-yet-visible payment is inside the 2-minute grace window
(`WAVE_PAYMENT_INTENT_GRACE_MS`) concurrent callers are told a record is already
in progress; after it the intent is treated as stale, cleared, and the record
proceeds.

**Invoice PDF.** The owning customer can download `wavePdfUrl` from `/account`
(rendered only for that customer's own orders via a field-access ownership
check), and the admin order view shows the invoice number/status and the same
PDF link. `waveInvoiceUrl`/`wavePdfUrl` are bearer links — never logged or
wrapped in analytics.

**Status sync (manual refresh + automatic sweep).** `orders.invoiceStatus` is a
mirror of Wave's real invoice status; the admin order view reads it directly
and `/account` reads the mirrored `wavePdfUrl`, so both must keep up with Wave
(`SENT` → `VIEWED` → `PARTIAL` → `PAID` / `OVERDUE`, …). Wave's statuses map
1:1 onto the order select values (an unknown status leaves the stored value
untouched). Two triggers keep it in step:

- **Operator refresh** — the "Refresh status" button in the admin order's Wave
  panel (shown once the order has a real Wave invoice) calls the operator-only
  `POST /api/orders/:id/wave-status` (`syncWaveInvoiceStatusForOrder`). It
  fetches the Wave invoice and mirrors back its status and links —
  `invoiceStatus`, plus `waveInvoiceUrl`/`wavePdfUrl` when Wave returns new
  links and a missing `waveInvoiceNumber` — writing each mirrored field only
  when it changed, while every successful read advances the
  `waveStatusSyncedAt` sweep cursor. A Wave error comes back as a message,
  never a crash. With `WAVE_INVOICING_ENABLED` off / Wave unconfigured it is an
  inert no-op that makes no Wave call and explains why.
- **Automatic sweep** — Vercel cron `GET /api/wave/status-sweep` runs once
  daily at 13:00 UTC (`0 13 * * *` in `vercel.json`; ~9am Eastern — a single
  daily run, because Vercel Hobby plans cap crons at one run per day). Same
  guard as the uploads sweep: `Authorization: Bearer
  <CRON_SECRET>` (timing-safe compare, otherwise 401) and a 404 when Wave is
  off/unconfigured. It polls a **bounded batch of at most 20 orders**
  (`MAX_WAVE_STATUS_SWEEP_ORDERS`) that have a real (non-claim) `waveInvoiceId`
  and a **non-terminal** `invoiceStatus` — terminal `PAID` / `OVERPAID` orders are
  never re-polled — least-recently-updated first so every open order rotates
  through the batch. The batch cap keeps us well inside Wave's undocumented
  public-API rate limits. Each order is synced independently (a per-order
  failure is counted, never aborting the batch) and the route returns
  `{ checked, updated, errors }`.

| Variable | Purpose |
| --- | --- |
| `WAVE_ACCESS_TOKEN` | Wave **Full Access** token (server-only). Absent ⇒ every operation is a `{ skipped: true }` no-op. |
| `WAVE_INVOICING_ENABLED` | Feature switch, **default off**. Set `true`/`1` to allow Wave calls. Always off on a non-`develop` preview deployment ([PR / feature preview deployments](#pr--feature-preview-deployments)). |
| `WAVE_BUSINESS_ID` | Fallback business id for `waveConfigured()`; the `wave-settings` global is authoritative. |
| `WAVE_API_URL` | Override the endpoint (default `https://gql.waveapps.com/graphql/public`). |

**What the captain configures in Wave** (once, before the first invoice):
complete the business profile (legal/trading name, address, HST registration
number, invoice template), create the **HST 13%** sales tax with the tax number and
"show tax ID on invoices", create the one generic **"Print order"** product, and
create a **Full Access** token in the Wave Developer Portal (Manage applications →
Create token).

### Client JS payload

The round-2 audit measured 349–387 KB gz (median ~377 KB) across 18–22 requests;
this round lands around ~336 KB gz by removing the 31 KB gz zod chunk from the
every-route initial bundle (schemas split into dedicated modules, direct
`CartProvider` import, zod-free client contact rules with server zod validation)
and blocking PostHog's ~10 KB gz `dead-clicks-autocapture.js` (see the lazy
PostHog client below). Remaining large chunks are vaul/radix header UI (~24 KB
gz) and late UI chunks (~26 KB gz); lazy-loading the header UI is deferred as a
follow-up. Zod still validates on the routes that use it client-side
(`/checkout`, account auth/reset forms).

### Storefront conversion funnel analytics

The storefront captures conversion-funnel events with PostHog (capture wrapper
in `src/lib/capture.ts`, event names and pure property builders in
`src/lib/analytics.ts`). Capture is a no-op when `NEXT_PUBLIC_POSTHOG_KEY` is
unset and never throws, and only non-PII properties are sent: product
ids/slugs/names, categories, quantities, option counts and CAD amounts — never
names, emails, phones, addresses or artwork file names.

| Event | Where | Properties |
| --- | --- | --- |
| `price_quoted` | Instant-price widget, once per settled quote (the quote fetch is debounced and a quote-signature guard prevents double counts; the server-rendered default quote emits once after hydration, and option/quantity changes emit when their fetch settles) | `product_id`, `product_slug`, `product_name`, `category`, `quantity`, `option_count`, `price`, `currency` |
| `start_order_clicked` | Instant-price widget "Start this order" link | `source` (`instant_price_widget`), `product_id`, `product_slug`, `product_name`, `category`, `quantity`, `price` |
| `add_to_cart` | Product configurator "Add to cart" | `product_id`, `product_slug`, `product_name`, `category`, `quantity`, `line_price`, `currency`, `option_count` |
| `artwork_uploaded` | Cart artwork upload (success or failure) | `ok`, `category` |
| `cart_viewed` | `/cart`, once per view after the cart hydrates | `line_count`, `subtotal`, `currency` |
| `checkout_started` | `/cart` "Secure checkout" link | `source` (`cart`), `line_count`, `subtotal`, `currency` |
| `order_placed` | `/checkout` order accepted | `order_number`, `item_count`, `subtotal`, `hst`, `shipping`, `total`, `currency` |
| `checkout_failed` | `/checkout` order rejected or request failed | `reason`, `item_count` |
| `contact_submit` | Contact form accepted | `referral_source`, `inquiry_type` |
| `search_select` | Header pill, mobile header row, mobile drawer and `/search` search fields: a suggestion row or the "See all results" row is chosen | `query_length`, `result_type` (`product` / `category` / `see_all`), `result_slug` — never the free-text query |

**UTM / attribution.** On every page load `src/lib/attribution.ts` reads the
URL's `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` and
`gclid` and persists them in `localStorage`:

- `gemprint:attribution:first` — first-touch record, written once, never
  overwritten, and kept for a 90-day attribution window.
- `gemprint:attribution:session` — the current session's most recent tagged
  touch, updated whenever a newer tagged URL is opened and kept for 30
  minutes before falling back to the first-touch record.

**Lazy, once-only PostHog client.** `posthog-js` (~79 KB gz) is not in the
initial JS bundle: `src/lib/posthog-client.ts` dynamic-imports it on the first
`getPostHog()` call (the provider waits for the page to go idle; the footer,
posthog button and `captureEvent` queue their capture until the client is
ready), calls `posthog.init` exactly once (no duplicate-init warning), and
disables features this storefront does not use (`disable_surveys`,
`capture_dead_clicks`, `capture_heatmaps` — PostHog's heatmaps extension
also loads the dead-clicks remote script even when `capture_dead_clicks` is
false) which would otherwise pull extra remote scripts.

Absent/empty params are omitted. Every funnel event above and each `$pageview`
carry the stored values as top-level properties (`utm_source`, `utm_medium`,
`utm_campaign`, `utm_content`, `utm_term`, `gclid`) via `withAttribution`, so
posts and campaigns are measurable end to end. Attribution is attached only
per-event: `save_campaign_params` is disabled in `posthog.init`, so no
`posthog.register` super properties are stored. Storage access is wrapped:
without `localStorage` (private mode) attribution simply stays empty.

The contact form's optional **"How did you hear about us?"** select (Google
search, Google Maps, referral / word of mouth, social media, returning
customer, other) is included in the notification email
(`How did they hear about us:`) and sent as `referral_source` on
`contact_submit`.

### Common commands

```bash
npm run generate:types      # regenerate src/payload-types.ts
npm run migrate:create      # generate a new migration from schema changes
npm run migrate             # apply pending migrations
npm run migrate:status      # show applied/pending migrations
npm run db:setup            # apply migrations + bootstrap seed when catalogue empty (no-op without DATABASE_URI)
npm run create-first-user   # bootstrap the first admin operator
```

`create-first-user` reads `PAYLOAD_ADMIN_EMAIL` / `PAYLOAD_ADMIN_PASSWORD` (and
optional `PAYLOAD_ADMIN_NAME`) or prompts interactively, and refuses to run when a
user already exists.

### Quality gates

CI (`.github/workflows/ci.yml`) runs on every pull request and on pushes to
`main` with the Node version from `.nvmrc` and **no secrets or database** — every
check is static or unit-level:

```bash
npm run typecheck      # tsc --noEmit (green on a clean clone)
npm run lint:check     # biome lint, non-mutating
npm run format:check   # biome format check, non-mutating
npx vitest run         # unit tests (no DB/env required)
```

`npm run test:coverage` additionally enforces the coverage floors declared in
`vitest.config.ts`. The pre-push hook runs `lint:check`, `format:check` and
`test:coverage`, so nothing is rewritten behind your back — use
`npm run lint:fix-all` / `npm run format:fix-all` explicitly when you want Biome
to edit files.

### Dependency security & maintenance cadence

Dependency automation is **security-only**. Dependabot alerts are enabled in the
repository settings (Settings → Code security), so GitHub surfaces published
vulnerability advisories in the Security tab and alert list. Automated
security-update PRs are intentionally **off**, and there is deliberately no
`.github/dependabot.yml` version-update schedule either: routine version bumps
stay off so GitHub never opens noisy surprise PRs, and upgrades are planned
instead.

Nothing is left unhandled by that choice: security advisories are still triaged
immediately from the Dependabot alert list or `npm audit` output and shipped in a
dedicated security PR, while routine safe updates land in the monthly
first-Tuesday maintenance batch and majors stay on the quarterly one-major-per-PR
cadence described below.

- **Security advisories - immediate.** When a Dependabot alert (or `npm audit`)
  reports a vulnerable dependency, ship the patch in its own PR as soon as it is
  triaged, ahead of any scheduled batch. Never hold a security fix for the
  monthly window.
- **Monthly maintenance batch - first Tuesday.** On the first Tuesday of each
  month, land the accumulated safe patch/minor updates in a single maintenance
  PR containing dependency manifest/lockfile changes only (no application code),
  kept separate from feature work.
- **Quarterly major upgrades - one major per PR.** Major-version bumps are done
  once a quarter, always one major at a time, so a regression is unambiguous and
  cheap to revert.
- **CI must stay green.** Every dependency PR passes the same gates as code
  (`.github/workflows/ci.yml`: typecheck, lint, format check, unit tests), and
  the local quality gates above (`lint:check`, `format:check`, `typecheck`,
  `npx vitest run`, `npm run build`) are run before opening the PR. Never merge a
  dependency PR with a red check.
- **Rollback.** If a bump breaks production, revert the dependency PR (`git revert
  <merge commit>`) or roll back to the previous Vercel deployment, then pin the
  offending package in `package.json` in a follow-up PR with a note about the
  upstream regression.

### Migrations

Migrations live in `src/migrations/` and are applied with `npm run migrate` (locally)
or automatically during the build. Generate a new one with `npm run migrate:create`
after editing a collection, then apply it:

```bash
npm run migrate:create    # writes src/migrations/<timestamp>_<name>.ts
npm run migrate           # applies it against DATABASE_URI
```

**Automatic setup during build/deploy.** `npm run build` starts by running
`scripts/db-setup.mjs` (also available as `npm run db:setup`), which is gated on
`DATABASE_URI`:

- `DATABASE_URI` **absent** (local/CI builds without a database): it logs a skip line
  and exits 0, so `next build` runs untouched.
- `DATABASE_URI` **set** (Vercel production and both Preview scopes — `develop` on
  the Neon `staging` branch, all other feature previews on the shared Neon `preview`
  branch — the gate is purely by environment variable): it runs
  `payload migrate` (applies any pending migrations) and then `payload bootstrap-seed`,
  which runs only when the catalogue is empty, then creates the products/categories
  from `src/data/sinalite-catalog.json`. Existing rows are never overwritten, so
  operator edits in admin survive every deploy. Payload records
  applied migrations, so a second build skips them; if two builds race and hit an
  "already exists" / duplicate-key error, `db-setup` retries and treats the now-applied
  migration as success.
- `npm run seed:products` remains the manual full-upsert "sync catalogue" command —
  use it deliberately when you want existing rows refreshed from the snapshot.

On first deploy to an environment with a fresh database, `db:setup` migrates and seeds
it during the build; run `npm run create-first-user` once afterwards to create the first
admin operator.

### Print-file storage

Print-ready PDFs are uploaded straight from the browser to storage — never
through a function body — so 64 MB files work on Vercel (which caps function
request bodies at ~4.5 MB). The flow is three steps:

1. `POST /api/storefront/uploads/init` validates the declared type/size and
   returns a presigned `PUT` URL, a storage key, and a short-lived HMAC-signed
   session token.
2. The browser `PUT`s the PDF straight to that URL.
3. `POST /api/storefront/uploads/finalize` verifies the session token
   (statelessly, so `init` and `finalize` may land on different serverless
   instances), then verifies the object exists, checks its **actual stored
   size** (the client-declared size is cross-checked, never trusted on its own)
   against the 64 MB cap and the `%PDF-` magic bytes server-side, then records
   the metadata in the `print-files` collection and returns its id plus a
   random ownership token (only the token's hash is stored, as `claimToken`).
   An object over the cap gets **413**, a size mismatch or non-PDF gets **400**;
   a rejected object is deleted (when the driver supports delete) and never
   gets a `print-files` record.

Both endpoints are public, so they carry abuse limits enforced per client IP (the first valid hop of `x-vercel-forwarded-for`, else
`x-forwarded-for`, else `x-real-ip` — same resolution as the price endpoint):

- **Rate limits** — in-memory and therefore per serverless instance. `init` ≤
  **20 requests/hour/IP**, `finalize` ≤ **40 requests/hour/IP** by default;
  over the limit returns **429** with a `Retry-After` header. Override with
  `STOREFRONT_UPLOAD_INIT_RATE_LIMIT_MAX` / `..._WINDOW_MS` and
  `STOREFRONT_UPLOAD_FINALIZE_RATE_LIMIT_MAX` / `..._WINDOW_MS`.
- **Pending-upload quota** — DB-backed (Postgres) and therefore shared across
  instances. At most **10** never-finalized uploads per IP: each `init` writes
  a `pending` record that `finalize` promotes to `ready`, and the quota counts
  only non-expired `pending` records (15-minute TTL by default). Over the quota
  is **429** + `Retry-After`, and no presigned URL is minted. Override with
  `STOREFRONT_UPLOAD_PENDING_MAX` / `STOREFRONT_UPLOAD_PENDING_TTL_MS`.
- The presigned `PUT` URL itself expires after **10 minutes**, so an abandoned
  `init` cannot be used to upload into the bucket indefinitely.
- **Stale-object sweep** — a scheduled `GET /api/storefront/uploads/sweep`
  (Vercel cron, see `vercel.json`) deletes the stored object for every expired
  `pending` record and then removes the record, so abandoned uploads cannot
  park objects in R2 forever. The route is authenticated by Vercel's
  `CRON_SECRET` bearer header, and finalized artwork (whose record is `ready`)
  is never swept.

The storage driver is S3-compatible (Cloudflare **R2**) via `@aws-sdk/client-s3`
and `@aws-sdk/s3-request-presigner`, configured by `S3_ENDPOINT`, `S3_BUCKET`,
`S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and `S3_REGION` (default `auto`).
The bucket stays **private** — there is never a public URL; operators download
through the authenticated `GET /api/storefront/uploads/download/[id]` route
(presigned GET, or a direct stream for local files). The R2 bucket must also
allow CORS `PUT` from the site origin so the browser can upload directly.

When the S3 env is absent, dev/test falls back to a local-disk driver under
`media/print-files` (gitignored) with a local `PUT` route, so tests and local
work need no credentials. When neither is configured (production without S3),
the upload control tells the visitor to email their artwork — never a silent
failure.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js/) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/deployment) for more details.

## Staging environment

Staging lives at **https://staging.gemprint.ca** and is a Vercel **Preview**
deployment of the `develop` branch. Production stays on `main`. The two never share
a database or their staging-specific secrets (`DATABASE_URI`, `PAYLOAD_SECRET`,
`CRON_SECRET`, Stripe keys); the `S3_*` upload bucket and Resend email configuration
are inherited from shared config (see below).

### Branch workflow

- `develop` is the staging branch. Keep it in sync with `main` (merge `main` into
  `develop`) or merge tested PRs into `develop`; every push to `develop` triggers a
  staging deploy using the branch-scoped env vars below.
- `main` is production. Open a PR for every change; merge into `develop` first when a
  change needs staging verification before production.
- The custom domain `staging.gemprint.ca` is assigned to the `develop` git branch on
  the Vercel project (`gitBranch: develop` on the project domain record), so only
  `develop` deployments receive that hostname. Until the DNS record below exists, use
  the branch URL `https://gemprint-ca-git-develop-gmozers-projects.vercel.app` (or the
  latest `develop` deployment URL from Vercel).

### Database

Staging uses a dedicated **Neon branch** named `staging` in the Neon project
`gemprint-db` (the Vercel-managed Neon org that also holds production), never the
production branch/database. The branch is created from `main`, but its schema is
emptied before first use (`DROP SCHEMA public CASCADE; CREATE SCHEMA public`), so no
production customer data lives in the staging branch; the bootstrap seed run by the
first staging deploy rebuilds only the catalogue — it does not recreate `users`. Its
connection string lives only in Vercel as the `DATABASE_URI` environment variable scoped
to Preview → git branch `develop` — never in this repository or its docs. Because
`npm run build` runs `scripts/db-setup.mjs`, each staging deploy applies pending Payload
migrations and runs the non-destructive bootstrap seed against the staging Neon branch
automatically (see [Migrations](#migrations)).

Because emptying the schema also drops the `users` collection, re-create the staging
admin login in the emptied branch with the same credentials as before (and, if the
branch already has a `users` row — for example restored from a `pg_dump` of `users`
taken before the wipe — skip this step): run `npm run create-first-user` against the
staging branch (with `DATABASE_URI` pointing at it and `PAYLOAD_ADMIN_EMAIL` /
`PAYLOAD_ADMIN_PASSWORD` set to the existing staging admin credentials; it refuses to
run once any user exists), then re-create the staging E2E fixture accounts
(`E2E_ADMIN_*` operator and `E2E_CUSTOMER_*` customer — see
[End-to-end tests (staging)](#end-to-end-tests-staging)) so the stored GitHub secrets
keep working.

**Never reach production.** The **shared Preview** `DATABASE_URI` (the Preview entry
with no git-branch scope, inherited by every non-`develop` preview deployment) points
at a dedicated Neon branch named `preview` in `gemprint-db`, cloned from the staging
branch — never the production branch/database. PR preview deployments therefore get a
working Payload admin and API against the shared preview database: each preview build
runs `db-setup` (pending migrations plus the non-destructive bootstrap seed), exactly
like staging. The `preview` branch contains no production customer data, but it is
shared by all non-`develop` previews, so treat its contents as disposable throwaway
data. Do not point any Preview `DATABASE_URI` at the production database. (The Neon
GitHub integration also auto-creates unused `preview/fm/*` branches per git branch;
they are not wired to Vercel or any `DATABASE_URI` and can be ignored.)

`db-setup` also treats the deliberate sentinel marker `staging-db-not-configured`
(e.g. `postgres://staging-db-not-configured@127.0.0.1:5432/staging`) as "not
configured": it skips migrations/seeding without connecting, so the public pages still
build and serve while `/admin` and `/api` fail at request time. A real but unreachable
`DATABASE_URI` (for example the Neon staging branch cold-starting after auto-suspend)
still fails the build after its retries.

### PR / feature preview deployments

Every Vercel Preview deployment whose git branch is **not** `develop` is a disposable
sandbox:

- **Database:** inherits the shared Preview `DATABASE_URI` pointing at the Neon
  `preview` branch (cloned from staging; no production customer data). All feature
  previews share that branch, so changes made in one preview are visible in another —
  use throwaway data only.
- **Origin:** resolves the app/public site origin from the deployment itself
  (`VERCEL_BRANCH_URL`, with `VERCEL_URL` also admitted) instead of the production
  `PAYLOAD_SERVER_URL` / `NEXT_PUBLIC_BASE_URL` values inherited from the shared
  Preview env. Payload's `serverURL`, `cors` and `csrf` allowlists and
  `resolvePublicSiteUrl()` (links in emails/password resets, checkout return URLs) all
  use the preview origin, so admin saves work from the preview URLs. `develop`
  (staging) keeps its branch-scoped `https://staging.gemprint.ca`, production keeps
  `https://gemprint.ca`, and local dev keeps `http://localhost:3000`.
- **Outbound side effects off:** `ORDER_EMAILS_ENABLED` and `WAVE_INVOICING_ENABLED`
  are forced off in code on non-`develop` preview deployments regardless of the
  inherited shared Preview values, so a PR preview never emails customers or creates
  Wave invoices. Staging stays env-driven (`false`) and production is unchanged. The
  shared upload bucket and Resend configuration are still inherited — use throwaway
  artwork and never send real customer email from a preview.

### Branch-scoped Vercel environment

Environment variables are managed with the Vercel CLI/API as **Preview** variables
scoped to the `develop` branch (`--git-branch develop`). They override the shared
Preview entries for `develop` deployments only; Production entries are never modified.
The shared Preview entries (no git-branch scope) hold production-like values, including
`PAYLOAD_SERVER_URL` / `NEXT_PUBLIC_BASE_URL` = `https://gemprint.ca` and the outbound
switches; non-`develop` previews ignore the origin values and force the switches off
(see [PR / feature preview deployments](#pr--feature-preview-deployments)).

| Variable | Staging value |
| --- | --- |
| `DATABASE_URI` | Neon `staging` branch pooled connection string — secret, stored only in Vercel |
| `PAYLOAD_SECRET` | fresh staging-only random secret (never production's) |
| `CRON_SECRET` | fresh staging-only random secret |
| `NEXT_PUBLIC_BASE_URL` | `https://staging.gemprint.ca` |
| `PAYLOAD_SERVER_URL` | `https://staging.gemprint.ca` |
| `STRIPE_SECRET_KEY` | Stripe **test** key (`sk_test_…`) — never live |
| `STRIPE_WEBHOOK_SECRET` | signing secret of the test-mode webhook endpoint for `https://staging.gemprint.ca/api/payments/webhook/stripe` (`checkout.session.completed`, `checkout.session.async_payment_succeeded`, `payment_intent.payment_failed`, `checkout.session.async_payment_failed`, `checkout.session.expired`) |
| `PAYMENTS_ENABLED` | `true` |
| `INTERAC_ETRANSFER_ENABLED` | `true` |
| `STRIPE_PAYMENTS_ENABLED` | `true` |
| `STRIPE_STATEMENT_SUFFIX` | `GEMPRINT` |
| `ORDER_EMAILS_ENABLED` | `false` |
| `WAVE_INVOICING_ENABLED` | `false` |

Safety rules for staging:

- **Test payments only.** Stripe keys must start with `sk_test_`/`pk_test_`, and the
  webhook secret must belong to a test-mode endpoint. Never copy live (`sk_live_`)
  keys or the production webhook secret into `develop`-scoped vars.
- **Outbound side effects off.** `ORDER_EMAILS_ENABLED=false` and
  `WAVE_INVOICING_ENABLED=false` keep staging from emailing customers or creating Wave
  invoices. Non-`develop` preview deployments force both switches off in code
  regardless of the inherited shared Preview values. Password-reset/console email and
  the contact form still use the inherited Resend configuration.
- **Never reuse production data or secrets.** No production `DATABASE_URI`, no
  production `PAYLOAD_SECRET`, no production `CRON_SECRET`. The shared Preview
  `DATABASE_URI` must stay on the Neon `preview` branch (a clone of staging), and the
  `develop` scope must stay on the Neon `staging` branch — neither may point at
  production.
- **Shared upload bucket caveat.** `S3_*` (print-file storage) is inherited from the
  shared Preview/Production config, so staging uploads land in the same bucket as
  production — use throwaway test artwork only.
- **Staging hiccups don't block the public site.** Build-time `db-setup` retries
  transient database/race errors against the staging Neon branch. When `DATABASE_URI`
  is unset or is the not-configured sentinel, `db-setup` is a no-op and the public
  pages still build and serve without a database (only `/admin` and `/api` fail at
  request time).

Environment variable changes only apply to **new** deployments. After changing staging
env vars, redeploy `develop` (push a commit, or trigger a redeploy of the latest
`develop` deployment in the Vercel dashboard/API). Verify the scoped entries with:

```bash
npx vercel env ls --git-branch develop
```

### Domain & DNS

`staging.gemprint.ca` is added to the `gemprint-ca` Vercel project and assigned to the
`develop` branch. DNS is hosted outside Vercel (Google Cloud DNS nameservers
`ns-cloud-e*.googledomains.com`); the required record is in place and the certificate
is issued:

| Type | Name | Value |
| --- | --- | --- |
| CNAME | `staging` | `cec0fed3c8bc5fbc.vercel-dns-017.com` (or `cname.vercel-dns.com`) |

Do not change the apex `gemprint.ca` records.

**Webhooks to staging (Deployment Protection).** The project uses Vercel Authentication
for preview deployments, so external callbacks (Stripe test webhooks, PayPal sandbox
webhooks) receive `401 Protected by Vercel Authentication` unless they bypass it. The
project has a **Protection Bypass for Automation** secret (generated in Vercel project
settings → Deployment Protection; stored outside this repo — never commit it), which
Vercel also injects into deployments as `VERCEL_AUTOMATION_BYPASS_SECRET`. Append the
bypass query parameter to the webhook URL:

```text
https://staging.gemprint.ca/api/payments/webhook/stripe?x-vercel-protection-bypass=<TOKEN>
```

- The staging Stripe **test-mode** webhook endpoint already includes the bypass param.
- Point the PayPal sandbox webhook at the staging PayPal webhook path with the same
  `?x-vercel-protection-bypass=<TOKEN>` query parameter.
- Requests without the parameter still return 401; with it they reach the app (an empty
  Stripe POST returns `400 {"error":"invalid webhook signature"}`).
- To rotate the secret, regenerate it in Vercel project settings and update the
  Stripe/PayPal webhook URLs.

## End-to-end tests (staging)

An automated Playwright suite (`e2e/`) exercises the storefront, checkout,
payments and the operator order-status/email-log flow against the staging
deployment. It is **staging-only by construction** — the Playwright config
hard-refuses any host other than `staging.gemprint.ca` (never production
`gemprint.ca`), and the GitHub workflow only triggers on the `develop -> main`
promotion pull request and manual dispatch (never pushes to `develop`, and a job
level guard skips any PR whose head is not `develop`). Merging `develop` into
`main` therefore requires the suite to be green — the `Staging E2E` job must be
listed as a required status check on `main` in GitHub branch protection for that
gate to block the merge button; merges into `develop` deploy staging without
running the suite.

**Staging-only safety rules.**

- Tests run only against `https://staging.gemprint.ca` (or `E2E_BASE_URL`, which
  is still rejected unless its host is exactly `staging.gemprint.ca`).
- Payments use Stripe **test mode** only (the `4242…` test card) and Interac's
  manual rail (confirmed by the operator). No live Stripe/PayPal credentials.
  PayPal is not covered by the automated suite — verify it manually (see the
  PayPal manual checklist below) whenever the rail changes.
- Every run creates its own uniquely named customer/order data (timestamped,
  random `@example.com` emails) and never edits, emails or depends on existing
  staging records. Artwork is a throwaway generated PDF.
- Customer order emails go only to the `ORDER_EMAIL_REDIRECT_TO` test inbox when
  order emails are enabled; when the switch is off, the suite asserts the
  `skipped` rows instead. Real customers are never emailed.

**Running locally against staging.**

```bash
npm i
npx playwright install chromium
E2E_STAGING_BYPASS="<vercel automation bypass>" \
E2E_CUSTOMER_EMAIL="<verified staging customer>" \
E2E_CUSTOMER_PASSWORD="<its password>" \
E2E_ADMIN_EMAIL="<staging operator>" \
E2E_ADMIN_PASSWORD="<its password>" \
npm run e2e:staging
```

The Vercel bypass token is read from `E2E_STAGING_BYPASS` (never commit or log
it). Without the `E2E_CUSTOMER_*` / `E2E_ADMIN_*` fixtures the credential-gated
specs are skipped and the public smoke/signup specs still exercise the live
pages — run just those to sanity-check selectors locally.

Selectors must target what the real pages render — form fields via
`input[name=…]` / labels / roles / `data-testid`, and button/heading/tab text as
displayed. Helpers key off the rendered `name` attributes because React Hook
Form always emits them (the forms also render `autoComplete` attributes in
source; `name` is the stable identifier the helpers select on). Verify any new
selector against the live staging DOM (with the bypass header) before relying
on it; the config bounds `actionTimeout`/`navigationTimeout` so a wrong selector
fails in seconds rather than hanging the whole test.

A few helpers reach across boundaries the pages do not control, and their doc
comments own the rationale. `payByStripe` (`e2e/support/customer.ts`) drives
Stripe's hosted Checkout on `checkout.stripe.com`, whose layout is
Stripe-controlled and cross-origin: it fills the contact/card fields by
accessible name across the page's iframes, locates the billing postal code by
placeholder / `autocomplete` / field name with a last-resort unmatched-empty-
input fallback (the current Stripe layout gives that input no accessible name
at all), picks the CAD currency option when Stripe's currency selector renders,
and opts out of Link's "Save my information" enrollment. The operator status
actions (`changeJobStatus` / `confirmInteracPayment` in `e2e/support/admin.ts`)
capture the `POST /api/orders/:id/status` response: a click swallowed by the
panel's post-action reload is retried, and a non-2xx (such as a Vercel 504)
fails with the server's status and message. Admin API reads
(`adminApiHeaders` / `apiGet` in `e2e/support/admin.ts`) send the same-origin
`Origin` / `Sec-Fetch-Site` headers a browser would so Payload's CSRF check
accepts the admin `payload-token` cookie.

`E2E_ORDER_EMAILS_ENABLED=true` (optional) tells the suite to expect `sent`
email-log rows instead of `skipped` — set it only when staging is configured
with `ORDER_EMAILS_ENABLED=true` + `ORDER_EMAIL_REDIRECT_TO` pointed at a Resend
test inbox (e.g. `delivered@resend.dev`).

**Environment / secrets.**

| Variable | Required | Purpose |
| --- | --- | --- |
| `E2E_STAGING_BYPASS` | yes | Vercel Deployment Protection automation bypass token (sent as `x-vercel-protection-bypass`; never committed). |
| `E2E_BASE_URL` | no | Defaults to `https://staging.gemprint.ca`; any other host is refused. |
| `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` | yes (admin specs) | A staging **operator** (`users` role `operator`/`admin`) for the order-status + email-log flow. |
| `E2E_CUSTOMER_EMAIL` / `E2E_CUSTOMER_PASSWORD` | yes (customer specs) | A pre-created **verified** staging customer (account flow, checkout, payment). |
| `E2E_ORDER_EMAILS_ENABLED` | no | `true` → assert `sent` email rows; unset/false → assert `skipped`. Mirrors staging's `ORDER_EMAILS_ENABLED`. |

**Staging fixture setup (one-time).** Create two dedicated records in the
staging `/admin`: (1) a `users` row with role `operator` (or `admin`) — the
`E2E_ADMIN_*` account; and (2) a `customers` row with `email_verified = true`
linked to a `clients` row — the `E2E_CUSTOMER_*` account. Store the four
credentials as the GitHub secrets `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD`,
`E2E_CUSTOMER_EMAIL`, `E2E_CUSTOMER_PASSWORD`, plus `E2E_STAGING_BYPASS`
(the Vercel Automation bypass secret) and optionally `E2E_BASE_URL` /
`E2E_ORDER_EMAILS_ENABLED`.

**Email redirect behaviour.** `ORDER_EMAIL_REDIRECT_TO` (see [Order
emails](#order-emails)) redirects the *delivery* of every customer order email
to one address while the `email-log` row keeps the intended customer as
`recipient` and records the real send status. This lets staging run with
`ORDER_EMAILS_ENABLED=true` and still never email a real customer. The suite
asserts `payment-receipt`, `shipped-tracking` and `order-cancelled` rows reach
`sent` when enabled+redirected, or `skipped` when the switch is off.

**Freshness wait.** The CI workflow waits (bounded, ~10 minutes) for the
deployment serving staging to report the commit under test before running the
suite: the public `GET /api/e2e/commit` probe returns the Vercel-injected
`VERCEL_GIT_COMMIT_SHA`, and `scripts/wait-for-staging-deploy.mjs` polls it
(with the bypass header) until it equals the expected commit — the PR head SHA
for the promotion PR (not `github.sha`, which on a `pull_request` event is the
synthetic merge commit), or the current `develop` head for manual dispatch
(resolved by the workflow even when dispatched from `main`, so no special ref
is required; `gh workflow run e2e-staging.yml --ref develop` is also fine) — so
a stale deployment is never silently tested and a missing deploy fails the
promotion PR instead of hanging.

**PayPal (manual checklist).** PayPal has no automated E2E spec for now — the
sandbox guest-card flow was removed from the suite because its approval page is
test-account/risk-control dependent and cannot be kept green reliably. Verify
PayPal manually against staging (sandbox) whenever the rail changes:

1. Place an order as a staging customer and choose **PayPal** at checkout.
2. Complete the sandbox approval with a PayPal **sandbox buyer** account
   (PayPal Developer Dashboard → Sandbox → Accounts).
3. You land back on `/checkout/confirmation`; the order converges to `paid`
   (admin API: `paymentStatus` and `jobStatus` both `paid`, reference the
   PayPal order id).
4. A `payment-receipt` email-log row is recorded for the order (status `sent`
   when staging has `ORDER_EMAILS_ENABLED=true` + `ORDER_EMAIL_REDIRECT_TO`, or
   `skipped` while the switch is off, like the Stripe flow).

If the sandbox gates the flow behind a captcha/2FA or offers no sandbox buyer
with a positive balance, note that in the PR instead of skipping silently.

## SEO: robots.txt, sitemap & reindexing

`src/app/robots.ts` serves `/robots.txt`: it allows the whole public site, points crawlers at
`https://gemprint.ca/sitemap.xml`, and disallows private/utility paths — `/admin/`, `/api/`,
`/account` (login, order history), `/cart` and `/checkout` (including checkout confirmation). Those
private pages also set `robots: { index: false }` in their page metadata. Robots rules only affect
crawlers; customers can still reach every one of those routes.

`src/app/sitemap.ts` builds `/sitemap.xml` from the live Payload catalogue (revalidated hourly):

- Main pages: `/`, `/about`, `/contact-us`, `/print-products`, `/faq`, `/return-refund-policy`.
- Category pages `/print-products/<category>` for the categories that actually exist in the
  database (intersected with the storefront's routed categories, so legacy slugs like
  `election-signs` / `promotional-products` are only listed if they exist in the catalogue).
- Product pages `/print-products/<category>/<product>` for every **active** product that has a
  known category — inactive or uncategorised products are skipped.
- Private pages (account, cart, checkout, confirmation) are never included. Main pages omit
  `lastModified` rather than stamping a per-request `new Date()` (Google discounts `lastmod` values
  that change on every visit). Category and product entries use the record's real
  `updatedAt`/`createdAt` (falling back to the current time), and if the database is unreachable at
  build/request time the sitemap degrades to the main pages instead of failing.
- Search results (`/search`) are deliberately **not** in the sitemap: the page sets
  `robots: { index: false, follow: true }` and canonical `/search` for every query, and the title
  echoes the truncated query (URL queries are capped at 100 chars first), e.g.
  `Search results for “business cards” | Gemprint Toronto`.

### Post-deploy reindex steps (Google Search Console)

Do this after a deploy that changes the storefront URLs/catalogue:

1. Open **Google Search Console** for the `gemprint.ca` property → **Indexing → Sitemaps**, and submit
   (or resubmit) `https://gemprint.ca/sitemap.xml`. Confirm the reported status is *Success* and the
   discovered URL count matches the live catalogue (categories + active products).
2. Use **URL Inspection** on the homepage (`https://gemprint.ca/`) plus the key category and product
   URLs (e.g. `/print-products/business-cards` and a flagship product page), then click **Request
   indexing** for each. Old legacy paths (e.g. stale category slugs or retired product URLs) drop out
   of the sitemap and get recrawled as redirects/404s.
3. After a few days, verify the refreshed status from the CLI:

   ```bash
   node scripts/gsc-report.mjs
   ```

   It reports Search Console sitemap status and search analytics (top pages/queries) — see the
   setup section below if you have not authenticated yet. The Indexing report itself is UI-only.
4. Optional: submit the same `https://gemprint.ca/sitemap.xml` in **Bing Webmaster Tools** (Bing
   also powers some other search surfaces); no extra code changes are needed.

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

The CSV files use the same columns and number formatting as the Search Console UI export.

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

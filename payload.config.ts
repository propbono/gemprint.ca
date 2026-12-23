import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { postgresAdapter } from "@payloadcms/db-postgres";
import { lexicalEditor } from "@payloadcms/richtext-lexical";
import { type Payload, buildConfig } from "payload";
import { isNextBuild } from "payload/shared";
import sharp from "sharp";
import { Addresses } from "./src/collections/Addresses";
import { Clients } from "./src/collections/Clients";
import { Customers } from "./src/collections/Customers";
import { Orders } from "./src/collections/Orders";
import { PaymentEvents } from "./src/collections/PaymentEvents";
import { PendingUploads } from "./src/collections/PendingUploads";
import { PrintFiles } from "./src/collections/PrintFiles";
import { ProductCategories } from "./src/collections/ProductCategories";
import { ProductPrices } from "./src/collections/ProductPrices";
import { Products } from "./src/collections/Products";
import { Users } from "./src/collections/Users";
import { Pricing } from "./src/globals/Pricing";
import { WaveSettings } from "./src/globals/WaveSettings";
import { isStorefrontEnabled } from "./src/lib/storefront";

const filename = fileURLToPath(import.meta.url);
const dirname = path.dirname(filename);

const payloadSecret = process.env.PAYLOAD_SECRET;

// These are runtime-only requirements: the public site must still build
// (and deploy) without them, and only the /admin and /api routes should fail
// when they are missing. `next build` runs with NODE_ENV=production, so the
// checks are skipped during the build phase and enforced when the server
// actually serves requests.
if (process.env.NODE_ENV === "production" && !isNextBuild()) {
  if (!process.env.PAYLOAD_SERVER_URL) {
    throw new Error(
      "PAYLOAD_SERVER_URL must be set in production (e.g. https://gemprint.ca)."
    );
  }

  if (!payloadSecret || payloadSecret.length < 32) {
    throw new Error(
      "PAYLOAD_SECRET must be set in production (a random string of at least 32 characters; generate one with `openssl rand -base64 32`)."
    );
  }
}

const serverURL = process.env.PAYLOAD_SERVER_URL || "http://localhost:3000";

// Temporary admin auto-login, hidden behind the storefront flag. With
// `STOREFRONT_ENABLED` off the admin panel requires a normal login; with it on
// (dev / preview) the panel auto-authenticates a designated admin so operators
// can inspect seeded data without credentials. `onInit` makes sure that user
// exists.
const autoLoginEmail =
  process.env.STOREFRONT_ADMIN_EMAIL ?? "storefront@gemprint.ca";
const autoLoginEnabled = isStorefrontEnabled();

async function ensureAutoLoginUser(payload: Payload): Promise<void> {
  if (!autoLoginEnabled) return;
  try {
    const { docs } = await payload.find({
      collection: "users",
      where: { email: { equals: autoLoginEmail } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    });
    if (docs[0]) return;
    await payload.create({
      collection: "users",
      overrideAccess: true,
      data: {
        email: autoLoginEmail,
        password: randomUUID() + randomUUID(),
        role: "admin",
        name: "Storefront Auto-login",
      },
    });
  } catch {
    // DB unavailable — the admin falls back to a normal login.
  }
}

export default buildConfig({
  admin: {
    user: "users",
    autoLogin: autoLoginEnabled ? { email: autoLoginEmail } : false,
    meta: {
      titleSuffix: " | Gemprint Admin",
    },
  },
  collections: [
    Users,
    Customers,
    Clients,
    Addresses,
    ProductCategories,
    Products,
    ProductPrices,
    Orders,
    PrintFiles,
    PendingUploads,
    PaymentEvents,
  ],
  globals: [Pricing, WaveSettings],
  editor: lexicalEditor(),
  onInit: ensureAutoLoginUser,
  secret: payloadSecret || "",
  serverURL,
  // Embedded in the same Next app, so allow the site's own origin only.
  cors: [serverURL],
  csrf: [serverURL],
  sharp,
  db: postgresAdapter({
    pool: {
      connectionString: process.env.DATABASE_URI || "",
      connectionTimeoutMillis: 15_000,
    },
    // Schema changes are applied via `npm run migrate`, never by an implicit
    // dev-mode push (which cannot handle NOT NULL columns on populated
    // tables). This keeps the local/dev and production paths identical.
    push: false,
    migrationDir: path.resolve(dirname, "src/migrations"),
  }),
  typescript: {
    outputFile: path.resolve(dirname, "src/payload-types.ts"),
  },
  bin: [
    {
      key: "create-first-user",
      scriptPath: path.resolve(dirname, "src/payload/create-first-user.mjs"),
    },
    {
      key: "seed-products",
      scriptPath: path.resolve(dirname, "src/payload/seed-products.mjs"),
    },
    {
      key: "bootstrap-seed",
      scriptPath: path.resolve(dirname, "src/payload/bootstrap-seed.mjs"),
    },
  ],
});

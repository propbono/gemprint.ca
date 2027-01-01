import path from "node:path";
import { fileURLToPath } from "node:url";
import { postgresAdapter } from "@payloadcms/db-postgres";
import { resendAdapter } from "@payloadcms/email-resend";
import { lexicalEditor } from "@payloadcms/richtext-lexical";
import { buildConfig } from "payload";
import { isNextBuild } from "payload/shared";
import sharp from "sharp";
import { Addresses } from "./src/collections/Addresses";
import { Clients } from "./src/collections/Clients";
import { Customers } from "./src/collections/Customers";
import { EmailLog } from "./src/collections/EmailLog";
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
import { payloadEmailConfig } from "./src/lib/email";
import {
  installPostCommitPriceCacheInvalidation,
} from "./src/lib/prices/post-commit";
import {
  isPreviewSandboxDeployment,
  resolvePayloadOrigins,
} from "./src/lib/site-url";

const filename = fileURLToPath(import.meta.url);
const dirname = path.dirname(filename);

const payloadSecret = process.env.PAYLOAD_SECRET;

// These are runtime-only requirements: the public site must still build
// (and deploy) without them, and only the /admin and /api routes should fail
// when they are missing. `next build` runs with NODE_ENV=production, so the
// checks are skipped during the build phase and enforced when the server
// actually serves requests.
if (process.env.NODE_ENV === "production" && !isNextBuild()) {
  // Feature preview deployments resolve their own Vercel origin instead of
  // requiring the production `PAYLOAD_SERVER_URL`; production and staging
  // (`develop`) keep the requirement.
  const originRequired = !isPreviewSandboxDeployment(process.env);
  if (originRequired && !process.env.PAYLOAD_SERVER_URL) {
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

const { serverURL, cors, csrf } = resolvePayloadOrigins(process.env);

// Resend is wired only when its key is present. Without it Payload falls back
// to its console adapter, so local dev / CI / builds without envs never crash.
const emailConfig = payloadEmailConfig(process.env);

const postgresDb = postgresAdapter({
  pool: {
    connectionString: process.env.DATABASE_URI || "",
    connectionTimeoutMillis: 15_000,
  },
  // Schema changes are applied via `npm run migrate`, never by an implicit
  // dev-mode push (which cannot handle NOT NULL columns on populated
  // tables). This keeps the local/dev and production paths identical.
  push: false,
  migrationDir: path.resolve(dirname, "src/migrations"),
});
const db = {
  ...postgresDb,
  init(args: Parameters<typeof postgresDb.init>[0]) {
    const runtime = postgresDb.init(args);
    installPostCommitPriceCacheInvalidation(runtime);
    return runtime;
  },
};

export default buildConfig({
  admin: {
    user: "users",
    meta: {
      titleSuffix: " | Gemprint Admin",
    },
    components: {
      graphics: {
        Logo: "@/components/admin/gemprint-logo#GemprintLogo",
        Icon: "@/components/admin/gemprint-icon#GemprintIcon",
      },
      views: {
        dashboard: {
          Component:
            "@/components/admin/dashboard/OperatorDashboard#OperatorDashboard",
        },
      },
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
    EmailLog,
  ],
  globals: [Pricing, WaveSettings],
  ...(emailConfig ? { email: resendAdapter(emailConfig) } : {}),
  editor: lexicalEditor(),
  secret: payloadSecret || "",
  serverURL,
  // Embedded in the same Next app, so allow the site's own origin(s) only.
  // Feature previews admit both their branch alias and deployment URL.
  cors,
  csrf,
  sharp,
  db,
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

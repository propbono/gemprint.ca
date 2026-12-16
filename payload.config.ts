import { postgresAdapter } from "@payloadcms/db-postgres";
import { lexicalEditor } from "@payloadcms/richtext-lexical";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildConfig } from "payload";
import sharp from "sharp";
import { Addresses } from "./src/collections/Addresses";
import { Clients } from "./src/collections/Clients";
import { Customers } from "./src/collections/Customers";
import { Orders } from "./src/collections/Orders";
import { PrintFiles } from "./src/collections/PrintFiles";
import { ProductCategories } from "./src/collections/ProductCategories";
import { Products } from "./src/collections/Products";
import { Users } from "./src/collections/Users";
import { Pricing } from "./src/globals/Pricing";

const filename = fileURLToPath(import.meta.url);
const dirname = path.dirname(filename);

const payloadSecret = process.env.PAYLOAD_SECRET;

if (process.env.NODE_ENV === "production") {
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

export default buildConfig({
  admin: {
    user: "users",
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
    Orders,
    PrintFiles,
  ],
  globals: [Pricing],
  editor: lexicalEditor(),
  secret: payloadSecret || "",
  serverURL,
  // Embedded in the same Next app, so allow the site's own origin only.
  cors: [serverURL],
  csrf: [serverURL],
  sharp,
  db: postgresAdapter({
    pool: {
      connectionString: process.env.DATABASE_URI || "",
    },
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
  ],
});

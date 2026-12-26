// Build-time database setup: applies pending Payload migrations, then runs the
// non-destructive bootstrap seed (only when the catalogue is empty) from the
// SinaLite snapshot.
//
// Gated on DATABASE_URI. When it is absent (local or CI builds of the public
// site, preview deploys without a database) this is a no-op that exits 0, so
// `next build` keeps working without a database. When it is set (preview and
// production deployments) the build self-migrates and self-seeds, so no manual
// `npm run migrate` / `npm run seed:products` is needed.
//
// Both steps run through Payload's own CLI (`payload migrate` and the
// `bootstrap-seed` bin script from `payload.config.ts`) so the TypeScript
// config is loaded by Payload rather than by plain Node.
//
// Payload's `init` refuses to start without a non-empty `secret`, so both
// steps also require `PAYLOAD_SECRET`. Migrations and the bootstrap seed never
// sign JWTs or hash passwords (they write through `overrideAccess: true`), so
// when `PAYLOAD_SECRET` isn't configured for an environment (e.g. a preview
// build that only needs the public site) we inject a throwaway build-only
// secret instead of failing the build.
//
// Concurrent deploys: Payload tracks applied migrations in `payload_migrations`,
// so the second build sees them as applied and skips them. If two builds race
// and one hits a duplicate/already-exists error, or the database is briefly
// unreachable (e.g. a Neon branch cold-starting after auto-suspend), we retry
// with backoff before failing the build.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

const RACE_PATTERN = /duplicate key|already exists|unique constraint/i;
const TRANSIENT_PATTERN =
  /connection refused|connection timed out|connection reset|connection terminated|terminating connection|could not connect|server closed the connection|too many connections|no route to host|getaddrinfo|ECONNREFUSED|ECONNRESET|ETIMEDOUT|timeout exceeded when trying to connect|database system is starting up|database is starting up/i;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 2000;
const COMMAND_TIMEOUT_MS = 300_000;

// `payload migrate` shows an interactive confirmation when the database was
// previously created by a dev-mode `push` (a `payload_migrations` row with
// `batch === -1`). The prompt blocks a non-interactive build (Vercel's stdin
// is closed, so `payload migrate` exits 13 and the build fails), so we answer
// it on stdin: proceeding ignores the dev marker and applies the migrations,
// which is exactly what the build-time migrate is meant to do.
const MIGRATE_PROMPT_INPUT = "y\n";

// Non-empty and ≥32 chars so it also satisfies the production-time secret
// length check if `db:setup` is ever run directly (not via `npm run build`).
const BUILD_SECRET_FALLBACK =
  "db-setup-build-only-secret-not-for-auth-0123456789abcdef";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @typedef {{ status: number, output: string, error?: Error }} CommandResult
 * @typedef {(args: string[], options?: { env?: Record<string, string | undefined>, input?: string }) => CommandResult | Promise<CommandResult>} RunCommand
 * @typedef {{
 *   env?: Record<string, string | undefined>,
 *   runCommand?: RunCommand,
 *   log?: (line: string) => void,
 *   sleepFn?: (ms: number) => Promise<void>,
 * }} DbSetupOptions
 */

/**
 * True when a Postgres connection string targets a loopback host. A loopback
 * database is only ever reachable from the machine the build runs on (local
 * development), so on a Vercel build container — which has no local Postgres —
 * a loopback `DATABASE_URI` is a leftover local/dev placeholder, not a real
 * database. `new URL` accepts `postgres://`/`postgresql://` and normalises the
 * host, so only the hostname matters here.
 * @param {string | undefined} uri
 */
export function isLoopbackPostgresUri(uri) {
  if (!uri) return false;
  try {
    const hostname = new URL(uri).hostname.replace(/^\[|\]$/g, "");
    return (
      hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1"
    );
  } catch {
    return false;
  }
}

/** @param {Record<string, string | undefined>} [env] */
export function hasDatabaseUri(env = process.env) {
  const uri = env.DATABASE_URI?.trim();
  if (!uri) return false;
  // A Vercel build machine can never reach a loopback Postgres, so a localhost
  // DATABASE_URI there is a dev placeholder: treat it as absent so the public
  // site still builds (and /admin + /api degrade at runtime, exactly as they
  // do when DATABASE_URI is unset). Local builds keep using a loopback URI.
  if (env.VERCEL && isLoopbackPostgresUri(uri)) return false;
  return true;
}

/**
 * Payload requires a non-empty `secret` to initialise: `payload migrate` and
 * every bin script call `init`, which rejects an empty secret. Migrations and
 * the bootstrap seed never sign tokens or hash passwords, so a build-only
 * placeholder is safe and lets preview environments that don't set
 * `PAYLOAD_SECRET` still self-migrate and self-seed. A configured secret is
 * left untouched.
 * @param {Record<string, string | undefined>} env
 */
export function withBuildSecret(env) {
  if (env.PAYLOAD_SECRET?.trim()) return env;
  return { ...env, PAYLOAD_SECRET: BUILD_SECRET_FALLBACK };
}

/**
 * True when a failed command looks like a concurrent-deploy race.
 * @param {string | undefined} output
 */
export function isConcurrentDeployRace(output) {
  return RACE_PATTERN.test(output ?? "");
}

/**
 * True when a failed command looks like a transient database connection error
 * (e.g. a Neon branch cold-starting after auto-suspend).
 * @param {string | undefined} output
 */
export function isTransientDbError(output) {
  return TRANSIENT_PATTERN.test(output ?? "");
}

function payloadBinPath() {
  return realpathSync(path.join(REPO_ROOT, "node_modules", ".bin", "payload"));
}

/**
 * Run a Payload CLI command in a child process and capture its output.
 * @param {string[]} args
 * @param {{ env?: Record<string, string | undefined>, input?: string }} [options]
 * @returns {CommandResult}
 */
export function runPayloadCommand(args, { env = process.env, input } = {}) {
  const result = spawnSync(process.execPath, [payloadBinPath(), ...args], {
    cwd: REPO_ROOT,
    env,
    encoding: "utf8",
    timeout: COMMAND_TIMEOUT_MS,
    input,
  });

  if (result.error && result.error.code === "ETIMEDOUT") {
    return {
      status: 1,
      output:
        `${result.stdout ?? ""}${result.stderr ?? ""}` +
        `db:setup: command timed out after ${COMMAND_TIMEOUT_MS}ms (ETIMEDOUT).`,
    };
  }

  return {
    status: result.status ?? 1,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
    error: result.error ?? undefined,
  };
}

/**
 * @param {string} label
 * @param {string[]} args
 * @param {{
 *   env: Record<string, string | undefined>,
 *   runCommand: RunCommand,
 *   log: (line: string) => void,
 *   sleepFn: (ms: number) => Promise<void>,
 *   input?: string,
 * }} options
 */
async function runStep(label, args, { env, runCommand, log, sleepFn, input }) {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const result = await runCommand(args, { env, input });
    if (result.error) throw result.error;
    if (result.output) log(result.output.replace(/\n$/, ""));
    if (result.status === 0) return;

    const raced = isConcurrentDeployRace(result.output);
    const transient = isTransientDbError(result.output);
    const retryable = attempt < MAX_ATTEMPTS && (raced || transient);
    if (!retryable) {
      throw new Error(
        `db:setup: ${label} failed (exit ${result.status}).\n${result.output}`
      );
    }
    log(
      `db:setup: ${label} hit a ${transient ? "transient database error" : "concurrent-deploy race"} (attempt ${attempt}); retrying.`
    );
    await sleepFn(RETRY_DELAY_MS);
  }
}

/**
 * Run migrations + bootstrap seed when DATABASE_URI is set; otherwise no-op.
 * Dependencies are injectable so the decision and race handling are testable
 * without a database.
 * @param {DbSetupOptions} [options]
 */
export async function runDbSetup({
  env = process.env,
  runCommand = runPayloadCommand,
  log = (line) => {
    process.stdout.write(`${line}\n`);
  },
  sleepFn = sleep,
} = {}) {
  if (!hasDatabaseUri(env)) {
    log(
      "db:setup: DATABASE_URI is not set — skipping Payload migrations and bootstrap seed."
    );
    return { status: "skipped" };
  }

  const commandEnv = withBuildSecret(env);
  await runStep("migrations", ["migrate"], {
    env: commandEnv,
    runCommand,
    log,
    sleepFn,
    input: MIGRATE_PROMPT_INPUT,
  });
  await runStep("bootstrap seed", ["bootstrap-seed"], {
    env: commandEnv,
    runCommand,
    log,
    sleepFn,
  });
  log("db:setup: migrations applied and bootstrap seed complete.");
  return { status: "ok" };
}

export async function main() {
  try {
    await runDbSetup();
  } catch (err) {
    process.stderr.write(
      `${err instanceof Error ? err.message : String(err)}\n`
    );
    process.exitCode = 1;
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  await main();
}

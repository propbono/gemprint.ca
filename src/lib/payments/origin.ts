/**
 * Origin used for payment-provider success/cancel return URLs.
 *
 * Production and local development use `NEXT_PUBLIC_BASE_URL` (canonical
 * `https://gemprint.ca` in production; providers fall back to
 * `http://localhost:3000` when it is unset).
 *
 * Vercel **Preview** deployments inherit the Production
 * `NEXT_PUBLIC_BASE_URL=https://gemprint.ca`, which would send a buyer who
 * starts a sandbox PayPal/Stripe payment on a Preview back to Production. On a
 * Preview (`VERCEL_ENV=preview`) we therefore use the deployment's own HTTPS
 * origin — `VERCEL_BRANCH_URL` (stable branch alias) with `VERCEL_URL` as the
 * per-deployment fallback — so return/cancel URLs stay on the Preview domain.
 * Production stays canonical (`https://gemprint.ca`).
 */

export function paymentRequestOrigin(
  env: Record<string, string | undefined> = process.env
): string | undefined {
  if (isVercelEnv(env, "preview")) {
    const host =
      vercelHost(env.VERCEL_BRANCH_URL) ?? vercelHost(env.VERCEL_URL);
    if (host) return `https://${host}`;
  }

  const base = (env.NEXT_PUBLIC_BASE_URL ?? "").trim();
  if (base !== "") return base.replace(/\/+$/, "");
  return isVercelEnv(env, "production") ? "https://gemprint.ca" : undefined;
}

function isVercelEnv(
  env: Record<string, string | undefined>,
  target: "preview" | "production"
): boolean {
  return (env.VERCEL_ENV ?? "").trim().toLowerCase() === target;
}

/** Vercel system URLs are bare hosts; tolerate a scheme/trailing slash. */
function vercelHost(value: string | undefined): string | null {
  const raw = (value ?? "").trim();
  if (raw === "") return null;
  const host = raw.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  if (host === "") return null;
  if (!/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) return null;
  return host;
}

/**
 * The public site origin used for absolute links in customer emails.
 *
 * `PAYLOAD_SERVER_URL` is the documented absolute app URL (and already drives
 * Payload's own emails); `NEXT_PUBLIC_BASE_URL` is the canonical/OG fallback.
 * The trailing slash is stripped so URLs never contain a double slash.
 */
export function resolvePublicSiteUrl(
  env: Record<string, string | undefined> = process.env
): string {
  const raw =
    (env.PAYLOAD_SERVER_URL ?? "").trim() ||
    (env.NEXT_PUBLIC_BASE_URL ?? "").trim() ||
    "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

import { logger } from "@/lib/logger";

/**
 * Invalidate the cached storefront pages after an operator edits the catalogue
 * or pricing in Payload admin.
 *
 * The public catalogue routes are cached for 300 s (`revalidate` in
 * `src/app/(public)/layout.tsx`); these hooks make admin edits visible
 * immediately instead of waiting for the window to lapse.
 *
 * Scope is the catalogue surfaces only: the home page and the
 * `/print-products` layout, which covers the browse page plus every nested
 * category and product page (Next's implicit layout tags, so no per-slug
 * paths are needed). The marketing pages (`/about`, `/faq`, `/contact-us`,
 * `/return-refund-policy`) also render the header categories from the root
 * layout, but they refresh on their own 300 s ISR window (the sitemap on its
 * hourly one) instead of being invalidated on every catalogue edit — a price
 * tweak should not force a re-render of the whole site.
 *
 * The hooks also run in plain Node (seed scripts, CLI), where `next/cache`
 * has no request context to revalidate: that case stays a silent no-op, while
 * any other failure is logged once at warn level and never thrown (a cache
 * miss must not fail an admin save).
 *
 * Payload runs collection/global `afterChange` hooks inside the update
 * transaction, before `commitTransaction`, and exposes no post-commit hook.
 * In Next 16.5.3 `revalidatePath` only enqueues the path in
 * `store.pendingRevalidatedTags`, flushed after the route handler (or local-API
 * call) finishes, so admin REST/local-API saves are already effectively
 * post-commit. A save whose transaction stays open across that flush still
 * leaves a tiny window where a request can re-cache pre-edit data; accepted,
 * since the next revalidate (or the 300 s window) corrects it.
 */
const STOREFRONT_REVALIDATIONS: ReadonlyArray<
  readonly [path: string, type: "page" | "layout"]
> = [
  ["/", "page"],
  ["/print-products", "layout"],
];

/**
 * `revalidatePath` outside a Next request store throws this invariant; it is
 * the expected CLI/seeding case, not a failure worth logging.
 */
function isMissingCacheContext(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return (
    message.includes("static generation store missing") ||
    message.includes("without a cache context")
  );
}

export async function revalidateStorefrontCache(): Promise<void> {
  try {
    const { revalidatePath } = await import("next/cache");
    for (const [path, type] of STOREFRONT_REVALIDATIONS) {
      revalidatePath(path, type);
    }
  } catch (error) {
    if (isMissingCacheContext(error)) return;
    logger.warn(
      "storefront cache revalidation failed",
      { operation: "revalidateStorefrontCache" },
      error
    );
  }
}

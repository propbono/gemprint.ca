import { logger } from "@/lib/logger";

/**
 * Invalidate the cached storefront pages after an operator edits the catalogue
 * or pricing in Payload admin.
 *
 * Only the catalogue surfaces are invalidated: the home page and the
 * `/print-products` layout (browse + nested category/product pages, via Next's
 * implicit layout tags). The marketing pages keep their own 300 s ISR window
 * (the sitemap its hourly one) so a catalogue edit does not re-render the site.
 *
 * The hooks also run in plain Node (seed scripts, CLI) with no Next request
 * context: that stays a silent no-op. Any other failure is logged once at warn
 * level and never thrown.
 *
 * Payload's `afterChange` runs before `commitTransaction` with no post-commit
 * hook, but Next 16.5.3 flushes `pendingRevalidatedTags` after the handler
 * finishes, so admin saves are effectively post-commit; the next revalidate
 * corrects any leftover window.
 */
const STOREFRONT_REVALIDATIONS: ReadonlyArray<
  readonly [path: string, type: "page" | "layout"]
> = [
  ["/", "page"],
  ["/print-products", "layout"],
];

/**
 * Outside a Next request store (CLI/seeding) `revalidatePath` throws this
 * invariant; that is expected and not worth logging.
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

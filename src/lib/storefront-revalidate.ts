/**
 * Invalidate the cached storefront pages after an operator edits the catalogue
 * or pricing in Payload admin.
 *
 * The public catalogue routes — including the ISR-cached category and product
 * pages (`revalidate = 300`) — are cached for 300 s; these hooks make admin
 * edits visible immediately instead of waiting for the window to lapse.
 * `revalidatePath("/", "layout")` invalidates every route under the root
 * layout, so product pages are covered without listing each path. Called from Payload
 * hooks that also run in plain Node (seed scripts, CLI), so the Next import is
 * dynamic and failures are swallowed: outside a Next request there is simply
 * no cache to revalidate.
 */
export async function revalidateStorefrontCache(): Promise<void> {
  try {
    const { revalidatePath } = await import("next/cache");
    revalidatePath("/", "layout");
  } catch {
    // No Next request context (CLI/seeding) — nothing to invalidate.
  }
}

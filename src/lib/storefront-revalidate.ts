/**
 * Invalidate the cached storefront pages after an operator edits the catalogue
 * or pricing in Payload admin.
 *
 * The public catalogue routes are cached for 300 s (`revalidate` in
 * `src/app/(public)/layout.tsx`); these hooks make admin edits visible
 * immediately instead of waiting for the window to lapse. Called from Payload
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

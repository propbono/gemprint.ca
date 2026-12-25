/**
 * Same-origin Ubuntu font loader for `GET /api/og`.
 *
 * The TTF files are vendored in `public/fonts/` (Ubuntu Font Licence 1.0, see
 * `public/fonts/LICENSE.txt`) and fetched from the request's own origin. There
 * is no module-load fetch and no external network dependency — previously the
 * route fetched the fonts from an external code host at module load, which
 * was both an external supply-chain dependency and a cold-start cost.
 *
 * The loaded font bytes are cached per origin so warm instances fetch them
 * once; a failed load clears the cache so the next request can retry.
 */

export const OG_FONT_PATHS = {
  regular: "/fonts/Ubuntu-Regular.ttf",
  bold: "/fonts/Ubuntu-Bold.ttf",
} as const;

export type OgFontData = {
  regular: ArrayBuffer;
  bold: ArrayBuffer;
};

let cached: { origin: string; promise: Promise<OgFontData> } | null = null;

async function fetchFont(
  fetchImpl: typeof fetch,
  origin: string,
  path: string
): Promise<ArrayBuffer> {
  const url = new URL(path, origin).toString();
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`Failed to load OG font ${path}: ${response.status}`);
  }
  return response.arrayBuffer();
}

/**
 * Loads (or returns the cached) Ubuntu regular + bold font bytes from the
 * given same-origin asset paths. Only ever fetches paths from
 * `OG_FONT_PATHS` against the supplied origin.
 */
export function loadOgFonts(
  origin: string,
  fetchImpl: typeof fetch = fetch
): Promise<OgFontData> {
  if (cached && cached.origin === origin) return cached.promise;

  const promise = Promise.all([
    fetchFont(fetchImpl, origin, OG_FONT_PATHS.regular),
    fetchFont(fetchImpl, origin, OG_FONT_PATHS.bold),
  ]).then(([regular, bold]) => ({ regular, bold }));

  const entry = { origin, promise };
  cached = entry;
  promise.catch(() => {
    if (cached === entry) cached = null;
  });
  return promise;
}

/** Drop the cached fonts (used by tests). */
export function resetOgFontsCache(): void {
  cached = null;
}

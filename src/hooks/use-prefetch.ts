import { useEffect, useRef } from "react";

export type PrefetchAction = (href: string) => void | Promise<void>;

/**
 * Runs `prefetch` once for each non-null `href` (skipping repeats).
 *
 * Callers debounce the query before passing `href`, so pending prefetches are
 * cancelled by that debounce timer when typing continues. Next's
 * `router.prefetch` is fire-and-forget, so a prefetch that has already been
 * dispatched runs to completion. Prefetch failures are swallowed because
 * prefetching is best-effort and must never interrupt typing.
 */
export function usePrefetch(
  href: string | null,
  prefetch: PrefetchAction
): void {
  const prefetchRef = useRef(prefetch);
  prefetchRef.current = prefetch;
  const lastHrefRef = useRef<string | null>(null);

  useEffect(() => {
    if (!href || lastHrefRef.current === href) return;
    lastHrefRef.current = href;
    try {
      Promise.resolve(prefetchRef.current(href)).catch(() => {
        // Best-effort prefetch: ignore failures.
      });
    } catch {
      // Best-effort prefetch: ignore synchronous failures.
    }
  }, [href]);
}

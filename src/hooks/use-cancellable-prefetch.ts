import { useEffect, useRef } from "react";

export type PrefetchAction = (
  href: string,
  signal: AbortSignal
) => void | Promise<void>;

/**
 * Runs `prefetch` once for a settled `href` (skipping repeats and null hrefs).
 *
 * Every href change aborts the previous request's AbortController and bumps a
 * request-generation token, so a stale in-flight prefetch is told to abort and
 * any late completion from an older generation is ignored. Prefetch failures
 * are swallowed because prefetching is best-effort and must never interrupt
 * typing.
 */
export function useCancellablePrefetch(
  href: string | null,
  prefetch: PrefetchAction
): void {
  const prefetchRef = useRef(prefetch);
  prefetchRef.current = prefetch;
  const generationRef = useRef(0);
  const lastHrefRef = useRef<string | null>(null);

  useEffect(() => {
    const generation = ++generationRef.current;
    if (!href) return;
    const settledHref = href;
    if (lastHrefRef.current === settledHref) return;
    lastHrefRef.current = settledHref;
    const controller = new AbortController();

    async function run() {
      try {
        await prefetchRef.current(settledHref, controller.signal);
        if (controller.signal.aborted || generation !== generationRef.current) {
          // Stale completion from an older query: drop it.
          return;
        }
      } catch {
        // Best-effort prefetch: ignore network/abort failures.
      }
    }

    run().catch(() => {
      // Best-effort prefetch: never let a failure break the combobox.
    });

    return () => {
      controller.abort();
      generationRef.current += 1;
    };
  }, [href]);
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ComponentProps, useEffect, useRef } from "react";

const HOVER_PREFETCH_DELAY_MS = 120;

type StorefrontLinkProps = Omit<ComponentProps<typeof Link>, "prefetch">;

export function StorefrontLink({
  href,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  ...props
}: StorefrontLinkProps) {
  const router = useRouter();
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prefetchHref =
    typeof href === "string" && href.startsWith("/") && !href.startsWith("//")
      ? href
      : null;

  function clearPendingPrefetch() {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function prefetch() {
    if (prefetchHref) router.prefetch?.(prefetchHref);
  }

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    []
  );

  return (
    <Link
      {...props}
      href={href}
      prefetch={false}
      onMouseEnter={(event) => {
        onMouseEnter?.(event);
        if (!prefetchHref) return;
        clearPendingPrefetch();
        timerRef.current = setTimeout(prefetch, HOVER_PREFETCH_DELAY_MS);
      }}
      onMouseLeave={(event) => {
        onMouseLeave?.(event);
        clearPendingPrefetch();
      }}
      onFocus={(event) => {
        onFocus?.(event);
        prefetch();
      }}
    />
  );
}

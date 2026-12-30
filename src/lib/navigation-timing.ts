/** Tiny soft-navigation start marker, separate from the lazy RUM wiring. */

export type SoftNavigationMark = {
  at: number;
  trigger: string;
};

let pending: SoftNavigationMark | null = null;

export function markSoftNavigationStart(trigger: string): void {
  if (typeof performance === "undefined") return;
  pending = { at: performance.now(), trigger };
}

export function peekSoftNavigationStart(): SoftNavigationMark | null {
  return pending;
}

export function takeSoftNavigationStart(): SoftNavigationMark | null {
  const mark = pending;
  pending = null;
  return mark;
}

export function resetSoftNavigationStart(): void {
  pending = null;
}

/**
 * Tiny shared soft-navigation start marker.
 *
 * Kept separate from the performance-observer wiring so client components that
 * trigger a router navigation (e.g. the search combobox) only import a few
 * hundred bytes; the observer lives behind a lazy import.
 */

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

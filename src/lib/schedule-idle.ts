type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

/** Run `fn` in the next idle slot (timeout fallback) and return a cancel. */
export function scheduleIdle(fn: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const idleWindow = window as IdleWindow;
  if (typeof idleWindow.requestIdleCallback === "function") {
    const id = idleWindow.requestIdleCallback(fn, { timeout: 3000 });
    return () => idleWindow.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(fn, 1);
  return () => window.clearTimeout(id);
}

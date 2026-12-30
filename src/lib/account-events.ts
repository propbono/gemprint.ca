/**
 * Lightweight client-side signal that the customer session changed (signed in,
 * signed up, signed out).
 *
 * The header's account state is fetched client-side by `HeaderAccountProvider`
 * so the page shell stays cacheable (no cookie read during SSR). Signing in or
 * out on `/account` happens on the same pathname, so a `router.refresh()` does
 * not re-run the provider's pathname effect — auth flows call
 * `notifyAccountChanged()` to tell the header to re-read `/api/account/me`.
 *
 * The signal is mirrored to `localStorage` so other tabs get a `storage` event.
 */
export const ACCOUNT_CHANGED_EVENT = "gemprint:account-changed";
export const ACCOUNT_STORAGE_SIGNAL_KEY = "gemprint:account-session-signal";

/** Tell other tabs the session changed. */
export function broadcastAccountChanged(): void {
  if (typeof window === "undefined") return;
  try {
    // Distinct value so every broadcast fires `storage`.
    window.localStorage.setItem(
      ACCOUNT_STORAGE_SIGNAL_KEY,
      `${Date.now()}:${Math.random()}`
    );
  } catch {
    // Storage unavailable: same-tab sync still works.
  }
}

export function notifyAccountChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT));
  broadcastAccountChanged();
}

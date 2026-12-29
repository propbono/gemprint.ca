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
 * Other open tabs have no access to this document's events, so the same signal
 * is also written to `localStorage`: the browser fires a `storage` event in
 * every *other* tab of the origin (never the writing one), which the provider
 * listens for to re-read the session there too.
 */
export const ACCOUNT_CHANGED_EVENT = "gemprint:account-changed";
export const ACCOUNT_STORAGE_SIGNAL_KEY = "gemprint:account-session-signal";

/** Tell other tabs the session changed (no-op when storage is unavailable). */
export function broadcastAccountChanged(): void {
  if (typeof window === "undefined") return;
  try {
    // `storage` only fires when the stored value actually changes, so include
    // a nonce to make every broadcast distinct.
    window.localStorage.setItem(
      ACCOUNT_STORAGE_SIGNAL_KEY,
      `${Date.now()}:${Math.random()}`
    );
  } catch {
    // Storage blocked (private mode / quota): same-tab sync still works.
  }
}

export function notifyAccountChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT));
  broadcastAccountChanged();
}

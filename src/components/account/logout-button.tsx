"use client";

import { logoutCustomer } from "@/actions/account-session";
import { useHeaderAccount } from "@/components/rebuild-header/header-account";
import { Button } from "@/components/ui/button";
import { notifyAccountChanged } from "@/lib/account-events";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

/** Signs the customer out by clearing the storefront customer session cookie. */
export function LogoutButton() {
  const router = useRouter();
  const headerAccount = useHeaderAccount();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function handleLogout() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await logoutCustomer();
    } catch {
      // Best-effort: still take the customer back to the storefront.
    }
    // Clear the header immediately (no round-trip dependency); the event also
    // refreshes any other header instance.
    headerAccount?.setSignedOut();
    notifyAccountChanged();
    router.push("/");
    router.refresh();
  }

  return (
    <Button
      type="button"
      variant="outline"
      onClick={handleLogout}
      pending={busy}
      pendingLabel="Signing out…"
    >
      Sign out
    </Button>
  );
}

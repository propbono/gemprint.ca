"use client";

import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

/** Signs the customer out through Payload's own logout endpoint. */
export function LogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function handleLogout() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    await fetch("/api/customers/logout", { method: "POST" }).catch(() => null);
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

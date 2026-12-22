"use client";

import { startPayment } from "@/actions/payment";
import { Button } from "@/components/ui/button";
import { useState } from "react";

export function PayNowButton({
  orderId,
  providerId,
}: {
  orderId: number;
  providerId: string;
}) {
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setPaying(true);
    setError(null);
    try {
      const result = await startPayment({ orderId, providerId });
      if (result.ok) {
        window.location.assign(result.redirectTo);
        return;
      }
      setError(result.error);
    } catch {
      setError("Could not start your payment. Please try again.");
    }
    setPaying(false);
  }

  return (
    <div className="mt-3 flex flex-col gap-2">
      <Button
        type="button"
        onClick={handleClick}
        disabled={paying}
        className="h-11 w-full rounded-lg text-base font-bold"
      >
        {paying ? "Starting payment…" : "Pay now"}
      </Button>
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

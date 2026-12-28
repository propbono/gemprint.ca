"use client";

import { resendCustomerVerification } from "@/actions/account";
import { Button } from "@/components/ui/button";
import { useState } from "react";

/**
 * Shown on the signed-in account page when the customer has not yet verified
 * their email. Offers a resend of the verification link; the underlying action
 * is rate limited and neutral about whether the account exists.
 */
export function VerifyEmailNotice({ email }: { email: string }) {
  const [resending, setResending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleResend() {
    setResending(true);
    setMessage(null);
    setError(null);
    let result: Awaited<ReturnType<typeof resendCustomerVerification>>;
    try {
      result = await resendCustomerVerification({ email });
    } catch {
      result = {
        ok: false,
        error: "Could not resend the verification email. Please try again.",
      };
    }
    setResending(false);
    if (result.ok) {
      setMessage(result.message);
    } else {
      setError(result.error);
    }
  }

  return (
    <div
      data-testid="verify-email-notice"
      className="mb-8 rounded-xl border bg-card p-5"
    >
      <p className="font-medium text-foreground">Verify your email address</p>
      <p className="mt-1 text-sm text-muted-foreground">
        We sent a verification link to {email}. Confirm your email to place
        orders.
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handleResend}
        pending={resending}
        pendingLabel="Sending…"
        className="mt-3"
      >
        Resend verification email
      </Button>
      {message && <p className="mt-2 text-sm text-foreground">{message}</p>}
      {error && (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

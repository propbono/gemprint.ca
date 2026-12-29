"use client";

import {
  resendCustomerVerification,
  verifyCustomerEmail,
} from "@/actions/account";
import { Button } from "@/components/ui/button";
import { StorefrontLink } from "@/components/storefront-link";
import { useCallback, useEffect, useRef, useState } from "react";

type VerifyState = "verifying" | "success" | "invalid" | "error";

/**
 * Runs the email-verification action exactly once on mount in a real browser.
 * The token is only consumed by the server action (a POST), so a bare GET from
 * an email link scanner or prefetch never burns it — only a real visitor
 * loading the page does.
 */
export function VerifyEmailForm({
  token,
  email,
}: {
  token?: string;
  email?: string;
}) {
  const [state, setState] = useState<VerifyState>("verifying");
  const [message, setMessage] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const startedRef = useRef(false);

  const verify = useCallback(async () => {
    if (!(token && email)) {
      setState("invalid");
      setMessage(
        "This verification link is missing its token or email. Please request a new one."
      );
      return;
    }
    const result = await verifyCustomerEmail({ token, email });
    if (result.ok) {
      setState("success");
      setMessage(result.message);
    } else if (result.code === "unknown") {
      setState("error");
      setMessage(result.error);
    } else {
      setState("invalid");
      setMessage(result.error);
    }
  }, [token, email]);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    verify();
  }, [verify]);

  async function handleResend() {
    if (!email) return;
    setResending(true);
    setResendMessage(null);
    setResendError(null);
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
      setResendMessage(result.message);
    } else {
      setResendError(result.error);
    }
  }

  return (
    <div className="mx-auto max-w-md rounded-xl border bg-card p-6 sm:p-8">
      {state === "verifying" ? (
        <p className="text-sm text-muted-foreground">Verifying your email…</p>
      ) : state === "success" ? (
        <div className="grid gap-4">
          <output className="block text-sm text-foreground">{message}</output>
          <StorefrontLink
            href="/account"
            className="text-sm font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
          >
            Continue to sign in
          </StorefrontLink>
        </div>
      ) : (
        <div className="grid gap-4">
          <p className="text-sm text-destructive" role="alert">
            {message}
          </p>
          {email && (
            <Button
              type="button"
              variant="outline"
              onClick={handleResend}
              pending={resending}
              pendingLabel="Sending…"
            >
              Resend verification email
            </Button>
          )}
          {resendMessage && (
            <p className="text-sm text-foreground">{resendMessage}</p>
          )}
          {resendError && (
            <p className="text-sm text-destructive" role="alert">
              {resendError}
            </p>
          )}
          <StorefrontLink
            href="/account"
            className="text-sm font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
          >
            Sign in
          </StorefrontLink>
        </div>
      )}
    </div>
  );
}

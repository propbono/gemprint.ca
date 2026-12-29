"use client";

import { requestCustomerPasswordReset } from "@/actions/account";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { zodResolver } from "@hookform/resolvers/zod";
import { StorefrontLink } from "@/components/storefront-link";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Enter a valid email.").max(200),
});

type ForgotPasswordValues = z.infer<typeof forgotPasswordSchema>;

export function ForgotPasswordForm() {
  const [busy, setBusy] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const form = useForm<ForgotPasswordValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });

  async function handleSubmit(values: ForgotPasswordValues) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setError(null);
    const result = await requestCustomerPasswordReset({ email: values.email });
    if (!result.ok) {
      setError(result.error);
      setBusy(false);
      submittingRef.current = false;
      return;
    }
    setMessage(result.message);
    setBusy(false);
    submittingRef.current = false;
  }

  return (
    <div className="mx-auto max-w-md rounded-xl border bg-card p-6 sm:p-8">
      {message ? (
        <div className="grid gap-4">
          <output className="block text-sm text-foreground">{message}</output>
          <p className="text-sm text-muted-foreground">
            Check your inbox (and spam folder) for the reset link. It can only
            be used once and expires after a short time.
          </p>
          <StorefrontLink
            href="/account"
            className="text-sm font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
          >
            Back to sign in
          </StorefrontLink>
        </div>
      ) : (
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(handleSubmit)}
            className="grid gap-4"
            noValidate
          >
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email *</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      autoComplete="email"
                      aria-required="true"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button
              type="submit"
              pending={busy}
              pendingLabel="Sending reset link…"
            >
              Send reset link
            </Button>
            <StorefrontLink
              href="/account"
              className="text-center text-sm font-medium text-muted-foreground underline decoration-primary decoration-2 underline-offset-4 hover:text-foreground"
            >
              Back to sign in
            </StorefrontLink>
          </form>
        </Form>
      )}

      {error && (
        <p className="mt-4 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

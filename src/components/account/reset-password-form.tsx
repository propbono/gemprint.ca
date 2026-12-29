"use client";

import { resetCustomerPassword } from "@/actions/account";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { PasswordInput } from "@/components/ui/password-input";
import { FORGOT_PASSWORD_PATH } from "@/lib/password-reset";
import { zodResolver } from "@hookform/resolvers/zod";
import { StorefrontLink } from "@/components/storefront-link";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

const resetPasswordSchema = z
  .object({
    password: z
      .string()
      .min(8, "Password must be at least 8 characters.")
      .max(200),
    confirmPassword: z.string().min(1, "Confirm your password."),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

type ResetPasswordValues = z.infer<typeof resetPasswordSchema>;

function NewResetLink() {
  return (
    <StorefrontLink
      href={FORGOT_PASSWORD_PATH}
      className="text-sm font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
    >
      Request a new reset link
    </StorefrontLink>
  );
}

export function ResetPasswordForm({
  token,
  email,
}: {
  token?: string;
  email?: string;
}) {
  const [busy, setBusy] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [invalidToken, setInvalidToken] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const form = useForm<ResetPasswordValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { password: "", confirmPassword: "" },
  });

  async function handleSubmit(values: ResetPasswordValues) {
    if (!token || submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setError(null);
    setInvalidToken(false);
    const result = await resetCustomerPassword({
      token,
      password: values.password,
      confirmPassword: values.confirmPassword,
    });
    if (!result.ok) {
      setError(result.error);
      setInvalidToken(result.code === "invalid_token");
      setBusy(false);
      submittingRef.current = false;
      return;
    }
    setMessage(result.message);
    setBusy(false);
    submittingRef.current = false;
  }

  if (!token) {
    return (
      <div className="mx-auto max-w-md rounded-xl border bg-card p-6 sm:p-8">
        <p className="text-sm text-destructive" role="alert">
          This password reset link is missing its token. Please request a new
          one.
        </p>
        <p className="mt-4">
          <NewResetLink />
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md rounded-xl border bg-card p-6 sm:p-8">
      {message ? (
        <div className="grid gap-4">
          <output className="block text-sm text-foreground">{message}</output>
          <StorefrontLink
            href="/account"
            className="text-sm font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
          >
            Sign in
          </StorefrontLink>
        </div>
      ) : (
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(handleSubmit)}
            className="grid gap-4"
            noValidate
          >
            {email ? (
              <p className="text-sm text-muted-foreground">
                Resetting the password for{" "}
                <span className="font-medium text-foreground">{email}</span>
              </p>
            ) : null}
            <FormField
              control={form.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>New password (min. 8 characters) *</FormLabel>
                  <FormControl>
                    <PasswordInput
                      autoComplete="new-password"
                      aria-required="true"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="confirmPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Confirm new password *</FormLabel>
                  <FormControl>
                    <PasswordInput
                      autoComplete="new-password"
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
              pendingLabel="Resetting password…"
            >
              Reset password
            </Button>
          </form>
        </Form>
      )}

      {error && (
        <div className="mt-4 grid gap-2" role="alert">
          <p className="text-sm text-destructive">{error}</p>
          {invalidToken ? <NewResetLink /> : null}
        </div>
      )}
    </div>
  );
}

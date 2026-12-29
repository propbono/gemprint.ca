"use client";

import { loginCustomer, signupCustomer } from "@/actions/account";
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
import { PasswordInput } from "@/components/ui/password-input";
import { useToast } from "@/components/ui/use-toast";
import { notifyAccountChanged } from "@/lib/account-events";
import { zodResolver } from "@hookform/resolvers/zod";
import { StorefrontLink } from "@/components/storefront-link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

type Mode = "signin" | "signup";

async function login(email: string, password: string): Promise<string | null> {
  const result = await loginCustomer({
    email: email.trim().toLowerCase(),
    password,
  });
  return result.ok ? null : result.error;
}

const signinSchema = z.object({
  email: z.string().trim().email("Enter a valid email."),
  password: z.string().min(1, "Password is required."),
});

type SigninValues = z.infer<typeof signinSchema>;

const signupSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required.").max(200),
    company: z.string().trim().max(200).optional().default(""),
    email: z.string().trim().email("Enter a valid email.").max(200),
    phone: z.string().trim().max(40).optional().default(""),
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

type SignupFormValues = z.input<typeof signupSchema>;
type SignupValues = z.output<typeof signupSchema>;

export function AccountAuth({ returnTo }: { returnTo: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const [mode, setMode] = useState<Mode>("signin");
  const [busy, setBusy] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const signinForm = useForm<SigninValues>({
    resolver: zodResolver(signinSchema),
    defaultValues: { email: "", password: "" },
  });

  const signupForm = useForm<SignupFormValues, unknown, SignupValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      name: "",
      company: "",
      email: "",
      phone: "",
      password: "",
      confirmPassword: "",
    },
  });

  function finishAuth() {
    const safePath =
      returnTo.startsWith("/") &&
      !returnTo.startsWith("//") &&
      !returnTo.includes("\\")
        ? returnTo
        : "/account";
    // Tell the header its client-side account state is stale (signing in on
    // /account keeps the same pathname, so the provider would not refetch).
    notifyAccountChanged();
    router.push(safePath);
    router.refresh();
  }

  async function handleSignin(values: SigninValues) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setError(null);
    const message = await login(values.email, values.password);
    if (message) {
      setError(message);
      toast({
        variant: "destructive",
        title: "Sign in failed",
        description: message,
      });
      setBusy(false);
      submittingRef.current = false;
      return;
    }
    finishAuth();
  }

  async function handleSignup(values: SignupValues) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setError(null);
    const result = await signupCustomer({
      name: values.name,
      company: values.company,
      email: values.email,
      phone: values.phone,
      password: values.password,
    });
    if (!result.ok) {
      setError(result.error);
      toast({
        variant: "destructive",
        title: "Sign up failed",
        description: result.error,
      });
      setBusy(false);
      submittingRef.current = false;
      return;
    }
    // `signupCustomer` is neutral about whether the email already had an
    // account, so always sign in with the submitted credentials: a new
    // account signs in normally, an existing one with the right password
    // signs in, and a wrong password gets the standard sign-in error.
    const message = await login(values.email, values.password);
    if (message) {
      setError(message);
      toast({
        variant: "destructive",
        title: "Sign in failed",
        description: message,
      });
      setBusy(false);
      submittingRef.current = false;
      return;
    }
    finishAuth();
  }

  return (
    <div className="mx-auto max-w-md rounded-xl border bg-card p-6 sm:p-8">
      <div
        className="mb-6 flex gap-1 rounded-lg bg-muted p-1"
        role="tablist"
        aria-label="Account"
      >
        <Button
          type="button"
          variant={mode === "signin" ? "default" : "ghost"}
          role="tab"
          aria-selected={mode === "signin"}
          className="flex-1"
          onClick={() => {
            setMode("signin");
            setError(null);
          }}
        >
          Sign in
        </Button>
        <Button
          type="button"
          variant={mode === "signup" ? "default" : "ghost"}
          role="tab"
          aria-selected={mode === "signup"}
          className="flex-1"
          onClick={() => {
            setMode("signup");
            setError(null);
          }}
        >
          Create account
        </Button>
      </div>

      {mode === "signin" ? (
        <Form {...signinForm}>
          <form
            onSubmit={signinForm.handleSubmit(handleSignin)}
            className="grid gap-4"
            noValidate
          >
            <FormField
              control={signinForm.control}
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
            <FormField
              control={signinForm.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Password *</FormLabel>
                  <FormControl>
                    <PasswordInput
                      autoComplete="current-password"
                      aria-required="true"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="flex justify-end">
              <StorefrontLink
                href="/account/forgot-password"
                className="text-sm font-medium text-muted-foreground underline decoration-primary decoration-2 underline-offset-4 hover:text-foreground"
              >
                Forgot password?
              </StorefrontLink>
            </div>
            <Button type="submit" pending={busy} pendingLabel="Signing in…">
              Sign in
            </Button>
          </form>
        </Form>
      ) : (
        <Form {...signupForm}>
          <form
            onSubmit={signupForm.handleSubmit(handleSignup)}
            className="grid gap-4"
            noValidate
          >
            <FormField
              control={signupForm.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Name *</FormLabel>
                  <FormControl>
                    <Input
                      type="text"
                      autoComplete="name"
                      aria-required="true"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={signupForm.control}
              name="company"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Company (optional)</FormLabel>
                  <FormControl>
                    <Input type="text" autoComplete="organization" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={signupForm.control}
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
            <FormField
              control={signupForm.control}
              name="phone"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Phone (optional)</FormLabel>
                  <FormControl>
                    <Input type="tel" autoComplete="tel" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={signupForm.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Password (min. 8 characters) *</FormLabel>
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
              control={signupForm.control}
              name="confirmPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Confirm password *</FormLabel>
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
              pendingLabel="Creating account…"
            >
              Create account
            </Button>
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

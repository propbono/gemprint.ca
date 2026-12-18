"use client";

import { signupCustomer } from "@/actions/account";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

type Mode = "signin" | "signup";

async function login(email: string, password: string): Promise<string | null> {
  const response = await fetch("/api/customers/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
  });
  if (response.ok) return null;
  const data = (await response.json().catch(() => null)) as {
    errors?: { message?: string }[];
    message?: string;
  } | null;
  return (
    data?.errors?.[0]?.message ??
    data?.message ??
    "Sign in failed — check your email and password."
  );
}

export function AccountAuth({ returnTo }: { returnTo: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("signin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [signin, setSignin] = useState({ email: "", password: "" });
  const [signup, setSignup] = useState({
    name: "",
    company: "",
    email: "",
    phone: "",
    password: "",
    confirmPassword: "",
  });

  function finishAuth() {
    const safePath =
      returnTo.startsWith("/") &&
      !returnTo.startsWith("//") &&
      !returnTo.includes("\\")
        ? returnTo
        : "/account";
    router.push(safePath);
    router.refresh();
  }

  async function handleSignin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const message = await login(signin.email, signin.password);
    if (message) {
      setError(message);
      setBusy(false);
      return;
    }
    finishAuth();
  }

  async function handleSignup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    if (signup.password !== signup.confirmPassword) {
      setError("Passwords do not match.");
      setBusy(false);
      return;
    }
    const result = await signupCustomer({
      name: signup.name,
      company: signup.company,
      email: signup.email,
      phone: signup.phone,
      password: signup.password,
    });
    if (!result.ok) {
      setError(result.error);
      setBusy(false);
      return;
    }
    const message = await login(signup.email, signup.password);
    if (message) {
      setError(message);
      setBusy(false);
      return;
    }
    finishAuth();
  }

  return (
    <div className="mx-auto max-w-md">
      <div className="mb-6 flex gap-2" role="tablist" aria-label="Account">
        <Button
          type="button"
          variant={mode === "signin" ? "default" : "outline"}
          role="tab"
          aria-selected={mode === "signin"}
          onClick={() => {
            setMode("signin");
            setError(null);
          }}
        >
          Sign in
        </Button>
        <Button
          type="button"
          variant={mode === "signup" ? "default" : "outline"}
          role="tab"
          aria-selected={mode === "signup"}
          onClick={() => {
            setMode("signup");
            setError(null);
          }}
        >
          Create account
        </Button>
      </div>

      {mode === "signin" ? (
        <form onSubmit={handleSignin} className="grid gap-4" noValidate>
          <div>
            <Label htmlFor="signin-email">Email</Label>
            <Input
              id="signin-email"
              type="email"
              autoComplete="email"
              required
              value={signin.email}
              onChange={(event) =>
                setSignin((current) => ({
                  ...current,
                  email: event.target.value,
                }))
              }
            />
          </div>
          <div>
            <Label htmlFor="signin-password">Password</Label>
            <Input
              id="signin-password"
              type="password"
              autoComplete="current-password"
              required
              value={signin.password}
              onChange={(event) =>
                setSignin((current) => ({
                  ...current,
                  password: event.target.value,
                }))
              }
            />
          </div>
          <Button type="submit" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      ) : (
        <form onSubmit={handleSignup} className="grid gap-4" noValidate>
          <div>
            <Label htmlFor="signup-name">Name</Label>
            <Input
              id="signup-name"
              type="text"
              autoComplete="name"
              required
              value={signup.name}
              onChange={(event) =>
                setSignup((current) => ({
                  ...current,
                  name: event.target.value,
                }))
              }
            />
          </div>
          <div>
            <Label htmlFor="signup-company">Company (optional)</Label>
            <Input
              id="signup-company"
              type="text"
              autoComplete="organization"
              value={signup.company}
              onChange={(event) =>
                setSignup((current) => ({
                  ...current,
                  company: event.target.value,
                }))
              }
            />
          </div>
          <div>
            <Label htmlFor="signup-email">Email</Label>
            <Input
              id="signup-email"
              type="email"
              autoComplete="email"
              required
              value={signup.email}
              onChange={(event) =>
                setSignup((current) => ({
                  ...current,
                  email: event.target.value,
                }))
              }
            />
          </div>
          <div>
            <Label htmlFor="signup-phone">Phone (optional)</Label>
            <Input
              id="signup-phone"
              type="tel"
              autoComplete="tel"
              value={signup.phone}
              onChange={(event) =>
                setSignup((current) => ({
                  ...current,
                  phone: event.target.value,
                }))
              }
            />
          </div>
          <div>
            <Label htmlFor="signup-password">
              Password (min. 8 characters)
            </Label>
            <Input
              id="signup-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={signup.password}
              onChange={(event) =>
                setSignup((current) => ({
                  ...current,
                  password: event.target.value,
                }))
              }
            />
          </div>
          <div>
            <Label htmlFor="signup-confirm-password">Confirm password</Label>
            <Input
              id="signup-confirm-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={signup.confirmPassword}
              onChange={(event) =>
                setSignup((current) => ({
                  ...current,
                  confirmPassword: event.target.value,
                }))
              }
            />
          </div>
          <Button type="submit" disabled={busy}>
            {busy ? "Creating account…" : "Create account"}
          </Button>
        </form>
      )}

      {error && (
        <p className="mt-4 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

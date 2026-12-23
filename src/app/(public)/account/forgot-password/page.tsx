import { ForgotPasswordForm } from "@/components/account/forgot-password-form";
import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { isStorefrontEnabled } from "@/lib/storefront";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  if (!isStorefrontEnabled()) notFound();
  return {
    title: "Forgot password",
    description: "Request a password reset link for your Gemprint account.",
    alternates: { canonical: "/account/forgot-password" },
  };
}

export default function ForgotPasswordPage() {
  if (!isStorefrontEnabled()) notFound();

  return (
    <Container>
      <div className="mx-auto max-w-2xl">
        <p className="mb-2 font-mono text-sm text-muted-foreground">
          Your account
        </p>
        <Heading as="h1">Forgot password</Heading>
        <p className="mb-8 text-muted-foreground">
          Enter the email address for your account and we&apos;ll send you a
          link to reset your password.
        </p>
        <ForgotPasswordForm />
      </div>
    </Container>
  );
}

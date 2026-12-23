import { ResetPasswordForm } from "@/components/account/reset-password-form";
import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { isStorefrontEnabled } from "@/lib/storefront";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  if (!isStorefrontEnabled()) notFound();
  return {
    title: "Reset password",
    description: "Choose a new password for your Gemprint account.",
    alternates: { canonical: "/account/reset-password" },
  };
}

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; email?: string }>;
}) {
  if (!isStorefrontEnabled()) notFound();

  const { token, email } = await searchParams;

  return (
    <Container>
      <div className="mx-auto max-w-2xl">
        <p className="mb-2 font-mono text-sm text-muted-foreground">
          Your account
        </p>
        <Heading as="h1">Reset password</Heading>
        <p className="mb-8 text-muted-foreground">
          Choose a new password for your Gemprint account.
        </p>
        <ResetPasswordForm token={token} email={email} />
      </div>
    </Container>
  );
}

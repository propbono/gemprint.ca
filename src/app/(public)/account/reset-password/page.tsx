import { ResetPasswordForm } from "@/components/account/reset-password-form";
import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { firstQueryValue } from "@/lib/query-params";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    title: "Reset password",
    description: "Choose a new password for your Gemprint account.",
    alternates: { canonical: "/account/reset-password" },
  };
}

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{
    token?: string | string[];
    email?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const token = firstQueryValue(params.token);
  const email = firstQueryValue(params.email);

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

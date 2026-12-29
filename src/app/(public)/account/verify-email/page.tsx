import { VerifyEmailForm } from "@/components/account/verify-email-form";
import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { firstQueryValue } from "@/lib/query-params";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    title: "Verify your email",
    description: "Confirm your email address for your Gemprint account.",
    alternates: { canonical: "/account/verify-email" },
    robots: { index: false },
  };
}

export default async function VerifyEmailPage({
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
        <Heading as="h1">Verify your email</Heading>
        <p className="mb-8 text-muted-foreground">
          Confirm your email address to place orders.
        </p>
        <VerifyEmailForm token={token} email={email} />
      </div>
    </Container>
  );
}

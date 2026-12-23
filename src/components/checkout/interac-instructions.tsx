"use client";

import { Button } from "@/components/ui/button";
import { useState } from "react";
import { LuBadgeCheck, LuCheck, LuClock, LuCopy } from "react-icons/lu";

/**
 * The Interac e-Transfer instructions block on the order confirmation page.
 *
 * Shows where to send the e-Transfer (Gemprint's receiving email), the exact
 * amount, the order number to put in the memo, and the auto-deposit note. The
 * status switches from "Awaiting payment" to "Paid" when the order's
 * `paymentStatus` becomes paid (after the operator confirms receipt).
 */
export function InteracInstructions({
  email,
  amountLabel,
  orderNumber,
  paid,
}: {
  email: string;
  amountLabel: string;
  orderNumber: string;
  paid: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const summary = [
    "Interac e-Transfer payment details",
    `Send to: ${email}`,
    `Amount: ${amountLabel}`,
    `Message (memo): ${orderNumber}`,
    "Auto-deposit is on — no security question or answer is needed.",
  ].join("\n");

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section
      aria-labelledby="interac-instructions-heading"
      className="mt-4 rounded-xl border bg-muted/30 p-4 md:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="interac-instructions-heading"
          className="text-base font-bold tracking-tight"
        >
          Pay by Interac e-Transfer
        </h2>
        {paid ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
            <LuBadgeCheck className="size-3.5" aria-hidden="true" />
            Paid
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-semibold text-foreground">
            <LuClock className="size-3.5" aria-hidden="true" />
            Awaiting payment
          </span>
        )}
      </div>

      <p className="mt-2 text-sm text-muted-foreground">
        {paid
          ? "Your e-Transfer has arrived — we've marked your order paid and production starts now."
          : "Send an Interac e-Transfer from your online banking. We mark your order paid when it arrives; production starts then."}
      </p>

      <dl className="mt-4 grid gap-3 text-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">Send to</dt>
          <dd className="font-mono font-semibold break-all">{email}</dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">Amount</dt>
          <dd className="font-bold tabular-nums">{amountLabel}</dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">Message (memo)</dt>
          <dd className="font-mono font-bold">{orderNumber}</dd>
        </div>
      </dl>

      <p className="mt-4 rounded-lg border bg-card p-3 text-sm">
        <strong>Auto-deposit is on</strong> — no security question or answer is
        needed. Put your order number{" "}
        <span className="font-mono font-bold">{orderNumber}</span> in the
        transfer&apos;s message field so we can match your payment.
      </p>

      <Button
        type="button"
        variant="outline"
        onClick={handleCopy}
        className="mt-4 h-10 w-full rounded-lg text-sm font-medium sm:w-auto"
      >
        {copied ? (
          <>
            <LuCheck className="size-4" aria-hidden="true" />
            Copied payment details
          </>
        ) : (
          <>
            <LuCopy className="size-4" aria-hidden="true" />
            Copy payment details
          </>
        )}
      </Button>
    </section>
  );
}

import { isStorefrontEnabled } from "@/lib/storefront";
import { cn } from "@/utils/cn";
import Link from "next/link";
import type { ReactNode } from "react";
import { Heading } from "../heading";

type LinkCardProps = {
  className?: string;
  card: LinkCard;
};

export type LinkCard = {
  title: string;
  description: string;
  icon: ReactNode;
  to?: string;
};

export const LinkCard = ({ card, className }: LinkCardProps) => {
  const rebuild = isStorefrontEnabled();
  const styles = {
    wrapper: cn(
      rebuild
        ? "group relative block rounded-xl border bg-card p-6 transition-colors hover:border-primary/40"
        : "relative select-none overflow-hidden rounded-lg border bg-white p-2 hover:shadow hover:shadow-primary/50",
      className
    ),
  };
  if (card.to) {
    return (
      <Link href={card.to} className={styles.wrapper}>
        <Card card={card} rebuild={rebuild} />
      </Link>
    );
  }
  return (
    <div className={styles.wrapper}>
      <Card card={card} rebuild={rebuild} />
    </div>
  );
};

const Card = ({ card, rebuild }: { card: LinkCard; rebuild: boolean }) =>
  rebuild ? (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-primary">
          {card.icon}
        </span>
        <Heading as="h3" className="mb-0">
          {card.title}
        </Heading>
      </div>

      <p className="text-sm leading-relaxed text-muted-foreground">
        {card.description}
      </p>
    </div>
  ) : (
    <div className="flex flex-col space-y-2 rounded-md p-6">
      <div className="mb-2 flex items-center justify-start gap-2">
        {card.icon}
        <Heading as="h3" className="mb-0">
          {card.title}
        </Heading>
      </div>

      <p className="text-sm leading-relaxed text-muted-foreground">
        {card.description}{" "}
      </p>
    </div>
  );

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

/**
 * Rebuild-kit card primitive: a light paper surface with a cyan icon chip,
 * title and muted description. Tokens re-theme under `.rebuild`.
 */
export const LinkCard = ({ card, className }: LinkCardProps) => {
  const styles = {
    wrapper: cn(
      "group relative block rounded-xl border bg-card p-6 transition-colors hover:border-primary/40",
      className
    ),
  };
  if (card.to) {
    return (
      <Link href={card.to} className={styles.wrapper}>
        <Card card={card} />
      </Link>
    );
  }
  return (
    <div className={styles.wrapper}>
      <Card card={card} />
    </div>
  );
};

const Card = ({ card }: { card: LinkCard }) => (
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
);

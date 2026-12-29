"use client";
import { captureEvent } from "@/lib/capture";
import { StorefrontLink } from "@/components/storefront-link";
import { Button, type ButtonProps } from "../ui";

type PostHogEvent = "contact us click" | "see the products click";

type PostHogButtonProps = ButtonProps & {
  url: string;
  eventName: PostHogEvent;
  text: string;
};

export const PostHogButton = ({
  text,
  url,
  eventName,
  ...rest
}: PostHogButtonProps) => {
  return (
    <Button {...rest} asChild onClick={() => captureEvent(eventName)}>
      <StorefrontLink href={url}>{text}</StorefrontLink>
    </Button>
  );
};

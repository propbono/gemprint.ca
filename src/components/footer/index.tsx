"use client";
import { cn } from "@/utils/cn";
import { ADDRESS, PHONE_DISPLAY, PHONE_TEL } from "@/utils/constants";
import posthog from "posthog-js";
import { Container } from "../container";

type FooterProps = {
  links?: {
    title: string;
    href: string;
  }[];
  className?: string;
};

export const Footer = ({ links, className }: FooterProps) => {
  const year = new Date().getFullYear();
  return (
    <footer
      className={cn("bg-foreground text-lg text-primary-foreground", className)}
    >
      <Container className="flex flex-col-reverse items-center gap-4 py-6 md:flex-row md:justify-between lg:py-6">
        <div className="flex flex-col items-center gap-1">
          <div>© 2017-{year} Gemprint</div>
          <address className="text-base not-italic opacity-90">
            {ADDRESS}
          </address>
          <a
            className="text-base opacity-90 hover:text-cyan-300"
            href={`tel:${PHONE_TEL}`}
          >
            {PHONE_DISPLAY}
          </a>
        </div>
        {links && (
          <div>
            <ul className="mb-3 flex flex-col items-center md:mb-0 md:flex-row md:justify-end">
              {links.map((link) => (
                <li
                  key={link.href}
                  className="text-decoration-none my-2 hover:text-cyan-300 md:my-0 md:ml-4 md:before:mr-4 md:before:opacity-40 md:before:content-['/']"
                >
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() =>
                      posthog.capture("social link click", {
                        $current_url: link.href,
                      })
                    }
                  >
                    {link.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Container>
    </footer>
  );
};

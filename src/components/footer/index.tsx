"use client";

import { captureEvent } from "@/lib/capture";
import { cn } from "@/utils/cn";
import {
  ADDRESS,
  EMAIL,
  OPENING_HOURS_DISPLAY,
  PHONE_DISPLAY,
  PHONE_TEL,
} from "@/utils/constants";
import Image from "next/image";
import { StorefrontLink } from "@/components/storefront-link";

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
    <footer className={cn("bg-foreground text-primary-foreground", className)}>
      <div className="mx-auto w-full max-w-[var(--container-max)] px-[var(--container-px)] py-12 lg:py-16">
        <div className="flex flex-col items-center gap-10 lg:flex-row lg:items-start lg:justify-between lg:gap-8">
          <div className="flex flex-col items-center gap-6 lg:items-start">
            <Image
              alt="Logo of Gemprint - experts in print"
              src="/images/gemprint-logo-reversed.svg"
              title="Gemprint"
              width={200}
              height={40}
            />
            <address className="text-base not-italic opacity-90">
              {ADDRESS}
            </address>
            <p className="text-base opacity-90">{OPENING_HOURS_DISPLAY}</p>
          </div>

          <div className="flex flex-col items-center gap-4 lg:items-end lg:text-right">
            <a
              className="break-all text-base font-semibold underline-offset-4 hover:text-cyan-300 hover:underline"
              href={`mailto:${EMAIL}`}
            >
              {EMAIL}
            </a>
            <a
              className="text-base opacity-90 hover:text-cyan-300"
              href={`tel:${PHONE_TEL}`}
            >
              {PHONE_DISPLAY}
            </a>
            {links && (
              <ul className="flex flex-col items-center gap-2 text-base lg:flex-row lg:justify-end">
                {links.map((link) => (
                  <li
                    key={link.href}
                    className="my-1 hover:text-cyan-300 lg:my-0 lg:ml-4 lg:before:mr-4 lg:before:opacity-40 lg:before:content-['/']"
                  >
                    {link.href.startsWith("/") ? (
                      <StorefrontLink href={link.href}>
                        {link.title}
                      </StorefrontLink>
                    ) : (
                      <a
                        href={link.href}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() =>
                          captureEvent("social link click", {
                            $current_url: link.href,
                          })
                        }
                      >
                        {link.title}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <p className="mt-10 border-t border-primary-foreground/25 pt-6 text-xs opacity-80">
          © 2017–{year} Gemprint
        </p>
      </div>
    </footer>
  );
};

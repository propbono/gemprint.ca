import type { SVGProps } from "react";

/**
 * Compact Gemprint gem mark for the Payload admin navigation
 * (`admin.components.graphics.Icon`).
 *
 * Payload renders this inside the 18x18 `.step-nav__home` slot, where the full
 * wordmark would be illegible; cropping the logo to the gem mark keeps it
 * readable at that size and the stroke inherits `currentColor` so it inverts
 * with the admin theme.
 */
export function GemprintIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      aria-label="Gemprint"
      fill="none"
      height="100%"
      role="img"
      viewBox="1 1.5 32 25"
      width="100%"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      <polyline
        fill="none"
        points="21.9 18.6 12.9 9.6 12.9 9.6 21.7 9.6 26.4 14.3 26.4 14.3 18.1 22.5 18.1 22.5 17.5 23.1 4 9.7 4 9.5 9.5 4 24.4 4 30.8 10.4"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeMiterlimit={10}
        strokeWidth={3}
      />
    </svg>
  );
}

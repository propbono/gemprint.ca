import { render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";

import { GemprintIcon } from "./gemprint-icon";
import { GemprintLogo } from "./gemprint-logo";

/** Payload renders custom admin components with serverProps (payload, i18n, …). */
type ServerPropsComponent = (props: Record<string, unknown>) => ReactElement;

describe("GemprintLogo", () => {
  it("renders an accessible Gemprint wordmark at the admin logo size", () => {
    render(<GemprintLogo />);
    const logo = screen.getByRole("img", { name: "Gemprint" });
    expect(logo.getAttribute("viewBox")).toBe("0 0 170 30");
    expect(logo.getAttribute("height")).toBe("40");
    expect(logo.getAttribute("fill")).toBe("currentColor");
  });

  it("keeps the brand blue accent path while inheriting the theme colour", () => {
    const { container } = render(<GemprintLogo />);
    expect(container.querySelector('path[fill="#00aeef"]')).not.toBeNull();
    const gem = container.querySelector("polyline");
    expect(gem?.getAttribute("stroke")).toBe("currentColor");
  });

  it("ignores Payload's server props instead of spreading them onto the svg", () => {
    // Forwarding payload/i18n/permissions to a DOM element breaks rendering.
    const Logo = GemprintLogo as unknown as ServerPropsComponent;
    render(
      <Logo payload={{ id: "x" }} i18n={{ t: () => "x" }} permissions={{}} />
    );
    const logo = screen.getByRole("img", { name: "Gemprint" });
    expect(logo.getAttribute("payload")).toBeNull();
    expect(logo.getAttribute("i18n")).toBeNull();
  });
});

describe("GemprintIcon", () => {
  it("renders the compact Gemprint gem mark for the navigation", () => {
    const { container } = render(<GemprintIcon />);
    const icon = screen.getByRole("img", { name: "Gemprint" });
    expect(icon.getAttribute("width")).toBe("100%");
    expect(icon.getAttribute("height")).toBe("100%");
    const gem = container.querySelector("polyline");
    expect(gem).not.toBeNull();
    expect(gem?.getAttribute("stroke")).toBe("currentColor");
  });

  it("ignores Payload's server props instead of spreading them onto the svg", () => {
    const Icon = GemprintIcon as unknown as ServerPropsComponent;
    render(<Icon payload={{ id: "x" }} i18n={{ t: () => "x" }} />);
    const icon = screen.getByRole("img", { name: "Gemprint" });
    expect(icon.getAttribute("payload")).toBeNull();
    expect(icon.getAttribute("i18n")).toBeNull();
  });
});

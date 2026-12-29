import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StorefrontLink } from "./storefront-link";

const prefetch = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch }),
}));

describe("StorefrontLink", () => {
  beforeEach(() => {
    prefetch.mockClear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("prefetches after hovering briefly", () => {
    render(<StorefrontLink href="/print-products">Products</StorefrontLink>);
    const link = screen.getByRole("link", { name: "Products" });

    fireEvent.mouseEnter(link);
    expect(prefetch).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(prefetch).toHaveBeenCalledWith("/print-products");
  });

  it("cancels a pending hover prefetch on mouse leave", () => {
    render(<StorefrontLink href="/about">About</StorefrontLink>);
    const link = screen.getByRole("link", { name: "About" });

    fireEvent.mouseEnter(link);
    fireEvent.mouseLeave(link);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(prefetch).not.toHaveBeenCalled();
  });

  it("prefetches immediately on focus", () => {
    render(<StorefrontLink href="/faq">FAQs</StorefrontLink>);
    fireEvent.focus(screen.getByRole("link", { name: "FAQs" }));
    expect(prefetch).toHaveBeenCalledWith("/faq");
  });

  it("does not prefetch external links", () => {
    render(
      <StorefrontLink href="https://example.com">External</StorefrontLink>
    );
    const link = screen.getByRole("link", { name: "External" });
    fireEvent.focus(link);
    fireEvent.mouseEnter(link);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(prefetch).not.toHaveBeenCalled();
  });
});

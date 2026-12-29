import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { MobileHeaderSearch } from "./mobile-header-search";
import { SearchCatalogueProvider } from "./search-catalogue";
import { SearchForm } from "./search-form";
import { DESKTOP_SEARCH_QUERY, useIsDesktop } from "./use-is-desktop";

let matches = false;
let changeListener: (() => void) | null = null;

function setMatchMedia(isDesktop: boolean) {
  matches = isDesktop;
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      get matches() {
        return query === DESKTOP_SEARCH_QUERY ? matches : false;
      },
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: (event: string, listener: () => void) => {
        if (event === "change") changeListener = listener;
      },
      removeEventListener: (event: string, listener: () => void) => {
        if (event === "change" && changeListener === listener) {
          changeListener = null;
        }
      },
      dispatchEvent: () => false,
    }),
  });
}

function renderHeaderSearch() {
  return render(
    <SearchCatalogueProvider categories={[]}>
      <SearchForm />
      <MobileHeaderSearch />
    </SearchCatalogueProvider>
  );
}

function UseIsDesktopProbe() {
  const isDesktop = useIsDesktop();
  return <div data-testid="is-desktop">{String(isDesktop)}</div>;
}

describe("header search breakpoint gating", () => {
  afterEach(() => {
    changeListener = null;
  });

  it("mounts only the desktop pill combobox at the md breakpoint", () => {
    setMatchMedia(true);
    renderHeaderSearch();

    expect(document.getElementById("header-search")).toBeInTheDocument();
    expect(
      document.getElementById("mobile-header-search")
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
  });

  it("mounts only the mobile combobox below the md breakpoint", () => {
    setMatchMedia(false);
    renderHeaderSearch();

    expect(document.getElementById("mobile-header-search")).toBeInTheDocument();
    expect(document.getElementById("header-search")).not.toBeInTheDocument();
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
  });

  it("reports desktop from useIsDesktop via matchMedia", () => {
    setMatchMedia(true);
    render(<UseIsDesktopProbe />);

    expect(screen.getByTestId("is-desktop")).toHaveTextContent("true");
  });

  it("reports mobile from useIsDesktop via matchMedia", () => {
    setMatchMedia(false);
    render(<UseIsDesktopProbe />);

    expect(screen.getByTestId("is-desktop")).toHaveTextContent("false");
  });

  it("updates when the desktop media query changes", () => {
    setMatchMedia(false);
    render(<UseIsDesktopProbe />);
    expect(screen.getByTestId("is-desktop")).toHaveTextContent("false");

    act(() => {
      matches = true;
      changeListener?.();
    });

    expect(screen.getByTestId("is-desktop")).toHaveTextContent("true");
  });
});

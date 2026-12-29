import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { SearchCatalogueProvider } from "./search-catalogue";
import { MobileHeaderSearch } from "./mobile-header-search";

function renderSearch() {
  return render(
    <SearchCatalogueProvider categories={[]}>
      <MobileHeaderSearch />
    </SearchCatalogueProvider>
  );
}

describe("MobileHeaderSearch", () => {
  it("surfaces a search combobox in a mobile-only header row targeting /search", () => {
    const { container } = renderSearch();

    const input = screen.getByRole("combobox", { name: "Search products" });
    expect(input).toHaveAttribute("name", "q");
    expect(input.closest("form")).toHaveAttribute("action", "/search");
    expect(input.closest("form")).toHaveAttribute("method", "get");

    expect(container.firstElementChild?.className).toContain("md:hidden");
  });
});

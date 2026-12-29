import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  prefetch: vi.fn(),
  captureEvent: vi.fn(),
  urlQuery: "",
  suspendUrlQuery: false,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, prefetch: mocks.prefetch }),
  useSearchParams: () => {
    if (mocks.suspendUrlQuery) {
      // Mirrors the prerender bailout of useSearchParams() on a cached page.
      throw new Promise<never>(() => {});
    }
    return new URLSearchParams(mocks.urlQuery ? `q=${mocks.urlQuery}` : "");
  },
}));

vi.mock("@/lib/capture", () => ({
  captureEvent: mocks.captureEvent,
}));

import { SEARCH_DEBOUNCE_MS, SearchCombobox } from "./search-combobox";

type TestProduct = {
  slug: string;
  name: string;
  description: string | null;
  image: string | null;
  fromPrice: number | null;
};

type TestCategory = {
  slug: string;
  name: string;
  blurb: string | null;
  image: string | null;
  fromPrice: number | null;
  featured: boolean;
  products: TestProduct[];
};

function product(slug: string, name: string, fromPrice = 49): TestProduct {
  return {
    slug,
    name,
    description: null,
    image: `/images/products/${slug}.webp`,
    fromPrice,
  };
}

const CATEGORIES: TestCategory[] = [
  {
    slug: "business-cards",
    name: "Business Cards",
    blurb: "Matte, gloss UV & laminated",
    image: "/images/categories/business-cards.webp",
    fromPrice: 19,
    featured: true,
    products: [
      product("business-cards-16pt-aq", "Business Cards 16pt + AQ", 49),
      product("business-cards-16pt-uv", "Business Cards 16pt + UV", 59),
      product("business-cards-14pt-aq", "Business Cards 14pt + AQ", 39),
    ],
  },
  {
    slug: "flyers",
    name: "Flyers",
    blurb: "Full colour, single or double sided",
    image: "/images/categories/flyers.webp",
    fromPrice: 29,
    featured: true,
    products: [
      product("flyers-100lb-gloss-text", "Flyers 100lb Gloss Text", 29),
      product("flyers-100lb-matte", "Flyers 100lb + Matte Finish", 39),
    ],
  },
];

function renderCombobox(
  props: {
    initialQuery?: string;
    focusOnMount?: boolean;
    onNavigate?: () => void;
    onEscape?: () => void;
  } = {}
) {
  return render(<SearchCombobox categories={CATEGORIES} {...props} />);
}

function combobox(): HTMLInputElement {
  return screen.getByRole("combobox", {
    name: "Search products",
  }) as HTMLInputElement;
}

function typeQuery(
  input: HTMLInputElement,
  value: string,
  settle = true
): void {
  fireEvent.change(input, { target: { value } });
  if (!settle) return;
  act(() => {
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
  });
}

function focusOut(target: Element, relatedTarget: Element | null) {
  const event = new FocusEvent("focusout", {
    bubbles: true,
    relatedTarget,
  });
  if (event.relatedTarget !== relatedTarget) {
    Object.defineProperty(event, "relatedTarget", { value: relatedTarget });
  }
  act(() => {
    target.dispatchEvent(event);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.urlQuery = "";
  mocks.suspendUrlQuery = false;
});

describe("SearchCombobox prerender shell", () => {
  it("renders the combobox markup even while the q-param read suspends", () => {
    mocks.suspendUrlQuery = true;
    renderCombobox();

    // The no-JS GET form is part of the prerendered combobox itself, so cached
    // pages no longer emit a fallback form that swaps after hydration.
    const input = combobox();
    expect(input).toHaveAttribute("name", "q");
    expect(input.closest("form")).toHaveAttribute("action", "/search");
    expect(input.closest("form")).toHaveAttribute("method", "get");
  });
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("SearchCombobox basics", () => {
  it("renders an accessible combobox inside a GET form targeting /search", () => {
    renderCombobox();

    const input = combobox();
    expect(input).toHaveAttribute("name", "q");
    expect(input).toHaveAttribute("maxlength", "100");
    expect(input).toHaveAttribute("aria-autocomplete", "list");
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(input).toHaveAttribute("autocomplete", "off");

    const form = input.closest("form");
    expect(form).toHaveAttribute("action", "/search");
    expect(form).toHaveAttribute("method", "get");
  });

  it("echoes the q URL param into the field", () => {
    mocks.urlQuery = "flyers";
    renderCombobox();
    expect(combobox().value).toBe("flyers");
  });

  it("caps an overlong q URL param and initialQuery at maxLength", () => {
    mocks.urlQuery = "f".repeat(500);
    renderCombobox();
    expect(combobox().value).toBe("f".repeat(100));

    renderCombobox({ initialQuery: "i".repeat(500) });
    const inputs = screen.getAllByRole("combobox", {
      name: "Search products",
    }) as HTMLInputElement[];
    expect(inputs[1].value).toBe("i".repeat(100));
  });

  it("lets an explicit initialQuery override the URL param and focuses on mount with a fine pointer", () => {
    mocks.urlQuery = "flyers";
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === "(pointer: fine)",
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    try {
      renderCombobox({ initialQuery: "16pt", focusOnMount: true });
      const input = combobox();
      expect(input.value).toBe("16pt");
      expect(document.activeElement).toBe(input);
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("skips autofocus on a coarse pointer (touch) so the soft keyboard stays closed", () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    try {
      renderCombobox({ initialQuery: "16pt", focusOnMount: true });
      const input = combobox();
      expect(document.activeElement).not.toBe(input);
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});

describe("SearchCombobox typeahead dropdown", () => {
  it("opens on typing and lists matched products with name, category and from-price", () => {
    renderCombobox();
    typeQuery(combobox(), "16pt");

    expect(combobox()).toHaveAttribute("aria-expanded", "true");
    const options = screen.getAllByRole("option");
    // Two products + the see-all footer row.
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveTextContent("Business Cards 16pt + AQ");
    expect(options[0]).toHaveTextContent("Business Cards · from $49");
    expect(options[0]).toHaveAttribute(
      "href",
      "/print-products/business-cards/business-cards-16pt-aq"
    );
    expect(options[0].querySelector("img")).toHaveAttribute(
      "src",
      "/images/products/business-cards-16pt-aq.webp"
    );
    expect(options[1]).toHaveTextContent("Business Cards 16pt + UV");
    expect(options[2]).toHaveTextContent("See all results for “16pt”");
    expect(options[2]).toHaveAttribute("href", "/search?q=16pt");
  });

  it("lists products before categories, capped at six rows plus see-all", () => {
    renderCombobox();
    typeQuery(combobox(), "gloss");
    let options = screen.getAllByRole("option");
    // Flyers 100lb Gloss Text (product) → Business Cards (category via blurb) → see-all.
    expect(options[0]).toHaveTextContent("Flyers 100lb Gloss Text");
    expect(options[1]).toHaveTextContent("Business Cards");
    expect(options[2]).toHaveTextContent("See all results for “gloss”");

    // "cards" matches 3 products + Business Cards category + Flyers category?
    // (only categories whose text matches) — total rows must stay capped.
    typeQuery(combobox(), "cards");
    options = screen.getAllByRole("option");
    expect(options.length).toBeLessThanOrEqual(7);
    const seeAll = options[options.length - 1];
    expect(seeAll).toHaveTextContent("See all results for “cards”");
  });

  it("shows an inline empty message plus the see-all row for an unmatched query", () => {
    renderCombobox();
    typeQuery(combobox(), "zzzz");

    expect(screen.getByRole("status")).toHaveTextContent(
      "No products match “zzzz”."
    );
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("See all results for “zzzz”");
    expect(options[0]).toHaveAttribute("href", "/search?q=zzzz");
  });

  it("navigates with arrow keys and Enter on the active row", () => {
    renderCombobox();
    const input = combobox();
    typeQuery(input, "16pt");
    const options = screen.getAllByRole("option");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", options[0].id);
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", options[1].id);

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input).toHaveAttribute("aria-activedescendant", options[0].id);

    fireEvent.keyDown(input, { key: "Enter" });
    expect(mocks.push).toHaveBeenCalledWith(
      "/print-products/business-cards/business-cards-16pt-aq"
    );
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(mocks.captureEvent).toHaveBeenCalledWith(
      "search_select",
      expect.objectContaining({
        query_length: 4,
        result_type: "product",
        result_slug: "business-cards-16pt-aq",
      })
    );
  });

  it("wraps keyboard navigation from last row to first and back", () => {
    renderCombobox();
    const input = combobox();
    typeQuery(input, "16pt");
    const options = screen.getAllByRole("option");

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input).toHaveAttribute(
      "aria-activedescendant",
      options[options.length - 1].id
    );
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", options[0].id);
  });

  it("opens the dropdown on ArrowDown when a query is already present", () => {
    renderCombobox();
    const input = combobox();
    typeQuery(input, "flyers");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-activedescendant");
  });

  it("navigates on click of a product row", () => {
    renderCombobox();
    typeQuery(combobox(), "flyers 100lb");
    const options = screen.getAllByRole("option");
    fireEvent.click(options[1]);
    expect(mocks.push).toHaveBeenCalledWith(
      "/print-products/flyers/flyers-100lb-matte"
    );
    expect(mocks.captureEvent).toHaveBeenCalledWith(
      "search_select",
      expect.objectContaining({ result_slug: "flyers-100lb-matte" })
    );
  });

  it("closes on Escape and calls onEscape only when already closed", () => {
    const onEscape = vi.fn();
    renderCombobox({ onEscape });
    const input = combobox();
    typeQuery(input, "flyers");
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onEscape).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it("closes when clicking outside", () => {
    renderCombobox();
    typeQuery(combobox(), "flyers");
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("closes when focus moves outside the combobox", () => {
    renderCombobox();
    const input = combobox();
    typeQuery(input, "flyers");
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    focusOut(input, document.body);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("stays open when focus moves to a row inside the combobox", () => {
    renderCombobox();
    const input = combobox();
    typeQuery(input, "flyers");
    const options = screen.getAllByRole("option");

    focusOut(input, options[0]);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("keeps native link behaviour for modified clicks", () => {
    renderCombobox();
    typeQuery(combobox(), "flyers 100lb");
    const options = screen.getAllByRole("option");
    const event = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      metaKey: true,
    });
    act(() => {
      options[1].dispatchEvent(event);
    });

    expect(event.defaultPrevented).toBe(false);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});

describe("SearchCombobox submit path", () => {
  it("submits to /search?q=… when Enter is pressed with no active row", () => {
    const onNavigate = vi.fn();
    renderCombobox({ onNavigate });
    const input = combobox();
    typeQuery(input, "  business cards ", false);

    fireEvent.submit(input.closest("form") as HTMLFormElement);

    expect(mocks.push).toHaveBeenCalledWith("/search?q=business%20cards");
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("navigates to the see-all row with the keyboard", () => {
    renderCombobox();
    const input = combobox();
    typeQuery(input, "zzzz");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mocks.push).toHaveBeenCalledWith("/search?q=zzzz");
    expect(mocks.captureEvent).toHaveBeenCalledWith("search_select", {
      query_length: 4,
      result_type: "see_all",
    });
  });
});

describe("SearchCombobox prefetch debounce", () => {
  it("keeps matches, dropdown and keyboard navigation live while prefetch waits", () => {
    renderCombobox();
    const input = combobox();

    fireEvent.change(input, { target: { value: "16pt" } });

    // No debounce elapsed: local matches and keyboard nav are immediate.
    expect(input).toHaveAttribute("aria-expanded", "true");
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveTextContent("Business Cards 16pt + AQ");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", options[0].id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mocks.push).toHaveBeenCalledWith(
      "/print-products/business-cards/business-cards-16pt-aq"
    );
    expect(mocks.prefetch).not.toHaveBeenCalled();
  });

  it("fires no prefetch during rapid typing and one after the pause", () => {
    renderCombobox();
    const input = combobox();

    for (const query of [
      "b",
      "bu",
      "bus",
      "busi",
      "busin",
      "busines",
      "business",
    ]) {
      fireEvent.change(input, { target: { value: query } });
      act(() => {
        vi.advanceTimersByTime(30);
      });
      expect(screen.getByRole("listbox")).toBeInTheDocument();
      expect(mocks.prefetch).not.toHaveBeenCalled();
    }

    // 30 ms already elapsed since the last keystroke.
    act(() => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 30);
    });

    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("Business Cards 16pt + AQ");
    expect(options[options.length - 1]).toHaveTextContent(
      "See all results for “business”"
    );
    expect(options[options.length - 1]).toHaveAttribute(
      "href",
      "/search?q=business"
    );
    expect(mocks.prefetch).toHaveBeenCalledTimes(1);
    expect(mocks.prefetch).toHaveBeenCalledWith(
      "/print-products/business-cards/business-cards-16pt-aq"
    );
  });

  it("cancels a pending prefetch when another keystroke arrives", () => {
    renderCombobox();
    const input = combobox();

    fireEvent.change(input, { target: { value: "fl" } });
    act(() => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 10);
    });
    expect(mocks.prefetch).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "flyers" } });
    // Past the first keystroke's original deadline: "fl" must never prefetch.
    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(mocks.prefetch).not.toHaveBeenCalled();
    const options = screen.getAllByRole("option");
    expect(options[options.length - 1]).toHaveTextContent(
      "See all results for “flyers”"
    );

    act(() => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 20);
    });
    expect(mocks.prefetch).toHaveBeenCalledTimes(1);
    expect(mocks.prefetch).toHaveBeenCalledWith(
      "/print-products/flyers/flyers-100lb-gloss-text"
    );
  });

  it("resets the active option when the query changes", () => {
    renderCombobox();
    const input = combobox();

    typeQuery(input, "16pt");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant");

    typeQuery(input, "flyers");
    expect(input).not.toHaveAttribute("aria-activedescendant");
    const options = screen.getAllByRole("option");
    expect(options.every((option) => option.ariaSelected !== "true")).toBe(
      true
    );
  });

  it("submits the latest keystroke to /search before the debounce settles", () => {
    renderCombobox();
    const input = combobox();

    typeQuery(input, "business cards", false);
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(mocks.push).toHaveBeenCalledWith("/search?q=business%20cards");
  });
});

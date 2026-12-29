import "@testing-library/jest-dom/vitest";
import { vi } from "vitest";

vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  return {
    ...actual,
    useRouter: () => ({
      back: () => {},
      forward: () => {},
      refresh: () => {},
      push: () => {},
      replace: () => {},
      prefetch: () => {},
    }),
  };
});

// jsdom-only shims; skipped for unit tests that opt into the node environment.
if (typeof window !== "undefined") {
  // jsdom doesn't implement matchMedia; embla-carousel requires it
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });

  // jsdom doesn't implement IntersectionObserver; embla-carousel requires it
  class IntersectionObserverMock {
    observe = () => null;
    unobserve = () => null;
    disconnect = () => null;
  }
  Object.defineProperty(window, "IntersectionObserver", {
    writable: true,
    value: IntersectionObserverMock,
  });

  // jsdom doesn't implement ResizeObserver; embla-carousel may require it
  class ResizeObserverMock {
    observe = () => null;
    unobserve = () => null;
    disconnect = () => null;
  }
  Object.defineProperty(window, "ResizeObserver", {
    writable: true,
    value: ResizeObserverMock,
  });
}

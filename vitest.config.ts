import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    passWithNoTests: true,
    // The Playwright E2E suite lives in `e2e/` and uses its own runner
    // (`@playwright/test`); vitest must never discover those `*.spec.ts` files.
    // `**/node_modules/**` and `**/.git/**` are Vitest's defaults, restated so
    // the addition of `e2e/**` does not silently drop them.
    exclude: ["**/node_modules/**", "**/.git/**", "e2e/**"],
    coverage: {
      // Floors just below the current baseline (~83.3% statements, ~85.2%
      // lines, ~72.9% branches, ~86.5% functions) so coverage cannot silently
      // regress. Only enforced when coverage runs (`npm run test:coverage`).
      // Vitest 5's AST-aware v8 coverage counts branches more strictly than
      // Vitest 3, so the baseline was re-measured with the new provider.
      thresholds: {
        statements: 80,
        branches: 69,
        functions: 82,
        lines: 81,
      },
    },
  },
  resolve: {
    alias: {
      // `@/images/*` maps to `public/images/*` in tsconfig (static assets).
      "@/images": resolve(__dirname, "./public/images"),
      "@": resolve(__dirname, "./src"),
    },
  },
});

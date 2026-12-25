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
    coverage: {
      // Floors just below the current baseline (~73.75% statements/lines,
      // ~79.0% branches, ~84.8% functions) so coverage cannot silently
      // regress. Only enforced when coverage runs (`npm run test:coverage`).
      thresholds: {
        statements: 70,
        branches: 75,
        functions: 80,
        lines: 70,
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

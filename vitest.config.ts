import { defineConfig } from "vitest/config";
// testTimeout: the first test that loads every faculty's curriculum data
// (src/data/registry.ts) takes several seconds when all files run at once.
export default defineConfig({
  test: { include: ["tests/**/*.test.{ts,js}"], testTimeout: 30000 },
});

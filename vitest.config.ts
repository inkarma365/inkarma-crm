import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    // Several suites hash, solve proof-of-work or import whole route graphs; 5 s is too tight on a loaded machine.
    testTimeout: 30_000,
    execArgv: ["--disable-warning=ExperimentalWarning"],
    include: ["tests/unit/**/*.test.ts"],
  },
});

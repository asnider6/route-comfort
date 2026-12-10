import { defineConfig } from "vitest/config";

// Workspace packages resolve to their source through the "source" export condition, in both the node and the browser-like (happy-dom) environments.
export default defineConfig({
  resolve: { conditions: ["source"] },
  ssr: { resolve: { conditions: ["source"] } },
  test: {
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
  },
});

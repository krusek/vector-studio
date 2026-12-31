import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { defineConfig } from "vite";

const nodeExternals = [
  ...builtinModules,
  ...builtinModules.map((mod) => `node:${mod}`),
];

export default defineConfig({
  build: {
    target: "node22",
    outDir: "dist-cli",
    emptyOutDir: true,
    sourcemap: false,
    minify: false,
    ssr: resolve(__dirname, "src/cli/index.ts"),
    rollupOptions: {
      external: [...nodeExternals, "@resvg/resvg-js"],
      output: {
        format: "es",
        entryFileNames: "vstudio.mjs",
      },
    },
  },
  ssr: {
    noExternal: true,
    external: ["@resvg/resvg-js"],
  },
});

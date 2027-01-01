import { defineConfig } from "vite";

// Per @anomaorg/anoma-app-sdk README: arm-bindings locates its WASM binary
// relative to import.meta.url, so it must be excluded from dev pre-bundling.
export default defineConfig({
  base: "./",
  optimizeDeps: { exclude: ["@anomaorg/arm-bindings"] },
  build: { target: "es2022" },
});

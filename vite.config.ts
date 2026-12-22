import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./", // le dossier dist/ fonctionne à n'importe quelle adresse
  worker: {
    format: "es",
    // LibreDWG cherche son .wasm par son nom exact : pas d'empreinte dans le nom.
    rollupOptions: { output: { assetFileNames: (a) => (a.names?.[0]?.endsWith(".wasm") ? "assets/[name][extname]" : "assets/[name]-[hash][extname]") } },
  },
  optimizeDeps: { exclude: ["@mlightcad/libredwg-web"] },
  build: { chunkSizeWarningLimit: 1000 },
  test: { include: ["tests/**/*.test.ts"] },
});

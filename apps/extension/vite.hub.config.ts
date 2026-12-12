import { resolve } from "node:path"
import { defineConfig } from "vite"

// Content script do Olist Hub (vínculo automático dos anúncios novos), num arquivo próprio.
export default defineConfig({
  publicDir: false,
  build: {
    sourcemap: false,
    emptyOutDir: false,
    outDir: resolve(import.meta.dirname, "dist/assets"),
    rollupOptions: {
      input: resolve(import.meta.dirname, "src/hub-content.ts"),
      output: { format: "iife", inlineDynamicImports: true, entryFileNames: "hub-content.js" },
    },
  },
})

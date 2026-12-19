import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@shared": path.resolve(import.meta.dirname, "./shared"),
    },
  },
  server: {
    watch: {
      ignored: ["**/storage/**"],
    },
  },
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
  },
});

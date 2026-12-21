import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";

export default defineConfig({
  root: resolve(__dirname),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
  build: {
    outDir: resolve(__dirname, "dist"),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom", "react-dom/client", "react/jsx-runtime"],
          "base-ui": ["@base-ui/react"],
          icons: ["lucide-react"],
        },
      },
    },
  },
  server: {
    port: 5179,
    proxy: {
      "/api": "http://127.0.0.1:24310",
    },
  },
});

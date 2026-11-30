import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      useCredentials: true, // send cookies with the manifest request, so a login proxy (Authelia) lets it through
      manifest: {
        name: "Ledger",
        short_name: "Ledger",
        description: "Expense tracker",
        start_url: "/",
        display: "standalone",
        background_color: "#f6f6f3",
        theme_color: "#f6f6f3",
        icons: [
          { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
        ],
        shortcuts: [{ name: "New entry", url: "/?add=1" }],
      },
      workbox: {
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        globPatterns: ["**/*.{js,css,html,svg,png,woff2,webmanifest}"],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  server: { proxy: { "/api": "http://127.0.0.1:8001" } },
  test: { environment: "node", setupFiles: ["fake-indexeddb/auto"] },
} as never);

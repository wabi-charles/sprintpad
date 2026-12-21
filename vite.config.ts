import { VitePWA } from "vite-plugin-pwa";
import { defineConfig } from "vitest/config";

export default defineConfig({
  server: { port: 5183 },
  plugins: [
    // Pad paths (/happy) need no plugin: the Worker serves index.html for any
    // path without a file behind it (not_found_handling in wrangler.toml).
    VitePWA({
      // A list you cannot open without a network is not a list you can rely
      // on. autoUpdate so a deploy is picked up on the next load rather than
      // stranding anyone on a cached build.
      registerType: "autoUpdate",
      // globPatterns below already picks up every icon; letting the plugin add
      // them again only lists each one twice in the precache.
      includeManifestIcons: false,
      manifest: {
        name: "Sprintpad",
        short_name: "Sprintpad",
        description: "A keyboard-first focus notepad. Plan in seconds, focus on one thing.",
        start_url: "/",
        display: "standalone",
        background_color: "#fbfaf8",
        theme_color: "#1c1a17",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,png,svg}"],
        // Every pad path is the same app, served from the cached shell.
        navigateFallback: "/index.html",
      },
    }),
  ],
  test: {
    // Most suites are pure logic; the wiring suites opt into a DOM with a
    // `@vitest-environment jsdom` docblock.
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});

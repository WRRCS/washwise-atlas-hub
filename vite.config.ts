// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, nitro (build-only using cloudflare as a default target),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { VitePWA } from "vite-plugin-pwa";
import { loadEnv } from "vite";
import path from "node:path";

Object.assign(process.env, loadEnv(process.env.NODE_ENV || "development", process.cwd(), ""));

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    resolve: { alias: {
      "entities/lib/decode.js": path.resolve("node_modules/entities/lib/decode.js"),
      "entities/lib/encode.js": path.resolve("node_modules/entities/lib/encode.js"),
      "entities": path.resolve("node_modules/entities"),
    } },
    plugins: [
      VitePWA({
        registerType: "autoUpdate",
        injectRegister: null,
        filename: "sw.js",
        outDir: "dist/client",
        devOptions: { enabled: false },
        includeAssets: ["favicon.png", "wrrc-apple-touch-icon.png", "offline.html"],
        manifest: false, // we ship our own public/manifest.webmanifest
        workbox: {
          navigateFallback: null,
          navigateFallbackDenylist: [
            /^\/_serverFn\//,
            /^\/api\//,
            /^\/~oauth/,
            /^\/push-sw\.js$/,
          ],
          globPatterns: ["**/*.{js,css,html,svg,png,ico,webmanifest}"],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          runtimeCaching: [
            {
              urlPattern: ({ request, sameOrigin }) =>
                sameOrigin && request.mode === "navigate" && !new URL(request.url).pathname.startsWith("/~oauth") && !new URL(request.url).pathname.startsWith("/api/"),
              handler: "NetworkFirst",
              options: {
                networkTimeoutSeconds: 4,
              },
            },
            {
              urlPattern: ({ request, sameOrigin }) =>
                sameOrigin &&
                ["style", "script", "worker", "font"].includes(request.destination) && /[-.][a-zA-Z0-9_-]{8,}\.(js|css|woff2?)$/.test(new URL(request.url).pathname),
              handler: "CacheFirst",
              options: { cacheName: "atlas-assets" },
            },
          ],
        },
      }),
    ],
  },
});

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// Ports: PocketBase = base, Vite dev = base + 1, preview (Playwright) = base + 2.
const base = Number(process.env.SUMLIFE_PORT_BASE ?? 8090);
const pocketbaseUrl = process.env.SUMLIFE_PB_URL ?? `http://127.0.0.1:${base}`;

// The app always talks to PocketBase on its own origin (in production PocketBase serves the
// built files). In dev/preview the API paths are proxied.
const proxy = {
  '/api': { target: pocketbaseUrl, changeOrigin: true },
  '/_': { target: pocketbaseUrl, changeOrigin: true },
};

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // ADR-0050: a new worker waits for the user's "Neu laden" (no automatic reload)
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        id: '/',
        name: 'Sumlife',
        short_name: 'Sumlife',
        description:
          'Ernährungstagebuch: Essen schnell erfassen und mit deinen Zielen vergleichen.',
        lang: 'de',
        dir: 'ltr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#f4f6f8',
        theme_color: '#f4f6f8',
        categories: ['health', 'food', 'lifestyle'],
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        // wasm: zxing barcode decoder (T06), precached so scanning works offline
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,woff2,wasm}'],
        // T13: push + notificationclick handlers (apps/web/public/push-sw.js)
        importScripts: ['push-sw.js'],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/_\//],
        cleanupOutdatedCaches: true,
        // first install takes control right away; updates wait (no skipWaiting, ADR-0050)
        clientsClaim: true,
      },
      devOptions: { enabled: false },
    }),
  ],
  server: { host: '127.0.0.1', port: base + 1, strictPort: true, proxy },
  preview: { host: '127.0.0.1', port: base + 2, strictPort: true, proxy },
  build: { target: 'es2022', sourcemap: false },
});

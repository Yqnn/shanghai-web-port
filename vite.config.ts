import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// Relative base so the build works from any GitHub Pages path.
export default defineConfig({
  base: './',
  build: {
    outDir: 'docs',
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Shanghai 2.0',
        short_name: 'Shanghai',
        description: 'Shanghai 2.0 — accurate browser port of the 1989 Macintosh classic',
        display: 'standalone',
        orientation: 'landscape',
        background_color: '#000000',
        theme_color: '#000000',
        icons: [
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,ico,webmanifest,ttf,svg}'],
        globIgnores: ['audio/**'],
        runtimeCaching: [
          {
            urlPattern: /audio\/.*\.(?:wav|json)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'shanghai-audio',
              expiration: { maxEntries: 32 },
            },
          },
        ],
        navigateFallback: null,
        cleanupOutdatedCaches: true,
      },
    }),
  ],
});

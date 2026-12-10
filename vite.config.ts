import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// To rename the app on phones, change `name` and `short_name` below.
// `short_name` is the label under the home-screen icon.
const THEME_COLOR = '#2F6B12' // leaf green from the bird logo; keep in step with index.html

export default defineConfig({
  // The whole app is one ~530 kB file (150 kB over the wire), fine for this size.
  build: { chunkSizeWarningLimit: 700 },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Zypher',
        short_name: 'Zypher',
        description: 'Farm-direct organic produce, straight from the farmer to your community group.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: THEME_COLOR,
        // The icons sit on white, so the splash screen is white too.
        background_color: '#FFFFFF',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Only the app's own files are cached. There is no runtimeCaching, so
        // orders, stock and every other Supabase call always go to the network.
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        // The phone keeps its own copy of the install icons; caching them here only slows the first visit.
        globIgnores: ['icons/icon-512.png', 'icons/maskable-512.png'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/auth/, /^\/rest/, /^\/storage/, /^\/functions/],
      },
    }),
  ],
})

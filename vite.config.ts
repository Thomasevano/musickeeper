import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import adonisjs from '@adonisjs/vite/client'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { boneyardPlugin } from 'boneyard-js/vite'

export default defineConfig({
  build: {},
  define: {},
  plugins: [
    svelte(),
    adonisjs({
      entryPoints: ['inertia/app.ts'],
      serverEntryPoints: ['inertia/ssr.ts'],
      reload: ['resources/views/**/*.edge'],
    }),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      // Output SW to public/ (root) so SW has full scope
      outDir: 'public',
      buildBase: '/',
      // Use our own manifest file in public/ instead of generating one
      manifest: false,
      // Use injectManifest for custom service worker
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      injectManifest: {
        // Scan relative to the worker in public/, before Adonis copies it to build/.
        // Client bundles are flat; assets/server/ contains the SSR bundles.
        // Only Vite bundles have content hashes in their filenames.
        dontCacheBustURLsMatching: /^assets\//,
        globPatterns: [
          'assets/*.{js,css,woff,woff2}',
          'landing/*.{jpg,png}',
          'landing/fonts/*.woff2',
          'manifest.webmanifest',
          'favicon.ico',
          'musickeeper.svg',
          'blank-album.svg',
          '{apple-touch-icon-*,maskable-icon-*,pwa-*}.png',
        ],
      },
      devOptions: {
        enabled: true,
      },
    }),
    boneyardPlugin(),
  ],

  /**
   * Define aliases for importing modules from
   * your frontend code
   */
  resolve: {
    alias: {
      '~/': `${import.meta.dirname}/inertia/`,
      '$lib': path.resolve('./inertia/lib'),
      '$components': path.resolve('./inertia/components'),
      '$helpers': path.resolve('./inertia/lib/helpers'),
    },
  },
})

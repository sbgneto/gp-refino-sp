/**
 * Build do app para SharePoint: um único bundle IIFE (`dist/gp-pessoal.js`) que
 * roda dentro de um Shadow DOM numa página do site (web part Script Editor).
 *
 * NÃO há plugin de "trocar supabase": o módulo `supabase.ts` da raiz JÁ é o
 * banco em memória. O CSS (Tailwind) é embutido no bundle; nada é servido à
 * parte. `vite dev` sobe a página `index.html` para desenvolver fora do SharePoint.
 */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-ignore — config JS sem declaração de tipos
import configTailwind from './tailwind.config.js';

const RAIZ = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: './',
  define: {
    __APP_BUILD_ID__: JSON.stringify(0),
    __APP_VERSION__: JSON.stringify('gp-refino-sp'),
    'process.env.NODE_ENV': JSON.stringify('production'),
    global: 'globalThis',
  },
  css: {
    postcss: {
      plugins: [
        tailwindcss({
          ...configTailwind,
          content: [
            path.join(RAIZ, 'local/**/*.{ts,tsx,html}'),
            path.join(RAIZ, 'components/**/*.{ts,tsx}'),
            path.join(RAIZ, 'hooks/**/*.{ts,tsx}'),
            path.join(RAIZ, 'utils/**/*.{ts,tsx}'),
            path.join(RAIZ, 'index.html'),
          ],
        }),
        autoprefixer(),
      ],
    },
  },
  build: {
    outDir: path.join(RAIZ, 'dist'),
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    chunkSizeWarningLimit: 10_000,
    modulePreload: false,
    lib: {
      entry: path.join(RAIZ, 'local/sharepoint/main-sp.tsx'),
      formats: ['iife'],
      name: 'GPPessoalSP',
      fileName: () => 'gp-pessoal.js',
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
        banner: 'window.process=window.process||{env:{NODE_ENV:"production"}};window.global=window.global||window;',
      },
    },
  },
});

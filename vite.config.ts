import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { META_CSP, SECURITY_HEADERS } from './security-headers';

/** Production only: the dev server relies on inline scripts and styles for hot reload. */
function cspMetaTag(): Plugin {
  return {
    name: 'csp-meta-tag',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: META_CSP },
        injectTo: 'head-prepend',
      },
    ],
  };
}

export default defineConfig({
  plugins: [react(), cspMetaTag()],
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['@embedpdf/pdfium'],
    // Only imported by the worker, so Vite would find them late and reload the page mid-use.
    include: ['@cantoo/pdf-lib', 'opentype.js'],
  },
  preview: {
    headers: SECURITY_HEADERS,
  },
});

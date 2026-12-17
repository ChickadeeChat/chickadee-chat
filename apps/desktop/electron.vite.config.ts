import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

// main and preload externalize only package.json `dependencies` (electron-vite's default), so whatever the
// bundles inline (the workspace packages, fonts) is a devDependency and electron-builder does not ship it twice.
export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: {
        '@renderer': resolve(__dirname, 'src/renderer/src'),
      },
    },
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'src/renderer/index.html'),
      },
    },
    server: { headers: { 'Document-Policy': 'include-js-call-stacks-in-crash-reports' } },
    plugins: [react()],
  },
});

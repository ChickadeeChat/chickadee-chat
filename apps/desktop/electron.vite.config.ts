import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  main: {
    // Bundle the workspace packages (their entries are .ts) instead of
    // externalizing them, so main can import runtime values (ICE servers) and
    // run the signaling server in-process. `ws`, which @chickadee/signaling
    // imports, stays external and ships in node_modules.
    plugins: [externalizeDepsPlugin({ exclude: ['@chickadee/shared', '@chickadee/signaling'] })],
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ['@chickadee/shared'] })],
  },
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
    plugins: [react()],
  },
});

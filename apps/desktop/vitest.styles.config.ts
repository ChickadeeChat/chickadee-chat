import { defineConfig } from 'vitest/config';

// Style-snapshot fixture only (npm run snapshot:styles); `npm test` never includes it.
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['src/**/*.surfaces.tsx'],
    testTimeout: 120_000,
  },
});

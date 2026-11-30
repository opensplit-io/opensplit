import { defineConfig } from 'vitest/config';

// Unit tests for the web app's pure logic. They run in Node, without the
// Worker: vite.config.ts (with the Cloudflare plugin) is not loaded here.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});

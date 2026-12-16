// The engine's tests run in Node (no browser): npm run test:engine
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['engine-tests/**/*.spec.ts'],
    environment: 'node',
    testTimeout: 60_000,
  },
});

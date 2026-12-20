// End-to-end tests of the production build in a real browser: npm run e2e
// (builds with the GitHub Pages base href first, then serves dist/ under /LogicSim/).
import { defineConfig, devices } from '@playwright/test';

const PORT = 4310;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  // Several browsers at once on one machine: the course (36 files) can take a few seconds
  expect: { timeout: 10_000 },
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}/LogicSim/`,
    trace: 'retain-on-failure',
    // The animations ease the camera and slide parts; the tests want them where they end up
    reducedMotion: 'reduce',
    // Only the offline test uses it: each test is a new visitor, for whom it would fetch every file
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } }, testIgnore: '*.phone.e2e.ts' },
    { name: 'phone', use: { ...devices['Pixel 7'] }, testMatch: '*.phone.e2e.ts' },
  ],
  webServer: {
    command: `node e2e/serve.mjs ${PORT}`,
    url: `http://localhost:${PORT}/LogicSim/`,
    reuseExistingServer: !process.env['CI'],
  },
});

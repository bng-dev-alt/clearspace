import { defineConfig, devices } from '@playwright/test';

// Port se odvozuje z adresy, ne zadrátuje. Jinak PLAYWRIGHT_TEST_BASE_URL sice
// přesměruje testy, ale server pořád nastartuje na 3001 -- a když tam z minula
// visí cizí `next dev` s jinou konfigurací, Playwright ho recykluje a padne
// celá sada.
const baseUrl = process.env.PLAYWRIGHT_TEST_BASE_URL || 'http://localhost:3001';
const port = new URL(baseUrl).port || '3001';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'list',
  use: {
    baseURL: baseUrl,
    trace: 'on-first-retry',
    // E2E_STYLE=monograph: store the Monograph choice explicitly (Monograph is also the app default unless NEXT_PUBLIC_ENABLE_MONOGRAPH=0).
    ...(process.env.E2E_STYLE === 'monograph'
      ? { storageState: { cookies: [], origins: [{ origin: new URL(baseUrl).origin, localStorage: [{ name: 'clearspace-style', value: 'monograph' }] }] } }
      : {}),
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Optional: use an already-installed Chromium whose revision differs from the one this Playwright wants (Chromium project ONLY:
        // RUN 13 found it was applied to every project, so WebKit tried to launch the Chromium binary).
        ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}),
      },
    },
    // RUN 13: E2E_WEBKIT=1 adds Playwright WebKit (desktop Safari engine, iPad and iPhone emulation): `npx playwright install webkit` once.
    // Emulation of the WebKit engine only -- NOT a test on real Safari / iPadOS (that stays a manual step).
    ...(process.env.E2E_WEBKIT === '1' ? [
      { name: 'webkit', use: { ...devices['Desktop Safari'] } },
      { name: 'webkit-ipad', use: { ...devices['iPad (gen 7)'] } },
      // phone: only viewport-agnostic specs (the board specs assert the desktop toolbar, which moves into the menu below 768 px by design)
      { name: 'webkit-iphone', use: { ...devices['iPhone 13'] }, testMatch: /(a11y|reflow|ios-zoom)\.spec\.ts$/ },
    ] : []),
  ],
  // Remote targets (production domain / staged deployment) need no local server.
  webServer: !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(baseUrl) ? undefined : {
    // Port musí být explicitní: `next dev` jinak startuje na 3000 a pokud je
    // volný, Playwright na 3001 marně čeká. Dřív to procházelo jen náhodou,
    // když byl 3000 obsazený a Next si sám vybral 3001.
    // -H 127.0.0.1: the test server must never be reachable from the network.
    command: `npm run dev -- -p ${port} -H 127.0.0.1`,
    url: baseUrl,
    reuseExistingServer: !process.env.CI,
    // Studený start Turbopacku (prázdná .next cache) se do výchozích 60 s nevejde.
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
    /**
     * E2E běží záměrně v demo režimu (localStorage + mock auth).
     *
     * Testy ověřují chování UI, které je v obou režimech shodné, a demo režim
     * je sám o sobě podporovaná varianta aplikace -- takhle zůstává pokrytý.
     * Zároveň se testy nedotknou ostré databáze a nepotřebují testovací účty.
     *
     * Přepíná se přes NEXT_PUBLIC_FORCE_DEMO, ne prázdnou hodnotou Supabase
     * proměnných -- prázdný řetězec Next.js považuje za nenastavený
     * a přepsal by ho hodnotou z `.env.local`.
     */
    env: {
      // Rozšíření, ne náhrada -- `env` jinak nahradí celé process.env
      // a příkaz ztratí PATH.
      ...(process.env as Record<string, string>),
      NEXT_PUBLIC_FORCE_DEMO: '1',
    },
  },
});

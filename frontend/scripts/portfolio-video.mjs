#!/usr/bin/env node
// Portfolio MINI: silent ~75 s walkthrough recorded by Playwright on the LOCAL stack seeded by scripts/portfolio-capture.mjs.
// Synthetic data only; Google, AI and transcription are local simulations (labelled in the captions). No paid call, no real account.
//   OUT=<dir> node scripts/portfolio-video.mjs     -> <dir>/walkthrough.webm  (convert: ffmpeg -c:v libx264 -crf 28 -pix_fmt yuv420p -movflags +faststart -an)
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3481';
if (!/^http:\/\/127\.0\.0\.1:\d+/.test(BASE)) throw new Error('refusing: not a local app');
const OUT = path.resolve(process.env.OUT || 'portfolio-video');
const CTX = JSON.parse(fs.readFileSync(path.join(process.env.CTX_DIR || OUT, 'ctx.json'), 'utf8'));
const CHROMIUM = process.env.PW_CHROMIUM_PATH || `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const P = 'pf-corvane';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROMIUM });
// sign in first (not recorded)
const auth = await browser.newContext();
const ap = await auth.newPage();
await ap.goto(`${BASE}/?login=auto`);
await ap.waitForFunction(() => Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)) && !location.pathname.startsWith('/login'), null, { timeout: 60000 });
const state = await auth.storageState();
await auth.close();

const size = { width: 1440, height: 900 };
const ctx = await browser.newContext({ viewport: size, storageState: state, recordVideo: { dir: OUT, size } });
await ctx.addInitScript(() => {
  localStorage.setItem('clearspace-theme', 'light'); localStorage.setItem('clearspace-style', 'monograph'); localStorage.setItem('board_view_mode', 'board');
  const s = document.createElement('style');
  s.textContent = `nextjs-portal,[data-nextjs-toast],[data-next-badge-root]{display:none !important}
    #pf-cap{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483647;background:#171715;color:#f3f0e8;
      font:500 15px/1.35 "IBM Plex Mono",ui-monospace,monospace;letter-spacing:.04em;padding:12px 18px;border-left:4px solid #a9ae78;max-width:1100px;pointer-events:none}
    #pf-cap small{display:block;color:#bdb9ab;font-size:12px;margin-top:4px;letter-spacing:.06em;text-transform:uppercase}`;
  document.addEventListener('DOMContentLoaded', () => document.head.appendChild(s));
});
const page = await ctx.newPage();
const caption = (title, note) => page.evaluate(([t, n]) => {
  let el = document.getElementById('pf-cap'); if (!el) { el = document.createElement('div'); el.id = 'pf-cap'; document.body.appendChild(el); }
  el.innerHTML = ''; el.append(t); if (n) { const s = document.createElement('small'); s.textContent = n; el.append(s); }
}, [title, note || '']);
const ready = async () => { await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 15000 }); await wait(400); };
const smooth = (y) => page.evaluate((dy) => window.scrollBy({ top: dy, behavior: 'smooth' }), y);

// 1. project board
await page.goto(`${BASE}/projects/${P}`); await page.locator('[data-hydrated="true"] [data-testid="board-container"]').waitFor(); await ready();
await caption('01 · Projekt na jednom místě: úkoly, řešitelé, termíny', 'Syntetická data');
await wait(3500); await smooth(560); await wait(3500);
// 2. task context (opened with the keyboard)
await caption('02 · Podklady u úkolu: soubory z Disku, e-mail a událost', 'Simulovaný Google · ovládání klávesnicí');
await page.getByTestId(`card-${P}-k1`).focus(); await wait(700); await page.keyboard.press('Enter');
const drawer = page.getByTestId('task-detail-drawer'); await drawer.waitFor(); await wait(2500);
await drawer.getByTestId('task-drive-section').scrollIntoViewIfNeeded(); await wait(3000);
await caption('02 · Každá sekce říká, kdo co uvidí', 'Simulovaný Google');
await drawer.getByTestId('task-calendar-section').getByTestId('calendar-privacy-note-toggle').click(); await wait(3500);
await page.keyboard.press('Escape'); await wait(600); await page.keyboard.press('Escape'); await wait(800);
// 3. calendar
await page.evaluate(() => window.scrollTo({ top: 0 }));
await page.getByTestId('view-switch-calendar').click(); await ready();
await page.getByTestId('calendar-next').click(); await wait(800);
await page.locator('.calendar-month-title').evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'smooth' }));
await caption('03 · Termíny úkolů a připojené události v kalendáři projektu', 'Syntetická data · simulovaný Google');
await wait(4500);
// 4. meeting -> proposals with citations -> human approval
await page.goto(`${BASE}/projects/${P}/meetings/${CTX.meetingId}`); await page.getByTestId('meeting-detail').waitFor(); await ready();
await caption('04 · Porada: přepis s mluvčími', 'Simulovaný přepis řeči (Soniox)');
await wait(3000);
await page.locator('[data-testid^="item-"][data-kind]').first().evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
await caption('04 · AI navrhne rozhodnutí a úkoly s citací z přepisu, člověk je schválí', 'Simulovaná AI · úkol vznikne až po schválení');
await wait(6000);
// 5. the approved task is on the board
await page.evaluate(() => localStorage.setItem('board_view_mode', 'board'));
await page.goto(`${BASE}/projects/${P}`); await page.locator('[data-hydrated="true"] [data-testid="board-container"]').waitFor(); await ready();
await page.getByTestId(`card-${P}-k1`).evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
await caption('05 · Schválený úkol z porady je na nástěnce s řešitelem a termínem', 'Syntetická data');
await wait(4000);
// 6. Project Intelligence (computed from the board)
await page.keyboard.press('Control+i'); await page.getByTestId('project-intelligence-drawer').waitFor(); await wait(600);
await page.evaluate(() => document.activeElement?.blur());
await caption('06 · Project Intelligence: stav projektu spočítaný z dat nástěnky', 'Syntetická data');
await wait(4500);
await page.keyboard.press('Escape'); await wait(500);
// 7. connected accounts
await page.goto(`${BASE}/settings`); await page.getByTestId('google-connection-card').waitFor(); await ready();
await page.getByTestId('google-connection-card').evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'smooth' }));
await caption('07 · Každá služba Google se povoluje zvlášť, s minimálními oprávněními', 'Simulovaný Google · v produkci omezený pilot');
await wait(5000);
await caption('ClearSpace · omezený pilotní provoz · případová studie: clearspace.luffast.com/portfolio');
await wait(3500);

const video = page.video();
await ctx.close();
fs.renameSync(await video.path(), path.join(OUT, 'walkthrough.webm'));
await browser.close();
console.log('recorded', path.join(OUT, 'walkthrough.webm'));

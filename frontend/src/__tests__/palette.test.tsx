import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { PALETTE_IDS, resolvePalette, type Palette } from '../lib/designStyle';

// Palettes shared with MicroCRM (Petrol, Slate Blue, Classic, Graphite), independent of Light / Dark / System.
async function loadTheme(flag: '1' | '0' = '1') {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_ENABLE_MONOGRAPH', flag);
  return import('../contexts/ThemeContext');
}
function Probe({ useTheme }: { useTheme: () => { palette: Palette; theme: string; setPalette: (p: Palette) => void; setTheme: (t: 'light' | 'dark' | 'system') => void } }) {
  const t = useTheme();
  return (<div><span data-testid="pal">{t.palette}</span><span data-testid="theme">{t.theme}</span>
    {PALETTE_IDS.map((p) => <button key={p} onClick={() => t.setPalette(p)}>{p}</button>)}<button onClick={() => t.setTheme('dark')}>dark</button></div>);
}
const html = () => document.documentElement;
const attr = () => html().getAttribute('data-palette') ?? 'classic';
const pick = (p: string) => act(() => screen.getByText(p, { selector: 'button' }).click());

describe('palette', () => {
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear(); delete html().dataset.demo; html().removeAttribute('data-palette'); html().removeAttribute('data-theme'); html().removeAttribute('data-style');
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({ matches: false, media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => { cb(0); return 0; }) as typeof window.requestAnimationFrame;
  });
  afterEach(() => vi.unstubAllEnvs());

  it('knows the four palettes, maps the earlier Original / Flow values, anything else is Classic', () => {
    for (const p of PALETTE_IDS) expect(resolvePalette(p)).toBe(p);
    expect(resolvePalette('original')).toBe('classic');
    expect(resolvePalette('flow')).toBe('graphite');
    for (const v of [null, undefined, '', 'PETROL', '"><x>', 'constructor']) expect(resolvePalette(v)).toBe('classic');
  });

  it('the head script agrees with resolvePalette for every stored value, signed in and in the demo, before the first paint', async () => {
    const m = await loadTheme('1');
    localStorage.setItem('clearspace-theme', 'dark');
    for (const demo of [false, true]) {
      if (demo) sessionStorage.setItem('clearspace-demo', '1');
      for (const v of [null, ...PALETTE_IDS, 'original', 'flow', 'junk']) {
        localStorage.clear(); html().removeAttribute('data-palette');
        if (v) localStorage.setItem(demo ? 'clearspace-demo-palette' : 'clearspace-palette', v);
        new Function(m.themeNoFlashScript)();
        expect(attr(), `${demo ? 'demo' : 'member'} ${v}`).toBe(resolvePalette(v));
      }
    }
    expect(html().getAttribute('data-style')).toBe('monograph');
  });

  it('every palette applies and is stored, survives a remount (reload), and does not touch the theme', async () => {
    const m = await loadTheme('1');
    localStorage.setItem('clearspace-theme', 'light');
    const first = render(<m.ThemeProvider><Probe useTheme={m.useTheme} /></m.ThemeProvider>);
    expect(screen.getByTestId('pal').textContent).toBe('classic');
    for (const p of PALETTE_IDS) { pick(p); expect(attr()).toBe(p); expect(localStorage.getItem('clearspace-palette')).toBe(p); }
    expect(localStorage.getItem('clearspace-theme')).toBe('light');
    pick('dark');
    expect(attr()).toBe('graphite');                                       // theme change keeps the palette
    first.unmount();
    render(<m.ThemeProvider><Probe useTheme={m.useTheme} /></m.ThemeProvider>);
    expect(screen.getByTestId('pal').textContent).toBe('graphite');
    expect(screen.getByTestId('theme').textContent).toBe('dark');
  });

  it('the demo visitor starts in Classic, switches, keeps the choice, and never touches the signed-in preference', async () => {
    const m = await loadTheme('1');
    localStorage.setItem('clearspace-palette', 'flow');                    // a member's earlier choice in the same browser
    sessionStorage.setItem('clearspace-demo', '1');
    const first = render(<m.ThemeProvider><Probe useTheme={m.useTheme} /></m.ThemeProvider>);
    expect(screen.getByTestId('pal').textContent).toBe('classic');
    pick('petrol');
    expect(attr()).toBe('petrol');
    expect(localStorage.getItem('clearspace-demo-palette')).toBe('petrol');
    first.unmount();
    render(<m.ThemeProvider><Probe useTheme={m.useTheme} /></m.ThemeProvider>);
    expect(screen.getByTestId('pal').textContent).toBe('petrol');
    // another account signs in in this tab (what DemoFlag does): its own palette and menu state come back, unchanged in storage
    act(() => { sessionStorage.removeItem('clearspace-demo'); m.refreshPalette(); });
    expect(screen.getByTestId('pal').textContent).toBe('graphite');
    expect(localStorage.getItem('clearspace-palette')).toBe('flow');
  });

  it('the internal Classic rollback build (=0) never gets a palette', async () => {
    const m = await loadTheme('0');
    localStorage.setItem('clearspace-palette', 'petrol');
    new Function(m.themeNoFlashScript)();
    render(<m.ThemeProvider><Probe useTheme={m.useTheme} /></m.ThemeProvider>);
    expect(html().hasAttribute('data-palette')).toBe(false);
  });
});

// ---- WCAG 2.1 contrast of every palette, read from monograph.css (the CSS is the source of truth) ----
const css = readFileSync(join(__dirname, '../app/monograph.css'), 'utf8');
function block(sel: string): Record<string, string> {
  const i = css.indexOf(sel); expect(i, sel).toBeGreaterThan(-1);
  const body = css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));
}
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe.each(PALETTE_IDS.flatMap((p) => ['light', 'dark'].map((mode) =>
  [`${p} ${mode}`, `html[data-style="monograph"]${p === 'classic' ? '' : `[data-palette="${p}"]`}[data-theme="${mode}"] {`])))('%s: contrast (WCAG AA)', (_n, sel) => {
  const t = block(sel);
  t['--mg-focus'] ??= t['--accent']; t['--accent-text'] ??= t['--accent'];   // Classic: both are var(--accent)
  it.each([
    ['--text', '--bg-page', 4.5], ['--text', '--surface', 4.5], ['--text', '--surface-2', 4.5], ['--text', '--surface-3', 4.5], ['--text', '--mg-sunken', 4.5],
    ['--text-secondary', '--surface', 4.5], ['--text-muted', '--bg-page', 4.5], ['--text-muted', '--surface', 4.5], ['--text-muted', '--surface-2', 4.5],
    ['--text-on-accent', '--accent', 4.5], ['--accent-text', '--surface', 4.5], ['--accent-text', '--bg-page', 4.5],
    ['--success', '--surface', 4.5], ['--success', '--success-soft', 4.5], ['--warning', '--surface', 4.5], ['--warning', '--warning-soft', 4.5],
    ['--danger', '--surface', 4.5], ['--danger', '--danger-soft', 4.5], ['--text', '--accent-soft', 4.5],
    ['--border-strong', '--surface', 3], ['--mg-focus', '--surface', 3], ['--mg-focus', '--bg-page', 3], ['--mg-olive', '--surface', 3],
  ])('%s on %s >= %s', (fg, bg, min) => {
    expect(t[fg], fg).toBeTruthy(); expect(t[bg], bg).toBeTruthy();
    expect(ratio(t[fg], t[bg])).toBeGreaterThanOrEqual(min);
  });
});

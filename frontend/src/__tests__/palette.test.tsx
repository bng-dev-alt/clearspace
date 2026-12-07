import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { resolvePalette } from '../lib/designStyle';

// FINAL POLISH 1.1: Monograph palette (Original default, Flow opt-in), independent of Light / Dark / System.
async function loadTheme(flag: '1' | '0' = '1') {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_ENABLE_MONOGRAPH', flag);
  return import('../contexts/ThemeContext');
}
function Probe({ useTheme }: { useTheme: () => { palette: string; theme: string; setPalette: (p: 'original' | 'flow') => void; setTheme: (t: 'light' | 'dark' | 'system') => void } }) {
  const t = useTheme();
  return (<div><span data-testid="pal">{t.palette}</span><span data-testid="theme">{t.theme}</span>
    <button onClick={() => t.setPalette('flow')}>flow</button><button onClick={() => t.setPalette('original')}>orig</button><button onClick={() => t.setTheme('dark')}>dark</button></div>);
}
const html = () => document.documentElement;

describe('palette', () => {
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear(); delete html().dataset.demo; html().removeAttribute('data-palette'); html().removeAttribute('data-theme'); html().removeAttribute('data-style');
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({ matches: false, media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => { cb(0); return 0; }) as typeof window.requestAnimationFrame;
  });
  afterEach(() => vi.unstubAllEnvs());

  it('resolves only "flow"; anything else is Original', () => {
    expect(resolvePalette('flow')).toBe('flow');
    for (const v of [null, undefined, 'original', 'FLOW', '"><x>', 'existing']) expect(resolvePalette(v)).toBe('original');
  });

  it('head script applies a stored Flow before the first paint, Original sets nothing; the theme stays independent', async () => {
    const m = await loadTheme('1');
    new Function(m.themeNoFlashScript)();
    expect(html().hasAttribute('data-palette')).toBe(false);
    localStorage.setItem('clearspace-palette', 'flow'); localStorage.setItem('clearspace-theme', 'dark');
    new Function(m.themeNoFlashScript)();
    expect(html().getAttribute('data-palette')).toBe('flow');
    expect(html().getAttribute('data-theme')).toBe('dark');
    expect(html().getAttribute('data-style')).toBe('monograph');
  });

  it('choosing a palette applies and stores it, survives a remount (reload), and does not touch the theme', async () => {
    const m = await loadTheme('1');
    localStorage.setItem('clearspace-theme', 'light');
    const first = render(<m.ThemeProvider><Probe useTheme={m.useTheme} /></m.ThemeProvider>);
    expect(screen.getByTestId('pal').textContent).toBe('original');
    act(() => screen.getByText('flow').click());
    expect(html().getAttribute('data-palette')).toBe('flow');
    expect(localStorage.getItem('clearspace-palette')).toBe('flow');
    expect(localStorage.getItem('clearspace-theme')).toBe('light');
    act(() => screen.getByText('dark').click());
    expect(html().getAttribute('data-palette')).toBe('flow');            // theme change keeps the palette
    first.unmount();
    render(<m.ThemeProvider><Probe useTheme={m.useTheme} /></m.ThemeProvider>);
    expect(screen.getByTestId('pal').textContent).toBe('flow');
    expect(screen.getByTestId('theme').textContent).toBe('dark');
    act(() => screen.getByText('orig').click());
    expect(html().hasAttribute('data-palette')).toBe(false);
  });

  it('the demo visitor starts in Flow, may switch both ways, keeps the choice, and never touches the signed-in preference', async () => {
    const m = await loadTheme('1');
    const head = () => { html().removeAttribute('data-palette'); new Function(m.themeNoFlashScript)(); return html().getAttribute('data-palette'); };
    localStorage.setItem('clearspace-palette', 'original');                // a member's own choice in the same browser
    sessionStorage.setItem('clearspace-demo', '1');
    expect(head()).toBe('flow');
    const first = render(<m.ThemeProvider><Probe useTheme={m.useTheme} /></m.ThemeProvider>);
    expect(screen.getByTestId('pal').textContent).toBe('flow');            // the menu shows what is on screen
    act(() => screen.getByText('orig').click());
    expect(html().hasAttribute('data-palette')).toBe(false);
    expect(localStorage.getItem('clearspace-demo-palette')).toBe('original');
    first.unmount();
    expect(head()).toBeNull();                                             // reload / next demo entry
    render(<m.ThemeProvider><Probe useTheme={m.useTheme} /></m.ThemeProvider>);
    expect(screen.getByTestId('pal').textContent).toBe('original');
    act(() => screen.getByText('flow').click());
    expect(html().getAttribute('data-palette')).toBe('flow');
    expect(localStorage.getItem('clearspace-palette')).toBe('original');
    // another account signs in in this tab (what DemoFlag does): its own palette and menu state come back
    act(() => { sessionStorage.removeItem('clearspace-demo'); m.refreshPalette(); });
    expect(screen.getByTestId('pal').textContent).toBe('original');
    expect(html().hasAttribute('data-palette')).toBe(false);
  });

  it('the internal Classic rollback build (=0) never gets a palette', async () => {
    const m = await loadTheme('0');
    localStorage.setItem('clearspace-palette', 'flow');
    new Function(m.themeNoFlashScript)();
    render(<m.ThemeProvider><Probe useTheme={m.useTheme} /></m.ThemeProvider>);
    expect(html().hasAttribute('data-palette')).toBe(false);
  });
});

// ---- WCAG 2.1 contrast of the Flow tokens, read from monograph.css (the CSS is the source of truth) ----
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

describe.each([
  ['light', 'html[data-style="monograph"][data-palette="flow"][data-theme="light"]'],
  ['dark', 'html[data-style="monograph"][data-palette="flow"][data-theme="dark"]'],
])('Monograph Flow %s: contrast (WCAG AA)', (_n, sel) => {
  const t = block(sel);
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

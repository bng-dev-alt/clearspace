'use client';

import React, { createContext, useContext, useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { DEMO_PALETTE_STORAGE_KEY, DEMO_SESSION_KEY, MONOGRAPH_ENABLED, PALETTE_STORAGE_KEY, PUBLIC_PALETTE, PUBLIC_PATHS, STYLE_STORAGE_KEY, isPublicPath, resolveDesignStyle, resolvePalette, type DesignStyle, type Palette } from '../lib/designStyle';

export type ThemeChoice = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'clearspace-theme';
/** FP-06.03: Light for anyone without a saved choice; a saved light / dark / system is always kept. */
export const DEFAULT_THEME: ThemeChoice = 'light';
const isChoice = (v: string | null): v is ThemeChoice => v === 'light' || v === 'dark' || v === 'system';

interface ThemeContextType {
  theme: ThemeChoice;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: ThemeChoice) => void;
  /** Designový styl (výchozí Monograph, viz lib/designStyle.ts). Jen s NEXT_PUBLIC_ENABLE_MONOGRAPH=0 vždy 'existing'. */
  designStyle: DesignStyle;
  setDesignStyle: (style: DesignStyle) => void;
  /** FINAL POLISH 1.1: Monograph colour palette, independent of the theme. */
  palette: Palette;
  setPalette: (palette: Palette) => void;
}

// Bezpečná výchozí hodnota -> useTheme funguje i bez provideru (např. v testech,
// které renderují podstrom bez ThemeProvideru). V aplikaci je provider vždy v layoutu.
const ThemeContext = createContext<ThemeContextType>({
  theme: 'light',
  resolvedTheme: 'light',
  setTheme: () => {},
  designStyle: resolveDesignStyle(),
  setDesignStyle: () => {},
  palette: 'original',
  setPalette: () => {},
});

function systemPrefersDark(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function resolve(choice: ThemeChoice): ResolvedTheme {
  if (choice === 'system') return systemPrefersDark() ? 'dark' : 'light';
  return choice;
}

function apply(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  const el = document.documentElement;
  // Potlačit tranzice během přepnutí -> ostrý, "premium" přechod bez crossfade.
  el.classList.add('theme-switching');
  el.setAttribute('data-theme', resolved);
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => el.classList.remove('theme-switching'));
  });
}

const isDemoSession = () => { try { return sessionStorage.getItem(DEMO_SESSION_KEY) === '1'; } catch { return false; } };
const isDemo = () => document.documentElement.dataset.demo === '1' || isDemoSession();
/** The demo visitor and signed-in users keep separate palette choices in this browser. */
const paletteKey = () => (isDemo() ? DEMO_PALETTE_STORAGE_KEY : PALETTE_STORAGE_KEY);
const PALETTE_EVENT = 'clearspace:palette';

function storedPalette(): Palette {
  let stored: string | null = null;
  try { stored = localStorage.getItem(paletteKey()); } catch { /* storage blocked */ }
  return resolvePalette(stored || (isDemo() ? PUBLIC_PALETTE : null));
}

function applyPalette(palette: Palette): void {
  if (typeof document === 'undefined') return;
  const el = document.documentElement;
  // RUN 02: public pages always show the public palette; the stored preference is only not shown there
  const shown = isPublicPath(window.location.pathname) ? PUBLIC_PALETTE : palette;
  // the palette exists only on top of Monograph (rollback build =0 has no palette)
  if (MONOGRAPH_ENABLED && shown === 'flow') el.setAttribute('data-palette', 'flow');
  else el.removeAttribute('data-palette');
}

/** Re-apply after a route change or a demo sign-in/out (DemoFlag): reads this browser's preference, writes nothing; the menus follow. */
export function refreshPalette(): void {
  if (typeof window === 'undefined' || !MONOGRAPH_ENABLED) return;
  const palette = storedPalette();
  applyPalette(palette);
  window.dispatchEvent(new CustomEvent<Palette>(PALETTE_EVENT, { detail: palette }));
}

function applyStyle(style: DesignStyle): void {
  if (typeof document === 'undefined') return;
  const el = document.documentElement;
  if (style === 'monograph') el.setAttribute('data-style', 'monograph');
  else el.removeAttribute('data-style');
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // Inicializace bez čtení localStorage (SSR-safe); skutečná hodnota se
  // dorovná v useEffect. Bliknutí řeší no-flash skript v <head>.
  const [theme, setThemeState] = useState<ThemeChoice>(DEFAULT_THEME);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>('light');
  // FP-06.03: a build-time constant (same on the server and the client) -> no hydration mismatch, no Classic frame before the effect
  const [designStyle, setDesignStyleState] = useState<DesignStyle>(() => resolveDesignStyle());
  const [palette, setPaletteState] = useState<Palette>('original');
  const pathname = usePathname();
  // declared before the first refreshPalette(), so the menus show the choice that is really applied
  useEffect(() => {
    const sync = (e: Event) => setPaletteState((e as CustomEvent<Palette>).detail);
    window.addEventListener(PALETTE_EVENT, sync);
    return () => window.removeEventListener(PALETTE_EVENT, sync);
  }, []);
  // RUN 02: login -> app (or sign-out -> login) is a client navigation: show the right palette for the new route without a flash
  useEffect(() => { refreshPalette(); }, [pathname]);

  // Načíst uloženou preferenci při startu
  useEffect(() => {
    const raw = localStorage.getItem(STORAGE_KEY);
    const stored: ThemeChoice = isChoice(raw) ? raw : DEFAULT_THEME;
    const res = resolve(stored);
    // Synchronizace React stavu s uloženou preferencí po mountu (vizuál řeší
    // no-flash skript v <head>, tady jen dorovnáváme stav pro přepínač).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setThemeState(stored);
    setResolvedTheme(res);
    apply(res);
    if (MONOGRAPH_ENABLED) {
      // FP-06.03: a stored Classic choice from an earlier version is migrated away (the head script already applied Monograph)
      if (localStorage.getItem(STYLE_STORAGE_KEY) !== null) localStorage.removeItem(STYLE_STORAGE_KEY);
      const style = resolveDesignStyle();
      setDesignStyleState(style);
      applyStyle(style);
    }
  }, []);

  // Reagovat na změnu systémového nastavení, pokud je zvoleno 'system'
  useEffect(() => {
    if (theme !== 'system') return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      const res: ResolvedTheme = mql.matches ? 'dark' : 'light';
      setResolvedTheme(res);
      apply(res);
    };
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [theme]);

  const setTheme = useCallback((next: ThemeChoice) => {
    setThemeState(next);
    localStorage.setItem(STORAGE_KEY, next);
    const res = resolve(next);
    setResolvedTheme(res);
    apply(res);
  }, []);

  // FP-06.03: kept for API compatibility; there is only one user-facing design, so nothing is stored.
  const setDesignStyle = useCallback((_next: DesignStyle) => {
    const style = resolveDesignStyle();
    setDesignStyleState(style);
    applyStyle(style);
  }, []);

  const setPalette = useCallback((next: Palette) => {
    const pal = resolvePalette(next);
    setPaletteState(pal);
    try { localStorage.setItem(paletteKey(), pal); } catch { /* storage unavailable: this visit only */ }
    // switch without cross-fading every colour transition (same as a theme switch)
    const el = document.documentElement;
    el.classList.add('theme-switching');
    applyPalette(pal);
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => el.classList.remove('theme-switching')));
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme, designStyle, setDesignStyle, palette, setPalette }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}

/**
 * Inline skript pro <head>, který nastaví data-theme (a pokud Monograph není vypnutý, i data-style) před prvním vykreslením.
 * S NEXT_PUBLIC_ENABLE_MONOGRAPH=0 je skript znak po znaku stejný jako před Monographem.
 */
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('${STORAGE_KEY}');if(t!=='light'&&t!=='dark'&&t!=='system')t='${DEFAULT_THEME}';var d=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.setAttribute('data-theme',d?'dark':'light');}catch(e){document.documentElement.setAttribute('data-theme','light');}})();`;
// RUN 02: public pages get the public palette before the first paint; a demo session gets its own stored choice (public palette if none)
const PUBLIC_JS = JSON.stringify(PUBLIC_PATHS);
const STYLE_SCRIPT = `(function(){var h=document.documentElement;h.setAttribute('data-style','monograph');try{localStorage.removeItem('${STYLE_STORAGE_KEY}');var p=location.pathname,pub=${PUBLIC_JS}.some(function(x){return p===x||p.indexOf(x+'/')===0;}),demo=sessionStorage.getItem('${DEMO_SESSION_KEY}')==='1';if(pub||(demo?localStorage.getItem('${DEMO_PALETTE_STORAGE_KEY}')||'${PUBLIC_PALETTE}':localStorage.getItem('${PALETTE_STORAGE_KEY}'))==='flow')h.setAttribute('data-palette','flow');}catch(e){}})();`;
export const themeNoFlashScript = MONOGRAPH_ENABLED ? THEME_SCRIPT + STYLE_SCRIPT : THEME_SCRIPT;

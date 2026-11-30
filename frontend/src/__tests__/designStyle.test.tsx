import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { resolveDesignStyle } from '../lib/designStyle';

// FINAL POLISH FP-06.03 (owner decision, supersedes RUN-era "Classic is a respected choice"): Monograph is the only user-facing design.
describe('resolveDesignStyle (pure)', () => {
  it('flag on => always Monograph, a stored Classic choice included', () => {
    for (const stored of ['monograph', null, 'existing', 'anything']) expect(resolveDesignStyle(stored, true)).toBe('monograph');
  });
  it('flag off (=0, internal build-time rollback only) => Classic', () => {
    expect(resolveDesignStyle('monograph', false)).toBe('existing');
  });
});

async function loadTheme(flag: '1' | '' | '0') {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_ENABLE_MONOGRAPH', flag);
  return import('../contexts/ThemeContext');
}

function Probe({ useTheme }: { useTheme: () => { designStyle: string; theme: string; setDesignStyle: (s: 'existing' | 'monograph') => void } }) {
  const { designStyle, theme, setDesignStyle } = useTheme();
  return (
    <div>
      <span data-testid="style">{designStyle}</span>
      <span data-testid="theme">{theme}</span>
      <button onClick={() => setDesignStyle('existing')}>classic</button>
    </div>
  );
}

const runHead = (script: string) => new Function(script)();

describe('ThemeProvider + head script', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-style');
    document.documentElement.removeAttribute('data-theme');
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({ matches: true, media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(['1', ''] as const)('flag %j: a stored Classic is migrated to Monograph before the first paint and cannot be re-activated', async (flag) => {
    const m = await loadTheme(flag);
    localStorage.setItem('clearspace-style', 'existing');
    runHead(m.themeNoFlashScript);
    expect(document.documentElement.getAttribute('data-style')).toBe('monograph');
    expect(localStorage.getItem('clearspace-style')).toBeNull();
    localStorage.setItem('clearspace-style', 'existing');
    render(<m.ThemeProvider><Probe useTheme={m.useTheme} /></m.ThemeProvider>);
    expect(screen.getByTestId('style').textContent).toBe('monograph');
    expect(localStorage.getItem('clearspace-style')).toBeNull();
    act(() => screen.getByText('classic').click());
    expect(document.documentElement.getAttribute('data-style')).toBe('monograph');
    expect(screen.getByTestId('style').textContent).toBe('monograph');
  });

  it('a new user (nothing saved) gets Light, even when the system prefers dark', async () => {
    const m = await loadTheme('1');
    runHead(m.themeNoFlashScript);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    render(<m.ThemeProvider><Probe useTheme={m.useTheme} /></m.ThemeProvider>);
    expect(screen.getByTestId('theme').textContent).toBe('light');
  });

  it.each([['dark', 'dark'], ['system', 'dark'], ['light', 'light']] as const)('an explicit saved %s is kept (resolves to %s)', async (saved, resolved) => {
    const m = await loadTheme('1');
    localStorage.setItem('clearspace-theme', saved);
    runHead(m.themeNoFlashScript);
    expect(document.documentElement.getAttribute('data-theme')).toBe(resolved);
    render(<m.ThemeProvider><Probe useTheme={m.useTheme} /></m.ThemeProvider>);
    expect(screen.getByTestId('theme').textContent).toBe(saved);
    expect(localStorage.getItem('clearspace-theme')).toBe(saved);
  });

  it('a corrupt saved theme falls back to Light', async () => {
    const m = await loadTheme('1');
    localStorage.setItem('clearspace-theme', '"><script>');
    runHead(m.themeNoFlashScript);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('flag 0 (internal rollback build): no data-style at all', async () => {
    const m = await loadTheme('0');
    runHead(m.themeNoFlashScript);
    expect(document.documentElement.hasAttribute('data-style')).toBe(false);
    render(<m.ThemeProvider><Probe useTheme={m.useTheme} /></m.ThemeProvider>);
    expect(screen.getByTestId('style').textContent).toBe('existing');
  });
});

'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Monitor, Moon, Palette as PaletteIcon, Sun } from 'lucide-react';
import { useTheme, type ThemeChoice } from '../../contexts/ThemeContext';
import { MONOGRAPH_ENABLED, type Palette } from '../../lib/designStyle';

/**
 * FP-09 / FP-15 "Vzhled": the SAME appearance state as the account menu (ThemeContext: theme + palette, stored per browser, applied before
 * the first paint by the head script). Only a second entry point in the rail; there is no other appearance system.
 *
 * FP-15 (owner acceptance): the popover used to sit inside the rail -- in the rail's stacking context (z 85, so the assistant panel and other
 * layers could cover it) and pinned to the viewport bottom instead of the button. It is now portalled to <body>, anchored next to the
 * button, clamped to the viewport, and closes on Escape, Tab, an outside click or a choice of the same item again.
 */
export const PALETTES: { value: Palette; label: string }[] = [
  { value: 'petrol', label: 'Petrol' },
  { value: 'slate', label: 'Slate Blue' },
  { value: 'classic', label: 'Classic' },
  { value: 'graphite', label: 'Graphite' },
];
export const THEMES: { value: ThemeChoice; label: string; Icon: typeof Sun }[] = [
  { value: 'light', label: 'Světlý', Icon: Sun },
  { value: 'dark', label: 'Tmavý', Icon: Moon },
  { value: 'system', label: 'Podle systému', Icon: Monitor },
];

/** A small sample of a palette (paper, surface, ink, accent mark), drawn from the palette's own tokens: data-swatch sets them. */
export function PaletteSwatch({ value }: { value: Palette }) {
  return (
    <span className="palette-swatch" data-swatch={value} aria-hidden="true">
      <span /><span /><span /><span />
    </span>
  );
}

const GAP = 8;

export function AppearanceButton() {
  const { theme, setTheme, palette, setPalette } = useTheme();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    setPos(null);
    if (refocus) btn.current?.focus();
  }, []);

  // next to the button, bottom-aligned with it, never outside the viewport (short windows, a scrolled rail, zoom)
  const place = useCallback(() => {
    const b = btn.current?.getBoundingClientRect();
    const p = panel.current;
    if (!b || !p) return;
    const h = p.offsetHeight;
    const w = p.offsetWidth;
    const top = Math.max(GAP, Math.min(b.bottom - h, window.innerHeight - h - GAP));
    const left = Math.max(GAP, Math.min(b.right + GAP, window.innerWidth - w - GAP));
    setPos({ left, top });
  }, []);
  useLayoutEffect(() => { if (open) place(); }, [open, place]);

  // focus the current choice once the popover is placed (a hidden element cannot take focus)
  const placed = pos !== null;
  useEffect(() => {
    if (open && placed) panel.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [open, placed]);

  useEffect(() => {
    if (!open) return;
    // document-level: Safari does not focus a clicked button, so a key or an outside press would otherwise not reach the popover
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close(true); }
    };
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || btn.current?.contains(t)) return;
      close(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, close, place]);

  // arrow keys move between the choices (both groups), Home/End jump; Tab leaves the popover and closes it
  const onPanelKey = (e: React.KeyboardEvent) => {
    const items = Array.from(panel.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []);
    const i = items.indexOf(document.activeElement as HTMLElement);
    const go = (j: number) => { e.preventDefault(); items[(j + items.length) % items.length]?.focus(); };
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') go(i + 1);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Tab') close(false);
  };

  const popover = open ? (
    <div id="mg-appearance" ref={panel} className="mg-popover" role="dialog" aria-label="Vzhled" onKeyDown={onPanelKey}
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0, visibility: 'hidden' }} data-testid="appearance-popover">
      <div role="radiogroup" aria-label="Režim" className="mg-popover__group">
        <span className="mg-popover__label" aria-hidden="true">Režim</span>
        {THEMES.map(({ value, label, Icon }) => (
          <button key={value} type="button" role="radio" aria-checked={theme === value} tabIndex={theme === value ? 0 : -1} className="mg-popover__item"
            onClick={() => setTheme(value)} data-testid={`appearance-theme-${value}`}>
            <Icon size={15} aria-hidden="true" /> {label}
            {theme === value && <Check size={14} aria-hidden="true" className="mg-popover__check" />}
          </button>
        ))}
      </div>
      {MONOGRAPH_ENABLED && (
        <div role="radiogroup" aria-label="Barevná paleta" className="mg-popover__group">
          <span className="mg-popover__label" aria-hidden="true">Barevná paleta</span>
          {PALETTES.map((p) => (
            <button key={p.value} type="button" role="radio" aria-checked={palette === p.value} tabIndex={palette === p.value ? 0 : -1} className="mg-popover__item"
              onClick={() => setPalette(p.value)} data-testid={`appearance-palette-${p.value}`}>
              <PaletteSwatch value={p.value} /> {p.label}
              {palette === p.value && <Check size={14} aria-hidden="true" className="mg-popover__check" />}
            </button>
          ))}
        </div>
      )}
    </div>
  ) : null;

  return (
    <div className="mg-util-wrap">
      <button ref={btn} type="button" className="mg-util" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? 'mg-appearance' : undefined}
        onClick={() => (open ? close(false) : setOpen(true))} title="Vzhled" data-testid="util-appearance">
        <PaletteIcon size={18} aria-hidden="true" />
        <span className="sr-only">Vzhled</span>
      </button>
      {popover && createPortal(popover, document.body)}
    </div>
  );
}

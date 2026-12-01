'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, Monitor, Moon, Palette as PaletteIcon, Sun } from 'lucide-react';
import { useTheme, type ThemeChoice } from '../../contexts/ThemeContext';
import { useClickOutside } from '../../hooks/useClickOutside';
import { MONOGRAPH_ENABLED, type Palette } from '../../lib/designStyle';

/**
 * FP-09 "Vzhled": the SAME appearance state as the account menu (ThemeContext: theme + palette, stored per browser, applied before the
 * first paint by the head script). This is only a second entry point in the rail; there is no other appearance system.
 */
export const PALETTES: { value: Palette; label: string }[] = [
  { value: 'original', label: 'Monograph Original' },
  { value: 'flow', label: 'Monograph Flow' },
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

export function AppearanceButton() {
  const { theme, setTheme, palette, setPalette } = useTheme();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useClickOutside(wrap as React.RefObject<HTMLElement | null>, () => setOpen(false));
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    // document-level: Safari does not focus a clicked button, so after a mouse choice the key event would not reach the popover
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); setOpen(false); btn.current?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <div className="mg-util-wrap" ref={wrap}>
      <button ref={btn} type="button" className="mg-util" aria-haspopup="dialog" aria-expanded={open} aria-controls="mg-appearance"
        onClick={() => setOpen((v) => !v)} title="Vzhled" data-testid="util-appearance">
        <PaletteIcon size={18} aria-hidden="true" />
        <span className="sr-only">Vzhled</span>
      </button>
      {open && (
        <div id="mg-appearance" ref={panel} className="mg-popover" role="dialog" aria-label="Vzhled" data-testid="appearance-popover">
          <div role="radiogroup" aria-label="Režim" className="mg-popover__group">
            <span className="mg-popover__label" aria-hidden="true">Režim</span>
            {THEMES.map(({ value, label, Icon }) => (
              <button key={value} type="button" role="radio" aria-checked={theme === value} className="mg-popover__item"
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
                <button key={p.value} type="button" role="radio" aria-checked={palette === p.value} className="mg-popover__item"
                  onClick={() => setPalette(p.value)} data-testid={`appearance-palette-${p.value}`}>
                  <PaletteSwatch value={p.value} /> {p.label}
                  {palette === p.value && <Check size={14} aria-hidden="true" className="mg-popover__check" />}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

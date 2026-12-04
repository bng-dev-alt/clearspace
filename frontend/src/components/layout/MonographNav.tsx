'use client';

/**
 * Navigace designového stylu Monograph (renderuje se JEN když je styl aktivní, viz Navbar).
 * Nemá vlastní data: dostává stejné položky (navItems) jako mobilní menu, jen je seskupuje a čísluje.
 *   RUN 15: 01 Přehled · 02 Projekty · 03 Board · 04 Kalendář · 05 Tým (V1.2 FP-08 had the four sections without Přehled). Porady a Project Intelligence jsou v projektu (záložka 03.4 Porady,
 *   tlačítko Intelligence na nástěnce), AI Studio a Historie AI z panelu AI asistenta.
 *   FP-09: dole v rejstříku nástroje (AI asistent, Vzhled, O aplikaci); předává je Navbar jako `utilities`.
 * Desktop >= 901px: 64px svislý rejstřík. <= 900px: číslovaný spodní pruh. Přepínání řeší CSS (monograph.css).
 */
import React from 'react';
import Link from 'next/link';
import { Sparkles } from 'lucide-react';

export interface NavEntry {
  key: string;
  label: string;
  href: string;
  onClick?: (e: React.MouseEvent) => void;
  active: boolean;
  testId?: string;
}

interface Group {
  n: string;
  label: string;
  entries: NavEntry[];
}

const ORDER: { key: string; label: string }[] = [
  { key: 'overview', label: 'Přehled' },
  { key: 'projects', label: 'Projekty' },
  { key: 'board', label: 'Board' },
  { key: 'calendar', label: 'Kalendář' },
  { key: 'team', label: 'Tým' },
];

export function buildGroups(items: NavEntry[]): Group[] {
  return ORDER.flatMap(({ key, label }) => items.filter((i) => i.key === key).map((e) => ({ label, entries: [e] })))
    .map((g, i) => ({ ...g, n: String(i + 1).padStart(2, '0') }));
}

export function MonographRail({ items, utilities }: { items: NavEntry[]; utilities?: React.ReactNode }) {
  const groups = buildGroups(items);
  return (
    <>
      <a className="mg-skip" href="#mg-content">Přeskočit na obsah</a>
      <nav className="mg-rail" aria-label="Hlavní navigace">
        <span className="mg-brand" aria-hidden="true">CS</span>
        {groups.map((g) => {
          const first = g.entries[0];
          return (
            <Link key={g.n} href={first.href} onClick={first.onClick} className="mg-tab" aria-current={first.active ? 'page' : undefined}
              data-testid={first.testId}>
              <span className="n">{g.n}</span>
              <span className="t">{g.label}</span>
            </Link>
          );
        })}
        {utilities && <div className="mg-rail-foot" role="group" aria-label="Nástroje" data-testid="rail-utilities">{utilities}</div>}
      </nav>
    </>
  );
}

export function MonographBottomNav({ items, onOpenAssistant }: { items: NavEntry[]; onOpenAssistant?: () => void }) {
  const groups = buildGroups(items);
  return (
    <nav className="mg-bottomnav" aria-label="Hlavní navigace (mobil)">
      {groups.map((g) => {
        const first = g.entries[0];
        return (
          <Link key={g.n} href={first.href} onClick={first.onClick} aria-current={first.active ? 'page' : undefined}>
            <span className="n">{g.n}</span>
            <span className="t">{g.label}</span>
          </Link>
        );
      })}
      {onOpenAssistant && (
        <button type="button" onClick={onOpenAssistant} data-testid="bottom-assistant" aria-label="AI asistent">
          <span className="n" aria-hidden="true"><Sparkles size={13} /></span>
          <span className="t">AI</span>
        </button>
      )}
    </nav>
  );
}

export interface SubNavItem {
  label: string;
  href: string;
  active: boolean;
  onClick?: () => void;
  testId?: string;
}

/** Podnabídka pro trasy, kde stránka sama přepínač nemá (porady: 03.x; AI stránky bez čísla). */
export function MonographSubNav({ n, label, items }: { n?: string; label: string; items: SubNavItem[] }) {
  return (
    <nav className="mg-subnav" aria-label={label}>
      {items.map((s, i) => (
        <Link key={s.href + i} href={s.href} onClick={s.onClick} aria-current={s.active ? 'page' : undefined} data-testid={s.testId}>
          {n && <span className="num">{n}.{i + 1}</span>}
          <span className="ttl">{s.label}</span>
        </Link>
      ))}
    </nav>
  );
}

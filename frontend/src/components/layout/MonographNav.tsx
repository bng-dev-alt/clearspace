'use client';

/**
 * Navigace designového stylu Monograph (renderuje se JEN když je styl aktivní, viz Navbar).
 * Nemá vlastní data: dostává stejné položky (navItems) jako desktopová lišta a mobilní menu, jen je seskupuje a čísluje.
 *   01 Projekty · 02 Board (podnabídka 02.x = přepínač zobrazení projektu) · 03 Tým · 04 AI (04.1 AI Studio, 04.2 AI History)
 * Desktop >= 901px: 64px svislý rejstřík. <= 900px: číslovaný spodní pruh. Přepínání řeší CSS (monograph.css).
 */
import React from 'react';
import Link from 'next/link';
import { Sparkles, CalendarClock } from 'lucide-react';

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

export function buildGroups(items: NavEntry[]): Group[] {
  const by = (...keys: string[]) => items.filter((i) => keys.includes(i.key));
  const groups: Group[] = [
    { n: '01', label: 'Projekty', entries: by('projects') },
    { n: '02', label: 'Board', entries: by('board') },
    { n: '03', label: 'Tým', entries: by('team') },
    { n: '04', label: 'AI', entries: by('ai-studio', 'ai-history') },
  ];
  return groups.filter((g) => g.entries.length > 0);
}

/**
 * FP-06.06 project layer: a quieter second layer under the numbered folder tabs, for the project you are in (on other pages the last
 * opened one -- the same project "02 Board" opens). Only destinations that are otherwise two or more steps away from most pages:
 * Porady (Meeting Intelligence) and Project Intelligence. Kalendář/Dashboard are one click away in the board's view switch and
 * "Komunikace" depends on a per-project server switch the rail cannot know without a request, so neither is duplicated here.
 */
export interface RailProject {
  id: string;
  /** true = the page belongs to this project; false = the last opened project (named so in the labels) */
  current: boolean;
  meetingsActive: boolean;
}

export function MonographRail({
  items,
  onOpenIntelligence,
  project,
}: {
  items: NavEntry[];
  onOpenIntelligence?: () => void;
  project?: RailProject | null;
}) {
  const groups = buildGroups(items);
  return (
    <>
      <a className="mg-skip" href="#mg-content">Přeskočit na obsah</a>
      <nav className="mg-rail" aria-label="Hlavní navigace">
        <span className="mg-brand" aria-hidden="true">CS</span>
        {groups.map((g) => {
          const first = g.entries[0];
          const active = g.entries.some((e) => e.active);
          return (
            <Link
              key={g.n}
              href={first.href}
              onClick={first.onClick}
              className="mg-tab"
              aria-current={active ? 'page' : undefined}
              data-testid={first.testId}
            >
              <span className="n">{g.n}</span>
              <span className="t">{g.label}</span>
            </Link>
          );
        })}
        {project && (
          <div className="mg-sub" role="group" aria-label={project.current ? 'Tento projekt' : 'Naposledy otevřený projekt'} data-testid="rail-project-layer">
            <span className="mg-sub__label" aria-hidden="true">Projekt</span>
            <Link href={`/projects/${project.id}/meetings`} className="mg-subtab" aria-current={project.meetingsActive ? 'page' : undefined}
              title={project.current ? 'Porady projektu' : 'Porady naposledy otevřeného projektu'} data-testid="rail-meetings">
              <CalendarClock size={15} aria-hidden="true" />
              <span className="t">Porady</span>
            </Link>
            {onOpenIntelligence ? (
              <button type="button" className="mg-subtab" onClick={onOpenIntelligence} title="Project Intelligence (Cmd+I)" data-testid="rail-intelligence">
                <Sparkles size={15} aria-hidden="true" />
                <span className="t">Intel</span>
              </button>
            ) : (
              <Link href={`/projects/${project.id}?panel=intelligence`} className="mg-subtab"
                title={project.current ? 'Project Intelligence' : 'Project Intelligence naposledy otevřeného projektu'} data-testid="rail-intelligence">
                <Sparkles size={15} aria-hidden="true" />
                <span className="t">Intel</span>
              </Link>
            )}
          </div>
        )}
      </nav>
    </>
  );
}

export function MonographBottomNav({
  items,
  onOpenIntelligence,
}: {
  items: NavEntry[];
  onOpenIntelligence?: () => void;
}) {
  const groups = buildGroups(items);
  return (
    <nav className="mg-bottomnav" aria-label="Hlavní navigace (mobil)">
      {groups.map((g) => {
        const first = g.entries[0];
        const active = g.entries.some((e) => e.active);
        return (
          <Link key={g.n} href={first.href} onClick={first.onClick} aria-current={active ? 'page' : undefined}>
            <span className="n">{g.n}</span>
            <span className="t">{g.label}</span>
          </Link>
        );
      })}
      {onOpenIntelligence && (
        <button type="button" onClick={onOpenIntelligence} data-testid="bottom-intelligence">
          <span className="n" aria-hidden="true"><Sparkles size={13} /></span>
          <span className="t">Intel</span>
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

/** Číslovaná podnabídka (02.1 …) pro trasy, kde stránka sama přepínač nemá (porady, AI). */
export function MonographSubNav({ n, label, items }: { n: string; label: string; items: SubNavItem[] }) {
  return (
    <nav className="mg-subnav" aria-label={label}>
      {items.map((s, i) => (
        <Link key={s.href + i} href={s.href} onClick={s.onClick} aria-current={s.active ? 'page' : undefined} data-testid={s.testId}>
          <span className="num">{n}.{i + 1}</span>
          <span className="ttl">{s.label}</span>
        </Link>
      ))}
    </nav>
  );
}

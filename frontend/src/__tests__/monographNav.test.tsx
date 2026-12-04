import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { buildGroups, MonographRail, MonographBottomNav, MonographSubNav, type NavEntry } from '../components/layout/MonographNav';

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...rest}>{children}</a> }));

const entry = (key: string, label: string, href: string, active = false): NavEntry => ({ key, label, href, active, testId: `t-${key}` });
const ITEMS = [
  entry('team', 'Tým', '/team'),
  entry('board', 'Board', '/projects/p1?view=board', true),
  entry('calendar', 'Kalendář', '/calendar'),
  entry('projects', 'Projekty', '/projects'),
  entry('overview', 'Přehled', '/'),
];

describe('Monograph navigace (V1.2 FP-08, RUN 15 Přehled)', () => {
  it('přesně pět číslovaných sekcí v pevném pořadí: 01 Přehled, 02 Projekty, 03 Board, 04 Kalendář, 05 Tým (Board se nepřekládá)', () => {
    expect(buildGroups(ITEMS).map((g) => `${g.n} ${g.label}`)).toEqual(['01 Přehled', '02 Projekty', '03 Board', '04 Kalendář', '05 Tým']);
    // unknown keys (the old AI section) never get a number
    expect(buildGroups([...ITEMS, entry('ai-studio', 'AI Studio', '/ai-control-center')]).length).toBe(5);
  });
  it('rejstřík: skip link, aria-current na aktivní sekci, žádná projektová podvrstva, nástroje dole', () => {
    render(<MonographRail items={ITEMS} utilities={<button type="button">Vzhled</button>} />);
    expect(screen.getByText('Přeskočit na obsah').getAttribute('href')).toBe('#mg-content');
    const nav = screen.getByRole('navigation', { name: 'Hlavní navigace' });
    expect(Array.from(nav.querySelectorAll('a.mg-tab')).map((a) => a.getAttribute('href'))).toEqual(['/', '/projects', '/projects/p1?view=board', '/calendar', '/team']);
    expect(nav.querySelector('[aria-current="page"]')?.textContent).toContain('Board');
    expect(screen.queryByTestId('rail-project-layer')).toBeNull();
    expect(screen.queryByText('Porady')).toBeNull();
    expect(screen.queryByText('Intel')).toBeNull();
    expect(screen.getByRole('group', { name: 'Nástroje' }).textContent).toContain('Vzhled');
  });
  it('spodní pruh: stejných pět cílů; tlačítko AI jen když je asistent k dispozici', () => {
    const { unmount } = render(<MonographBottomNav items={ITEMS} />);
    const nav = screen.getByRole('navigation', { name: 'Hlavní navigace (mobil)' });
    expect(nav.querySelectorAll('a').length).toBe(5);
    expect(nav.querySelector('button')).toBeNull();
    unmount();
    const open = vi.fn();
    render(<MonographBottomNav items={ITEMS} onOpenAssistant={open} />);
    screen.getByRole('button', { name: 'AI asistent' }).click();
    expect(open).toHaveBeenCalledOnce();
  });
  it('podnabídka bez čísla (AI stránky) a s číslem (porady)', () => {
    const { unmount } = render(<MonographSubNav label="AI" items={[{ label: 'AI Studio', href: '/ai-control-center', active: true }]} />);
    expect(screen.getByRole('navigation', { name: 'AI' }).textContent).toBe('AI Studio');
    unmount();
    render(<MonographSubNav n="03" label="Zobrazení projektu" items={[{ label: 'Přehled', href: '/p?view=dashboard', active: false }, { label: 'Board', href: '/p?view=board', active: false }]} />);
    expect(screen.getByRole('navigation', { name: 'Zobrazení projektu' }).textContent).toBe('03.1Přehled03.2Board');
  });
});

import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import AboutContent from '../../components/legal/AboutContent';
import PrivacyContent from '../../components/legal/PrivacyContent';
import PortfolioContent from '../../components/legal/PortfolioContent';
import { infoHref, INFO_TABS } from '../../components/legal/infoLinks';

vi.mock('next/navigation', () => ({ usePathname: () => '/informace', useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

const hrefs = () => Array.from(document.querySelectorAll('a')).map((a) => a.getAttribute('href') ?? '');

describe('V1.2 FP-16: one content, two shells', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it('tab links: public pages link to public pages, the app view to its own tabs', () => {
    expect(INFO_TABS.map((t) => t.label)).toEqual(['O aplikaci', 'Případová studie', 'Ochrana osobních údajů']);
    expect(infoHref('public', 'privacy', '#ai')).toBe('/privacy#ai');
    expect(infoHref('app', 'privacy', '#ai')).toBe('/informace?tab=ochrana-udaju#ai');
  });

  it.each([
    ['about', (v: 'public' | 'app') => <AboutContent variant={v} />],
    ['privacy', (v: 'public' | 'app') => <PrivacyContent variant={v} />],
    ['portfolio', (v: 'public' | 'app') => <PortfolioContent variant={v} />],
  ])('%s: public variant never links into the app; the app variant never links to the public pages or to /login', (_n, el) => {
    const pub = render(el('public'));
    expect(hrefs().filter((h) => h.startsWith('/informace'))).toEqual([]);
    pub.unmount();
    render(el('app'));
    expect(hrefs().filter((h) => /^\/(about|privacy|login)(#|$)/.test(h))).toEqual([]);
  });

  it('privacy discloses the V1.2 AI functions as implemented (what is sent, what is not, retention, deletion, no writes)', () => {
    render(<PrivacyContent variant="public" />);
    const t = screen.getByTestId('privacy-ai').textContent ?? '';
    for (const must of ['jen účty, kterým je AI na serveru výslovně povolená', 'nic v nich nevytváří, nemění ani nemaže',
      'nejvýše čtyři předchozí zprávy', 'Neposílá přepisy porad, přílohy, obsah souborů ani e-maily', 'nejvýše 90 dní',
      // RUN 02 (D3): the bounded extra context is disclosed exactly as implemented, plus the router step and the demo
      'krátké úryvky popisů úkolů a komentářů', 'závěry porad (rozhodnutí, úkoly, rizika, otevřené otázky)', 'ke krátkému zařazení do kategorie',
      'bez volání AI; dotazy ani odpovědi se neukládají',
      '400 posledních zpráv', 'kdykoli smazat', 'přestane zobrazovat', 'jen rozepsaný popis a název úkolu', 'neukládá', 'bez textu otázky a odpovědi']) {
      expect(t, must).toContain(must);
    }
    expect(t).not.toContain('uložené AI shrnutí porady');               // meeting summaries reach the model only with MEETING_PI_ENABLED
    expect(document.body.textContent).toContain('Konverzace s AI asistentem nejvýše 90 dní');
  });

  it('the Soniox processing region follows the server configuration and never claims EU-only processing (RUN 03)', () => {
    render(<PrivacyContent variant="public" />);
    expect(screen.getByTestId('privacy-soniox-region').textContent).toContain('v datovém centru v USA');
    cleanup();
    vi.stubEnv('SONIOX_REGION', 'eu');
    render(<PrivacyContent variant="public" />);
    const t = screen.getByTestId('privacy-soniox-region').textContent ?? '';
    expect(t).toContain('v datovém centru v EU');
    expect(t).toContain('netvrdí zpracování výhradně v EU');
  });

  it('meeting summaries are disclosed exactly when the server sends them', () => {
    vi.stubEnv('MEETING_PI_ENABLED', '1');
    render(<PrivacyContent variant="public" />);
    expect(screen.getByTestId('privacy-ai').textContent).toContain('uložené AI shrnutí porady');
  });

  it('about describes V1.2 and the case study marks the assistant as simulation-verified only', () => {
    render(<><AboutContent variant="app" /><PortfolioContent variant="app" /></>);
    const t = document.body.textContent ?? '';
    expect(t).toContain('společný kalendář všech projektů');
    expect(t).toContain('Jste přihlášeni.');
    expect(t).toContain('živé volání modelu v produkci zatím neproběhlo');
  });
});

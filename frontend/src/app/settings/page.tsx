'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Navbar from '../../components/layout/Navbar';
import GoogleConnectionCard from '../../components/drive/GoogleConnectionCard';
import NotificationChannelsCard from '../../components/notify/NotificationChannelsCard';
import HubSettingsCard from '../../components/hub/HubSettingsCard';
import ConnectedAccountsOverview, { SECTIONS, isSectionId, type SectionId, type SectionSummary } from '../../components/settings/ConnectedAccountsOverview';
import { hasSupabaseConfig } from '../../lib/supabase';

/**
 * Nastavení → Propojené účty = Integration Center (FP-06.05; RUN 11 D1 before). Three categories side by side with their real state
 * (Google Workspace · Osobní oznámení = only you · Projektová komunikace = shared with the team), the selected one managed below.
 * All three cards stay mounted (each reports its own state and keeps a running pairing alive); only the selected panel is shown.
 * The category comes from ?sekce=…, an old #anchor link, or the provider a sign-in flow returned from.
 */
const HASH_TO_SECTION: Record<string, SectionId> = { google: 'google', oznameni: 'oznameni', projekty: 'projekty', hub: 'projekty' };
export default function SettingsPage() {
  const [outcome, setOutcome] = useState<string | null | undefined>(undefined);
  const [notifyOutcome, setNotifyOutcome] = useState<string | null | undefined>(undefined);
  const [hubOutcome, setHubOutcome] = useState<string | null | undefined>(undefined);
  const [summaries, setSummaries] = useState<Partial<Record<SectionId, SectionSummary | null>>>({});
  const report = useCallback((id: SectionId) => (s: SectionSummary | null) => setSummaries((prev) => (prev[id] === s ? prev : { ...prev, [id]: s })), []);
  const [onGoogle] = useState(() => report('google'));
  const [onNotify] = useState(() => report('oznameni'));
  const [onHub] = useState(() => report('projekty'));
  const [selected, setSelected] = useState<SectionId>('google');
  const select = useCallback((id: SectionId) => {
    setSelected(id);
    const url = new URL(window.location.href);
    url.searchParams.set('sekce', id);
    url.hash = '';
    window.history.replaceState(null, '', url.pathname + url.search);
  }, []);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get('google');
    const n = params.get('notify');   // RUN 05: back from Slack (?notify=slack)
    const h = params.get('hub');      // RUN 07: back from the project Slack app install (?hub=slack)
    // keep the first answer: React dev mode runs this effect twice, the second time after the URL was cleaned
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOutcome((prev) => prev ?? q);
    setNotifyOutcome((prev) => prev ?? n);
    setHubOutcome((prev) => prev ?? h);
    const sekce = params.get('sekce');
    const fromHash = HASH_TO_SECTION[window.location.hash.slice(1)];
    const initial: SectionId = q ? 'google' : n ? 'oznameni' : h ? 'projekty' : isSectionId(sekce) ? sekce : fromHash ?? 'google';
    setSelected(initial);
    if (q || n || h || fromHash) window.history.replaceState(null, '', `/settings?sekce=${initial}`);
  }, []);
  // a category this server does not offer (its card reported null) is never left selected
  const available = SECTIONS.filter((s) => summaries[s.id] !== null).map((s) => s.id);
  const shown: SectionId = available.includes(selected) ? selected : available[0] ?? selected;

  return (
    <div className="app-container" style={{ backgroundColor: 'var(--bg-page)' }}>
      <Navbar />
      <section className="app-hero">
        <div className="hero-content">
          <div className="hero-left">
            <span className="hero-team-label">Nastavení</span>
            <h1 className="hero-title">Propojené účty</h1>
            <p className="hero-desc">Služby, se kterými ClearSpace pracuje vaším jménem. Osobní propojení vidíte jen vy; projektová komunikace je sdílená s týmem. Každé propojení můžete kdykoli odpojit.</p>
          </div>
          <div className="hero-right" />
        </div>
      </section>
      <main id="mg-content" className="settings-page settings-page--center">
        {!hasSupabaseConfig ? (
          <section className="settings-card"><p>Propojení účtů je dostupné po přihlášení do ClearSpace s databází (v ukázkovém režimu není k dispozici).</p></section>
        ) : outcome === undefined ? null : (
          <>
            <ConnectedAccountsOverview summaries={summaries} selected={shown} onSelect={select} />
            <div role="tabpanel" id="ic-panel-google" aria-labelledby="ic-tab-google" className="ic-panel" hidden={shown !== 'google'} data-testid="ic-panel-google">
              <GoogleConnectionCard returnOutcome={outcome} onSummary={onGoogle} />
            </div>
            <div role="tabpanel" id="ic-panel-oznameni" aria-labelledby="ic-tab-oznameni" className="ic-panel" hidden={shown !== 'oznameni'} data-testid="ic-panel-oznameni">
              <NotificationChannelsCard returnOutcome={notifyOutcome} onSummary={onNotify} />
            </div>
            <div role="tabpanel" id="ic-panel-projekty" aria-labelledby="ic-tab-projekty" className="ic-panel" hidden={shown !== 'projekty'} data-testid="ic-panel-projekty">
              <HubSettingsCard returnOutcome={hubOutcome} onSummary={onHub} />
            </div>
          </>
        )}
      </main>
    </div>
  );
}

'use client';

import React, { useRef } from 'react';
import { Link2, BellRing, Plug, CheckCircle2, Circle, AlertTriangle, PauseCircle, MinusCircle, FlaskConical, ChevronRight } from 'lucide-react';

/**
 * FP-06.05 Integration Center: what one category reports about itself (RUN 11 D1, extended). `null` = not available on this server.
 * Everything here comes from the category's own server state; nothing is guessed in the overview.
 */
export type ServiceState = 'active' | 'paused' | 'off' | 'attention' | 'unavailable';
export interface SectionSummary {
  state: 'connected' | 'partial' | 'attention' | 'disconnected';
  /** One short line: who/what is connected, in plain words. */
  detail: string;
  /** Per-service state (Disk, Gmail, …; Slack, Telegram; Slack app, chat accounts). */
  services?: Array<{ label: string; state: ServiceState }>;
  /** Google: the server runs these services as a restricted pilot. */
  pilot?: boolean;
}

export const STATE_TEXT: Record<SectionSummary['state'], string> = {
  connected: 'Připojeno', partial: 'Částečně připojeno', attention: 'Vyžaduje pozornost', disconnected: 'Nepřipojeno',
};
const SERVICE_TEXT: Record<ServiceState, string> = {
  active: 'Aktivní', paused: 'Pozastaveno', off: 'Nepřipojeno', attention: 'Vyžaduje autorizaci', unavailable: 'Není na serveru',
};
const SERVICE_ICON: Record<ServiceState, typeof Circle> = {
  active: CheckCircle2, paused: PauseCircle, off: Circle, attention: AlertTriangle, unavailable: MinusCircle,
};

export const SECTIONS = [
  { id: 'google', title: 'Google Workspace', Icon: Link2, scope: 'Osobní účet', purpose: 'Soubory, e-maily a události, které sami připojíte k projektům.' },
  { id: 'oznameni', title: 'Osobní oznámení', Icon: BellRing, scope: 'Jen pro vás', purpose: 'Soukromé zprávy z ClearSpace do vašeho Slacku nebo Telegramu.' },
  { id: 'projekty', title: 'Projektová komunikace', Icon: Plug, scope: 'Sdílené s týmem', purpose: 'Slack aplikace pro projekty a vaše chat účty pro kanály a skupiny týmu.' },
] as const;
export type SectionId = typeof SECTIONS[number]['id'];
export const isSectionId = (v: string | null | undefined): v is SectionId => SECTIONS.some((s) => s.id === v);

export function StateChip({ state, testId }: { state: SectionSummary['state']; testId?: string }) {
  const Icon = state === 'connected' ? CheckCircle2 : state === 'attention' ? AlertTriangle : state === 'partial' ? PauseCircle : Circle;
  return (
    <span className={`settings-chip ic-chip is-${state}`} data-testid={testId}>
      <Icon size={13} aria-hidden="true" /> {STATE_TEXT[state]}
    </span>
  );
}

/**
 * The three categories side by side (one column on narrow screens) as a tab list: each tile says its purpose, its real state, the
 * connected account and the state of every service; the selected category's management is the panel below (`ic-panel-<id>`).
 * Arrow keys / Home / End move between tiles (WAI-ARIA tabs, manual activation with Enter/Space).
 */
export default function ConnectedAccountsOverview({ summaries, selected, onSelect }: {
  summaries: Partial<Record<SectionId, SectionSummary | null>>;
  selected: SectionId;
  onSelect: (id: SectionId) => void;
}) {
  const rows = SECTIONS.filter((s) => summaries[s.id] !== null);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  if (rows.length === 0) return null;
  const move = (i: number) => {
    const s = rows[(i + rows.length) % rows.length];
    refs.current[s.id]?.focus();
  };
  return (
    <div className="ic-overview" role="tablist" aria-label="Kategorie propojení" data-testid="settings-overview">
      {rows.map((s, i) => {
        const sum = summaries[s.id];
        const on = s.id === selected;
        return (
          <button
            key={s.id}
            ref={(el) => { refs.current[s.id] = el; }}
            type="button"
            role="tab"
            id={`ic-tab-${s.id}`}
            aria-selected={on}
            aria-controls={`ic-panel-${s.id}`}
            tabIndex={on ? 0 : -1}
            className={`ic-tile${on ? ' is-selected' : ''}${sum?.state === 'attention' ? ' needs-attention' : ''}`}
            onClick={() => onSelect(s.id)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); move(i + 1); }
              if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); move(i - 1); }
              if (e.key === 'Home') { e.preventDefault(); move(0); }
              if (e.key === 'End') { e.preventDefault(); move(rows.length - 1); }
            }}
            data-testid={`overview-${s.id}`}
          >
            <span className="ic-tile__head">
              <s.Icon size={18} aria-hidden="true" />
              <span className="ic-tile__title">{s.title}</span>
              <span className="ic-tile__scope">{s.scope}</span>
            </span>
            <span className="ic-tile__purpose">{s.purpose}</span>
            <span className="ic-tile__state">
              {sum === undefined ? <span className="mi-muted">Načítání…</span> : sum && (
                <>
                  <StateChip state={sum.state} testId={`overview-${s.id}-state`} />
                  {sum.pilot && <span className="settings-chip ic-chip is-pilot"><FlaskConical size={13} aria-hidden="true" /> Pilotní režim</span>}
                </>
              )}
            </span>
            {sum && <span className="ic-tile__detail">{sum.detail}</span>}
            {sum?.services && sum.services.length > 0 && (
              <span className="ic-tile__services">
                {sum.services.map((x) => {
                  const Icon = SERVICE_ICON[x.state];
                  return (
                    <span key={x.label} className={`ic-svc is-${x.state}`}>
                      <Icon size={12} aria-hidden="true" /> {x.label}<span className="ic-svc__state">{SERVICE_TEXT[x.state]}</span>
                    </span>
                  );
                })}
              </span>
            )}
            <span className="ic-tile__cta" aria-hidden="true">{on ? 'Zobrazeno níže' : 'Spravovat'} <ChevronRight size={14} /></span>
          </button>
        );
      })}
    </div>
  );
}

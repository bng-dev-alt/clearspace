'use client';

import React from 'react';
import Link from 'next/link';
import { CalendarClock, ListChecks, MessagesSquare, Activity as ActivityIcon, Brain, Users, AlarmClock } from 'lucide-react';
import type { ProjectActivityLog } from '../../types/kanban';
import type { DeadlineItem, StatusBucket } from '../../lib/dashboardStats';
import type { ProjectIntelligence } from '../../lib/projectIntelligence';
import type { Meeting } from '../../services/meetingService';
import type { BriefRecord } from '../../services/intelligenceService';
import { describeActivity } from '../../lib/collab/activityText';
import { EmptyState } from '../ui';

/**
 * FP-06.04 widget contents. Everything shown is computed from real project data or read from saved records; nothing is invented.
 * Missing data = an honest empty state (and, where it helps, what would make the widget useful).
 */

const DAY = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', timeZone: 'Europe/Prague' });
const DAY_TIME = new Intl.DateTimeFormat('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Prague' });
const REL = new Intl.RelativeTimeFormat('cs', { numeric: 'auto' });
const fmtDue = (key: string) => DAY.format(new Date(`${key}T12:00:00Z`));
function ago(iso: string, now: Date): string {
  const min = Math.round((new Date(iso).getTime() - now.getTime()) / 60000);
  if (Math.abs(min) < 60) return REL.format(min, 'minute');
  const h = Math.round(min / 60);
  if (Math.abs(h) < 24) return REL.format(h, 'hour');
  return REL.format(Math.round(h / 24), 'day');
}

/** Small "not available here" note for data that needs a signed-in account (demo mode has no meetings/briefs). */
export function Unavailable({ text }: { text: string }) {
  return <p className="dash-note">{text}</p>;
}

export function HealthWidget({ intel, compact }: { intel: ProjectIntelligence; compact: boolean }) {
  const { health, insights } = intel;
  return (
    <div className="dash-health" data-level={health.level}>
      <div className="dash-health__top">
        <span className="dash-health__score" aria-label={`Skóre zdraví ${health.score} ze 100`}>{health.score}</span>
        <span className="dash-health__label">
          <strong>{health.label}</strong>
          <span>{health.reason}</span>
        </span>
      </div>
      {!compact && (
        insights.length === 0
          ? <p className="dash-note">Žádné signály, které by zdraví snižovaly.</p>
          : <ul className="dash-list dash-list--signals">
              {insights.slice(0, 4).map((i) => (
                <li key={i.id} data-severity={i.severity}><strong>{i.fact}</strong> <span>{i.note}</span></li>
              ))}
            </ul>
      )}
    </div>
  );
}

const BUCKETS: Array<{ key: StatusBucket; label: string }> = [
  { key: 'todo', label: 'K řešení' }, { key: 'doing', label: 'Rozpracováno' }, { key: 'review', label: 'K revizi' }, { key: 'done', label: 'Hotovo' }, { key: 'none', label: 'Bez role' },
];

export function ProgressWidget({ dist, rate }: { dist: Record<StatusBucket, number>; rate: number }) {
  const total = Object.values(dist).reduce((a, b) => a + b, 0);
  if (total === 0) return <EmptyState icon={<ListChecks size={22} />} title="Zatím žádné úkoly" description="Postup se zobrazí, jakmile projekt bude mít úkoly." />;
  return (
    <div className="dash-progress">
      <div className="dash-progress__head">
        <span className="dash-progress__pct">{rate}<small>%</small></span>
        <span className="dash-note">dokončeno ({dist.done} z {total})</span>
      </div>
      <div className="dash-stack" role="img" aria-label={BUCKETS.filter((b) => dist[b.key] > 0).map((b) => `${b.label} ${dist[b.key]}`).join(', ')}>
        {BUCKETS.filter((b) => dist[b.key] > 0).map((b) => (
          <span key={b.key} className={`dash-stack__seg dash-stack__seg--${b.key}`} style={{ flexGrow: dist[b.key] }} />
        ))}
      </div>
      <ul className="dash-legend">
        {BUCKETS.filter((b) => b.key !== 'none' || dist.none > 0).map((b) => (
          <li key={b.key}><span className={`dash-legend__swatch dash-stack__seg--${b.key}`} aria-hidden="true" />{b.label}<strong>{dist[b.key]}</strong></li>
        ))}
      </ul>
    </div>
  );
}

export function DeadlinesWidget({ items, onOpen, max = 5 }: { items: DeadlineItem[]; onOpen?: (columnId: string, cardId: string) => void; max?: number }) {
  if (items.length === 0) return <EmptyState icon={<AlarmClock size={22} />} title="Žádné blízké termíny" description="V příštích 14 dnech nemá žádný otevřený úkol termín." />;
  return (
    <ul className="dash-list" data-testid="dash-deadlines">
      {items.slice(0, max).map((d) => (
        <li key={d.cardId} className={d.overdue ? 'is-overdue' : undefined}>
          <span className="dash-list__date">{d.overdue ? 'Po termínu' : fmtDue(d.due)}{d.overdue && <small>{fmtDue(d.due)}</small>}</span>
          {onOpen
            ? <button type="button" className="dash-list__link" onClick={() => onOpen(d.columnId, d.cardId)}>{d.title}</button>
            : <span>{d.title}</span>}
          {d.assignees.length > 0 && <span className="dash-list__meta">{d.assignees.join(', ')}</span>}
        </li>
      ))}
      {items.length > max && <li className="dash-note">a dalších {items.length - max}</li>}
    </ul>
  );
}

export function MeetingsWidget({ meetings, projectId, now, max = 4 }: { meetings: Meeting[] | null | 'demo'; projectId: string; now: Date; max?: number }) {
  if (meetings === 'demo') return <Unavailable text="Porady jsou dostupné po přihlášení k účtu, v ukázkovém režimu nejsou." />;
  if (meetings === null) return <p className="dash-note">Načítám porady…</p>;
  const upcoming = meetings
    .filter((m) => m.live.state === 'live' || m.live.state === 'paused' || new Date(m.endsAt ?? m.occurredAt).getTime() >= now.getTime())
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  if (upcoming.length === 0) {
    return (
      <div className="dash-empty-cta">
        <EmptyState icon={<CalendarClock size={22} />} title="Žádná naplánovaná porada" description="Nadcházející porady projektu se objeví tady." />
        <Link href={`/projects/${projectId}/meetings`} className="dash-more">Otevřít porady</Link>
      </div>
    );
  }
  return (
    <>
      <ul className="dash-list" data-testid="dash-meetings">
        {upcoming.slice(0, max).map((m) => (
          <li key={m.id}>
            <span className="dash-list__date">{m.live.state === 'live' ? 'Probíhá' : DAY_TIME.format(new Date(m.occurredAt))}</span>
            <Link href={`/projects/${projectId}/meetings/${m.id}`} className="dash-list__link">{m.title}</Link>
          </li>
        ))}
      </ul>
      <Link href={`/projects/${projectId}/meetings`} className="dash-more">Všechny porady</Link>
    </>
  );
}

export function MeetingIntelWidget({ briefs, pending, meetings, projectId }: {
  briefs: Array<{ meetingId: string; summary: string; createdAt: string }> | null | 'demo';
  pending: number | null;
  meetings: Meeting[] | null | 'demo';
  projectId: string;
}) {
  if (briefs === 'demo') return <Unavailable text="Shrnutí porad jsou dostupná po přihlášení k účtu." />;
  if (briefs === null) return <p className="dash-note">Načítám shrnutí porad…</p>;
  const title = (id: string) => (Array.isArray(meetings) ? meetings.find((m) => m.id === id)?.title : undefined) ?? 'Porada';
  return (
    <div className="dash-mi">
      {pending !== null && pending > 0 && (
        <Link href={`/projects/${projectId}/meetings`} className="dash-mi__pending" data-testid="dash-mi-pending">
          {pending} {pending === 1 ? 'návrh čeká' : pending < 5 ? 'návrhy čekají' : 'návrhů čeká'} na rozhodnutí
        </Link>
      )}
      {briefs.length === 0
        ? <EmptyState icon={<MessagesSquare size={22} />} title="Zatím žádné shrnutí porady" description="Po analýze přepisu porady se tu objeví její shrnutí." />
        : <ul className="dash-list dash-list--stacked">
            {briefs.map((b) => (
              <li key={b.meetingId}>
                <Link href={`/projects/${projectId}/meetings/${b.meetingId}`} className="dash-list__link">{title(b.meetingId)}</Link>
                <p>{b.summary}</p>
              </li>
            ))}
          </ul>}
    </div>
  );
}

export function PiBriefWidget({ brief, onOpen }: { brief: BriefRecord | null | undefined | 'demo'; onOpen?: () => void }) {
  if (brief === 'demo') return <Unavailable text="Project Brief je dostupný po přihlášení k účtu." />;
  if (brief === undefined) return <p className="dash-note">Načítám Project Brief…</p>;
  return (
    <div className="dash-pi">
      {brief === null
        ? <EmptyState icon={<Brain size={22} />} title="Zatím žádný uložený Project Brief" description="Brief vytvoříte v Project Intelligence. Dashboard ho nikdy negeneruje sám." />
        : <>
            <p className="dash-note">Vytvořeno {DAY_TIME.format(new Date(brief.createdAt))} · sdíleno v projektu</p>
            <p className="dash-pi__summary">{brief.summary}</p>
            {brief.nextActions.length > 0 && (
              <ul className="dash-list">
                {brief.nextActions.slice(0, 3).map((a, i) => <li key={i}><span>{a.text}</span></li>)}
              </ul>
            )}
          </>}
      {onOpen && <button type="button" className="dash-more" onClick={onOpen}>Otevřít Project Intelligence</button>}
    </div>
  );
}

export function ActivityWidget({ logs, now, max = 6 }: { logs: ProjectActivityLog[] | null; now: Date; max?: number }) {
  if (logs === null) return <p className="dash-note">Načítám aktivitu…</p>;
  if (logs.length === 0) return <EmptyState icon={<ActivityIcon size={22} />} title="Zatím žádná aktivita" description="Změny v projektu se zobrazí tady." />;
  return (
    <ul className="dash-list dash-list--activity" data-testid="dash-activity">
      {logs.slice(0, max).map((l) => (
        <li key={l.id}>
          <span><strong>{l.actorName || 'Někdo'}</strong> {describeActivity(l).text}</span>
          <time className="dash-list__meta" dateTime={l.createdAt}>{ago(l.createdAt, now)}</time>
        </li>
      ))}
    </ul>
  );
}

export function NoMemberNote() {
  return <EmptyState icon={<Users size={22} />} title="Nejste řešitelem v tomto projektu" description="Váš účet není propojený s členem týmu projektu." />;
}

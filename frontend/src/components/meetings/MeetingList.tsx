'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarClock } from 'lucide-react';
import { Button, EmptyState } from '../ui';
import { meetingService, MeetingServiceError, type Meeting, type MeetingItemCounts } from '../../services/meetingService';
import { plural } from '../../lib/plural';
import NewMeetingForm from './NewMeetingForm';
import MeetingBreadcrumb from './MeetingBreadcrumb';
import { meetingState, splitTimeline, startsSoon } from '../../lib/meetings/groups';
import { conferenceProvider } from './ScheduleCard';
import './meetings.css';

const pad2 = (n: number) => String(n).padStart(2, '0');
const hm = (d: Date) => d.toLocaleTimeString('cs-CZ', { hour: 'numeric', minute: '2-digit' });

/** "14:00–14:30 · 30 min" (or just the start when the end is unknown; live transcripts show the transcribed minutes). */
function timeText(m: Meeting): string {
  const start = new Date(m.occurredAt);
  if (m.endsAt) {
    const min = Math.round((Date.parse(m.endsAt) - Date.parse(m.occurredAt)) / 60000);
    return `${hm(start)}–${hm(new Date(m.endsAt))} · ${min} min`;
  }
  return `${hm(start)}${m.live.ms ? ` · ${Math.round(m.live.ms / 60000)} min přepisu` : ''}`;
}

function sourceText(m: Meeting): string {
  return m.sourceKind === 'text' ? 'vložený text' : m.live.segments ? 'živý přepis' : m.audio.path ? 'nahraný záznam' : '';
}

export default function MeetingList({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [counts, setCounts] = useState<Record<string, MeetingItemCounts>>({});
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [now] = useState(() => Date.now()); // render-stable "now" for the upcoming/history split
  const thisYear = new Date(now).getFullYear();

  const load = useCallback(async () => {
    try {
      const [m, c] = await Promise.all([meetingService.list(projectId), meetingService.itemCounts(projectId)]);
      setMeetings(m);
      setCounts(c);
      setError(null);
    } catch (e) {
      setMeetings([]);
      setError(e instanceof MeetingServiceError ? e.message : 'Porady se nepodařilo načíst.');
    }
  }, [projectId]);

  useEffect(() => {
    // Načtení dat z externího systému (Supabase); setState proběhne až po await.
    void load();
    // Úklid zvuku po termínu, osiřelých a nepřipojených souborů (aplikace nemá plánovač). Nezávisí na příznacích přepisu:
    // zvuk, který už je nahraný, se maže i při vypnutém přepisu. Best-effort, jedna selhaná položka nezastaví ostatní.
    void meetingService.sweepAudio(projectId);
  }, [load, projectId]);

  const { upcoming, history } = splitTimeline(meetings ?? [], now);

  const row = (m: Meeting) => {
    const d = new Date(m.occurredAt);
    const st = meetingState(m, counts[m.id], now);
    const meta = [timeText(m), st.transcript ? `Přepis k dispozici${sourceText(m) ? ` (${sourceText(m)})` : ''}` : '', m.conferenceUrl ? conferenceProvider(m.conferenceUrl) : '']
      .filter(Boolean).join(' · ');
    return (
      <li key={m.id} className="mi-tl-row" data-state={st.key}>
        <time className="mi-tl-date" dateTime={d.toISOString()}>
          <span className="mi-tl-day">{pad2(d.getDate())}</span>
          <span className="mi-tl-month">{d.toLocaleDateString('cs-CZ', { month: 'long' })}</span>
          {d.getFullYear() !== thisYear && <span className="mi-tl-year">{d.getFullYear()}</span>}
        </time>
        <div className="mi-tl-main">
          <Link href={`/projects/${projectId}/meetings/${m.id}`} className="mi-tl-card" data-testid={`meeting-link-${m.id}`}>
            <span className="mi-tl-body">
              <strong className="mi-tl-title">{m.title}</strong>
              <span className="mi-tl-meta">{meta}</span>
              {st.label && <span className="mi-tl-status" data-status={st.key}>{st.label}</span>}
              {st.pending > 0 && <span className="mi-tl-pending">{st.pending} {plural(st.pending, 'položka čeká', 'položky čekají', 'položek čeká')} na schválení</span>}
              {startsSoon(m, now) && (
                <span className="mi-start-hint" data-testid={`meeting-start-hint-${m.id}`}>
                  {Date.parse(m.occurredAt) <= now ? 'Porada probíhá – spusťte přepis' : 'Začíná brzy – připravte přepis'}
                </span>
              )}
            </span>
            <span className="mi-tl-open" aria-hidden="true">→</span>
          </Link>
        </div>
      </li>
    );
  };

  const section = (no: string, id: string, title: string, items: Meeting[], empty: string, testId: string) => (
    <section className="mi-tl-section" aria-labelledby={id} data-testid={`${testId}-section`}>
      <h2 id={id} className="mi-tl-heading"><span className="mi-tl-no">{no}</span> {title} <span className="mi-muted">({items.length})</span></h2>
      {items.length === 0 ? <p className="mi-muted mi-tl-empty">{empty}</p> : <ol className="mi-tl" data-testid={testId}>{items.map(row)}</ol>}
    </section>
  );

  return (
    <section className="mi-page" aria-labelledby="mi-heading" data-testid="meetings-page">
      <MeetingBreadcrumb projectId={projectId} />
      <div className="mi-row" style={{ justifyContent: 'space-between' }}>
        <h1 id="mi-heading">Porady</h1>
        <Button variant={showForm ? 'ghost' : 'primary'} onClick={() => setShowForm((v) => !v)} data-testid="meeting-new" aria-expanded={showForm}>
          {showForm ? 'Zavřít formulář' : 'Nová porada'}
        </Button>
      </div>

      {showForm && (
        <NewMeetingForm
          projectId={projectId}
          onCreated={(id) => router.push(`/projects/${projectId}/meetings/${id}`)}
        />
      )}

      {error && (
        <p role="alert" className="mi-error" data-testid="meetings-error">
          {error}
        </p>
      )}

      {meetings === null ? (
        <p className="mi-muted mg-loading" role="status">Načítám porady…</p>
      ) : meetings.length === 0 && !error ? (
        <EmptyState
          icon={<CalendarClock size={28} />}
          title="Zatím žádné porady"
          description="Vložte přepis porady a ClearSpace z něj navrhne rozhodnutí, úkoly a rizika. Do projektu se nic nezapíše bez vašeho schválení."
        />
      ) : (
        <>
          {section('01', 'mi-tl-upcoming', 'Nadcházející porady', upcoming, 'Žádné naplánované porady.', 'meeting-list-upcoming')}
          {section('02', 'mi-tl-history', 'Historie porad', history, 'Zatím žádné proběhlé porady.', 'meeting-list')}
        </>
      )}
    </section>
  );
}

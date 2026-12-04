'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, CalendarClock, ChevronLeft, ChevronRight, ExternalLink, Lock, CheckSquare, Video, FolderOpen } from 'lucide-react';
import Navbar from '../layout/Navbar';
import ModalShell from '../ui/ModalShell';
import StatusMessage from '../ui/StatusMessage';
import { useAuth } from '../../hooks/useAuth';
import { kanbanService, type Project } from '../../services/kanbanService';
import { driveService, serviceActive, type GoogleStatus } from '../../services/driveService';
import { eventWhen, MY_LAYER_TEXT } from '../../services/calendarService';
import { loadInternalCalendar, loadPersonalCalendar, DriveError } from '../../services/globalCalendarService';
import {
  filterEvents, KIND_LABEL, localKey, projectHue, projectTag, shiftAnchor, sortDay, visibleRange,
  type CalView, type GEvent, type GKind,
} from '../../lib/globalCalendar';

const WEEKDAYS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];
const VIEW_KEY = 'global_calendar_view';
const LAYER_KEY = 'cs_calendar_my_layer'; // shared with the project calendar: one "show my Google calendar" choice per browser
const MAX_PER_DAY = 3;
const KIND_ICON: Record<GKind, typeof CalendarDays> = { task: CheckSquare, meeting: CalendarClock, linked: CalendarDays, personal: Lock };

const time = (iso: string) => new Date(iso).toLocaleTimeString('cs-CZ', { hour: 'numeric', minute: '2-digit' });

/**
 * V1.2 FP-12: one calendar across every project the signed-in person can open. Read-only overview and navigation: editing and scheduling
 * stay in the project (its calendar, board and meetings); no new write API and no new calendar sync.
 */
export default function GlobalCalendar() {
  const { user } = useAuth();
  const [view, setView] = useState<CalView>('month');
  const [anchor, setAnchor] = useState(() => new Date());
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [internal, setInternal] = useState<{ events: GEvent[]; attached: Set<string>; truncated: boolean } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [google, setGoogle] = useState<GoogleStatus | null>(null);
  const [showMine, setShowMine] = useState(false);
  const [mine, setMine] = useState<{ events: GEvent[]; truncated: boolean } | null>(null);
  const [mineError, setMineError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string>('');
  const [assignee, setAssignee] = useState<string>('');
  const [kinds, setKinds] = useState<Set<GKind>>(() => new Set<GKind>(['task', 'meeting', 'linked']));
  const [showDone, setShowDone] = useState(false);
  const [selected, setSelected] = useState<GEvent | null>(null);

  // stored preferences after hydration (phones start on the list, which is readable at any width)
  useEffect(() => {
    try {
      const v = localStorage.getItem(VIEW_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (v === 'month' || v === 'week' || v === 'agenda') setView(v);
      else if (window.matchMedia('(max-width: 760px)').matches) setView('agenda');
      setShowMine(localStorage.getItem(LAYER_KEY) === '1');
    } catch { /* storage blocked: defaults */ }
  }, []);
  const changeView = (v: CalView) => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* ignore */ } };

  const range = useMemo(() => visibleRange(view === 'agenda' ? 'month' : view, anchor), [view, anchor]);
  const rangeKey = `${localKey(range.start)}|${localKey(range.end)}`;

  useEffect(() => {
    let alive = true;
    kanbanService.fetchProjects(user?.id).then((p) => { if (alive) setProjects(p); }).catch(() => { if (alive) setProjects([]); });
    driveService.status().then((s) => { if (alive) setGoogle(s); }).catch(() => { if (alive) setGoogle({ configured: false, connection: null }); });
    return () => { alive = false; };
  }, [user]);

  const loadRange = useCallback(async (start: Date, end: Date, isAlive: () => boolean) => {
    try {
      const r = await loadInternalCalendar(start, end);
      if (!isAlive()) return;
      setInternal({ events: r.events, attached: r.attachedExternalIds, truncated: r.truncated });
      setLoadError(null);
    } catch {
      if (isAlive()) { setInternal({ events: [], attached: new Set(), truncated: false }); setLoadError('Termíny a porady se nepodařilo načíst. Zkuste stránku obnovit.'); }
    }
  }, []);
  useEffect(() => {
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async load of the visible range; state is set after the request
    void loadRange(range.start, range.end, () => alive);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the range is identified by its key
  }, [rangeKey, loadRange]);

  const calendarAvailable = Boolean(google?.configured && google.calendarAvailable);
  const calendarOn = serviceActive(google, 'calendar');
  useEffect(() => {
    if (!showMine || !calendarOn || !internal) return;
    let alive = true;
    loadPersonalCalendar(range.start, range.end, internal.attached)
      .then((r) => { if (alive) { setMine(r); setMineError(null); } })
      .catch((e) => { if (alive) { setMine(null); setMineError(e instanceof DriveError ? e.message : 'Váš Google kalendář se nepodařilo načíst. Interní termíny a porady se zobrazují dál.'); } });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showMine, calendarOn, rangeKey, internal]);
  const toggleMine = (on: boolean) => {
    setShowMine(on);
    if (!on) { setMine(null); setMineError(null); }
    try { localStorage.setItem(LAYER_KEY, on ? '1' : '0'); } catch { /* ignore */ }
  };

  const projectById = useMemo(() => new Map((projects ?? []).map((p) => [p.id, p])), [projects]);
  // an event of a project that is not in the person's list (deleted meanwhile, access removed) is never shown
  const all = useMemo(() => [
    ...(internal?.events ?? []).filter((e) => e.projectId && projectById.has(e.projectId)),
    ...(showMine && calendarOn ? mine?.events ?? [] : []),
  ], [internal, mine, showMine, calendarOn, projectById]);
  const assignees = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of all) e.assigneeIds?.forEach((id, i) => m.set(id, e.assigneeNames?.[i] ?? id));
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'cs'));
  }, [all]);
  const effectiveKinds = useMemo(() => {
    const k = new Set(kinds);
    if (showMine && calendarOn) k.add('personal');
    return k;
  }, [kinds, showMine, calendarOn]);
  const visible = useMemo(() => filterEvents(all, {
    projectId: projectId || null, kinds: effectiveKinds, showDone, assignee: assignee || null, userId: user?.id ?? null,
  }), [all, projectId, effectiveKinds, showDone, assignee, user]);
  const byDay = useMemo(() => {
    const m = new Map<string, GEvent[]>();
    for (const e of visible) for (const d of e.days) { const l = m.get(d) ?? []; l.push(e); m.set(d, l); }
    for (const l of m.values()) l.sort(sortDay);
    return m;
  }, [visible]);

  const toggleKind = (k: GKind, on: boolean) => setKinds((prev) => { const n = new Set(prev); if (on) n.add(k); else n.delete(k); return n; });
  const todayKey = localKey(new Date());
  const periodLabel = view === 'week'
    ? `${range.days[0].toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' })} – ${range.days[6].toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' })}`
    : anchor.toLocaleDateString('cs-CZ', { month: 'long', year: 'numeric' });
  const inMonth = (d: Date) => view !== 'month' || d.getMonth() === anchor.getMonth();

  const chip = (e: GEvent, compact = false) => {
    const p = e.projectId ? projectById.get(e.projectId) : null;
    const Icon = KIND_ICON[e.kind];
    const label = `${KIND_LABEL[e.kind]}${p ? ` · ${p.name}` : ''}: ${e.title}${e.allDay ? '' : `, ${time(e.start)}`}${e.done ? ' (dokončeno)' : ''}${e.overdue ? ' (po termínu)' : ''}`;
    return (
      <button key={e.key} type="button" onClick={() => setSelected(e)} title={label} aria-label={label}
        className={`gc-chip gc-chip--${e.kind}${e.done ? ' is-done' : ''}${e.overdue ? ' is-overdue' : ''}${e.deleted ? ' is-deleted' : ''}`}
        style={p ? ({ '--gc-hue': projectHue(p.id) } as React.CSSProperties) : undefined} data-testid={`gc-event-${e.key}`}>
        <Icon size={11} aria-hidden="true" className="gc-chip__icon" />
        {p && <span className="gc-chip__tag" aria-hidden="true">{projectTag(p.name)}</span>}
        {!e.allDay && !compact && <span className="gc-chip__time" aria-hidden="true">{time(e.start)}</span>}
        <span className="gc-chip__title">{e.title}</span>
      </button>
    );
  };

  const loading = !internal || !projects;
  return (
    <div className="app-container" style={{ overflowY: 'auto' }}>
      <Navbar />
      <section className="app-hero">
        <div className="hero-content">
          <div className="hero-left">
            <span className="hero-team-label">Kalendář</span>
            <h1 className="hero-title">Všechny projekty.</h1>
            <p className="hero-desc">Termíny úkolů, porady a události ze všech projektů, ke kterým máte přístup. Plánovat a upravovat můžete v kalendáři konkrétního projektu.</p>
          </div>
        </div>
      </section>

      <main className="gc-main">
        <div className="calendar-panel gc-panel" data-testid="global-calendar">
          <div className="calendar-header">
            <div className="calendar-title-group">
              <h2 className="calendar-month-title" aria-live="polite">{periodLabel}</h2>
              <span className="calendar-subtitle">Globální kalendář · {projects ? `${projects.length} ${projects.length === 1 ? 'projekt' : projects.length < 5 ? 'projekty' : 'projektů'}` : 'načítání'}</span>
            </div>
            <div className="calendar-nav">
              <div className="pl-viewswitch" role="group" aria-label="Zobrazení kalendáře">
                {([['month', 'Měsíc'], ['week', 'Týden'], ['agenda', 'Seznam']] as const).map(([v, l]) => (
                  <button key={v} type="button" aria-pressed={view === v} onClick={() => changeView(v)} data-testid={`gc-view-${v}`}>{l}</button>
                ))}
              </div>
              <button type="button" className="calendar-today-btn" onClick={() => setAnchor(new Date())} data-testid="gc-today">Dnes</button>
              <button type="button" className="calendar-nav-btn" onClick={() => setAnchor((a) => shiftAnchor(view === 'agenda' ? 'month' : view, a, -1))}
                aria-label={view === 'week' ? 'Předchozí týden' : 'Předchozí měsíc'} data-testid="gc-prev"><ChevronLeft size={16} /></button>
              <button type="button" className="calendar-nav-btn" onClick={() => setAnchor((a) => shiftAnchor(view === 'agenda' ? 'month' : view, a, 1))}
                aria-label={view === 'week' ? 'Další týden' : 'Další měsíc'} data-testid="gc-next"><ChevronRight size={16} /></button>
            </div>
          </div>

          <div className="calendar-layers gc-filters" role="group" aria-label="Filtry kalendáře">
            <label className="pl-select">
              <span>Projekt</span>
              <select className="cs-input" value={projectId} onChange={(e) => setProjectId(e.target.value)} data-testid="gc-project-filter">
                <option value="">Všechny projekty</option>
                {(projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label className="pl-select">
              <span>Řešitel úkolu</span>
              <select className="cs-input" value={assignee} onChange={(e) => setAssignee(e.target.value)} data-testid="gc-assignee-filter">
                <option value="">Kdokoli</option>
                <option value="me">Moje úkoly</option>
                {assignees.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <fieldset className="gc-kinds">
              <legend className="sr-only">Typy položek</legend>
              {(['task', 'meeting', 'linked'] as GKind[]).map((k) => {
                const Icon = KIND_ICON[k];
                return (
                  <label key={k} className="calendar-layer-toggle">
                    <input type="checkbox" checked={kinds.has(k)} onChange={(e) => toggleKind(k, e.target.checked)} data-testid={`gc-kind-${k}`} />
                    <Icon size={12} aria-hidden="true" /> {k === 'task' ? 'Termíny úkolů' : k === 'meeting' ? 'Porady' : 'Události projektů'}
                  </label>
                );
              })}
              <label className="calendar-layer-toggle">
                <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} data-testid="gc-show-done" />
                Dokončené úkoly
              </label>
              {calendarAvailable && calendarOn && (
                <label className="calendar-layer-toggle" title={MY_LAYER_TEXT}>
                  <input type="checkbox" checked={showMine} onChange={(e) => toggleMine(e.target.checked)} data-testid="gc-my-layer" />
                  <Lock size={12} aria-hidden="true" /> Můj Google kalendář <span className="calendar-layer-note">(vidíte jen vy)</span>
                </label>
              )}
              {calendarAvailable && !calendarOn && (
                <span className="drive-hint" data-testid="gc-google-off">Vlastní Google Kalendář lze zobrazit po připojení v <Link href="/settings?sekce=google">Propojených účtech</Link>.</span>
              )}
            </fieldset>
          </div>

          {loadError && <StatusMessage kind="error" testId="gc-error">{loadError}</StatusMessage>}
          {mineError && <StatusMessage kind="warning" testId="gc-google-error">{mineError}</StatusMessage>}
          {(internal?.truncated || mine?.truncated) && <StatusMessage kind="info">Zobrazení je omezené na první položky období (nejvýše 1 000 z každého zdroje, 250 vlastních událostí).</StatusMessage>}

          {loading ? (
            <p className="gc-empty mg-loading" role="status">Načítání kalendáře…</p>
          ) : view === 'agenda' ? (
            <div className="gc-agenda" data-testid="gc-agenda">
              {range.days.filter((d) => d.getMonth() === anchor.getMonth() && (byDay.get(localKey(d))?.length ?? 0) > 0).map((d) => (
                <section key={localKey(d)} className={`gc-agenda__day${localKey(d) === todayKey ? ' is-today' : ''}`} aria-label={d.toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long' })}>
                  <h3 className="gc-agenda__date">{d.toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' })}</h3>
                  <div className="gc-agenda__items">{byDay.get(localKey(d))!.map((e) => chip(e))}</div>
                </section>
              ))}
              {!range.days.some((d) => d.getMonth() === anchor.getMonth() && (byDay.get(localKey(d))?.length ?? 0) > 0) && (
                <p className="gc-empty">V tomto měsíci nic není. Zkuste jiný měsíc nebo upravte filtry.</p>
              )}
            </div>
          ) : (
            <>
              <div className="calendar-weekdays">{WEEKDAYS.map((d) => <div key={d} className="calendar-weekday">{d}</div>)}</div>
              <div className={`calendar-grid${view === 'week' ? ' gc-weekgrid' : ''}`} data-testid="gc-grid">
                {Array.from({ length: range.days.length / 7 }, (_, w) => (
                  <div key={w} className="calendar-week">
                    {range.days.slice(w * 7, w * 7 + 7).map((d) => {
                      const k = localKey(d);
                      const items = byDay.get(k) ?? [];
                      const limit = view === 'week' ? items.length : MAX_PER_DAY;
                      return (
                        <div key={k} className={`calendar-day${inMonth(d) ? '' : ' is-outside'}${k === todayKey ? ' is-today' : ''}`} data-testid={`gc-day-${k}`}>
                          <span className="calendar-day-number">{d.getDate()}</span>
                          <div className="calendar-day-cards">
                            {items.slice(0, limit).map((e) => chip(e, view === 'month'))}
                            {items.length > limit && (
                              <button type="button" className="calendar-more gc-more" onClick={() => { setAnchor(d); changeView('week'); }}
                                aria-label={`Další ${items.length - limit} položky dne ${d.getDate()}. ${d.getMonth() + 1}. v týdenním zobrazení`}>
                                +{items.length - limit} další
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </>
          )}
          <div className="calendar-footer gc-legend" aria-label="Legenda">
            {(['task', 'meeting', 'linked', 'personal'] as GKind[]).map((k) => {
              const Icon = KIND_ICON[k];
              return <span key={k} className={`gc-chip gc-chip--${k} gc-chip--legend`}><Icon size={11} aria-hidden="true" className="gc-chip__icon" /><span className="gc-chip__title">{KIND_LABEL[k]}</span></span>;
            })}
            <span className="pl-muted">Zkratka u položky = projekt.</span>
          </div>
        </div>
      </main>

      {selected && <EventDialog event={selected} project={selected.projectId ? projectById.get(selected.projectId) ?? null : null} onClose={() => setSelected(null)} />}
    </div>
  );
}

function EventDialog({ event: e, project, onClose }: { event: GEvent; project: Project | null; onClose: () => void }) {
  const Icon = KIND_ICON[e.kind];
  const when = e.kind === 'task'
    ? `Termín ${new Date(`${e.start}T00:00:00`).toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`
    : eventWhen({ start: e.start, end: e.end, allDay: e.allDay, timeZone: e.timeZone });
  return (
    <ModalShell isOpen onClose={onClose} title={e.title} icon={<Icon size={16} />} maxWidth={560} testId="gc-event-dialog">
      <p className="drive-link-meta"><strong>{KIND_LABEL[e.kind]}</strong>{project && <> · projekt <strong>{project.name}</strong></>}</p>
      <p className="drive-link-meta" data-testid="gc-event-when">
        {when}{e.recurring && ' · opakovaná'}{e.done && ' · dokončeno'}{e.overdue && ' · po termínu'}{e.deleted && ' · v Google Kalendáři smazaná'}
      </p>
      {e.kind === 'task' && e.assigneeNames && e.assigneeNames.length > 0 && <p className="drive-link-meta">Řešitelé: {e.assigneeNames.join(', ')}</p>}
      {e.kind === 'personal' && <p className="drive-hint">{MY_LAYER_TEXT}{e.isPrivate && ' Soukromou událost nelze připojit k projektu.'}</p>}
      {e.kind === 'linked' && <p className="drive-hint">Událost připojená k projektu. Členové projektu vidí jen základní údaje. Podrobnosti a úpravy jsou v kalendáři projektu.</p>}
      <div className="drive-panel-actions" style={{ marginTop: '0.75rem' }}>
        {e.kind === 'task' && project && e.cardId && (
          <Link href={`/projects/${project.id}?view=board&task=${encodeURIComponent(e.cardId)}`} className="cs-btn cs-btn--primary cs-btn--sm" data-testid="gc-open-task">
            <CheckSquare size={13} aria-hidden="true" /> Otevřít úkol
          </Link>
        )}
        {e.kind === 'meeting' && project && e.meetingId && (
          <Link href={`/projects/${project.id}/meetings/${e.meetingId}`} className="cs-btn cs-btn--primary cs-btn--sm" data-testid="gc-open-meeting">
            <CalendarClock size={13} aria-hidden="true" /> Otevřít poradu
          </Link>
        )}
        {e.kind === 'meeting' && e.conferenceUrl && /^https:\/\//.test(e.conferenceUrl) && (
          <a href={e.conferenceUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="cs-btn cs-btn--secondary cs-btn--sm" data-testid="gc-join">
            <Video size={13} aria-hidden="true" /> Připojit se
          </a>
        )}
        {e.kind === 'linked' && project && (
          <Link href={`/projects/${project.id}?view=calendar`} className="cs-btn cs-btn--primary cs-btn--sm" data-testid="gc-open-project-calendar">
            <CalendarDays size={13} aria-hidden="true" /> Kalendář projektu
          </Link>
        )}
        {e.kind === 'personal' && e.htmlLink && (
          <a href={e.htmlLink} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="cs-btn cs-btn--secondary cs-btn--sm" data-testid="gc-open-google">
            <ExternalLink size={13} aria-hidden="true" /> Otevřít v Google Kalendáři
          </a>
        )}
        {project && (
          <Link href={`/projects/${project.id}`} className="cs-btn cs-btn--ghost cs-btn--sm" data-testid="gc-open-project">
            <FolderOpen size={13} aria-hidden="true" /> Projekt
          </Link>
        )}
      </div>
    </ModalShell>
  );
}

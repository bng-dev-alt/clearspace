'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowUpRight, Ban, CalendarClock, CalendarDays, CheckSquare, CircleAlert, Clock, Sparkles, X } from 'lucide-react';
import Navbar, { ASSISTANT_OPEN_EVENT } from '../layout/Navbar';
import StatusMessage from '../ui/StatusMessage';
import { DeadlineCell, ProgressCell, StatusTag } from '../dashboard/ProjectList';
import { useAuth } from '../../hooks/useAuth';
import { useScrollRestore } from '../../hooks/useScrollRestore';
import type { DbActivityRow } from '../../hooks/useRealtimeBoard';
import { kanbanService, type Project } from '../../services/kanbanService';
import { loadInternalCalendar } from '../../services/globalCalendarService';
import { mapActivityRow } from '../../services/collaborationService';
import { sourceHref } from '../../services/assistantService';
import { supabase, hasSupabaseConfig } from '../../lib/supabase';
import { computeProjectOverview, loadOverviewBoards, OVERVIEW_CARD_LIMIT, type LightProject } from '../../lib/workspaceOverview';
import { bundleProject, addDaysKey } from '../../lib/assistant/core';
import { buildBriefing } from '../../lib/assistant/briefing';
import { formatDay, pragueDay } from '../../lib/assistant/structured';
import { describeActivity, formatRelativeTime } from '../../lib/collab/activityText';
import { KIND_LABEL, type GEvent } from '../../lib/globalCalendar';
import { plural } from '../../lib/plural';
import type { Column, ProjectActivityLog } from '../../types/kanban';
import {
  AGENDA_DAYS, buildAgenda, collectOpenTasks, dayLabel, computeKpis, dateLine, greeting, inScope, isNewSince, pickProjects, rankAttention,
  SIGNIFICANT_ACTIONS, significantActivity, summaryLine, TIER_LABEL, type AgendaDay, type AgendaItem, type AttentionItem, type Scope,
} from '../../lib/overview';

/**
 * RUN 15: 01 PŘEHLED -- the daily Command Center. Read-only for project data, never calls a model and never contacts Google / Slack /
 * Telegram. The one write is the EXISTING first-sign-in behaviour of the start page, kept unchanged: an account with no project at all gets
 * the starter project "Vývoj MVP" (kanbanService.fetchProjects(userId), the same call the project list makes). Every read below uses the signed-in person's own
 * Supabase client, so RLS decides what exists. Requests per load (bounded, no N+1): projects, columns + light cards (2, shared with the
 * project list), meetings + attached calendar events (2-3, shared with the global calendar), activity (1).
 */
const SCOPE_KEY = 'overview_scope';
const INTRO_KEY = 'overview_intro_seen';
const VISIT_KEY = 'overview_last_visit:';
const REFRESH_AFTER_MS = 60_000;
const ATTENTION_ROWS = 6;
const AGENDA_ROWS = 7;
const ACTIVITY_ROWS = 7;
const ACTIVITY_FETCH = 30;

type Async<T> = T | 'loading' | 'error';
const ready = <T,>(v: Async<T>): v is T => v !== 'loading' && v !== 'error';
const taskHref = (projectId: string, taskId: string) => sourceHref({ type: 'task', id: taskId, projectId, n: 0, label: '' });
const projectHref = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`;
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('cs-CZ', { hour: 'numeric', minute: '2-digit' });

function focusSection(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  el.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
}

export default function OverviewPage() {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  // client-only page (ProtectedRoute renders it after the session is known), so browser storage can seed the first render
  const [intro] = useState(() => typeof window !== 'undefined' && !sessionStorage.getItem(INTRO_KEY));
  const [now, setNow] = useState(() => new Date());
  const [scope, setScope] = useState<Scope>(() => {
    try { return typeof window !== 'undefined' && localStorage.getItem(SCOPE_KEY) === 'mine' ? 'mine' : 'all'; } catch { return 'all'; }
  });
  const [projects, setProjects] = useState<Async<Project[]>>('loading');
  const [boards, setBoards] = useState<Async<{ map: Map<string, Column[]>; partial: boolean }>>('loading');
  const [events, setEvents] = useState<Async<GEvent[]>>('loading');
  const [activity, setActivity] = useState<Async<ProjectActivityLog[]>>('loading');
  const [lastVisit, setLastVisit] = useState<string | null>(null);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const lastLoad = useRef(0);
  const loadSeq = useRef(0);   // only the latest load may write state (a refresh can overlap a slower earlier load)
  // phones: shorter lists by default (the rest is one tap away); read once, the page is client-only
  const [compact] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches);
  const lim = (n: number) => (compact ? Math.min(n, 4) : n);

  useEffect(() => { try { sessionStorage.setItem(INTRO_KEY, '1'); } catch { /* storage blocked */ } }, []);

  // "new since your last visit" is per account and per browser: read the stored time once, then store this visit
  useEffect(() => {
    if (!userId) return;
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reading a stored value after the account is known
      setLastVisit(localStorage.getItem(VISIT_KEY + userId));
      localStorage.setItem(VISIT_KEY + userId, new Date().toISOString());
    } catch { /* storage blocked: nothing is marked as new */ }
  }, [userId]);

  const load = useCallback(async (uid: string) => {
    lastLoad.current = Date.now();
    const my = ++loadSeq.current;
    const live = <T,>(set: (v: T) => void) => (v: T) => { if (my === loadSeq.current) set(v); };
    const [setP, setB, setE, setA] = [live(setProjects), live(setBoards), live(setEvents), live(setActivity)];
    const n = new Date();
    setNow(n);
    let list: Project[];
    try {
      list = await kanbanService.fetchProjects(uid);
      setP(list);
    } catch {
      setP('error');
      return;
    }
    const ids = list.map((p) => p.id);
    await Promise.all([
      (async () => {
        try {
          if (hasSupabaseConfig) {
            const r = await loadOverviewBoards(supabase, ids);
            setB({ map: r.boards, partial: r.partial });
          } else {
            const e = await Promise.all(list.map(async (p) => [p.id, await kanbanService.fetchBoardData(p.id)] as const));
            setB({ map: new Map(e), partial: false });
          }
        } catch { setB('error'); }
      })(),
      (async () => {
        try {
          const start = new Date(n.getFullYear(), n.getMonth(), n.getDate());
          const end = new Date(n.getFullYear(), n.getMonth(), n.getDate() + AGENDA_DAYS + 1);
          setE((await loadInternalCalendar(start, end, { tasks: false })).events);
        } catch { setE('error'); }
      })(),
      (async () => {
        try {
          if (!hasSupabaseConfig || ids.length === 0) { setA([]); return; }
          // ponytail: one `in` list of every accessible project id (same as the project list); a very large workspace needs an RPC
          const { data, error } = await supabase.from('activity_logs')
            .select('id, project_id, card_id, actor_id, actor_name, action_type, entity_type, details, created_at')
            .in('project_id', ids).in('action_type', [...SIGNIFICANT_ACTIONS]).order('created_at', { ascending: false }).limit(ACTIVITY_FETCH);
          if (error) throw error;
          setA(significantActivity(((data ?? []) as DbActivityRow[]).map(mapActivityRow)).slice(0, ACTIVITY_ROWS));
        } catch { setA('error'); }
      })(),
    ]);
  }, []);

  useEffect(() => {
    if (!userId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async load; state is set after the requests
    void load(userId);
    // no polling: refresh only when the person comes back to the tab after a while (no entrance animation on a refresh)
    const onVisible = () => { if (document.visibilityState === 'visible' && Date.now() - lastLoad.current > REFRESH_AFTER_MS) void load(userId); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); loadSeq.current += 1; };   // a late answer after leaving is dropped
  }, [userId, load]);

  const changeScope = (s: Scope) => {
    setScope(s);
    try { localStorage.setItem(SCOPE_KEY, s); } catch { /* storage blocked: lasts for this visit */ }
  };

  // ---------------------------------------------------------------- derived (pure, lib/overview.ts)
  const today = pragueDay(now);
  const light: LightProject[] | null = useMemo(() => (ready(projects)
    ? projects.map((p) => ({ id: p.id, name: p.name, createdAt: p.created_at ?? null, ownerId: p.user_id ?? null })) : null), [projects]);
  const boardMap = ready(boards) ? boards.map : null;
  const rows = useMemo(() => (light && boardMap ? light.map((p) => computeProjectOverview(p, boardMap.get(p.id) ?? [], today, now)) : null),
    [light, boardMap, today, now]);
  const allTasks = useMemo(() => (light && boardMap ? collectOpenTasks(light, boardMap, userId) : null), [light, boardMap, userId]);
  const tasks = useMemo(() => (allTasks ? inScope(allTasks, scope) : null), [allTasks, scope]);
  const kpis = tasks && rows ? computeKpis(tasks, rows, today) : null;
  const needing = rows ? rows.filter((r) => r.status === 'attention' || r.status === 'risk').length : 0;
  const attention = useMemo(() => (tasks && rows ? rankAttention(tasks, rows, today, scope) : null), [tasks, rows, today, scope]);
  const shownAttention = attention && overdueOnly ? attention.filter((a) => a.tier === 0) : attention;
  const briefing = useMemo(() => {
    if (!light || !boardMap || !userId) return null;
    const bundles = light.map((p) => bundleProject({ id: p.id, name: p.name }, boardMap.get(p.id) ?? [], now));
    return buildBriefing({ intent: scope === 'mine' ? 'focus' : 'attention', question: '', targets: bundles, allProjects: true, userId, today, now });
  }, [light, boardMap, userId, scope, today, now]);
  const names = useMemo(() => new Map((light ?? []).map((p) => [p.id, p.name])), [light]);
  // a failed meetings/events read still shows the task deadlines (the error is reported above the list)
  const agenda = tasks && events !== 'loading' ? buildAgenda(tasks, ready(events) ? events : [], names, today) : null;
  const topProjects = rows ? pickProjects(rows, lim(5)) : null;
  useScrollRestore('overview', !!rows && activity !== 'loading' && events !== 'loading');

  const noProjects = ready(projects) && projects.length === 0;
  const boardsFailed = boards === 'error';

  const openAssistant = () => window.dispatchEvent(new CustomEvent(ASSISTANT_OPEN_EVENT, {
    detail: { question: scope === 'mine' ? 'Na co bych se měl dnes soustředit?' : 'Které projekty vyžadují pozornost?' },
  }));
  const kpiJump = (id: string, onlyOverdue = false) => (e: React.MouseEvent) => {
    e.preventDefault();
    setOverdueOnly(onlyOverdue);
    focusSection(id);
  };

  let i = 0; // entrance order (stagger index)
  const seq = () => ({ '--i': i++ } as React.CSSProperties);
  // the two column stacks enter row by row (top-left, top-right, then the lower pair), not column by column
  const gridAt = (k: number) => ({ '--i': i + k } as React.CSSProperties);

  return (
    <div className="app-container" style={{ overflowY: 'auto' }}>
      <Navbar />
      <main className={`ov-main${intro ? ' ov-intro' : ''}`} data-testid="overview" aria-busy={!rows && !noProjects && projects !== 'error'}>
        <header className="ov-head" style={seq()}>
          <p className="ov-eyebrow"><span>Přehled</span><span aria-hidden="true">·</span><time dateTime={today}>{dateLine(now)}</time></p>
          <h1 className="hero-title ov-title">{greeting(now)}.</h1>
          <div className="ov-head__row">
            <p className="ov-sub" data-testid="overview-summary">
              {noProjects ? 'Zatím nemáte přístup k žádnému projektu.'
                : kpis ? summaryLine(kpis, needing, scope)
                : projects === 'error' || boardsFailed ? 'Souhrn teď nelze spočítat.' : <span className="ov-skel ov-skel--line" aria-label="Načítání" />}
            </p>
            {!noProjects && (
              <div className="pl-viewswitch ov-scope" role="group" aria-label="Rozsah úkolů">
                <button type="button" aria-pressed={scope === 'all'} onClick={() => changeScope('all')} data-testid="overview-scope-all">Všechny úkoly</button>
                <button type="button" aria-pressed={scope === 'mine'} onClick={() => changeScope('mine')} data-testid="overview-scope-mine"
                  title="Jen úkoly, u kterých jste uveden(a) jako řešitel. Porady, události a stav projektů se nemění.">Jen moje úkoly</button>
              </div>
            )}
          </div>
        </header>

        {projects === 'error' && (
          <div className="ov-block-error">
            <StatusMessage kind="error" testId="overview-error">Projekty se nepodařilo načíst, proto Přehled nic neukazuje.</StatusMessage>
            <button type="button" className="cs-btn cs-btn--secondary cs-btn--sm" onClick={() => userId && void load(userId)}>Načíst znovu</button>
          </div>
        )}

        {noProjects ? (
          <section className="ov-empty" style={seq()} data-testid="overview-empty">
            <p>Přehled se naplní, jakmile budete mít přístup k projektu: ukáže úkoly po termínu, blížící se termíny, porady a změny napříč projekty.</p>
            <Link href="/projects" className="cs-btn cs-btn--secondary cs-btn--sm">Přejít na projekty <ArrowUpRight size={14} aria-hidden="true" /></Link>
          </section>
        ) : projects !== 'error' && (
          <>
            <section className="ov-kpis" aria-label="Hlavní ukazatele" style={seq()} data-testid="overview-kpis">
              <Kpi label="Po termínu" value={kpis?.overdue} tone={kpis && kpis.overdue > 0 ? 'danger' : undefined} testId="kpi-overdue"
                hint={scope === 'mine' ? 'Vaše otevřené úkoly s termínem před dneškem' : 'Otevřené úkoly s termínem před dneškem'}
                href="#ov-attention" onClick={kpiJump('ov-attention', true)} />
              <Kpi label="Dnes" value={kpis?.today} testId="kpi-today" hint="Otevřené úkoly s dnešním termínem"
                href="#ov-agenda" onClick={kpiJump('ov-agenda')} />
              <Kpi label="Příštích 7 dní" value={kpis?.next7} testId="kpi-next7" hint={`Termín zítra až ${formatDay(addDaysKey(today, 7))}, bez dneška`}
                href="#ov-agenda" onClick={kpiJump('ov-agenda')} />
              <Kpi label="Aktivní projekty" value={kpis?.activeProjects} testId="kpi-projects"
                hint={kpis ? `S otevřenými úkoly, z ${kpis.totalProjects} dostupných` : 'S otevřenými úkoly'} href="/projects" />
            </section>
            {boardsFailed && (
              <div className="ov-block-error">
                <StatusMessage kind="error" testId="overview-boards-error">Úkoly se nepodařilo načíst: ukazatele, priority a stav projektů chybí. Porady a aktivita se zobrazují dál.</StatusMessage>
                <button type="button" className="cs-btn cs-btn--secondary cs-btn--sm" onClick={() => userId && void load(userId)}>Načíst znovu</button>
              </div>
            )}
            {ready(boards) && boards.partial && (
              <StatusMessage kind="info" testId="overview-partial">Úkolů je mnoho: čísla vycházejí z prvních {OVERVIEW_CARD_LIMIT.toLocaleString('cs-CZ')} úkolů a nemusí být úplná.</StatusMessage>
            )}

            <Briefing briefing={briefing} loading={!briefing && !boardsFailed} style={seq()} onAsk={hasSupabaseConfig ? openAssistant : undefined} max={compact ? 3 : 4} />

            {/* RUN 15.1: two independent column stacks, so a short list never leaves a hole beside a tall one.
                Left = what needs action (tasks, projects), right = time (today and upcoming, recent activity). DOM order = visual order. */}
            <div className="ov-grid">
              <div className="ov-col">
                <section id="ov-attention" className="ov-sec" aria-labelledby="ov-attention-h" style={gridAt(0)} data-testid="overview-attention">
                  <SecHead id="ov-attention-h" title="Vyžaduje pozornost" count={shownAttention?.length}
                    note="Po termínu → blokované → termín do 2 dnů s vysokou prioritou nebo bez řešitele → projekty v ohrožení">
                    {overdueOnly && (
                      <button type="button" className="ov-chip" onClick={() => setOverdueOnly(false)} data-testid="attention-filter-clear">
                        Jen po termínu <X size={12} aria-hidden="true" /><span className="sr-only">, zrušit filtr</span>
                      </button>
                    )}
                  </SecHead>
                  {!shownAttention ? (boardsFailed ? <p className="ov-muted">Bez úkolů nelze určit, co vyžaduje pozornost.</p> : <Skeleton rows={4} />)
                    : shownAttention.length === 0 ? (
                      <p className="ov-calm" data-testid="attention-empty">{overdueOnly ? 'Žádný úkol není po termínu.'
                        : scope === 'mine' ? 'Žádný z vašich úkolů není po termínu, blokovaný ani s kritickým termínem.'
                        : 'Nic nevyžaduje pozornost: žádný úkol po termínu, blokovaný ani s kritickým termínem a žádný projekt v ohrožení.'}</p>
                    ) : (
                      <Expandable items={shownAttention} limit={lim(ATTENTION_ROWS)} testId="attention-list" moreTestId="attention-more" noun={['položku', 'položky', 'položek']}
                        render={(a) => <AttentionRow key={a.key} a={a} />} resetKey={`${scope}|${overdueOnly}`} />
                    )}
                </section>

                <section className="ov-sec" aria-labelledby="ov-projects-h" style={gridAt(2)} data-testid="overview-projects">
                  <SecHead id="ov-projects-h" title="Stav projektů" count={rows?.length}
                    note="Stejný výpočet postupu a stavu jako seznam projektů; nejdřív projekty, které potřebují zásah">
                    <Link href="/projects" className="ov-link" data-testid="overview-all-projects">Všechny projekty <ArrowUpRight size={12} aria-hidden="true" /></Link>
                  </SecHead>
                  {!topProjects ? (boardsFailed ? <p className="ov-muted">Stav projektů nelze spočítat.</p> : <Skeleton rows={4} />) : (
                    <>
                      <table className="pl-table ov-ptable" data-testid="overview-project-table">
                        <caption className="sr-only">Nejdůležitější projekty</caption>
                        <thead><tr><th scope="col">Projekt</th><th scope="col">Postup</th><th scope="col">Stav</th><th scope="col">Nejbližší termín</th></tr></thead>
                        <tbody>
                          {topProjects.map((r) => (
                            <tr key={r.id} data-testid={`overview-project-${r.id}`}>
                              <th scope="row" className="pl-name"><Link href={projectHref(r.id)}>{r.name}</Link></th>
                              <td data-label="Postup"><ProgressCell row={r} /></td>
                              <td data-label="Stav"><StatusTag row={r} /></td>
                              <td data-label="Termín"><DeadlineCell row={r} /></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {rows && (rows.length > topProjects.length || needing > 0) && (
                        <p className="ov-foot">
                          {rows.length > topProjects.length && <>Zobrazeno {topProjects.length} z {rows.length}. </>}
                          {needing > 0 && (
                            <Link href="/projects?filtr=pozornost" className="ov-link" data-testid="overview-needing-link">
                              {needing} {plural(needing, 'projekt vyžaduje', 'projekty vyžadují', 'projektů vyžaduje')} pozornost
                            </Link>
                          )}
                        </p>
                      )}
                    </>
                  )}
                </section>

              </div>
              <div className="ov-col ov-col--time">
                <section id="ov-agenda" className="ov-sec" aria-labelledby="ov-agenda-h" style={gridAt(1)} data-testid="overview-agenda">
                  <SecHead id="ov-agenda-h" title="Dnes a nadcházející" count={agenda?.reduce((s, d) => s + d.items.length, 0)}
                    note={`Termíny úkolů, porady a události projektů do ${formatDay(addDaysKey(today, AGENDA_DAYS))}`}>
                    <Link href="/calendar" className="ov-link">Kalendář <ArrowUpRight size={12} aria-hidden="true" /></Link>
                  </SecHead>
                  {events === 'error' && <StatusMessage kind="error" testId="agenda-error">Porady a události se nepodařilo načíst; termíny úkolů se zobrazují dál.</StatusMessage>}
                  {!tasks || events === 'loading' ? (boardsFailed ? <p className="ov-muted">Termíny úkolů chybí.</p> : <Skeleton rows={4} />)
                    : <Agenda days={agenda ?? buildAgenda(tasks, [], names, today)} today={today} limit={lim(AGENDA_ROWS)} />}
                </section>

                <section className="ov-sec" aria-labelledby="ov-activity-h" style={gridAt(3)} data-testid="overview-activity">
                  <ActivityBlock activity={activity} names={names} lastVisit={lastVisit} userId={userId} limit={lim(ACTIVITY_ROWS)} />
                </section>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------- pieces

function Kpi({ label, value, hint, tone, href, onClick, testId }: {
  label: string; value: number | undefined; hint: string; tone?: 'danger'; href: string; onClick?: (e: React.MouseEvent) => void; testId: string;
}) {
  const body = (
    <>
      <span className="ov-kpi__num">{value ?? '–'}</span>
      <span className="ov-kpi__label">{tone === 'danger' && <AlertTriangle size={12} aria-hidden="true" />}{label}</span>
      <span className="ov-kpi__hint">{hint}</span>
    </>
  );
  const cls = `ov-kpi${tone ? ` ov-kpi--${tone}` : ''}`;
  return onClick
    ? <a href={href} className={cls} onClick={onClick} data-testid={testId} aria-busy={value === undefined}>{body}</a>
    : <Link href={href} className={cls} data-testid={testId} aria-busy={value === undefined}>{body}</Link>;
}

function SecHead({ id, title, count, note, children }: { id: string; title: string; count?: number; note?: string; children?: React.ReactNode }) {
  return (
    <div className="ov-sec__head">
      <h2 id={id} tabIndex={-1}>{title}{count !== undefined && <span className="ov-count">{count}</span>}</h2>
      {children && <div className="ov-sec__act">{children}</div>}
      {note && <p className="ov-sec__note">{note}</p>}
    </div>
  );
}

function Skeleton({ rows }: { rows: number }) {
  return (
    <div className="ov-skel-list" aria-label="Načítání" role="status">
      {Array.from({ length: rows }, (_, k) => <span key={k} className="ov-skel" />)}
    </div>
  );
}

/** The first `limit` rows, the rest on request; rows that appear are faded in (the list grows naturally, nothing jumps above it). */
function Expandable<T>({ items, limit, render, testId, moreTestId, noun, resetKey }: {
  items: T[]; limit: number; render: (x: T) => React.ReactNode; testId: string; moreTestId: string; noun: [string, string, string]; resetKey: string;
}) {
  const [open, setOpen] = useState(false);
  const [prevKey, setPrevKey] = useState(resetKey);
  if (prevKey !== resetKey) { setPrevKey(resetKey); setOpen(false); }
  const rest = items.length - limit;
  return (
    <>
      <ol className="ov-list" data-testid={testId}>{items.slice(0, limit).map(render)}</ol>
      {open && <ol className="ov-list ov-list--more" data-testid={`${testId}-more`}>{items.slice(limit).map(render)}</ol>}
      {rest > 0 && (
        <button type="button" className="ov-more" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid={moreTestId}>
          {open ? 'Zobrazit méně' : `Zobrazit další ${rest} ${plural(rest, ...noun)}`}
        </button>
      )}
    </>
  );
}

const TIER_ICON = { 0: AlertTriangle, 1: Ban, 2: Clock, 3: CircleAlert } as const;

function AttentionRow({ a }: { a: AttentionItem }) {
  const Icon = TIER_ICON[a.tier];
  const flags = [a.blocked && 'blokováno', a.tier !== 2 && a.high && 'vysoká priorita', a.kind === 'task' && a.tier !== 2 && a.unassigned && 'bez řešitele'].filter(Boolean);
  return (
    <li className={`ov-row ov-att ov-att--t${a.tier}`} data-testid={`attention-${a.key}`} data-tier={a.tier}>
      <span className="ov-att__tier"><Icon size={13} aria-hidden="true" />{TIER_LABEL[a.tier]}</span>
      <span className="ov-row__main">
        <Link href={a.kind === 'task' && a.taskId ? taskHref(a.projectId, a.taskId) : projectHref(a.projectId)} className="ov-row__title">{a.title}</Link>
        <span className="ov-row__meta">
          {a.kind === 'task' && `${a.projectName} · `}{a.reason}{flags.length > 0 && ` · ${flags.join(' · ')}`}
        </span>
      </span>
      <span className={`ov-row__date${a.tier === 0 ? ' is-overdue' : ''}`}>{a.due ? formatDay(a.due) : ''}</span>
    </li>
  );
}

const AGENDA_ICON = { task: CheckSquare, meeting: CalendarClock, linked: CalendarDays } as const;

function agendaHref(it: AgendaItem): string {
  if (it.kind === 'task' && it.taskId) return taskHref(it.projectId, it.taskId);
  if (it.kind === 'meeting' && it.meetingId) return sourceHref({ type: 'meeting', id: it.meetingId, projectId: it.projectId, n: 0, label: '' });
  return `${projectHref(it.projectId)}?view=calendar`;
}

function Agenda({ days, today, limit }: { days: AgendaDay[]; today: string; limit: number }) {
  const flat = days.flatMap((d) => d.items.map((it, k) => ({ key: it.key, it, head: k === 0 ? d : null })));
  if (flat.length === 0) return <p className="ov-calm" data-testid="agenda-empty">Do {formatDay(addDaysKey(today, AGENDA_DAYS))} nemáte žádný termín, poradu ani událost.</p>;
  return (
    <Expandable items={flat} limit={limit} testId="agenda-list" moreTestId="agenda-more" noun={['položku', 'položky', 'položek']} resetKey={today}
      render={({ key, it, head }) => {
        const Icon = AGENDA_ICON[it.kind];
        return (
          <React.Fragment key={key}>
            {head && <li className="ov-ag__day" aria-hidden="true">{head.label}</li>}
            <li className="ov-row ov-ag" data-testid={`agenda-${it.key}`} data-kind={it.kind}>
              <span className="ov-ag__time"><Icon size={12} aria-hidden="true" />{it.start ? fmtTime(it.start) : it.kind === 'task' ? 'termín' : 'celý den'}</span>
              <span className="ov-row__main">
                <Link href={agendaHref(it)} className="ov-row__title" aria-label={`${dayLabel(it.day, today)}: ${it.title}`}>{it.title}</Link>
                <span className="ov-row__meta">{KIND_LABEL[it.kind]} · {it.projectName}{it.high ? ' · vysoká priorita' : ''}{it.blocked ? ' · blokováno' : ''}</span>
              </span>
            </li>
          </React.Fragment>
        );
      }} />
  );
}

function Briefing({ briefing, loading, style, onAsk, max }: {
  briefing: ReturnType<typeof buildBriefing>; loading: boolean; style: React.CSSProperties; onAsk?: () => void; max: number;
}) {
  const recs = (briefing?.recommendations ?? []).slice(0, max);
  return (
    <section className="ov-brief" aria-labelledby="ov-brief-h" style={style} data-testid="overview-briefing">
      <div className="ov-brief__label">
        <h2 id="ov-brief-h">Priority Briefing</h2>
        <span className="ov-src" data-testid="briefing-source">Spočítáno z dat aplikace · bez AI</span>
      </div>
      <div className="ov-brief__body">
        {loading ? <Skeleton rows={2} /> : !briefing ? (
          <p className="ov-muted">Briefing potřebuje úkoly, ty se nepodařilo načíst.</p>
        ) : recs.length === 0 ? (
          <p className="ov-calm" data-testid="briefing-empty">Nic naléhavého: žádný úkol po termínu, blokovaný ani s termínem v příštích 7 dnech.</p>
        ) : (
          <ol className="ov-brief__list" data-testid="briefing-list">
            {recs.map((r, k) => (
              <li key={k}>
                <span className="ov-brief__n" aria-hidden="true">{k + 1}</span>
                <span className="ov-brief__text"><strong>{r.text}</strong> <span>{r.reason}</span></span>
                {r.ref && (
                  <Link href={sourceHref({ ...r.ref, n: 0, label: r.ref.label })} className="ov-link" aria-label={`Otevřít: ${r.ref.label}`}>
                    Otevřít <ArrowUpRight size={12} aria-hidden="true" />
                  </Link>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
      {onAsk && (
        <div className="ov-brief__ai">
          <button type="button" className="cs-btn cs-btn--ghost cs-btn--sm" onClick={onAsk} aria-describedby="ov-ai-note" data-testid="briefing-ask-ai">
            <Sparkles size={14} aria-hidden="true" /> Zeptat se AI asistenta
          </button>
          <span id="ov-ai-note" className="ov-muted">Otevře panel s připravenou otázkou; odešlete ji sami.</span>
        </div>
      )}
    </section>
  );
}

function ActivityBlock({ activity, names, lastVisit, userId, limit }: { activity: Async<ProjectActivityLog[]>; names: Map<string, string>; lastVisit: string | null; userId: string | null; limit: number }) {
  const list = ready(activity) ? activity.filter((l) => names.has(l.projectId)).slice(0, limit) : null;
  const fresh = list ? list.filter((l) => isNewSince(l, lastVisit, userId)).length : 0;
  return (
    <>
      <SecHead id="ov-activity-h" title="Poslední aktivita" note="Dokončené a nové úkoly, komentáře, termíny, členové a připojené zdroje napříč projekty">
        {fresh > 0 && <span className="ov-new-count" data-testid="activity-new-count">{fresh} {plural(fresh, 'nová', 'nové', 'nových')} od poslední návštěvy</span>}
      </SecHead>
      {activity === 'error' ? <StatusMessage kind="error" testId="activity-error">Aktivitu se nepodařilo načíst.</StatusMessage>
        : !list ? <Skeleton rows={4} />
        : list.length === 0 ? <p className="ov-calm" data-testid="activity-empty">Zatím žádná zaznamenaná změna.</p>
        : (
          <ol className="ov-list" data-testid="activity-list">
            {list.map((l) => {
              const { text } = describeActivity(l);
              const isNew = isNewSince(l, lastVisit, userId);
              const href = l.cardId && l.actionType !== 'card_archived' ? taskHref(l.projectId, l.cardId) : projectHref(l.projectId);
              return (
                <li key={l.id} className="ov-row ov-act" data-testid={`activity-${l.id}`}>
                  <time className="ov-act__time" dateTime={l.createdAt} title={new Date(l.createdAt).toLocaleString('cs-CZ')}>{formatRelativeTime(l.createdAt)}</time>
                  <span className="ov-row__main">
                    <span className="ov-act__text"><strong>{l.actorName || 'Někdo'}</strong> {text}</span>
                    <span className="ov-row__meta">
                      <Link href={href} className="ov-act__go">{names.get(l.projectId)}</Link>
                      {isNew && <span className="ov-new">Nové</span>}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
    </>
  );
}

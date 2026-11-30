'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Layers, CheckCircle2, Clock3, Ban, AlarmClock, UserCheck } from 'lucide-react';
import type { Column, ProjectActivityLog, TeamMember } from '../../types/kanban';
import { collaborationService } from '../../services/collaborationService';
import { meetingService, type Meeting } from '../../services/meetingService';
import { intelligenceService, type BriefRecord } from '../../services/intelligenceService';
import { dashboardLayoutService, type LayoutSource } from '../../services/dashboardLayoutService';
import { hasSupabaseConfig } from '../../lib/supabase';
import { computeProjectIntelligence, doneNameMatcher } from '../../lib/projectIntelligence';
import {
  computeBoardSummary, computeCompletionStats, computeTeamWorkload, computeVelocity, computeBurndown,
  computeDeadlines, computeStatusDistribution, countOverdue, countMine,
} from '../../lib/dashboardStats';
import { defaultLayout, sameLayout, type Placement, type WidgetKey } from '../../lib/dashboardLayout';
import { MetricCard } from '../ui';
import TeamWorkloadWidget from './TeamWorkloadWidget';
import VelocityChart from './VelocityChart';
import BurndownChart from './BurndownChart';
import ExecutiveSummaryCard from './ExecutiveSummaryCard';
import DashboardGrid from './DashboardGrid';
import { ActivityWidget, DeadlinesWidget, HealthWidget, MeetingIntelWidget, MeetingsWidget, NoMemberNote, PiBriefWidget, ProgressWidget } from './DashboardWidgets';

interface ProjectDashboardViewProps {
  projectId: string;
  projectName: string;
  /** the whole board (not the search/filter view): the dashboard and the board summary count the same cards */
  columns: Column[];
  teamMembers: TeamMember[];
  userId: string | null;
  onOpenCard?: (columnId: string, cardId: string) => void;
  onOpenIntelligence?: () => void;
}

// Velocity/burndown cover weeks back, not just the last 50 events the activity drawer loads.
const ACTIVITY_FETCH_LIMIT = 500;
const SAVE_DEBOUNCE_MS = 600;
const pragueToday = (now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague' }).format(now);

/**
 * FP-06.04 Dashboard 2.0: a per-person, per-project customizable grid of widgets fed by data the app already has. No widget calls a
 * model: the AI widgets show saved results (personal daily brief, shared Project Brief). Each source is loaded once per project.
 */
export default function ProjectDashboardView({ projectId, projectName, columns, teamMembers, userId, onOpenCard, onOpenIntelligence }: ProjectDashboardViewProps) {
  const [activityLogs, setActivityLogs] = useState<ProjectActivityLog[] | null>(null);
  const [meetings, setMeetings] = useState<Meeting[] | null | 'demo'>(hasSupabaseConfig ? null : 'demo');
  const [pending, setPending] = useState<number | null>(null);
  const [meetingBriefs, setMeetingBriefs] = useState<Array<{ meetingId: string; summary: string; createdAt: string }> | null | 'demo'>(hasSupabaseConfig ? null : 'demo');
  const [piBrief, setPiBrief] = useState<BriefRecord | null | undefined | 'demo'>(hasSupabaseConfig ? undefined : 'demo');

  const [layout, setLayout] = useState<Placement[] | null>(null);
  const [source, setSource] = useState<LayoutSource>('builtin');
  const [editing, setEditing] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const layoutKey = `${userId ?? 'anon'}:${projectId}`;
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  // ---- data (one request per source per project; nothing polls) ----
  useEffect(() => {
    let active = true;
    if (!projectId) return;
    collaborationService.fetchActivities(projectId, ACTIVITY_FETCH_LIMIT)
      .then((rows) => { if (active) setActivityLogs(rows); })
      .catch(() => { if (active) setActivityLogs([]); });
    if (hasSupabaseConfig) {
      meetingService.list(projectId).then((m) => { if (active) setMeetings(m); }).catch(() => { if (active) setMeetings([]); });
      meetingService.pendingCounts(projectId).then((c) => { if (active) setPending(Object.values(c).reduce((a, b) => a + b, 0)); }).catch(() => { if (active) setPending(null); });
      meetingService.latestBriefs(projectId, 3).then((b) => { if (active) setMeetingBriefs(b); }).catch(() => { if (active) setMeetingBriefs([]); });
      intelligenceService.latestBrief(projectId).then((b) => { if (active) setPiBrief(b); }).catch(() => { if (active) setPiBrief(null); });
    }
    return () => { active = false; };
  }, [projectId]);

  // ---- layout: own for this project -> personal default -> built-in ----
  useEffect(() => {
    let active = true;
    dashboardLayoutService.load(userId ?? 'anon', projectId)
      .then((r) => { if (active) { setLayout(r.layout); setSource(r.source); setLoadedFor(layoutKey); } })
      .catch(() => { if (active) { setLayout(defaultLayout()); setSource('builtin'); setLoadedFor(layoutKey); } });
    return () => { active = false; };
  }, [userId, projectId, layoutKey]);

  const persist = useCallback((next: Placement[], target: string | null) => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    setSaveState('saving');
    saveTimer.current = setTimeout(() => {
      dashboardLayoutService.save(userId ?? 'anon', target, next)
        .then(() => setSaveState('saved'))
        .catch(() => setSaveState('error'));
    }, SAVE_DEBOUNCE_MS);
  }, [userId]);
  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, []);

  const layoutRef = useRef<Placement[] | null>(null);
  useEffect(() => { layoutRef.current = layout; }, [layout]);
  const change = useCallback((update: (cur: Placement[]) => Placement[]): Placement[] => {
    const cur = layoutRef.current ?? defaultLayout();
    const next = update(cur);
    if (sameLayout(cur, next)) return cur;
    layoutRef.current = next;            // the next quick action builds on this one, before React re-renders
    setLayout(next);
    setSource('project');
    persist(next, projectId);
    return next;
  }, [persist, projectId]);

  const reset = () => change(() => defaultLayout());
  const saveAsDefault = () => {
    if (!layout) return;
    setSaveState('saving');
    dashboardLayoutService.save(userId ?? 'anon', null, layout).then(() => setSaveState('saved')).catch(() => setSaveState('error'));
  };

  // ---- derived data ----
  const now = useMemo(() => new Date(), [columns, activityLogs]); // eslint-disable-line react-hooks/exhaustive-deps -- recompute "now" with the data
  const today = pragueToday(now);
  const summary = useMemo(() => computeBoardSummary(columns), [columns]);
  const completion = useMemo(() => computeCompletionStats(columns), [columns]);
  const intel = useMemo(() => computeProjectIntelligence(columns, now, today), [columns, now, today]);
  const workload = useMemo(() => computeTeamWorkload(columns, teamMembers), [columns, teamMembers]);
  const velocity = useMemo(() => computeVelocity(activityLogs ?? [], 6, now, doneNameMatcher(columns)), [activityLogs, now, columns]);
  const burndown = useMemo(() => computeBurndown(columns, activityLogs ?? [], 14), [columns, activityLogs]);
  const deadlines = useMemo(() => computeDeadlines(columns, today, 14), [columns, today]);
  const dist = useMemo(() => computeStatusDistribution(columns), [columns]);
  const overdue = useMemo(() => countOverdue(columns, today), [columns, today]);
  const mine = useMemo(() => countMine(columns, teamMembers, userId), [columns, teamMembers, userId]);
  const sizeOf = (k: WidgetKey) => layout?.find((p) => p.key === k);

  const render = (key: WidgetKey): { node: React.ReactNode; subtitle?: string; bare?: boolean } => {
    switch (key) {
      case 'metric-total': return { bare: true, node: <MetricCard icon={<Layers size={18} />} label="Celkem úkolů" value={summary.total} hideTrail testId="dashboard-metric-total" /> };
      case 'metric-in-progress': return { bare: true, node: <MetricCard icon={<Clock3 size={18} />} label="V průběhu" value={summary.inProgress} hideTrail testId="dashboard-metric-in-progress" /> };
      case 'metric-done': return { bare: true, node: <MetricCard icon={<CheckCircle2 size={18} />} label="Dokončeno" value={summary.completed} trend={`${completion.rate} % z ${completion.total}`} hideTrail testId="dashboard-metric-completion" /> };
      case 'metric-blocked': return { bare: true, node: <MetricCard icon={<Ban size={18} />} label="Blokováno" value={summary.blocked} danger={summary.blocked > 0} hideTrail testId="dashboard-metric-blocked" /> };
      case 'metric-overdue': return { bare: true, node: <MetricCard icon={<AlarmClock size={18} />} label="Po termínu" value={overdue} danger={overdue > 0} hideTrail testId="dashboard-metric-overdue" /> };
      case 'metric-mine': return mine === null
        ? { node: <NoMemberNote /> }
        : { bare: true, node: <MetricCard icon={<UserCheck size={18} />} label="Moje úkoly" value={mine} trend="otevřené, přiřazené vám" hideTrail testId="dashboard-metric-mine" /> };
      case 'health': return { node: <HealthWidget intel={intel} compact={(sizeOf('health')?.h ?? 2) < 2} />, subtitle: 'Z dat nástěnky, bez AI' };
      case 'progress': return { node: <ProgressWidget dist={dist} rate={completion.rate} />, subtitle: 'Podle rolí sloupců' };
      case 'velocity': return { node: <VelocityChart points={velocity} bare />, subtitle: `Dokončené úkoly za týden (posledních ${velocity.length} týdnů)` };
      case 'burndown': return { node: <BurndownChart points={burndown} bare />, subtitle: `Otevřené úkoly za posledních ${burndown.length} dní` };
      case 'deadlines': return { node: <DeadlinesWidget items={deadlines} onOpen={onOpenCard} max={(sizeOf('deadlines')?.h ?? 2) * 3 - 1} />, subtitle: 'Příštích 14 dní a po termínu' };
      case 'meetings': return { node: <MeetingsWidget meetings={meetings} projectId={projectId} now={now} max={(sizeOf('meetings')?.h ?? 2) * 2} /> };
      case 'meeting-intel': return { node: <MeetingIntelWidget briefs={meetingBriefs} pending={pending} meetings={meetings} projectId={projectId} />, subtitle: 'AI shrnutí uložená u porad' };
      case 'workload': return { node: <TeamWorkloadWidget entries={workload} bare />, subtitle: 'Otevřené úkoly na osobu (mimo Hotovo)' };
      case 'daily-brief': return { node: <ExecutiveSummaryCard columns={columns} projectName={projectName} bare />, subtitle: 'Váš uložený přehled, generuje se jen na požádání' };
      case 'pi-brief': return { node: <PiBriefWidget brief={piBrief} onOpen={onOpenIntelligence} /> };
      case 'activity': return { node: <ActivityWidget logs={activityLogs} now={now} max={(sizeOf('activity')?.h ?? 2) * 2} /> };
    }
  };

  if (!layout || loadedFor !== layoutKey) {
    return <div className="dash-loading" data-testid="project-dashboard-view" aria-busy="true">Načítám dashboard…</div>;
  }
  const defaultNote = source === 'personal-default' ? 'Používá se vaše výchozí rozložení.' : null;

  return (
    <div className="dash-wrap" data-testid="project-dashboard-view">
      <DashboardGrid layout={layout} onChange={change} render={render} editing={editing} onEditingChange={setEditing}
        onReset={reset} onSaveAsDefault={saveAsDefault} saveState={saveState} defaultNote={defaultNote} />
    </div>
  );
}

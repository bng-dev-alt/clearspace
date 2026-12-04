import type { Column, ProjectActivityLog } from '../types/kanban';
import type { GEvent } from './globalCalendar';
import { dueDateKey, isDoneColumn } from './projectIntelligence';
import type { ProjectOverview, LightProject } from './workspaceOverview';
import { addDaysKey } from './assistant/core';
import { daysBetween, formatDay, relativeDue } from './assistant/structured';
import { plural } from './plural';

/**
 * RUN 15 Command Center (Přehled) -- the DETERMINISTIC layer. Pure: no I/O, no model. Every input was read with the caller's own Supabase
 * client (RLS decides which projects, tasks, meetings, linked events and activity exist), so nothing here can widen access.
 * Definitions (shown in the UI as hints, tested in __tests__/overview.test.ts):
 *   open task   = not archived and not in a column with the done role (FP-01 roles; the same rule as the project list and the board)
 *   today       = the calendar day in Europe/Prague (the app's single business time zone, same as the assistant and the project list)
 *   overdue     = open task with a deadline before today
 *   today KPI   = open task with today's deadline
 *   next 7 days = open task with a deadline from tomorrow to today + 7 (today is NOT repeated here, so the two numbers never overlap)
 *   active project = an accessible project with at least one open task
 *   blocked     = the existing "Blokováno" tag (nothing inferred)
 */

export type Scope = 'all' | 'mine';

export interface OTask {
  id: string; projectId: string; projectName: string; title: string; due: string | null;
  priority?: 'High' | 'Medium' | 'Low'; blocked: boolean; assigneeNames: string[]; mine: boolean;
}

/** Open tasks of every given project (projects missing from `boards` contribute nothing). */
export function collectOpenTasks(projects: LightProject[], boards: Map<string, Column[]>, userId: string | null): OTask[] {
  const out: OTask[] = [];
  for (const p of projects) {
    for (const col of boards.get(p.id) ?? []) {
      if (isDoneColumn(col)) continue;
      for (const c of col.cards) {
        if (c.archived) continue;
        const assignees = c.assignees ?? [];
        out.push({
          id: c.id, projectId: p.id, projectName: p.name, title: c.title, due: dueDateKey(c.dueDate), priority: c.priority,
          blocked: c.tag === 'Blokováno', assigneeNames: assignees.map((a) => a.fullName),
          mine: Boolean(userId) && assignees.some((a) => a.profileId === userId),
        });
      }
    }
  }
  return out;
}

export const inScope = (tasks: OTask[], scope: Scope) => (scope === 'mine' ? tasks.filter((t) => t.mine) : tasks);

export interface Kpis { overdue: number; today: number; next7: number; activeProjects: number; totalProjects: number }

export function computeKpis(tasks: OTask[], rows: ProjectOverview[], today: string): Kpis {
  const end = addDaysKey(today, 7);
  let overdue = 0, dueToday = 0, next7 = 0;
  for (const t of tasks) {
    if (!t.due) continue;
    if (t.due < today) overdue += 1;
    else if (t.due === today) dueToday += 1;
    else if (t.due <= end) next7 += 1;
  }
  return { overdue, today: dueToday, next7, activeProjects: rows.filter((r) => r.open > 0).length, totalProjects: rows.length };
}

// ------------------------------------------------------------------ Vyžaduje pozornost

export type AttentionTier = 0 | 1 | 2 | 3;
export const TIER_LABEL: Record<AttentionTier, string> = { 0: 'Po termínu', 1: 'Blokováno', 2: 'Kritický termín', 3: 'Projekt v ohrožení' };

export interface AttentionItem {
  key: string; tier: AttentionTier; kind: 'task' | 'project'; title: string; projectId: string; projectName: string;
  taskId?: string; due?: string | null; reason: string; blocked?: boolean; high?: boolean; unassigned?: boolean;
}

/** A deadline within this many days (today included) is "critical" when the task is high priority or has nobody assigned. */
export const CRITICAL_DAYS = 2;

/**
 * Transparent ranking, one row per task (the first tier that applies wins, other facts become flags):
 *   0 overdue -> 1 blocked -> 2 deadline within 2 days with high priority or without an assignee -> 3 project whose existing health
 *   score is "V ohrožení". Inside a tier: earlier deadline, then higher priority, then title. Nothing else is invented.
 */
export function rankAttention(tasks: OTask[], rows: ProjectOverview[], today: string, scope: Scope = 'all'): AttentionItem[] {
  const critEnd = addDaysKey(today, CRITICAL_DAYS);
  const items: AttentionItem[] = [];
  for (const t of tasks) {
    const high = t.priority === 'High';
    const unassigned = t.assigneeNames.length === 0;
    let tier: AttentionTier | null = null;
    let reason = '';
    if (t.due && t.due < today) {
      const n = daysBetween(t.due, today);
      tier = 0; reason = `Po termínu ${n} ${plural(n, 'den', 'dny', 'dní')}`;
    } else if (t.blocked) {
      tier = 1; reason = t.due ? `Blokováno · termín ${relativeDue(t.due, today)}` : 'Blokováno';
    } else if (t.due && t.due <= critEnd && (high || unassigned)) {
      tier = 2; reason = `Termín ${relativeDue(t.due, today)} · ${high ? 'vysoká priorita' : 'bez řešitele'}`;
    }
    if (tier === null) continue;
    items.push({ key: `t-${t.id}`, tier, kind: 'task', title: t.title, projectId: t.projectId, projectName: t.projectName, taskId: t.id,
      due: t.due, reason, blocked: t.blocked && tier !== 1, high, unassigned });
  }
  // project health is about the whole project, so "Jen moje úkoly" leaves it out (it would not be "my work")
  if (scope === 'all') {
    for (const r of rows) {
      if (r.status !== 'risk') continue;
      items.push({ key: `p-${r.id}`, tier: 3, kind: 'project', title: r.name, projectId: r.id, projectName: r.name, due: r.nextDue?.date ?? null,
        reason: r.statusReason });
    }
  }
  return items.sort((a, b) => a.tier - b.tier
    || (a.due ?? '9999').localeCompare(b.due ?? '9999')
    || Number(Boolean(b.high)) - Number(Boolean(a.high))
    || a.title.localeCompare(b.title, 'cs'));
}

// ------------------------------------------------------------------ Dnes a nadcházející

export interface AgendaItem {
  key: string; kind: 'task' | 'meeting' | 'linked'; day: string; title: string; projectId: string; projectName: string;
  /** ISO start of a timed event; null = all-day / task deadline */
  start: string | null; taskId?: string; meetingId?: string; high?: boolean; blocked?: boolean;
}
export interface AgendaDay { day: string; label: string; items: AgendaItem[] }

export const AGENDA_DAYS = 7;
const WEEKDAY = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'];

export function dayLabel(day: string, today: string): string {
  const n = daysBetween(today, day);
  if (n === 0) return 'Dnes';
  if (n === 1) return 'Zítra';
  const [y, m, d] = day.split('-').map(Number);
  const wd = WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${wd.charAt(0).toUpperCase()}${wd.slice(1)} ${formatDay(day)}`;
}

/**
 * Task deadlines (from the open tasks above, so the numbers match the KPIs) + meetings + Google events attached to a project, for today
 * and the next 7 days. Personal Google events are never read here (the dashboard does not call Google). The calendar loader already
 * shows a linked event that belongs to a meeting only as the meeting; a multi-day event is listed once, on its first day in the window.
 */
export function buildAgenda(tasks: OTask[], events: GEvent[], projectNames: Map<string, string>, today: string, days = AGENDA_DAYS): AgendaDay[] {
  const end = addDaysKey(today, days);
  const items: AgendaItem[] = [];
  for (const t of tasks) {
    if (!t.due || t.due < today || t.due > end) continue;
    items.push({ key: `t-${t.id}`, kind: 'task', day: t.due, title: t.title, projectId: t.projectId, projectName: t.projectName, start: null,
      taskId: t.id, high: t.priority === 'High', blocked: t.blocked });
  }
  for (const e of events) {
    if (e.kind === 'task' || e.kind === 'personal' || e.deleted || !e.projectId || !projectNames.has(e.projectId)) continue;
    const day = e.days.find((d) => d >= today && d <= end);
    if (!day) continue;
    items.push({ key: e.key, kind: e.kind, day, title: e.title, projectId: e.projectId, projectName: projectNames.get(e.projectId)!,
      start: e.allDay || day !== e.days[0] ? null : e.start, meetingId: e.meetingId });
  }
  items.sort((a, b) => a.day.localeCompare(b.day) || (a.start === null ? (b.start === null ? 0 : -1) : b.start === null ? 1 : a.start.localeCompare(b.start))
    || a.title.localeCompare(b.title, 'cs'));
  const out: AgendaDay[] = [];
  for (const it of items) {
    const last = out[out.length - 1];
    if (last && last.day === it.day) last.items.push(it);
    else out.push({ day: it.day, label: dayLabel(it.day, today), items: [it] });
  }
  return out;
}

// ------------------------------------------------------------------ Stav projektů

const SEVERITY: Record<ProjectOverview['status'], number> = { risk: 0, attention: 1, healthy: 2, nodata: 3 };
export const PROJECT_ROWS = 5;

/** Projects that need action first (existing health score), then by overdue count, nearest deadline and latest change. */
export function pickProjects(rows: ProjectOverview[], n = PROJECT_ROWS): ProjectOverview[] {
  return [...rows].sort((a, b) => SEVERITY[a.status] - SEVERITY[b.status] || b.overdue - a.overdue
    || (a.nextDue?.date ?? '9999').localeCompare(b.nextDue?.date ?? '9999')
    || (b.lastActivity ?? '').localeCompare(a.lastActivity ?? '') || a.name.localeCompare(b.name, 'cs')).slice(0, n);
}

// ------------------------------------------------------------------ Poslední aktivita

/**
 * Activity types worth a line on the dashboard. Checklist ticks, description edits, column changes and moves between columns stay in
 * the project's own activity panel. Gmail / Calendar events carry no subject or title by design (privacy, RUN 03/04).
 */
export const SIGNIFICANT_ACTIONS = [
  'card_created', 'card_moved', 'card_archived', 'card_due_changed', 'card_assigned', 'comment_added', 'card_moved_in',
  'project_created', 'project_renamed', 'member_added', 'member_removed', 'member_role_changed',
  'drive_file_linked', 'email_linked', 'event_linked',
] as const;

/** A plain move between two open columns is not shown (only completion is): the server filter cannot see `details.completed`. */
export function significantActivity(logs: ProjectActivityLog[]): ProjectActivityLog[] {
  return logs.filter((l) => (SIGNIFICANT_ACTIONS as readonly string[]).includes(l.actionType)
    && (l.actionType !== 'card_moved' || l.details?.completed === true));
}

/** "New since your last visit": somebody else's change after the stored visit time (per browser). Own changes are never "new". */
export function isNewSince(l: ProjectActivityLog, lastVisit: string | null, userId: string | null): boolean {
  return Boolean(lastVisit) && l.createdAt > (lastVisit as string) && (!userId || l.actorId !== userId);
}

// ------------------------------------------------------------------ Header

/** Greeting for the hour in Europe/Prague. */
export function greeting(now: Date): string {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Prague', hour: 'numeric', hourCycle: 'h23' }).format(now));
  if (h >= 4 && h < 9) return 'Dobré ráno';
  if (h >= 9 && h < 12) return 'Dobrý den';
  if (h >= 12 && h < 18) return 'Dobré odpoledne';
  return 'Dobrý večer';
}

/** "Čtvrtek 4. prosince 2026" in Europe/Prague -- the planner line above the greeting. */
export function dateLine(now: Date): string {
  const s = now.toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const tasksN = (n: number) => `${n} ${plural(n, 'úkol', 'úkoly', 'úkolů')}`;

/** One factual sentence under the greeting, built from the KPIs (never model-written). */
export function summaryLine(k: Kpis, needingProjects: number, scope: Scope): string {
  if (scope === 'mine') {
    if (k.overdue > 0) return `Máte ${tasksN(k.overdue)} po termínu${k.today > 0 ? ` a ${k.today} s termínem dnes` : ''}.`;
    if (k.today > 0) return `Nemáte nic po termínu. Dnes máte ${tasksN(k.today)} s termínem.`;
    return 'Nemáte nic po termínu a dnes vám nekončí žádný termín.';
  }
  let s: string;
  if (k.overdue > 0) {
    s = `${plural(k.overdue, 'Je', 'Jsou', 'Je')} ${tasksN(k.overdue)} po termínu`
      + (k.today > 0 ? ` a ${k.today} ${plural(k.today, 'má', 'mají', 'má')} termín dnes.` : '.');
  } else if (k.today > 0) {
    s = `Nic není po termínu. Dnes ${plural(k.today, 'má', 'mají', 'má')} termín ${tasksN(k.today)}.`;
  } else {
    s = 'Nic není po termínu a dnes nemá termín žádný úkol.';
  }
  if (needingProjects > 0) {
    s += ` Pozornost ${plural(needingProjects, 'potřebuje', 'potřebují', 'potřebuje')} ${needingProjects} ${plural(needingProjects, 'projekt', 'projekty', 'projektů')}.`;
  }
  return s;
}

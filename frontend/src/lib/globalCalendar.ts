import { dueDateKey } from './projectIntelligence';
import { eventDayKeys } from '../services/calendarService';

/**
 * V1.2 FP-12: the global calendar is a READ-ONLY view over data that already exists, never a second calendar system:
 *   task   = open task deadline (cards.due_date, a calendar DAY, no time zone shift)       -> project + task
 *   meeting = planned/held meeting (meetings.occurred_at/ends_at)                          -> meeting detail
 *   linked = Google event ATTACHED to a project (shared metadata, external_resource_links) -> project calendar
 *   personal = the viewer's OWN Google event (read on demand, never stored, never shown to anyone else)
 * The four kinds stay distinguishable (label + shape, never colour alone). Duplicates are removed where the same real event reaches the
 * view twice: a linked event that belongs to a meeting (meeting_resource_links) is shown as the meeting; an own event that is also
 * attached to a project is shown once, as the attached event.
 */
export type GKind = 'task' | 'meeting' | 'linked' | 'personal';

export interface GEvent {
  key: string;
  kind: GKind;
  projectId: string | null;
  title: string;
  /** ISO start (timed) or YYYY-MM-DD (tasks / all-day). */
  start: string;
  end: string;
  allDay: boolean;
  /** Local calendar days (YYYY-MM-DD) the event covers. */
  days: string[];
  done?: boolean;
  overdue?: boolean;
  assigneeIds?: string[];
  assigneeNames?: string[];
  assigneeProfileIds?: string[];
  cardId?: string;
  meetingId?: string;
  linkId?: string;
  conferenceUrl?: string | null;
  htmlLink?: string | null;
  isPrivate?: boolean;
  deleted?: boolean;
  recurring?: boolean;
  timeZone?: string | null;
}

export const KIND_LABEL: Record<GKind, string> = {
  task: 'Termín úkolu', meeting: 'Porada', linked: 'Událost projektu', personal: 'Můj Google kalendář',
};

export const localKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export type CalView = 'month' | 'week' | 'agenda';

/** The visible range: month = Monday before the 1st, 6 weeks (42 days, the server's Google maximum); week = Monday..Sunday. */
export function visibleRange(view: CalView, anchor: Date): { start: Date; end: Date; days: Date[] } {
  let start: Date; let n: number;
  if (view === 'week') {
    start = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - ((anchor.getDay() + 6) % 7));
    n = 7;
  } else {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    start = new Date(first.getFullYear(), first.getMonth(), 1 - ((first.getDay() + 6) % 7));
    n = 42;
  }
  const days = Array.from({ length: n }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  return { start, end: new Date(start.getFullYear(), start.getMonth(), start.getDate() + n), days };
}

export function shiftAnchor(view: CalView, anchor: Date, dir: -1 | 1): Date {
  return view === 'week'
    ? new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + 7 * dir)
    : new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1);
}

export interface TaskRow {
  id: string; title: string; due_date: string | null; archived: boolean | null; project_id: string | null;
  columns?: { role: string | null; name: string } | null;
  card_assignees?: { member: { id: string; full_name: string; profile_id: string | null } | null }[];
}
export function taskEvents(rows: TaskRow[], today: string, isDone: (col: { role: string | null; name: string }) => boolean): GEvent[] {
  const out: GEvent[] = [];
  for (const r of rows) {
    const day = dueDateKey(r.due_date);
    if (!day || r.archived || !r.project_id) continue; // invalid dates and archived tasks never appear
    const done = r.columns ? isDone(r.columns) : false;
    const members = (r.card_assignees ?? []).flatMap((a) => (a.member ? [a.member] : []));
    out.push({
      key: `t-${r.id}`, kind: 'task', projectId: r.project_id, title: r.title, start: day, end: day, allDay: true, days: [day],
      done, overdue: !done && day < today, cardId: r.id,
      assigneeIds: members.map((m) => m.id), assigneeNames: members.map((m) => m.full_name),
      assigneeProfileIds: members.flatMap((m) => (m.profile_id ? [m.profile_id] : [])),
    });
  }
  return out;
}

export interface MeetingRow { id: string; project_id: string; title: string; occurred_at: string; ends_at: string | null; conference_url: string | null }
export function meetingEvents(rows: MeetingRow[]): GEvent[] {
  return rows.map((m) => {
    const end = m.ends_at ?? m.occurred_at;
    return {
      key: `m-${m.id}`, kind: 'meeting' as const, projectId: m.project_id, title: m.title, start: m.occurred_at, end, allDay: false,
      days: eventDayKeys({ start: m.occurred_at, end, allDay: false }), meetingId: m.id, conferenceUrl: m.conference_url,
    };
  });
}

export interface LinkRow {
  id: string; project_id: string; name: string; external_id: string; event_start: string; event_end: string; event_all_day: boolean;
  event_time_zone: string | null; event_recurring: boolean; provider_state: string;
}
/** `meetingLinkIds` = links that belong to a meeting (shown as the meeting instead). */
export function linkedEvents(rows: LinkRow[], meetingLinkIds: Set<string>): GEvent[] {
  const seen = new Set<string>();
  const out: GEvent[] = [];
  for (const l of rows) {
    if (meetingLinkIds.has(l.id)) continue;
    // the same Google event attached to the same project at project level and on a task: one entry per project
    const k = `${l.project_id}|${l.external_id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      key: `l-${l.id}`, kind: 'linked', projectId: l.project_id, title: l.name, start: l.event_start, end: l.event_end, allDay: l.event_all_day,
      days: eventDayKeys({ start: l.event_start, end: l.event_end, allDay: l.event_all_day }), linkId: l.id, timeZone: l.event_time_zone,
      recurring: l.event_recurring, deleted: l.provider_state === 'deleted',
    });
  }
  return out;
}

export interface OwnRow { id: string; recurringEventId?: string | null; title: string; start: string; end: string; allDay: boolean; timeZone: string | null; recurring: boolean; private: boolean; state: string; htmlLink: string | null }
/** The viewer's own events; one that is already attached to a visible project (same Google event id) is not repeated. */
export function personalEvents(rows: OwnRow[], attachedExternalIds: Set<string>): GEvent[] {
  return rows.filter((e) => e.state !== 'deleted' && !attachedExternalIds.has(e.id)).map((e) => ({
    key: `p-${e.id}`, kind: 'personal' as const, projectId: null, title: e.title, start: e.start, end: e.end, allDay: e.allDay,
    days: eventDayKeys(e), htmlLink: e.htmlLink, isPrivate: e.private, recurring: e.recurring, timeZone: e.timeZone,
  }));
}

export interface CalFilter {
  projectId: string | null;
  kinds: Set<GKind>;
  showDone: boolean;
  /** null = everyone; 'me' = tasks assigned to the viewer's account; otherwise a workspace member id. Applies to tasks only. */
  assignee: string | null;
  userId: string | null;
}
export function filterEvents(events: GEvent[], f: CalFilter): GEvent[] {
  return events.filter((e) => {
    if (!f.kinds.has(e.kind)) return false;
    // personal events belong to no project: a project filter hides them
    if (f.projectId && e.projectId !== f.projectId) return false;
    if (e.kind === 'task') {
      if (e.done && !f.showDone) return false;
      if (f.assignee === 'me') return Boolean(f.userId) && (e.assigneeProfileIds ?? []).includes(f.userId as string);
      if (f.assignee) return (e.assigneeIds ?? []).includes(f.assignee);
    }
    return true;
  });
}

/** Sort inside a day: all-day / tasks first, then by start time, then title. */
export function sortDay(a: GEvent, b: GEvent): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  return a.start < b.start ? -1 : a.start > b.start ? 1 : a.title.localeCompare(b.title, 'cs');
}

/** Stable per-project identifier: a 3-letter tag and one of 8 hues (decorative; the tag carries the meaning). */
export function projectTag(name: string): string {
  const letters = name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, '').trim();
  const words = letters.split(/\s+/).filter(Boolean);
  const tag = words.length > 1 ? words.slice(0, 3).map((w) => w[0]).join('') : (words[0] ?? '?').slice(0, 3);
  return tag.toUpperCase();
}
export function projectHue(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return [18, 48, 95, 150, 190, 215, 265, 320][h % 8];
}

import { supabase, hasSupabaseConfig } from '../lib/supabase';
import { isDoneColumn } from '../lib/projectIntelligence';
import type { ColumnRole } from '../types/kanban';
import { todayInTz } from '../lib/intelligence/facts';
import {
  linkedEvents, localKey, meetingEvents, personalEvents, taskEvents,
  type GEvent, type LinkRow, type MeetingRow, type OwnRow, type TaskRow,
} from '../lib/globalCalendar';
import { kanbanService } from './kanbanService';
import { calendarService } from './calendarService';
import { DriveError } from './driveService';

/**
 * FP-12 loader. Every read is a SELECT under the caller's RLS for exactly the visible range (no history), one query per source for all
 * projects at once. Personal Google events come only from /api/calendar/events (the caller's own token, server side, never stored).
 */
const LIMIT = 1000;
const isDone = (c: { role: string | null; name: string }) => isDoneColumn({ name: c.name, role: (c.role as ColumnRole | null) ?? null });

export interface InternalCalendar { events: GEvent[]; attachedExternalIds: Set<string>; truncated: boolean }

/** `tasks: false` (RUN 15 Přehled): meetings and attached events only -- the dashboard takes task deadlines from the boards it already read. */
export async function loadInternalCalendar(start: Date, end: Date, opts: { tasks?: boolean } = {}): Promise<InternalCalendar> {
  const withTasks = opts.tasks !== false;
  const today = todayInTz(new Date());
  const fromKey = localKey(start);
  const toKey = localKey(end); // exclusive
  if (!hasSupabaseConfig) {
    if (!withTasks) return { events: [], attachedExternalIds: new Set(), truncated: false };
    // demo mode: local boards only (no meetings or Google data exist there)
    const projects = await kanbanService.fetchProjects();
    const rows: TaskRow[] = [];
    for (const p of projects) {
      for (const col of await kanbanService.fetchBoardData(p.id)) {
        for (const c of col.cards) {
          if (c.dueDate && c.dueDate.slice(0, 10) >= fromKey && c.dueDate.slice(0, 10) < toKey) {
            rows.push({ id: c.id, title: c.title, due_date: c.dueDate, archived: c.archived ?? false, project_id: p.id, columns: { role: col.role ?? null, name: col.name },
              card_assignees: (c.assignees ?? []).map((a) => ({ member: { id: a.id, full_name: a.fullName, profile_id: a.profileId ?? null } })) });
          }
        }
      }
    }
    return { events: taskEvents(rows, today, isDone), attachedExternalIds: new Set(), truncated: false };
  }

  // cards.due_date is TEXT 'YYYY-MM-DD[...]': a lexical range on the day keys is exact for valid dates; taskEvents() drops invalid ones
  const [tasks, meetings, links] = await Promise.all([
    !withTasks ? Promise.resolve({ data: [] as unknown[], error: null }) : supabase.from('cards')
      .select('id, title, due_date, archived, project_id, columns(role, name), card_assignees(member:workspace_members(id, full_name, profile_id))')
      .eq('archived', false).gte('due_date', fromKey).lt('due_date', toKey).order('due_date').limit(LIMIT),
    supabase.from('meetings').select('id, project_id, title, occurred_at, ends_at, conference_url')
      .gte('occurred_at', start.toISOString()).lt('occurred_at', end.toISOString()).order('occurred_at').limit(LIMIT),
    supabase.from('external_resource_links')
      .select('id, project_id, name, external_id, event_start, event_end, event_all_day, event_time_zone, event_recurring, provider_state')
      .eq('provider', 'google_calendar_event').lt('event_start', end.toISOString()).gt('event_end', start.toISOString()).limit(LIMIT),
  ]);
  if (tasks.error) throw tasks.error;
  if (meetings.error) throw meetings.error;
  if (links.error) throw links.error;
  const linkRows = (links.data ?? []) as LinkRow[];
  let meetingLinkIds = new Set<string>();
  if (linkRows.length) {
    const { data, error } = await supabase.from('meeting_resource_links').select('link_id').in('link_id', linkRows.map((l) => l.id));
    if (error) throw error;
    meetingLinkIds = new Set((data ?? []).map((r) => (r as { link_id: string }).link_id));
  }
  const events = [
    ...taskEvents((tasks.data ?? []) as unknown as TaskRow[], today, isDone),
    ...meetingEvents((meetings.data ?? []) as MeetingRow[]),
    ...linkedEvents(linkRows, meetingLinkIds),
  ];
  return {
    events,
    attachedExternalIds: new Set(linkRows.map((l) => l.external_id)),
    truncated: [tasks.data, meetings.data, linkRows].some((d) => (d?.length ?? 0) >= LIMIT),
  };
}

/** The viewer's own Google events for the range (max 42 days on the server). Errors carry a user-facing message. */
export async function loadPersonalCalendar(start: Date, end: Date, attachedExternalIds: Set<string>): Promise<{ events: GEvent[]; truncated: boolean }> {
  const page = await calendarService.events({ from: start.toISOString(), to: end.toISOString(), pageSize: 250 });
  return { events: personalEvents(page.items as OwnRow[], attachedExternalIds), truncated: Boolean(page.nextPageToken) };
}

export { DriveError };

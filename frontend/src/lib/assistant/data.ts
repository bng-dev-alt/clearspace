import type { SupabaseClient } from '@supabase/supabase-js';
import { loadOverviewBoards } from '../workspaceOverview';
import { bundleProject, type ActivityLite, type MeetingLite, type NamedProject, type ProjectBundle } from './core';

/** V1.2 FP-11 reads. Every query runs with the CALLER's client: RLS decides which projects, tasks, meetings and activity exist. */

export async function listAccessibleProjects(db: SupabaseClient): Promise<NamedProject[]> {
  const { data, error } = await db.from('projects').select('id, name').order('name').limit(200);
  if (error) throw error;
  return (data ?? []) as NamedProject[];
}

export async function loadBundles(db: SupabaseClient, projects: NamedProject[], now: Date): Promise<ProjectBundle[]> {
  const { boards } = await loadOverviewBoards(db, projects.map((p) => p.id));
  return projects.map((p) => bundleProject(p, boards.get(p.id) ?? [], now));
}

export async function loadActivities(db: SupabaseClient, projectIds: string[], sinceIso: string): Promise<ActivityLite[]> {
  if (!projectIds.length) return [];
  const { data, error } = await db.from('activity_logs').select('id, project_id, card_id, actor_name, action_type, created_at')
    .in('project_id', projectIds).gte('created_at', sinceIso).order('created_at', { ascending: false }).limit(200);
  if (error) throw error;
  return ((data ?? []) as { id: string; project_id: string; card_id: string | null; actor_name: string | null; action_type: string; created_at: string }[])
    .map((r) => ({ id: r.id, projectId: r.project_id, cardId: r.card_id, actorName: r.actor_name ?? '', actionType: r.action_type, createdAt: r.created_at }));
}

/** The latest meeting that already took place, with the summary of its latest valid analysis (if any). */
export async function loadLastMeeting(db: SupabaseClient, projectIds: string[], now: Date): Promise<MeetingLite | null> {
  if (!projectIds.length) return null;
  const { data, error } = await db.from('meetings').select('id, project_id, title, occurred_at')
    .in('project_id', projectIds).lte('occurred_at', now.toISOString()).order('occurred_at', { ascending: false }).limit(1);
  if (error) throw error;
  const m = (data ?? [])[0] as { id: string; project_id: string; title: string; occurred_at: string } | undefined;
  if (!m) return null;
  const { data: runs } = await db.from('intelligence_runs').select('output').eq('meeting_id', m.id).eq('kind', 'meeting_brief')
    .eq('status', 'succeeded').is('superseded_at', null).order('created_at', { ascending: false }).limit(1);
  const summary = (runs?.[0] as { output?: { summary?: unknown } } | undefined)?.output?.summary;
  return { id: m.id, projectId: m.project_id, title: m.title, occurredAt: m.occurred_at, summary: typeof summary === 'string' ? summary.slice(0, 1500) : null };
}

export async function loadHistory(db: SupabaseClient, conversationId: string): Promise<{ role: 'user' | 'assistant'; content: string }[]> {
  const { data } = await db.from('assistant_messages').select('role, content, created_at').eq('conversation_id', conversationId)
    .order('created_at', { ascending: false }).limit(4);
  return ((data ?? []) as { role: 'user' | 'assistant'; content: string }[]).reverse();
}

/** 00:00 of the day before `today` (YYYY-MM-DD) in Europe/Prague, as an ISO instant (DST-correct). */
export function startOfYesterdayPrague(today: string): string {
  const [y, m, d] = today.split('-').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d - 1));
  const wall = (tz: string) => Date.parse(guess.toLocaleString('en-US', { timeZone: tz }));
  return new Date(guess.getTime() - (wall('Europe/Prague') - wall('UTC'))).toISOString();
}

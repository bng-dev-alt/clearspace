import type { SupabaseClient } from '@supabase/supabase-js';
import { loadOverviewBoards } from '../workspaceOverview';
import { isExtrasEnvelope, parseFocus, type Focus } from './extras';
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
  return { id: m.id, projectId: m.project_id, title: m.title, occurredAt: m.occurred_at, summary: await loadMeetingSummary(db, m.id) };
}

/** Last 4 turns of the caller's own conversation (RLS: own rows, hidden after lost access) + the focus stored with the last answer. */
export async function loadHistory(db: SupabaseClient, conversationId: string): Promise<{ turns: { role: 'user' | 'assistant'; content: string }[]; focus?: Focus }> {
  const { data } = await db.from('assistant_messages').select('role, content, sources, created_at').eq('conversation_id', conversationId)
    .order('created_at', { ascending: false }).limit(4);
  const rows = (data ?? []) as { role: 'user' | 'assistant'; content: string; sources: unknown }[];
  const lastAnswer = rows.find((r) => r.role === 'assistant');
  const env = Array.isArray(lastAnswer?.sources) ? (lastAnswer!.sources as unknown[]).find(isExtrasEnvelope) : undefined;
  return { turns: rows.map(({ role, content }) => ({ role, content })).reverse(), focus: env ? parseFocus((env.data as { focus?: unknown })?.focus) : undefined };
}

/** 00:00 of the day before `today` (YYYY-MM-DD) in Europe/Prague, as an ISO instant (DST-correct). */
export function startOfYesterdayPrague(today: string): string {
  const [y, m, d] = today.split('-').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d - 1));
  const wall = (tz: string) => Date.parse(guess.toLocaleString('en-US', { timeZone: tz }));
  return new Date(guess.getTime() - (wall('Europe/Prague') - wall('UTC'))).toISOString();
}

// ------------------------------------------------------------------ RUN 02 reads (all with the CALLER's client = RLS; never the service role)
// ponytail: bounded row caps per call (data volume per workspace is small, see RUN 01 §12); upgrade path for large workspaces = a
// SECURITY INVOKER full-text function (still the caller's identity), not embeddings.

export interface ItemLite {
  id: string; projectId: string; meetingId: string | null; kind: 'decision' | 'action_item' | 'follow_up' | 'risk' | 'blocker' | 'open_question';
  text: string; state: string; ownerText: string | null; dueText: string | null; dueDate: string | null; assigneeName: string | null;
  appliedCardId: string | null; quote: string | null; createdAt: string;
}
export interface TextRow { id: string; projectId: string; cardId?: string; title: string; text: string; author?: string; createdAt?: string }
export interface DocLite { id: string; projectId: string; cardId: string | null; name: string; mimeType: string; modifiedAt: string | null }

type MeetingRow = { id: string; project_id: string; title: string; occurred_at: string };
const toMeeting = (m: MeetingRow): MeetingLite => ({ id: m.id, projectId: m.project_id, title: m.title, occurredAt: m.occurred_at, summary: null });

/** Meetings of the given projects in [from, to) ordered by time (descending when `desc`). */
export async function loadMeetings(db: SupabaseClient, projectIds: string[], o: { from?: string; to?: string; desc?: boolean; limit?: number }): Promise<MeetingLite[]> {
  if (!projectIds.length) return [];
  let q = db.from('meetings').select('id, project_id, title, occurred_at').in('project_id', projectIds);
  if (o.from) q = q.gte('occurred_at', o.from);
  if (o.to) q = q.lt('occurred_at', o.to);
  const { data, error } = await q.order('occurred_at', { ascending: !o.desc }).limit(o.limit ?? 50);
  if (error) throw error;
  return ((data ?? []) as MeetingRow[]).map(toMeeting);
}

/** One meeting by id -- RLS decides whether the caller may see it (null otherwise). */
export async function loadMeetingById(db: SupabaseClient, id: string): Promise<MeetingLite | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await db.from('meetings').select('id, project_id, title, occurred_at').eq('id', id).maybeSingle();
  return data ? toMeeting(data as MeetingRow) : null;
}

/** Summary of the latest valid analysis of a meeting (AI-written earlier from the transcript; shown labelled, never sent to the model raw). */
export async function loadMeetingSummary(db: SupabaseClient, meetingId: string): Promise<string | null> {
  const { data: runs } = await db.from('intelligence_runs').select('output').eq('meeting_id', meetingId).eq('kind', 'meeting_brief')
    .eq('status', 'succeeded').is('superseded_at', null).order('created_at', { ascending: false }).limit(1);
  const summary = (runs?.[0] as { output?: { summary?: unknown } } | undefined)?.output?.summary;
  return typeof summary === 'string' ? summary.slice(0, 1500) : null;
}

type ItemRow = { id: string; project_id: string; meeting_id: string | null; kind: ItemLite['kind']; text: string; review_state: string; owner_text: string | null;
  due_text: string | null; due_date: string | null; applied_card_id: string | null; evidence: unknown; created_at: string; workspace_members: { full_name: string | null } | null };

/** Structured meeting findings (decisions, action items, risks ...). Rejected / superseded proposals are never returned. */
export async function loadItems(db: SupabaseClient, projectIds: string[], o: { meetingIds?: string[]; kinds?: ItemLite['kind'][]; limit?: number } = {}): Promise<ItemLite[]> {
  if (!projectIds.length) return [];
  let q = db.from('intelligence_items')
    .select('id, project_id, meeting_id, kind, text, review_state, owner_text, due_text, due_date, applied_card_id, evidence, created_at, workspace_members(full_name)')
    .in('project_id', projectIds).in('review_state', ['proposed', 'accepted', 'applied']);
  if (o.meetingIds?.length) q = q.in('meeting_id', o.meetingIds);
  if (o.kinds?.length) q = q.in('kind', o.kinds);
  const { data, error } = await q.order('created_at', { ascending: false }).limit(o.limit ?? 300);
  if (error) throw error;
  return ((data ?? []) as unknown as ItemRow[]).map((r) => {
    const ev = Array.isArray(r.evidence) ? (r.evidence as { quote?: unknown; quoteFound?: unknown }[]).find((e) => e?.quoteFound === true && typeof e.quote === 'string') : undefined;
    return {
      id: r.id, projectId: r.project_id, meetingId: r.meeting_id, kind: r.kind, text: r.text, state: r.review_state, ownerText: r.owner_text,
      dueText: r.due_text, dueDate: r.due_date, assigneeName: r.workspace_members?.full_name ?? null, appliedCardId: r.applied_card_id,
      quote: ev ? String(ev.quote).slice(0, 240) : null, createdAt: r.created_at,
    };
  });
}

/** Task titles + descriptions (for search and drafts). */
export async function loadTaskTexts(db: SupabaseClient, projectIds: string[], limit = 1500): Promise<TextRow[]> {
  if (!projectIds.length) return [];
  const { data, error } = await db.from('cards').select('id, project_id, title, details').in('project_id', projectIds).eq('archived', false).limit(limit);
  if (error) throw error;
  return ((data ?? []) as { id: string; project_id: string; title: string; details: string | null }[])
    .map((r) => ({ id: r.id, projectId: r.project_id, cardId: r.id, title: r.title, text: r.details ?? '' }));
}

/** Task comments of the given projects (the card join is RLS-checked like the comment itself). */
export async function loadComments(db: SupabaseClient, projectIds: string[], limit = 1000): Promise<TextRow[]> {
  if (!projectIds.length) return [];
  const { data, error } = await db.from('task_comments').select('id, card_id, author_name, content, created_at, cards!inner(project_id, title)')
    .in('cards.project_id', projectIds).order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return ((data ?? []) as unknown as { id: string; card_id: string; author_name: string; content: string; created_at: string; cards: { project_id: string; title: string } }[])
    .map((r) => ({ id: r.id, projectId: r.cards.project_id, cardId: r.card_id, title: r.cards.title, text: r.content, author: r.author_name, createdAt: r.created_at }));
}

/** Linked documents: shared link METADATA only (name, type, where attached). Contents are never fetched; no user's Google token is used. */
export async function loadDocuments(db: SupabaseClient, projectIds: string[], limit = 300): Promise<DocLite[]> {
  if (!projectIds.length) return [];
  const { data, error } = await db.from('external_resource_links').select('id, project_id, card_id, name, mime_type, modified_at, provider_state')
    .in('project_id', projectIds).eq('provider_state', 'ok').order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return ((data ?? []) as { id: string; project_id: string; card_id: string | null; name: string; mime_type: string; modified_at: string | null }[])
    .map((r) => ({ id: r.id, projectId: r.project_id, cardId: r.card_id, name: r.name, mimeType: r.mime_type, modifiedAt: r.modified_at }));
}

/** Documents attached to one meeting (ids of external_resource_links). */
export async function loadMeetingDocIds(db: SupabaseClient, meetingId: string): Promise<Set<string>> {
  const { data } = await db.from('meeting_resource_links').select('link_id').eq('meeting_id', meetingId).limit(50);
  return new Set(((data ?? []) as { link_id: string }[]).map((r) => r.link_id));
}

/** Projects in which the caller may create tasks (owner / admin / member; NOT viewer). Same database rule as the insert itself. */
export async function loadEditable(db: SupabaseClient, projectIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  await Promise.all(projectIds.slice(0, 15).map(async (p) => {
    const { data } = await db.rpc('can_edit_project', { p_project_id: p });
    if (data === true) out.add(p);
  }));
  return out;
}

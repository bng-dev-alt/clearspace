import type { SupabaseClient } from '@supabase/supabase-js';
import type { Card, Column, ColumnRole } from '../types/kanban';
import { computeCompletionStats } from './dashboardStats';
import { computeProjectIntelligence, dueDateKey, isDoneColumn, type HealthLevel } from './projectIntelligence';

/**
 * V1.2 (FP-10, FP-11): workspace-wide deterministic aggregates over the projects the caller can access.
 * The same loader runs in the browser (project list) and on the server (assistant), always with the CALLER's Supabase client, so RLS
 * decides what exists. Two queries for any number of projects (columns, then light cards by indexed `cards.project_id`); never one
 * query per project. Statistics reuse the board/dashboard rules (FP-01 column roles, archived cards excluded, same health score).
 */

export interface LightProject { id: string; name: string; createdAt: string | null; ownerId: string | null }

/** Upper bound of cards read in one overview (pilot scale); `partial` says when it was reached. */
export const OVERVIEW_CARD_LIMIT = 5000;

interface DbCol { id: string; name: string; role: ColumnRole | null; project_id: string; position: number }
interface DbLightCard {
  id: string; column_id: string; project_id: string | null; title: string; tag: string | null; priority: Card['priority'] | null;
  due_date: string | null; archived: boolean | null; updated_at: string | null; created_at: string | null;
  card_assignees?: { position: number; member: { id: string; full_name: string; profile_id: string | null } | null }[];
}

export interface OverviewBoards { boards: Map<string, Column[]>; partial: boolean }

/** Columns + light cards (no comments, checklists, details) of the given projects, grouped by project. */
export async function loadOverviewBoards(db: SupabaseClient, projectIds: string[]): Promise<OverviewBoards> {
  const boards = new Map<string, Column[]>(projectIds.map((id) => [id, []]));
  if (projectIds.length === 0) return { boards, partial: false };
  const { data: cols, error: cErr } = await db.from('columns').select('id, name, role, project_id, position')
    .in('project_id', projectIds).order('position', { ascending: true });
  if (cErr) throw cErr;
  const { data: cards, error: kErr } = await db.from('cards')
    .select('id, column_id, project_id, title, tag, priority, due_date, archived, updated_at, created_at, card_assignees(position, member:workspace_members(id, full_name, profile_id))')
    .in('project_id', projectIds).order('position', { ascending: true }).limit(OVERVIEW_CARD_LIMIT);
  if (kErr) throw kErr;
  const byCol = new Map<string, Card[]>();
  for (const k of (cards ?? []) as unknown as DbLightCard[]) {
    const list = byCol.get(k.column_id) ?? [];
    list.push({
      id: k.id, title: k.title, details: '', tag: k.tag ?? undefined, priority: k.priority ?? undefined, dueDate: k.due_date ?? undefined,
      archived: Boolean(k.archived), updatedAt: k.updated_at ?? undefined, createdAt: k.created_at ?? undefined,
      assignees: (k.card_assignees ?? []).slice().sort((a, b) => a.position - b.position).flatMap((a) => a.member
        ? [{ id: a.member.id, fullName: a.member.full_name, initials: '', avatarColor: '', createdAt: '', profileId: a.member.profile_id ?? undefined }]
        : []),
    });
    byCol.set(k.column_id, list);
  }
  for (const c of (cols ?? []) as DbCol[]) {
    boards.get(c.project_id)?.push({ id: c.id, name: c.name, role: c.role ?? null, cards: byCol.get(c.id) ?? [] });
  }
  return { boards, partial: (cards?.length ?? 0) >= OVERVIEW_CARD_LIMIT };
}

export type OverviewStatus = HealthLevel | 'nodata';
export const STATUS_LABEL: Record<OverviewStatus, string> = {
  healthy: 'V pořádku', attention: 'Vyžaduje pozornost', risk: 'V ohrožení', nodata: 'Bez dostatku dat',
};

export interface ProjectOverview {
  id: string;
  name: string;
  createdAt: string | null;
  ownerId: string | null;
  /** Active (not archived) tasks; done = in a column with the done role. */
  total: number;
  done: number;
  open: number;
  overdue: number;
  blocked: number;
  /** Share of active tasks in done columns (0-100); null for a project without tasks (no fabricated value). */
  progress: number | null;
  status: OverviewStatus;
  statusLabel: string;
  statusReason: string;
  /** The nearest open-task deadline (overdue ones first). Projects have no deadline of their own in the data model. */
  nextDue: { date: string; cardId: string; title: string; overdue: boolean } | null;
  /** Latest change of any of its tasks (cards.updated_at); null when unknown. */
  lastActivity: string | null;
}

export function computeProjectOverview(p: LightProject, columns: Column[], today: string, now: Date = new Date()): ProjectOverview {
  const { total, done, rate } = computeCompletionStats(columns);
  const intel = computeProjectIntelligence(columns, now, today);
  let overdue = 0, blocked = 0, lastActivity: string | null = null;
  let nextDue: ProjectOverview['nextDue'] = null;
  for (const col of columns) {
    const doneCol = isDoneColumn(col);
    for (const c of col.cards) {
      if (c.archived) continue;
      if (c.tag === 'Blokováno') blocked += 1;
      if (c.updatedAt && (!lastActivity || c.updatedAt > lastActivity)) lastActivity = c.updatedAt;
      if (doneCol) continue;
      const due = dueDateKey(c.dueDate);
      if (!due) continue;
      if (due < today) overdue += 1;
      if (!nextDue || due < nextDue.date) nextDue = { date: due, cardId: c.id, title: c.title, overdue: due < today };
    }
  }
  const status: OverviewStatus = total === 0 ? 'nodata' : intel.health.level;
  return {
    id: p.id, name: p.name, createdAt: p.createdAt, ownerId: p.ownerId,
    total, done, open: total - done, overdue, blocked,
    progress: total === 0 ? null : rate,
    status, statusLabel: STATUS_LABEL[status],
    statusReason: total === 0 ? 'Projekt zatím nemá žádné aktivní úkoly.' : intel.health.reason,
    nextDue, lastActivity,
  };
}

// ---------------- list controls (pure, shared by the page and tests) ----------------

export type OverviewSort = 'name' | 'created' | 'deadline' | 'progress' | 'activity';
export type OverviewFilter = 'all' | 'attention' | 'overdue' | 'owned';

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function filterAndSort(rows: ProjectOverview[], o: { query: string; filter: OverviewFilter; sort: OverviewSort; userId: string | null }): ProjectOverview[] {
  const q = fold(o.query.trim());
  const out = rows.filter((r) => {
    if (q && !fold(r.name).includes(q)) return false;
    if (o.filter === 'attention') return r.status === 'attention' || r.status === 'risk';
    if (o.filter === 'overdue') return r.overdue > 0;
    if (o.filter === 'owned') return Boolean(o.userId) && r.ownerId === o.userId;
    return true;
  });
  const byName = (a: ProjectOverview, b: ProjectOverview) => a.name.localeCompare(b.name, 'cs');
  // missing values always go last, whatever the field
  const last = <T,>(a: T | null, b: T | null, cmp: (x: T, y: T) => number) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : cmp(a, b));
  const cmp: Record<OverviewSort, (a: ProjectOverview, b: ProjectOverview) => number> = {
    name: byName,
    created: (a, b) => last(a.createdAt, b.createdAt, (x, y) => y.localeCompare(x)) || byName(a, b),
    deadline: (a, b) => last(a.nextDue?.date ?? null, b.nextDue?.date ?? null, (x, y) => x.localeCompare(y)) || byName(a, b),
    progress: (a, b) => last(a.progress, b.progress, (x, y) => y - x) || byName(a, b),
    activity: (a, b) => last(a.lastActivity, b.lastActivity, (x, y) => y.localeCompare(x)) || byName(a, b),
  };
  return out.sort(cmp[o.sort]);
}

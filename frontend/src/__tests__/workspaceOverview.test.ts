import { describe, expect, it, vi } from 'vitest';
import type { Column } from '../types/kanban';
import { computeProjectOverview, filterAndSort, loadOverviewBoards, type ProjectOverview } from '../lib/workspaceOverview';

const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T10:00:00Z');
const card = (id: string, extra: Partial<Column['cards'][number]> = {}) => ({ id, title: `T ${id}`, details: '', ...extra });

const cols = (): Column[] => [
  { id: 'a', name: 'Nápady', role: 'todo', cards: [card('1', { dueDate: '2026-11-20' }), card('2', { dueDate: '2026-12-05', tag: 'Blokováno' }), card('x', { archived: true, dueDate: '2026-11-01' })] },
  // a renamed done column: the ROLE decides, never the name
  { id: 'b', name: 'Shipped', role: 'done', cards: [card('3', { dueDate: '2026-10-01', updatedAt: '2026-11-30T08:00:00Z' })] },
];

describe('computeProjectOverview (FP-10)', () => {
  it('counts active tasks by column role, excludes archived, reports the nearest OPEN task deadline', () => {
    const o = computeProjectOverview({ id: 'p', name: 'P', createdAt: null, ownerId: null }, cols(), TODAY, NOW);
    expect(o).toMatchObject({ total: 3, done: 1, open: 2, overdue: 1, blocked: 1, progress: 33 });
    // the done task's old date and the archived task never count as a deadline
    expect(o.nextDue).toEqual({ date: '2026-11-20', cardId: '1', title: 'T 1', overdue: true });
    expect(o.lastActivity).toBe('2026-11-30T08:00:00Z');
    expect(o.status).not.toBe('healthy'); // an overdue + blocked project is never "V pořádku"
  });

  it('an empty project has no fabricated progress and says there is not enough data', () => {
    const o = computeProjectOverview({ id: 'p', name: 'P', createdAt: null, ownerId: null }, [{ id: 'a', name: 'Hotovo', role: 'done', cards: [card('z', { archived: true })] }], TODAY, NOW);
    expect(o.progress).toBeNull();
    expect(o.status).toBe('nodata');
    expect(o.statusLabel).toBe('Bez dostatku dat');
    expect(o.nextDue).toBeNull();
  });
});

const row = (id: string, p: Partial<ProjectOverview>): ProjectOverview => ({
  id, name: id, createdAt: null, ownerId: null, total: 1, done: 0, open: 1, overdue: 0, blocked: 0, progress: 0, status: 'healthy',
  statusLabel: '', statusReason: '', nextDue: null, lastActivity: null, ...p,
});

describe('filterAndSort', () => {
  const rows = [
    row('Žluťoučký', { progress: 50, ownerId: 'me', nextDue: { date: '2026-12-10', cardId: 'c', title: 't', overdue: false } }),
    row('Alfa', { progress: null, status: 'nodata' }),
    row('Corvane', { progress: 80, status: 'attention', overdue: 2, nextDue: { date: '2026-11-01', cardId: 'd', title: 't', overdue: true } }),
  ];
  it('searches without diacritics and case', () => {
    expect(filterAndSort(rows, { query: 'zlut', filter: 'all', sort: 'name', userId: null }).map((r) => r.id)).toEqual(['Žluťoučký']);
  });
  it('filters attention, overdue and owned', () => {
    expect(filterAndSort(rows, { query: '', filter: 'attention', sort: 'name', userId: null }).map((r) => r.id)).toEqual(['Corvane']);
    expect(filterAndSort(rows, { query: '', filter: 'overdue', sort: 'name', userId: null }).map((r) => r.id)).toEqual(['Corvane']);
    expect(filterAndSort(rows, { query: '', filter: 'owned', sort: 'name', userId: 'me' }).map((r) => r.id)).toEqual(['Žluťoučký']);
    expect(filterAndSort(rows, { query: '', filter: 'owned', sort: 'name', userId: null })).toEqual([]);
  });
  it('sorts by deadline and progress with missing values last', () => {
    expect(filterAndSort(rows, { query: '', filter: 'all', sort: 'deadline', userId: null }).map((r) => r.id)).toEqual(['Corvane', 'Žluťoučký', 'Alfa']);
    expect(filterAndSort(rows, { query: '', filter: 'all', sort: 'progress', userId: null }).map((r) => r.id)).toEqual(['Corvane', 'Žluťoučký', 'Alfa']);
  });
});

describe('loadOverviewBoards', () => {
  it('reads all projects with exactly two queries (no N+1) and groups cards by column', async () => {
    const calls: string[] = [];
    const q = (table: string, data: unknown[]) => {
      const b: Record<string, unknown> = {};
      for (const m of ['select', 'in', 'order']) b[m] = vi.fn(() => b);
      b.limit = vi.fn(() => b);
      b.then = (res: (v: unknown) => unknown) => { calls.push(table); return Promise.resolve({ data, error: null }).then(res); };
      return b;
    };
    const db = {
      from: (t: string) => t === 'columns'
        ? q(t, [{ id: 'c1', name: 'Hotovo', role: 'done', project_id: 'p1', position: 0 }, { id: 'c2', name: 'X', role: null, project_id: 'p2', position: 0 }])
        : q(t, [{ id: 'k1', column_id: 'c1', project_id: 'p1', title: 'K', tag: null, priority: null, due_date: null, archived: false, updated_at: null, created_at: null,
          card_assignees: [{ position: 0, member: { id: 'm1', full_name: 'Eva', profile_id: 'u1' } }] }]),
    };
    const { boards, partial } = await loadOverviewBoards(db as never, ['p1', 'p2', 'p3']);
    expect(calls).toEqual(['columns', 'cards']);
    expect(partial).toBe(false);
    expect(boards.get('p1')?.[0].cards[0].assignees?.[0]).toMatchObject({ id: 'm1', fullName: 'Eva', profileId: 'u1' });
    expect(boards.get('p2')?.[0].cards).toEqual([]);
    expect(boards.get('p3')).toEqual([]);
  });
});

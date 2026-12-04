import { describe, expect, it } from 'vitest';
import type { Column, ProjectActivityLog } from '../types/kanban';
import type { GEvent } from '../lib/globalCalendar';
import { computeProjectOverview } from '../lib/workspaceOverview';
import {
  buildAgenda, collectOpenTasks, computeKpis, dateLine, dayLabel, greeting, inScope, isNewSince, pickProjects, rankAttention,
  significantActivity, summaryLine,
} from '../lib/overview';

// Thursday 3 Dec 2026, 10:00 in Prague (UTC+1)
const NOW = new Date('2026-12-03T09:00:00Z');
const TODAY = '2026-12-03';
const ME = 'user-me';

const card = (id: string, extra: Partial<Column['cards'][number]> = {}) => ({ id, title: `T ${id}`, details: '', ...extra });
const mine = [{ id: 'm1', fullName: 'Já', initials: '', avatarColor: '', createdAt: '', profileId: ME }];
const other = [{ id: 'm2', fullName: 'Bob', initials: '', avatarColor: '', createdAt: '', profileId: 'user-bob' }];

const P1: Column[] = [
  { id: 'c1', name: 'K řešení', role: 'todo', cards: [
    card('over', { dueDate: '2026-11-30', assignees: mine }),                         // overdue 3 days, mine
    card('over-blocked', { dueDate: '2026-12-02', tag: 'Blokováno', assignees: other }), // overdue AND blocked -> one row, tier 0
    card('today', { dueDate: '2026-12-03', priority: 'High', assignees: mine }),        // today, critical (high)
    card('tomorrow-nobody', { dueDate: '2026-12-04' }),                                 // tomorrow, critical (no assignee)
    card('in7', { dueDate: '2026-12-10', assignees: other }),                          // day 7: still "next 7 days"
    card('in8', { dueDate: '2026-12-11', assignees: other }),                          // day 8: outside every window
    card('blocked', { tag: 'Blokováno', assignees: other }),                           // blocked, no deadline
    card('nodue', { assignees: other }),
    card('archived', { dueDate: '2026-11-01', archived: true }),                       // never counted
    card('bad-date', { dueDate: '2026-02-31' }),                                       // invalid date = no deadline
  ] },
  { id: 'c2', name: 'Shipped', role: 'done', cards: [card('done-old', { dueDate: '2026-11-01' })] }, // done (by ROLE): never overdue
];
const P2: Column[] = [{ id: 'd1', name: 'Hotovo', role: 'done', cards: [card('only-done', { dueDate: '2026-12-03' })] }];
const P3: Column[] = [];
const projects = [
  { id: 'p1', name: 'Alfa', createdAt: null, ownerId: ME },
  { id: 'p2', name: 'Beta', createdAt: null, ownerId: ME },
  { id: 'p3', name: 'Gama', createdAt: null, ownerId: 'x' },
];
const boards = new Map<string, Column[]>([['p1', P1], ['p2', P2], ['p3', P3]]);
const rows = projects.map((p) => computeProjectOverview(p, boards.get(p.id)!, TODAY, NOW));
const tasks = collectOpenTasks(projects, boards, ME);

describe('KPI definitions (RUN 15)', () => {
  it('open = not archived and not in a done-role column; invalid dates have no deadline', () => {
    expect(tasks.map((t) => t.id).sort()).toEqual(['bad-date', 'blocked', 'in7', 'in8', 'nodue', 'over', 'over-blocked', 'today', 'tomorrow-nobody']);
    expect(tasks.find((t) => t.id === 'bad-date')!.due).toBeNull();
  });

  it('overdue / today / next 7 days never overlap; day 7 counts, day 8 does not; active = projects with an open task', () => {
    expect(computeKpis(tasks, rows, TODAY)).toEqual({ overdue: 2, today: 1, next7: 2, activeProjects: 1, totalProjects: 3 });
  });

  it('"Jen moje úkoly" counts only tasks assigned to the account (project counts unchanged)', () => {
    const k = computeKpis(inScope(tasks, 'mine'), rows, TODAY);
    expect(k).toEqual({ overdue: 1, today: 1, next7: 0, activeProjects: 1, totalProjects: 3 });
    // without a user id nothing is "mine"
    expect(collectOpenTasks(projects, boards, null).some((t) => t.mine)).toBe(false);
  });

  it('a project the caller can no longer read (missing from the boards) contributes nothing', () => {
    const partial = new Map(boards); partial.delete('p1');
    expect(collectOpenTasks(projects, partial, ME)).toEqual([]);
  });
});

describe('Vyžaduje pozornost: transparent ranking, one row per task', () => {
  const att = rankAttention(tasks, rows, TODAY);
  it('overdue -> blocked -> critical deadline (high or unassigned, within 2 days); earliest deadline first', () => {
    expect(att.filter((a) => a.kind === 'task').map((a) => `${a.tier}:${a.taskId}`)).toEqual([
      '0:over', '0:over-blocked', '1:blocked', '2:today', '2:tomorrow-nobody',
    ]);
  });
  it('a task that is overdue AND blocked appears once (tier 0) and carries the blocked flag', () => {
    const r = att.filter((a) => a.taskId === 'over-blocked');
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ tier: 0, blocked: true, reason: 'Po termínu 1 den' });
    expect(att.find((a) => a.taskId === 'over')!.reason).toBe('Po termínu 3 dny');
  });
  it('reasons say why: "Termín dnes · vysoká priorita", "Termín zítra · bez řešitele"', () => {
    expect(att.find((a) => a.taskId === 'today')!.reason).toBe('Termín dnes · vysoká priorita');
    expect(att.find((a) => a.taskId === 'tomorrow-nobody')!.reason).toBe('Termín zítra · bez řešitele');
  });
  it('projects with the existing "V ohrožení" health come last; "Jen moje" leaves project rows out', () => {
    const risky = rows.map((r) => (r.id === 'p2' ? { ...r, status: 'risk' as const, statusReason: 'Důvod' } : r));
    const a = rankAttention(tasks, risky, TODAY);
    expect(a[a.length - 1]).toMatchObject({ tier: 3, kind: 'project', projectId: 'p2', reason: 'Důvod' });
    expect(rankAttention(inScope(tasks, 'mine'), risky, TODAY, 'mine').some((x) => x.kind === 'project')).toBe(false);
    expect(rankAttention(inScope(tasks, 'mine'), risky, TODAY, 'mine').map((x) => x.taskId)).toEqual(['over', 'today']);
  });
  it('nothing to do = empty list (no invented risks)', () => {
    expect(rankAttention([], rows.map((r) => ({ ...r, status: 'healthy' as const })), TODAY)).toEqual([]);
  });
});

describe('Dnes a nadcházející', () => {
  const ev = (key: string, kind: GEvent['kind'], projectId: string | null, start: string, days: string[], extra: Partial<GEvent> = {}): GEvent =>
    ({ key, kind, projectId, title: key, start, end: start, allDay: false, days, ...extra });
  const names = new Map([['p1', 'Alfa'], ['p2', 'Beta']]);
  const events: GEvent[] = [
    ev('m-1', 'meeting', 'p1', '2026-12-03T13:00:00+01:00', ['2026-12-03'], { meetingId: '1' }),
    ev('m-0', 'meeting', 'p1', '2026-12-03T08:30:00+01:00', ['2026-12-03'], { meetingId: '0' }),
    ev('l-1', 'linked', 'p2', '2026-12-01', ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'], { allDay: true }), // started earlier
    ev('l-del', 'linked', 'p2', '2026-12-04T09:00:00+01:00', ['2026-12-04'], { deleted: true }),
    ev('p-own', 'personal', null, '2026-12-03T09:00:00+01:00', ['2026-12-03']),                  // never on the dashboard
    ev('l-foreign', 'linked', 'p-gone', '2026-12-03T09:00:00+01:00', ['2026-12-03']),             // project not in the list
    ev('m-far', 'meeting', 'p1', '2026-12-12T09:00:00+01:00', ['2026-12-12'], { meetingId: 'f' }),
  ];
  const days = buildAgenda(tasks, events, names, TODAY);
  it('today first: all-day and task deadlines, then meetings by time; nothing outside the 7-day window', () => {
    expect(days.map((d) => d.label)).toEqual(['Dnes', 'Zítra', 'Čtvrtek 10. 12.']);
    expect(days[0].items.map((i) => i.key)).toEqual(['l-1', 't-today', 'm-0', 'm-1']);
    expect(days[1].items.map((i) => i.key)).toEqual(['t-tomorrow-nobody']);
  });
  it('a multi-day event is listed once, on its first day in the window, as all-day', () => {
    const all = days.flatMap((d) => d.items);
    expect(all.filter((i) => i.key === 'l-1')).toHaveLength(1);
    expect(all.find((i) => i.key === 'l-1')!.start).toBeNull();
  });
  it('personal Google events, deleted events and events of projects outside the list never appear', () => {
    const keys = days.flatMap((d) => d.items.map((i) => i.key));
    expect(keys).not.toContain('p-own');
    expect(keys).not.toContain('l-del');
    expect(keys).not.toContain('l-foreign');
    expect(keys).not.toContain('m-far');
  });
  it('day labels', () => {
    expect(dayLabel('2026-12-03', TODAY)).toBe('Dnes');
    expect(dayLabel('2026-12-04', TODAY)).toBe('Zítra');
    expect(dayLabel('2026-12-07', TODAY)).toBe('Pondělí 7. 12.');
  });
});

describe('Stav projektů', () => {
  it('needs-action first, then overdue count; never more than asked', () => {
    const r = [
      { ...rows[0], id: 'a', name: 'A', status: 'healthy' as const, overdue: 0 },
      { ...rows[0], id: 'b', name: 'B', status: 'risk' as const, overdue: 1 },
      { ...rows[0], id: 'c', name: 'C', status: 'attention' as const, overdue: 4 },
      { ...rows[0], id: 'd', name: 'D', status: 'nodata' as const, overdue: 0 },
      { ...rows[0], id: 'e', name: 'E', status: 'attention' as const, overdue: 0 },
    ];
    expect(pickProjects(r, 4).map((x) => x.id)).toEqual(['b', 'c', 'e', 'a']);
  });
});

describe('Poslední aktivita', () => {
  const log = (id: string, actionType: string, extra: Partial<ProjectActivityLog> = {}): ProjectActivityLog =>
    ({ id, projectId: 'p1', actorName: 'Bob', actionType, entityType: 'task', createdAt: '2026-12-03T08:00:00Z', ...extra });
  it('a plain move between open columns and checklist ticks are left out; completion stays', () => {
    const out = significantActivity([
      log('1', 'card_moved', { details: { completed: true } }), log('2', 'card_moved', { details: { from: 'A', to: 'B' } }),
      log('3', 'checklist_item_completed'), log('4', 'comment_added'), log('5', 'email_linked'),
    ]);
    expect(out.map((l) => l.id)).toEqual(['1', '4', '5']);
  });
  it('"new since last visit" = someone else, after the stored visit; nothing is new on the first visit', () => {
    expect(isNewSince(log('1', 'comment_added', { actorId: 'user-bob' }), '2026-12-02T00:00:00Z', ME)).toBe(true);
    expect(isNewSince(log('1', 'comment_added', { actorId: ME }), '2026-12-02T00:00:00Z', ME)).toBe(false);
    expect(isNewSince(log('1', 'comment_added', { actorId: 'user-bob' }), '2026-12-03T09:00:00Z', ME)).toBe(false);
    expect(isNewSince(log('1', 'comment_added', { actorId: 'user-bob' }), null, ME)).toBe(false);
  });
});

describe('Header', () => {
  it('greeting by the hour in Prague (winter and summer time)', () => {
    expect(greeting(new Date('2026-12-03T05:30:00Z'))).toBe('Dobré ráno');      // 06:30 CET
    expect(greeting(new Date('2026-12-03T09:00:00Z'))).toBe('Dobrý den');       // 10:00
    expect(greeting(new Date('2026-12-03T13:00:00Z'))).toBe('Dobré odpoledne'); // 14:00
    expect(greeting(new Date('2026-12-03T19:00:00Z'))).toBe('Dobrý večer');     // 20:00
    expect(greeting(new Date('2026-07-01T16:30:00Z'))).toBe('Dobrý večer');     // 18:30 CEST
  });
  it('date line', () => {
    expect(dateLine(NOW)).toBe('Čtvrtek 3. prosince 2026');
  });
  it('summary sentence: Czech agreement, nothing invented', () => {
    expect(summaryLine({ overdue: 2, today: 1, next7: 0, activeProjects: 1, totalProjects: 3 }, 1, 'all'))
      .toBe('Jsou 2 úkoly po termínu a 1 má termín dnes. Pozornost potřebuje 1 projekt.');
    expect(summaryLine({ overdue: 5, today: 0, next7: 0, activeProjects: 1, totalProjects: 3 }, 0, 'all')).toBe('Je 5 úkolů po termínu.');
    expect(summaryLine({ overdue: 0, today: 3, next7: 0, activeProjects: 1, totalProjects: 3 }, 2, 'all'))
      .toBe('Nic není po termínu. Dnes mají termín 3 úkoly. Pozornost potřebují 2 projekty.');
    expect(summaryLine({ overdue: 0, today: 0, next7: 0, activeProjects: 0, totalProjects: 0 }, 0, 'all')).toBe('Nic není po termínu a dnes nemá termín žádný úkol.');
    expect(summaryLine({ overdue: 1, today: 2, next7: 0, activeProjects: 1, totalProjects: 3 }, 4, 'mine')).toBe('Máte 1 úkol po termínu a 2 s termínem dnes.');
  });
});

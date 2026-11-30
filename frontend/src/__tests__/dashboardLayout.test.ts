import { describe, test, expect } from 'vitest';
import {
  GRID_COLUMNS, REGISTRY_VERSION, WIDGETS, defaultLayout, moveTo, nudge, resize, sanitizeLayout, setVisible, widgetSpec, type Placement,
} from '../lib/dashboardLayout';
import { computeDeadlines, computeStatusDistribution, countMine, countOverdue } from '../lib/dashboardStats';
import type { Card, Column, TeamMember } from '../types/kanban';

const keys = (l: Placement[]) => l.filter((p) => p.on).map((p) => p.key);

describe('FP-06.04 dashboard layout model', () => {
  test('the default is information-rich, keeps Velocity and Burndown, has no duplicate metric, and fills rows exactly', () => {
    const d = defaultLayout();
    expect(keys(d)).toEqual(expect.arrayContaining(['velocity', 'burndown', 'health', 'deadlines', 'workload', 'daily-brief', 'meetings', 'activity']));
    expect(new Set(d.map((p) => p.key)).size).toBe(WIDGETS.length);             // every widget once, the rest hidden
    let row = 0;
    for (const p of d.filter((x) => x.on && x.h === 1)) row += p.w;
    expect(row % GRID_COLUMNS).toBe(0);
  });

  test('sanitizer: unknown, duplicate and malformed entries are dropped, spans clamped, new widgets appended hidden', () => {
    const raw = [
      { key: 'velocity', w: 99, h: -3, on: true },
      { key: 'velocity', w: 4, h: 2, on: true },
      { key: 'evil<script>', w: 4, h: 2, on: true },
      null, 'x', { key: 'metric-total', w: 'NaN', h: 1 },
    ];
    const l = sanitizeLayout(raw);
    expect(keys(l)).toEqual(['velocity', 'metric-total']);
    expect(l[0]).toEqual({ key: 'velocity', w: GRID_COLUMNS, h: widgetSpec('velocity').minH, on: true });
    expect(l[1].w).toBe(widgetSpec('metric-total').w);
    expect(l).toHaveLength(WIDGETS.length);
    expect(l.filter((p) => !p.on).every((p) => WIDGETS.some((w) => w.key === p.key))).toBe(true);
  });

  test('sanitizer: an empty / all-hidden / other-version / non-array layout falls back to the default', () => {
    for (const raw of [[], [{ key: 'velocity', w: 4, h: 2, on: false }], 'nope', { a: 1 }]) expect(sanitizeLayout(raw)).toEqual(defaultLayout());
    expect(sanitizeLayout(defaultLayout(), REGISTRY_VERSION + 1)).toEqual(defaultLayout());
  });

  test('move, nudge (keyboard alternative), resize within limits, show/hide', () => {
    const d = defaultLayout();
    const m = moveTo(d, 'activity', 'metric-total');
    expect(keys(m)[0]).toBe('activity');
    expect(keys(nudge(d, 'metric-in-progress', -1)).slice(0, 2)).toEqual(['metric-in-progress', 'metric-total']);
    expect(nudge(d, 'metric-total', -1)).toBe(d);                                   // already first
    const r = resize(d, 'velocity', 1, 9);
    expect(r.find((p) => p.key === 'velocity')).toMatchObject({ w: widgetSpec('velocity').minW, h: 4 });
    const hidden = setVisible(d, 'velocity', false);
    expect(keys(hidden)).not.toContain('velocity');
    const shown = setVisible(hidden, 'pi-brief', true);
    expect(keys(shown).at(-1)).toBe('pi-brief');
  });
});

const card = (id: string, extra: Partial<Card> = {}): Card => ({ id, title: id, details: '', assignees: [], checklist: [], comments: [], ...extra }) as Card;
const member = (id: string, profileId?: string): TeamMember => ({ id, fullName: id, initials: 'X', avatarColor: '#000', createdAt: '', profileId });

describe('FP-06.04 widget data (deterministic)', () => {
  const cols: Column[] = [
    { id: 'a', name: 'Backlog', role: 'todo', cards: [card('1', { dueDate: '2026-11-25' }), card('2', { dueDate: '2026-12-05', assignees: [member('m1')] }), card('3', { dueDate: '2026-12-30' }), card('4', { dueDate: '2026-11-01', archived: true })] },
    { id: 'b', name: 'Vlastní', role: null, cards: [card('5')] },
    { id: 'd', name: 'Vyřízeno', role: 'done', cards: [card('6', { dueDate: '2026-11-01', assignees: [member('m1')] })] },
  ];
  test('deadlines: overdue first, within 14 days, never archived or done', () => {
    const d = computeDeadlines(cols, '2026-11-30', 14);
    expect(d.map((x) => [x.cardId, x.overdue])).toEqual([['1', true], ['2', false]]);
    expect(countOverdue(cols, '2026-11-30')).toBe(1);
  });
  test('status distribution by role, columns without a role counted honestly as such', () => {
    expect(computeStatusDistribution(cols)).toEqual({ todo: 3, doing: 0, review: 0, done: 1, none: 1 });
  });
  test('my tasks: only for the member linked to this account, open tasks only', () => {
    const team = [member('m1', 'user-1'), member('m2')];
    expect(countMine(cols, team, 'user-1')).toBe(1);
    expect(countMine(cols, team, 'user-2')).toBeNull();
    expect(countMine(cols, team, null)).toBeNull();
  });
});

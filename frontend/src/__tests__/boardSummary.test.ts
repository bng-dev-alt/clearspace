import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test, expect } from 'vitest';
import { computeBoardSummary, computeCompletionStats } from '../lib/dashboardStats';
import { buildSeedBoard, withTemplateRoles } from '../services/storage/seedBoard';
import { INITIAL_COLUMNS } from '../data/dummyData';
import type { Card, Column } from '../types/kanban';

const card = (id: string, extra: Partial<Card> = {}): Card => ({ id, title: id, details: '', assignees: [], checklist: [], comments: [], ...extra }) as Card;
const col = (id: string, name: string, role: Column['role'], cards: Card[]): Column => ({ id, name, role, cards });

describe('FP-01 computeBoardSummary (semantic roles, not names)', () => {
  test('counts by role, sums columns sharing a role, skips archived cards', () => {
    const cols = [
      col('a', 'Backlog', 'todo', [card('1'), card('2', { tag: 'Blokováno' })]),
      col('b', 'Rozpracováno', 'doing', [card('3'), card('4', { archived: true })]),
      col('c', 'Vývoj', 'doing', [card('5', { tag: 'Blokováno', archived: true }), card('8')]),
      col('d', 'Vyřízeno', 'done', [card('6'), card('7')]),
    ];
    expect(computeBoardSummary(cols)).toEqual({ total: 6, inProgress: 2, completed: 2, blocked: 1 });
  });
  test('renaming a column does not change the summary; changing its role does', () => {
    const base = [col('x', 'V průběhu', 'doing', [card('1')]), col('y', 'Hotovo', 'done', [card('2')])];
    const renamed = [{ ...base[0], name: 'Na tom se dělá' }, { ...base[1], name: 'Uzavřeno' }];
    expect(computeBoardSummary(renamed)).toEqual(computeBoardSummary(base));
    expect(computeBoardSummary([{ ...base[0], role: 'review' }, base[1]]).inProgress).toBe(0);
  });
  test('a name never overrides the role (AC3)', () => {
    expect(computeBoardSummary([col('x', 'V průběhu', 'review', [card('1')])]).inProgress).toBe(0);
    expect(computeBoardSummary([col('x', 'Hotovo k nasazení', 'doing', [card('1')])]).completed).toBe(0);
  });
  test('empty project and empty columns', () => {
    expect(computeBoardSummary([])).toEqual({ total: 0, inProgress: 0, completed: 0, blocked: 0 });
    expect(computeBoardSummary([col('x', 'X', null, [])]).total).toBe(0);
  });
  test('board "Dokončeno" equals dashboard done (AC4)', () => {
    const cols = [col('a', 'A', 'todo', [card('1')]), col('d', 'Vyřízeno', 'done', [card('2'), card('3', { archived: true })])];
    expect(computeBoardSummary(cols).completed).toBe(computeCompletionStats(cols).done);
    expect(computeBoardSummary(cols).total).toBe(computeCompletionStats(cols).total);
  });
  test('no column-name comparison is left in the summary code (AC7)', () => {
    for (const f of ['../hooks/useKanbanBoard.ts', '../lib/dashboardStats.ts']) {
      const src = readFileSync(join(__dirname, f), 'utf8');
      expect(src).not.toMatch(/\.name\s*===\s*'/);
      expect(src).not.toMatch(/endsWith\('column-/);
    }
  });
});

describe('FP-01 template roles', () => {
  test('every default column carries an explicit role (AC5)', () => {
    expect(INITIAL_COLUMNS.map((c) => c.role)).toEqual(['todo', 'todo', 'doing', 'review', 'done']);
    expect(buildSeedBoard('p1', false).map((c) => c.role)).toEqual(['todo', 'todo', 'doing', 'review', 'done']);
  });
  test('legacy boards: only the untouched template column (id + name, no role key) gets the template role', () => {
    const legacy: Column[] = [
      { id: 'p1-column-3', name: 'V průběhu', cards: [] },
      { id: 'column-1', name: 'Nápady', cards: [] },
      { id: 'p1-column-5', name: 'Uzavřeno', cards: [] },               // renamed: ambiguous
      { id: 'p1-x', name: 'V průběhu', cards: [] },                      // custom column with the template name
      { id: 'p1-column-4', name: 'K revizi', role: null, cards: [] },    // a person cleared it
      { id: 'p1-column-2', name: 'Naplánováno', role: 'done', cards: [] },
    ];
    expect(withTemplateRoles('p1', legacy).map((c) => c.role)).toEqual(['doing', 'todo', undefined, undefined, null, 'done']);
  });
});

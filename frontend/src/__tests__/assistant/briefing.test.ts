import { describe, expect, it } from 'vitest';
import type { Column } from '../../types/kanban';
import { bundleProject } from '../../lib/assistant/core';
import { briefFocus, buildBriefing } from '../../lib/assistant/briefing';
import {
  daysBetween, fitForStorage, formatAnalysisTime, parseStructured, pragueDay, relativeDue, STRUCTURED_VERSION, type StructuredAnswer,
} from '../../lib/assistant/structured';
import { splitSources } from '../../services/assistantService';

const NOW = new Date('2026-12-02T09:00:00Z');
const TODAY = '2026-12-02';
const member = (id: string, name: string, profileId?: string) => ({ id, fullName: name, initials: '', avatarColor: '', createdAt: '', profileId });
const cols = (cards: Column['cards']): Column[] => [{ id: 'c1', name: 'K řešení', role: 'todo', cards }, { id: 'c2', name: 'Hotovo', role: 'done', cards: [{ id: 'd1', title: 'Hotová věc', details: '', dueDate: '2026-11-01' }] }];

const corvane = bundleProject({ id: 'p-cor', name: 'Corvane' }, cols([
  { id: 'k1', title: 'Migrace databáze', details: '', dueDate: '2026-11-25', priority: 'High', assignees: [member('m1', 'Eva Malá', 'u-eva')] },
  { id: 'k2', title: 'Certifikát', details: '', dueDate: '2026-12-04', tag: 'Blokováno', assignees: [member('m2', 'Petr Novák', 'u-me')] },
  { id: 'k3', title: 'Archivovaný', details: '', dueDate: '2026-11-01', archived: true },
  { id: 'k5', title: 'Bez termínu', details: '' },
  { id: 'k6', title: 'Dnes', details: '', dueDate: '2026-12-02' },
]), NOW);
const nexus = bundleProject({ id: 'p-nex', name: 'Nexus' }, [], NOW);
const base = { question: 'Hoří nám někde nějaké termíny?', targets: [corvane, nexus], allProjects: true, userId: 'u-me', today: TODAY, now: NOW };

describe('briefing: indicators and rows come from task data only', () => {
  it('deadlines: counts equal the listed rows; done, archived and no-date tasks never appear; blocked only with the tag', () => {
    const s = buildBriefing({ ...base, intent: 'deadlines' })!;
    expect(s.focus).toBe('tasks');
    const v = Object.fromEntries(s.indicators.map((i) => [i.key, i.value]));
    expect(v).toEqual({ overdue: 1, soon: 2, blocked: 1 });                 // k1 | k6 (today) + k2 (+2 d) | k2 only
    const g = Object.fromEntries(s.groups.map((x) => [x.key, x]));
    expect(g.overdue.rows.map((r) => r.id)).toEqual(['k1']);
    expect(g.soon.rows.map((r) => r.id)).toEqual(['k6', 'k2']);             // sorted by due date
    expect(g.blocked.rows.map((r) => r.id)).toEqual(['k2']);
    const all = s.groups.flatMap((x) => x.rows);
    expect(all.some((r) => ['k3', 'd1', 'k5'].includes(r.id))).toBe(false);
    expect(all.find((r) => r.id === 'k2')?.blocked).toBe(true);
    expect(all.find((r) => r.id === 'k1')?.blocked).toBeUndefined();        // an overdue task is NOT called blocked
    expect(all.find((r) => r.id === 'k1')?.priority).toBe('High');
    expect(all.every((r) => r.projectName === 'Corvane')).toBe(true);        // several projects in scope -> every row names its project
    expect(s.notes.join(' ')).toContain('1 otevřený úkol nemá termín');
    expect(s.scope).toMatchObject({ kind: 'all', projects: 2, openTasks: 4, windowDays: 7, windowEnd: '2026-12-09' });
  });
  it('an approaching deadline alone is not a risk: it is not counted as blocked or as a project warning', () => {
    const only = bundleProject({ id: 'p-x', name: 'X' }, cols([{ id: 'a', title: 'Brzy', details: '', dueDate: '2026-12-03' }]), NOW);
    const s = buildBriefing({ ...base, targets: [only], intent: 'attention', question: 'Které projekty vyžadují pozornost?' })!;
    expect(s.indicators.find((i) => i.key === 'blocked')?.value).toBe(0);
    expect(s.groups.find((g) => g.key === 'attention')).toBeUndefined();     // empty groups are dropped
    expect(s.lead).toContain('nevyžaduje pozornost');
    expect(s.recommendations.some((r) => /blokovan|Odblokujte/i.test(r.text))).toBe(false);
  });
  it('week uses end of week; project scope names the project and not "all projects"', () => {
    const s = buildBriefing({ ...base, intent: 'week', targets: [corvane], allProjects: false, question: 'Co musíme dokončit tento týden?' })!;
    expect(s.scope).toMatchObject({ kind: 'project', projectName: 'Corvane', windowEnd: '2026-12-06' });
    expect(s.lead.startsWith('V projektu Corvane')).toBe(true);
    expect(s.groups.flatMap((g) => g.rows).every((r) => r.projectName === undefined)).toBe(true);
  });
  it('project-first for questions about projects, task-first otherwise', () => {
    expect(briefFocus('attention', 'x', true)).toBe('projects');
    expect(briefFocus('summary', 'x', true)).toBe('projects');
    expect(briefFocus('deadlines', 'Které projekty mají termíny po splatnosti?', true)).toBe('projects');
    expect(briefFocus('deadlines', 'Hoří nám někde nějaké termíny?', true)).toBe('tasks');
    expect(briefFocus('week', 'Co musíme dokončit tento týden?', true)).toBe('tasks');
    expect(briefFocus('focus', 'Na co se soustředit v projektech?', true)).toBe('tasks');
    const s = buildBriefing({ ...base, intent: 'deadlines', question: 'Které projekty mají termíny po splatnosti?' })!;
    expect(s.focus).toBe('projects');
    const p = s.groups[0].rows[0];
    expect(p).toMatchObject({ type: 'project', id: 'p-cor', counts: { overdue: 1, dueSoon: 2, blocked: 1 } });
    expect(p.children?.map((c) => c.id)).toEqual(['k1', 'k2', 'k6']);        // overdue, blocked, then the rest
  });
  it('status of all projects: attention first, empty project is "bez dostatku dat", no fabricated health for it', () => {
    const s = buildBriefing({ ...base, intent: 'status', question: 'Připrav mi souhrn aktivních projektů.' })!;
    const empty = s.groups.find((g) => g.key === 'empty')!;
    expect(empty.rows[0]).toMatchObject({ id: 'p-nex' });
    expect(empty.rows[0].health).toBeUndefined();
    expect(s.indicators.map((i) => i.key)).toContain('attention');
  });
  it('focus lists only the caller own tasks, ranked, and recommends from them', () => {
    const s = buildBriefing({ ...base, intent: 'focus', question: 'Na co bych se měl dnes soustředit?' })!;
    expect(s.groups.flatMap((g) => g.rows.map((r) => r.id))).toEqual(['k2']);  // u-me owns only the blocked Certifikát
    expect(s.groups[0].title).toContain('Blokované');
    expect(s.indicators.find((i) => i.key === 'mine')?.value).toBe(1);
  });
  it('focus: an overdue task that is also blocked is listed under "Po termínu" (group count == indicator) and carries the flag', () => {
    const b = bundleProject({ id: 'p-y', name: 'Y' }, cols([{ id: 'z1', title: 'Zablokované a pozdě', details: '', dueDate: '2026-11-20', tag: 'Blokováno', assignees: [member('m2', 'Petr', 'u-me')] }]), NOW);
    const s = buildBriefing({ ...base, intent: 'focus', targets: [b], question: 'Na co se soustředit?' })!;
    expect(s.groups.map((g) => [g.key, g.total])).toEqual([['focus-0', 1]]);
    expect(s.indicators.find((i) => i.key === 'overdue')?.value).toBe(1);
    expect(s.groups[0].rows[0].blocked).toBe(true);
  });
  it('the AI notice survives the contract (the structured view replaces the text list, so it must carry the notice)', () => {
    const s = { ...good0(), aiNote: 'AI interpretace teď není k dispozici, odpověď je spočítaná jen z dat.' };
    expect(parseStructured(JSON.parse(JSON.stringify(s)))?.aiNote).toBe(s.aiNote);
  });
  it('project-first views keep every group populated (children have their own allowance)', () => {
    const projects = Array.from({ length: 14 }, (_, i) => bundleProject({ id: `pp${i}`, name: `Projekt ${i}` }, cols([
      { id: `a${i}`, title: `A${i}`, details: '', dueDate: '2026-11-20' }, { id: `b${i}`, title: `B${i}`, details: '', dueDate: '2026-11-21' }, { id: `c${i}`, title: `C${i}`, details: '', dueDate: '2026-11-22' }]), NOW));
    const ok = bundleProject({ id: 'ok', name: 'V pořádku' }, cols([{ id: 'o1', title: 'Pozdější', details: '', dueDate: '2027-03-01', assignees: [member('m1', 'Eva', 'u')] }]), NOW);
    const s = buildBriefing({ ...base, intent: 'status', targets: [...projects, ok], question: 'souhrn' })!;
    for (const g of s.groups) expect(g.rows.length, g.key).toBe(Math.min(g.total, 25));
  });
  it('recommendations are ordered by importance, cite the fact they rest on, and never invent a blocker reason', () => {
    const s = buildBriefing({ ...base, intent: 'deadlines' })!;
    expect(s.recommendations.map((r) => r.text.split(' ')[0])).toEqual(['Nejdřív', 'Odblokujte', 'Naplánujte', 'Přiřaďte']);   // k6 "Dnes" has no assignee
    expect(s.recommendations[0].reason).toContain('Migrace databáze');
    expect(s.recommendations[0].reason).toContain('před 7 dny');
    expect(s.recommendations[1].reason).toContain('důvod blokace aplikace nezná');
    expect(s.recommendations.every((r) => r.ref && r.ref.projectId === 'p-cor')).toBe(true);
  });
  it('nothing to act on -> no recommendations, empty groups dropped (empty result)', () => {
    const s = buildBriefing({ ...base, intent: 'deadlines', targets: [nexus] })!;
    expect(s.groups).toEqual([]);
    expect(s.recommendations).toEqual([]);
    expect(s.lead).toContain('není žádný otevřený úkol po termínu');
  });
  it('large result counts are capped but the real totals stay visible', () => {
    const many = bundleProject({ id: 'p-big', name: 'Big' }, cols(Array.from({ length: 120 }, (_, i) => ({ id: `t${i}`, title: `Úkol ${i}`, details: '', dueDate: '2026-11-20' }))), NOW);
    const s = buildBriefing({ ...base, intent: 'deadlines', targets: [many], allProjects: false })!;
    const g = s.groups[0];
    expect(g.total).toBe(120);
    expect(g.rows.length).toBeLessThanOrEqual(25);
    expect(s.notes.join(' ')).toContain('zkrácené');
    expect(s.indicators[0].value).toBe(120);                                  // the indicator is the true count, not the cap
  });
  it('unsupported intents have no structured output (ordinary questions keep the text answer)', () => {
    for (const intent of ['workload', 'last_meeting', 'changes', 'other'] as const) expect(buildBriefing({ ...base, intent })).toBeNull();
    expect(buildBriefing({ ...base, intent: 'deadlines', targets: [] })).toBeNull();
  });
});

const good0 = () => buildBriefing({ ...base, intent: 'deadlines' })!;
describe('structured contract: strict, bounded, backward compatible', () => {
  const good = (): StructuredAnswer => buildBriefing({ ...base, intent: 'deadlines' })!;
  it('a built answer survives a JSON round trip unchanged', () => {
    const s = good();
    expect(parseStructured(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  it('rejects other versions, garbage and missing parts (the UI then shows the plain text answer)', () => {
    expect(parseStructured(null)).toBeNull();
    expect(parseStructured('x')).toBeNull();
    expect(parseStructured({ ...good(), v: 2 })).toBeNull();
    expect(parseStructured({ ...good(), lead: '' })).toBeNull();
    expect(parseStructured({ ...good(), today: '2026-13-40' })).toBeNull();
    expect(parseStructured({ ...good(), generatedAt: 'x' })).toBeNull();
  });
  it('drops invalid rows instead of rendering them; bad dates, unknown enums and oversized lists are cleaned', () => {
    const s = JSON.parse(JSON.stringify(good()));
    s.groups[0].rows.push({ type: 'task', id: '', projectId: 'p', title: 'x' }, { type: 'evil', id: 'a', projectId: 'p', title: 'x' }, { type: 'task', id: 'ok', projectId: 'p', title: 'Dobrý', due: '2026-02-31', priority: 'Urgent' });
    const p = parseStructured(s)!;
    const rows = p.groups[0].rows;
    expect(rows.map((r) => r.id)).toEqual(['k1', 'ok']);
    expect(rows[1].due).toBeUndefined();
    expect(rows[1].priority).toBeUndefined();
  });
  it('the stored conversation splits into plain sources and the structured block; old rows (no block) still work', () => {
    const s = good();
    const stored = [{ n: 1, type: 'task', id: 'k1', projectId: 'p-cor', label: 'Migrace databáze' }, { type: 'structured', v: STRUCTURED_VERSION, data: s }];
    const r = splitSources(stored);
    expect(r.sources).toHaveLength(1);
    expect(r.structured).toEqual(s);
    expect(splitSources([{ n: 1, type: 'task', id: 'k1', projectId: 'p', label: 'x' }]).structured).toBeNull();
    expect(splitSources(null)).toEqual({ sources: [], structured: null, extras: null });
    expect(splitSources([{ type: 'structured', data: { v: 9 } }])).toEqual({ sources: [], structured: null, extras: null });
  });
  it('storage fitting keeps the real totals and stays under the column limit', () => {
    const s = good();
    const big: StructuredAnswer = { ...s, groups: [{ key: 'x', title: 'X', total: 500, rows: Array.from({ length: 500 }, (_, i) => ({ type: 'task' as const, id: `t${i}`, projectId: 'p', title: 'T'.repeat(200) })) }] };
    const fit = fitForStorage(big);
    expect(JSON.stringify(fit).length).toBeLessThanOrEqual(40_000);
    expect(fit.groups[0].total).toBe(500);
  });
});

describe('dates: Europe/Prague calendar days', () => {
  it('relative wording in Czech', () => {
    expect(relativeDue('2026-12-02', TODAY)).toBe('dnes');
    expect(relativeDue('2026-12-03', TODAY)).toBe('zítra');
    expect(relativeDue('2026-12-01', TODAY)).toBe('včera');
    expect(relativeDue('2026-12-04', TODAY)).toBe('za 2 dny');
    expect(relativeDue('2026-12-07', TODAY)).toBe('za 5 dnů');
    expect(relativeDue('2026-11-27', TODAY)).toBe('před 5 dny');
  });
  it('day differences ignore DST (spring forward 2026-03-29, fall back 2026-10-25)', () => {
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2);
    expect(relativeDue('2026-10-26', '2026-10-24')).toBe('za 2 dny');
  });
  it('"today" is the Prague day, not the UTC day', () => {
    expect(pragueDay(new Date('2026-12-02T23:30:00Z'))).toBe('2026-12-03');   // 00:30 CET next day
    expect(pragueDay(new Date('2026-07-02T22:30:00Z'))).toBe('2026-07-03');   // 00:30 CEST
    expect(pragueDay(new Date('2026-12-02T22:30:00Z'))).toBe('2026-12-02');   // 23:30 CET
  });
  it('analysis time is shown in Prague time', () => {
    expect(formatAnalysisTime('2026-12-02T13:05:00Z')).toMatch(/2\. ?12\. ?2026,? 14:05/);
    expect(formatAnalysisTime('nonsense')).toBe('');
  });
});

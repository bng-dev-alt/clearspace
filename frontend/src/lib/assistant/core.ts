import type { Column } from '../../types/kanban';
import { computeProjectFacts, type ProjectFacts } from '../intelligence/facts';
import { columnRole, dueDateKey, isDoneColumn } from '../projectIntelligence';
import { plural, verb } from '../plural';
import type { StructuredAnswer } from './structured';

/**
 * V1.2 FP-11 global assistant -- the DETERMINISTIC layer (pure, no I/O, no model).
 * Every number and name in these answers is computed from data the caller is authorised to read (loaded under RLS by the route);
 * the model, when used, only rephrases and recommends on top of the same facts. Supported question categories are explicit; anything
 * else is answered honestly as a limitation (or, with AI available, interpreted from the same bounded facts).
 */

import { classifyIntent, fold, type Intent } from './intents';
import type { Extras } from './extras';
export { classifyIntent, fold, type Intent };

// words that appear in questions and project names alike and must not identify a project on their own
const STOP = new Set(['projekt', 'projektu', 'projekty', 'projektech', 'projektem', 'vyvoj', 'tym', 'tymu', 'novy', 'nova', 'nove', 'plan',
  'web', 'app', 'aplikace', 'board', 'kalendar', 'stav', 'souhrn', 'test', 'demo', 'the', 'and']);
const words = (s: string) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

export interface NamedProject { id: string; name: string }

/**
 * Projects mentioned by name in a question. A full-name match wins; otherwise a distinctive word of the name (>= 4 letters, not a common
 * word) must appear as a word of the question, ignoring diacritics and Czech endings (Nexus ~ Nexusu). Several matches = ambiguous.
 */
export function mentionedProjects(message: string, projects: NamedProject[]): NamedProject[] {
  const q = ` ${words(message).join(' ')} `;
  const full = projects.filter((p) => { const n = words(p.name).join(' '); return n.length >= 3 && q.includes(` ${n} `); });
  if (full.length) {
    // "Nexus" and "Nexus 2" both match "nexus 2": keep the longest names only
    const max = Math.max(...full.map((p) => words(p.name).join(' ').length));
    return full.filter((p) => words(p.name).join(' ').length === max);
  }
  const qWords = words(message);
  const stem = (w: string) => (w.length > 5 ? w.slice(0, -2) : w.length > 4 ? w.slice(0, -1) : w);
  return projects.filter((p) => words(p.name).some((w) => w.length >= 4 && !STOP.has(w)
    && qWords.some((x) => x === w || (x.length >= 4 && x.startsWith(stem(w)) && x.length - w.length <= 3))));
}

// ------------------------------------------------------------------ facts per project

export interface TaskLite { id: string; title: string; due: string | null; priority?: 'High' | 'Medium' | 'Low'; assignees: { id: string; name: string; profileId: string | null }[]; done: boolean; blocked: boolean; /** column role (todo / doing / review / done) */ stage?: string | null }
export interface ProjectBundle {
  id: string;
  name: string;
  facts: ProjectFacts;
  tasks: Map<string, TaskLite>;
}

export function bundleProject(p: NamedProject, columns: Column[], now: Date): ProjectBundle {
  const tasks = new Map<string, TaskLite>();
  for (const col of columns) {
    const done = isDoneColumn(col);
    const stage = columnRole(col);
    for (const c of col.cards) {
      if (c.archived) continue;
      tasks.set(c.id, {
        id: c.id, title: c.title, due: dueDateKey(c.dueDate), priority: c.priority, done, stage, blocked: c.tag === 'Blokováno',
        assignees: (c.assignees ?? []).map((a) => ({ id: a.id, name: a.fullName, profileId: a.profileId ?? null })),
      });
    }
  }
  return { id: p.id, name: p.name, facts: computeProjectFacts(columns, [], now), tasks };
}

// ------------------------------------------------------------------ answers

/** RUN 02: + item (meeting finding, opens its meeting = parentId) and doc (linked document metadata, opens its task = parentId or project) */
export type SourceType = 'project' | 'task' | 'meeting' | 'item' | 'doc';
export interface AssistantSource { n: number; type: SourceType; id: string; projectId: string; label: string; parentId?: string }

export interface ActivityLite { id: string; projectId: string; cardId: string | null; actorName: string; actionType: string; createdAt: string; details?: Record<string, unknown> }
export interface MeetingLite { id: string; projectId: string; title: string; occurredAt: string; summary: string | null }

export interface AnswerInput {
  intent: Intent;
  targets: ProjectBundle[];
  /** true = the question is about ALL accessible projects (not one chosen or named) */
  allProjects: boolean;
  userId: string;
  today: string;
  activities?: ActivityLite[];
  meeting?: MeetingLite | null;
  /** start of the "since yesterday" window (ISO), for the label */
  since?: string;
}

export interface Answer { kind: 'deterministic' | 'ai' | 'limitation' | 'clarify'; content: string; sources: AssistantSource[]; projectIds: string[]; /** structured working output (briefing.ts); never model-written */ structured?: StructuredAnswer; /** RUN 02 sections / draft / actions / evidence (extras.ts) */ extras?: Extras }

export class Sources {
  list: AssistantSource[] = [];
  ref(type: SourceType, id: string, projectId: string, label: string, parentId?: string): string {
    let s = this.list.find((x) => x.type === type && x.id === id);
    if (!s) { s = { n: this.list.length + 1, type, id, projectId, label: label.slice(0, 120), ...(parentId ? { parentId } : {}) }; this.list.push(s); }
    return `[${s.n}]`;
  }
  /** number of an already added source (for evidence quotes) */
  num(type: SourceType, id: string): number { return this.list.find((x) => x.type === type && x.id === id)?.n ?? 0; }
}

export const HELP_TEXT = 'Na tuto otázku neumím spolehlivě odpovědět z dat aplikace. Umím: priority dne a úkoly po termínu, termíny a týden, '
  + 'stav, rizika a blokátory projektů, kdo co má na starosti, změny (od včerejška nebo od poslední porady), nadcházející porady a přípravu na ně, '
  + 'závazky a rozhodnutí z porad, vyhledávání v úkolech, komentářích a závěrech porad, připojené dokumenty (jen názvy) '
  + 'a koncepty zpráv nebo follow-upů (nic neodesílám). Obsah dokumentů, e-maily ani celé přepisy porad neprocházím.';

export const fmtDay = (key: string) => { const [y, m, d] = key.split('-').map(Number); return `${d}. ${m}. ${y}`; };
export const fmtTime = (iso: string) => new Date(iso).toLocaleString('cs-CZ', { timeZone: 'Europe/Prague', day: 'numeric', month: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export const names = (t: TaskLite) => (t.assignees.length ? ` · řeší ${t.assignees.map((a) => a.name).join(', ')}` : ' · bez řešitele');
export function endOfWeek(today: string): string {
  const [y, m, d] = today.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + ((7 - dt.getUTCDay()) % 7)); // Sunday
  return dt.toISOString().slice(0, 10);
}

const ACTION_LABEL: Record<string, string> = {
  card_created: 'nový úkol', card_moved: 'přesun', card_archived: 'archivace', card_restored: 'obnovení', card_renamed: 'přejmenování',
  card_assigned: 'přiřazení', card_unassigned: 'odebrání řešitele', card_due_changed: 'změna termínu', card_priority_changed: 'změna priority',
  card_tag_changed: 'změna štítku', card_details_changed: 'úprava popisu', comment_added: 'komentář', project_renamed: 'přejmenování projektu',
  member_added: 'nový člen', member_removed: 'odebraný člen', project_role_changed: 'změna role', column_created: 'nový sloupec',
};

export function openTasks(b: ProjectBundle) { return [...b.tasks.values()].filter((t) => !t.done); }

export function deterministicAnswer(a: AnswerInput): Answer {
  const S = new Sources();
  const pRef = (b: ProjectBundle) => S.ref('project', b.id, b.id, b.name);
  const tRef = (b: ProjectBundle, t: TaskLite) => S.ref('task', t.id, b.id, t.title);
  const lines: string[] = [];
  const scope = a.allProjects ? `ve ${a.targets.length} ${plural(a.targets.length, 'dostupném projektu', 'dostupných projektech', 'dostupných projektech')}` : `v projektu ${a.targets[0]?.name ?? ''}`;
  const projectIds = a.targets.map((b) => b.id);

  if (a.targets.length === 0) {
    return { kind: 'limitation', content: 'Nemáte přístup k žádnému projektu, ze kterého by šlo odpovědět.', sources: [], projectIds: [] };
  }

  switch (a.intent) {
    case 'status':
    case 'summary': {
      if (a.allProjects) {
        const tot = a.targets.reduce((s, b) => ({ active: s.active + b.facts.counts.active, done: s.done + b.facts.counts.done, overdue: s.overdue + b.facts.counts.overdue, blocked: s.blocked + b.facts.counts.blocked }), { active: 0, done: 0, overdue: 0, blocked: 0 });
        lines.push(`Souhrn ${scope} (spočítáno z dat úkolů):`);
        lines.push(`Otevřené úkoly ${tot.active}, dokončené ${tot.done}, po termínu ${tot.overdue}, blokované ${tot.blocked}.`);
      }
      for (const b of a.targets.slice(0, 15)) {
        const f = b.facts;
        if (f.counts.total === 0) { lines.push(`${a.allProjects ? '- ' : ''}${b.name} ${pRef(b)}: zatím bez aktivních úkolů (bez dostatku dat pro hodnocení).`); continue; }
        const pct = Math.round((f.counts.done / f.counts.total) * 100);
        const next = openTasks(b).filter((t) => t.due && t.due >= a.today).sort((x, y) => (x.due! < y.due! ? -1 : 1))[0];   // RUN 02: an overdue task is not "the next deadline"
        lines.push(`${a.allProjects ? '- ' : ''}${b.name} ${pRef(b)}: ${f.health.label} (skóre zdraví ${f.health.score}/100${f.health.reason !== 'Žádné otevřené problémy' ? `; ${f.health.reason}` : ''}). `
          + `Úkoly: ${f.counts.done} z ${f.counts.total} dokončeno (${pct} % podle počtu úkolů, ne podle náročnosti), po termínu ${f.counts.overdue}, blokované ${f.counts.blocked}.`
          + (next ? ` Nejbližší termín úkolu: ${fmtDay(next.due!)} – ${next.title} ${tRef(b, next)}.` : ' Žádný otevřený úkol nemá termín v budoucnu.'));
      }
      if (a.targets.length > 15) lines.push(`… a dalších ${a.targets.length - 15} projektů (zúžte dotaz výběrem projektu).`);
      break;
    }
    case 'deadlines':
    case 'week': {
      const until = a.intent === 'week' ? endOfWeek(a.today) : null;
      const overdue: [ProjectBundle, TaskLite][] = [];
      const soon: [ProjectBundle, TaskLite][] = [];
      const limitSoon = until ?? addDaysKey(a.today, 7);
      for (const b of a.targets) for (const t of openTasks(b)) {
        if (!t.due) continue;
        if (t.due < a.today) overdue.push([b, t]);
        else if (t.due <= limitSoon) soon.push([b, t]);
      }
      const byDue = (x: [ProjectBundle, TaskLite], y: [ProjectBundle, TaskLite]) => (x[1].due! < y[1].due! ? -1 : x[1].due! > y[1].due! ? 1 : 0);
      overdue.sort(byDue); soon.sort(byDue);
      lines.push(overdue.length
        ? `Po termínu ${verb(overdue.length, 'je', 'jsou')} ${overdue.length} ${plural(overdue.length, 'otevřený úkol', 'otevřené úkoly', 'otevřených úkolů')} ${scope}:`
        : `${scope.charAt(0).toUpperCase()}${scope.slice(1)} není žádný otevřený úkol po termínu.`);
      for (const [b, t] of overdue.slice(0, 12)) lines.push(`- ${fmtDay(t.due!)} · ${t.title} ${tRef(b, t)} (${b.name})${names(t)}`);
      if (overdue.length > 12) lines.push(`- … a dalších ${overdue.length - 12}.`);
      lines.push(soon.length
        ? `${a.intent === 'week' ? `Do konce týdne (${fmtDay(limitSoon)})` : 'V příštích 7 dnech'} ${verb(soon.length, 'má', 'mají')} termín ${soon.length} ${plural(soon.length, 'úkol', 'úkoly', 'úkolů')}:`
        : `${a.intent === 'week' ? 'Do konce týdne' : 'V příštích 7 dnech'} nemá termín žádný další otevřený úkol.`);
      for (const [b, t] of soon.slice(0, 12)) lines.push(`- ${fmtDay(t.due!)} · ${t.title} ${tRef(b, t)} (${b.name})${names(t)}`);
      if (soon.length > 12) lines.push(`- … a dalších ${soon.length - 12}.`);
      const noDue = a.targets.reduce((s, b) => s + b.facts.counts.noDueDate, 0);
      if (noDue) lines.push(`${noDue} ${plural(noDue, 'otevřený úkol nemá', 'otevřené úkoly nemají', 'otevřených úkolů nemá')} termín, proto v přehledu chybí.`);
      break;
    }
    case 'attention': {
      const need = a.targets.filter((b) => b.facts.counts.total > 0 && b.facts.health.level !== 'healthy').sort((x, y) => x.facts.health.score - y.facts.health.score);
      lines.push(need.length
        ? `Podle skóre zdraví (blokátory, úkoly po termínu, fronta k revizi, nepřiřazené úkoly) ${verb(need.length, 'vyžaduje', 'vyžadují')} pozornost ${need.length} ${plural(need.length, 'projekt', 'projekty', 'projektů')}:`
        : `Podle skóre zdraví ${a.allProjects ? 'žádný projekt' : 'projekt'} teď nevyžaduje pozornost.`);
      for (const b of need) lines.push(`- ${b.name} ${pRef(b)}: ${b.facts.health.label}, skóre ${b.facts.health.score}/100 – ${b.facts.health.reason}.`);
      const empty = a.targets.filter((b) => b.facts.counts.total === 0);
      if (empty.length) lines.push(`Bez dostatku dat (žádné aktivní úkoly): ${empty.map((b) => `${b.name} ${pRef(b)}`).join(', ')}.`);
      break;
    }
    case 'workload': {
      const per = new Map<string, { name: string; open: number; overdue: number; projects: Set<string> }>();
      let unassigned = 0;
      for (const b of a.targets) for (const t of openTasks(b)) {
        if (!t.assignees.length) { unassigned += 1; continue; }
        for (const m of t.assignees) {
          // the same person is the same workspace member across projects of one workspace; keyed by member id
          const e = per.get(m.id) ?? { name: m.name, open: 0, overdue: 0, projects: new Set<string>() };
          e.open += 1; if (t.due && t.due < a.today) e.overdue += 1; e.projects.add(b.name);
          per.set(m.id, e);
        }
      }
      const rows = [...per.values()].sort((x, y) => y.open - x.open || x.name.localeCompare(y.name, 'cs'));
      if (!rows.length) lines.push(`${scope.charAt(0).toUpperCase()}${scope.slice(1)} nemá žádný otevřený úkol přiřazeného řešitele.`);
      else {
        lines.push(`Nejvíce otevřených úkolů ${scope} (počet úkolů, ne odhad pracnosti):`);
        for (const r of rows.slice(0, 10)) lines.push(`- ${r.name}: ${r.open} ${plural(r.open, 'otevřený úkol', 'otevřené úkoly', 'otevřených úkolů')}${r.overdue ? `, z toho ${r.overdue} po termínu` : ''} (${[...r.projects].join(', ')})`);
      }
      if (unassigned) lines.push(`Bez řešitele: ${unassigned} ${plural(unassigned, 'otevřený úkol', 'otevřené úkoly', 'otevřených úkolů')}.`);
      if (!a.allProjects) pRef(a.targets[0]);
      break;
    }
    case 'focus': {
      const mine: [ProjectBundle, TaskLite][] = [];
      for (const b of a.targets) for (const t of openTasks(b)) if (t.assignees.some((m) => m.profileId === a.userId)) mine.push([b, t]);
      const rank = ([, t]: [ProjectBundle, TaskLite]) => (t.blocked ? 3 : t.due && t.due < a.today ? 0 : t.due && t.due <= addDaysKey(a.today, 2) ? 1 : t.due ? 2 : 4);
      mine.sort((x, y) => rank(x) - rank(y) || (x[1].due ?? '9').localeCompare(y[1].due ?? '9'));
      lines.push('Doporučení podle pravidla: nejdřív vaše úkoly po termínu, pak s termínem do 2 dnů, pak ostatní s termínem; blokované úkoly zvlášť (nejdřív je odblokovat).');
      if (!mine.length) lines.push(`Nemáte přiřazený žádný otevřený úkol ${scope}. Podívejte se na úkoly po termínu nebo bez řešitele.`);
      for (const [b, t] of mine.slice(0, 8)) {
        const why = t.blocked ? 'blokováno' : t.due && t.due < a.today ? `po termínu od ${fmtDay(t.due)}` : t.due ? `termín ${fmtDay(t.due)}` : 'bez termínu';
        lines.push(`- ${t.title} ${tRef(b, t)} (${b.name}) – ${why}`);
      }
      if (mine.length > 8) lines.push(`- … a dalších ${mine.length - 8} vašich otevřených úkolů.`);
      break;
    }
    case 'last_meeting': {
      const m = a.meeting;
      if (!m) { lines.push(`${scope.charAt(0).toUpperCase()}${scope.slice(1)} jsem nenašel žádnou proběhlou poradu.`); break; }
      const b = a.targets.find((x) => x.id === m.projectId);
      const mRef = S.ref('meeting', m.id, m.projectId, m.title);
      lines.push(`Poslední porada${b && a.allProjects ? ` (projekt ${b.name})` : ''}: ${m.title} ${mRef}, ${fmtTime(m.occurredAt)}.`);
      lines.push(m.summary
        ? `Uložené shrnutí z analýzy porady (vytvořila ho dříve AI z přepisu, schválené závěry najdete v detailu porady): ${m.summary}`
        : 'Porada zatím nemá uloženou analýzu, takže o jejím obsahu nic neříkám. Otevřete detail porady.');
      return { kind: 'deterministic', content: lines.join('\n'), sources: S.list, projectIds: [m.projectId] };
    }
    case 'changes': {
      const acts = (a.activities ?? []).filter((x) => projectIds.includes(x.projectId));
      const since = a.since ? fmtTime(a.since) : 'včerejška';
      if (!acts.length) { lines.push(`Od ${since} se ${scope} podle záznamu aktivity nic nezměnilo.`); break; }
      const counts = new Map<string, number>();
      for (const x of acts) counts.set(x.actionType, (counts.get(x.actionType) ?? 0) + 1);
      lines.push(`Od ${since} je ${scope} ${acts.length} ${plural(acts.length, 'záznam', 'záznamy', 'záznamů')} aktivity: `
        + [...counts.entries()].sort((x, y) => y[1] - x[1]).map(([k, n]) => `${ACTION_LABEL[k] ?? k} ${n}`).join(', ') + '.');
      for (const x of acts.slice(0, 10)) {
        const b = a.targets.find((p) => p.id === x.projectId)!;
        const t = x.cardId ? b.tasks.get(x.cardId) : undefined;
        lines.push(`- ${fmtTime(x.createdAt)} · ${ACTION_LABEL[x.actionType] ?? x.actionType}${t ? ` · ${t.title} ${tRef(b, t)}` : ''}${x.actorName ? ` · ${x.actorName}` : ''}${a.allProjects ? ` (${b.name})` : ''}`);
      }
      if (acts.length > 10) lines.push(`- … a dalších ${acts.length - 10}.`);
      break;
    }
    case 'other':
    default:
      return {
        kind: 'limitation',
        content: HELP_TEXT,
        sources: [], projectIds: [],
      };
  }
  return { kind: 'deterministic', content: lines.join('\n'), sources: S.list, projectIds };
}

export function addDaysKey(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function clarifyAnswer(candidates: NamedProject[]): Answer {
  return {
    kind: 'clarify',
    content: `Názvu odpovídá víc projektů: ${candidates.map((p) => `„${p.name}“`).join(', ')}. Který myslíte? Vyberte ho v nabídce „Projekt“ nad polem pro dotaz, nebo napište celý název.`,
    sources: candidates.map((p, i) => ({ n: i + 1, type: 'project' as const, id: p.id, projectId: p.id, label: p.name })),
    projectIds: [],
  };
}

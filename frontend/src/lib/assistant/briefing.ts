import { plural, verb } from '../plural';
import { addDaysKey, endOfWeek, fold, openTasks, type Intent, type ProjectBundle, type TaskLite } from './core';
import {
  daysBetween, formatDay, MAX_CHILD_ROWS, MAX_ROWS_TOTAL, relativeDue, STRUCTURED_VERSION,
  type BriefGroup, type BriefIndicator, type BriefRecommendation, type BriefRow, type StructuredAnswer,
} from './structured';

/**
 * Assistant UX/UI polish -- builds the STRUCTURED working output (Priority Briefing) from the same authorised bundles the deterministic
 * answer uses. Pure, no I/O, no model. Every indicator, row, date and flag below is counted/read from task data; "blocked" means the task
 * carries the existing "Blokováno" tag, nothing is inferred. Recommendations are RULES over those facts (each states the fact it rests on)
 * and are labelled as recommendations in the UI -- they are not model output and not presented as facts.
 */
export const BRIEF_INTENTS = new Set<Intent>(['status', 'summary', 'deadlines', 'week', 'attention', 'focus']);
const PER_GROUP = 25;
const KIDS = 6;
const SOON_DAYS = 7;

export interface BriefInput {
  intent: Intent;
  question: string;
  targets: ProjectBundle[];
  allProjects: boolean;
  userId: string;
  today: string;
  now: Date;
}

type T = { b: ProjectBundle; t: TaskLite };
const byDue = (x: T, y: T) => (x.t.due ?? '9') < (y.t.due ?? '9') ? -1 : (x.t.due ?? '9') > (y.t.due ?? '9') ? 1 : x.t.title.localeCompare(y.t.title, 'cs');
const n = (k: number, one: string, few: string, many: string) => `${k} ${plural(k, one, few, many)}`;
const TASKS = (k: number) => n(k, 'otevřený úkol', 'otevřené úkoly', 'otevřených úkolů');

/** Project-first when the question is about projects; task-first when it is about tasks / deadlines / what to do. */
export function briefFocus(intent: Intent, question: string, allProjects: boolean): 'tasks' | 'projects' {
  if (intent === 'attention' || intent === 'status' || intent === 'summary') return 'projects';
  if (intent === 'focus') return 'tasks';
  return allProjects && /projekt/.test(fold(question)) ? 'projects' : 'tasks';
}

export function buildBriefing(a: BriefInput): StructuredAnswer | null {
  if (!BRIEF_INTENTS.has(a.intent) || a.targets.length === 0) return null;
  const { today } = a;
  const week = a.intent === 'week';
  const limit = week ? endOfWeek(today) : addDaysKey(today, SOON_DAYS);
  const focus = briefFocus(a.intent, a.question, a.allProjects);
  const showProject = a.allProjects || a.targets.length > 1;

  const all: T[] = a.targets.flatMap((b) => openTasks(b).map((t) => ({ b, t })));
  const isOverdue = ({ t }: T) => !!t.due && t.due < today;
  const isSoon = ({ t }: T) => !!t.due && t.due >= today && t.due <= limit;
  const overdue = all.filter(isOverdue).sort(byDue);
  const soon = all.filter(isSoon).sort(byDue);
  const blocked = all.filter(({ t }) => t.blocked).sort(byDue);
  const noDue = all.filter(({ t }) => !t.due).length;
  const needing = a.targets.filter((b) => b.facts.counts.total > 0 && b.facts.health.level !== 'healthy');

  let budget = MAX_ROWS_TOTAL;
  let kidBudget = MAX_CHILD_ROWS;
  const take = <X,>(rows: X[], cap = PER_GROUP): X[] => { const k = Math.max(0, Math.min(cap, budget, rows.length)); budget -= k; return rows.slice(0, k); };

  const taskRow = ({ b, t }: T): BriefRow => {
    const r: BriefRow = { type: 'task', id: t.id, projectId: b.id, title: t.title, due: t.due };
    if (showProject) r.projectName = b.name;
    if (t.priority) r.priority = t.priority;
    if (t.blocked) r.blocked = true;
    if (t.assignees.length) r.assignees = t.assignees.map((x) => x.name).slice(0, 3);
    return r;
  };

  const projectRow = (b: ProjectBundle, withKids: boolean): BriefRow => {
    const ts = openTasks(b);
    const od = ts.filter((t) => t.due && t.due < today);
    const sn = ts.filter((t) => t.due && t.due >= today && t.due <= limit);
    const bl = ts.filter((t) => t.blocked);
    const next = ts.filter((t) => t.due && t.due >= today).sort((x, y) => (x.due! < y.due! ? -1 : 1))[0];
    const f = b.facts;
    const r: BriefRow = { type: 'project', id: b.id, projectId: b.id, title: b.name,
      counts: { open: ts.length, overdue: od.length, dueSoon: sn.length, blocked: bl.length }, nextDue: next ? { title: next.title, due: next.due! } : null };
    if (f.counts.total > 0) r.health = { level: f.health.level, label: f.health.label, score: f.health.score, ...(f.health.reason !== 'Žádné otevřené problémy' ? { reason: f.health.reason } : {}) };
    if (withKids) {
      const kids = [...od, ...bl.filter((t) => !od.includes(t)), ...sn.filter((t) => !bl.includes(t))].slice(0, KIDS);
      const k = Math.max(0, Math.min(KIDS, kidBudget, kids.length));
      kidBudget -= k;
      const rows = kids.slice(0, k).map((t) => taskRow({ b, t }));
      for (const k of rows) delete k.projectName; // the parent row already names the project
      if (rows.length) r.children = rows;
    }
    return r;
  };

  const groups: BriefGroup[] = [];
  if (focus === 'tasks' && a.intent !== 'focus') {
    groups.push({ key: 'overdue', title: 'Po termínu', hint: 'Otevřené úkoly s termínem před dneškem.', total: overdue.length, rows: take(overdue).map(taskRow) });
    groups.push({ key: 'soon', title: week ? 'Do konce týdne' : 'Blíží se termín', hint: `Termín od dneška do ${formatDay(limit, true)}. Blížící se termín sám o sobě není riziko.`, total: soon.length, rows: take(soon).map(taskRow) });
    if (blocked.length) groups.push({ key: 'blocked', title: 'Blokované úkoly', hint: 'Úkoly se štítkem „Blokováno“ nastaveným v aplikaci.', total: blocked.length, collapsed: true, rows: take(blocked).map(taskRow) });
  } else if (a.intent === 'focus') {
    const mine = all.filter(({ t }) => t.assignees.some((m) => m.profileId === a.userId));
    // overdue first even when blocked (the row carries the Blokováno flag), so the group count equals the "po termínu" indicator
    const rank = ({ t }: T) => (t.due && t.due < today ? 0 : t.blocked ? 3 : t.due && t.due <= addDaysKey(today, 2) ? 1 : t.due ? 2 : 4);
    const titles = ['Po termínu', 'Termín do 2 dnů', 'Později s termínem', 'Blokované (nejdřív odblokovat)', 'Bez termínu'];
    for (let r = 0; r < 5; r += 1) {
      const rows = mine.filter((x) => rank(x) === r).sort(byDue);
      if (rows.length) groups.push({ key: `focus-${r}`, title: titles[r], total: rows.length, collapsed: r >= 3, rows: take(rows).map(taskRow) });
    }
  } else {
    const withDeadlines = a.intent === 'deadlines' || week;
    if (withDeadlines) {
      const hit = a.targets.map((b) => ({ b, od: overdue.filter((x) => x.b === b).length, sn: soon.filter((x) => x.b === b).length }))
        .filter((x) => x.od + x.sn > 0).sort((x, y) => y.od - x.od || y.sn - x.sn || x.b.name.localeCompare(y.b.name, 'cs'));
      groups.push({ key: 'projects-deadlines', title: 'Projekty s termíny', hint: 'Projekty, které mají úkoly po termínu nebo s blížícím se termínem.', total: hit.length, rows: take(hit, PER_GROUP).map((x) => projectRow(x.b, true)) });
    } else {
      const sorted = [...needing].sort((x, y) => x.facts.health.score - y.facts.health.score || x.name.localeCompare(y.name, 'cs'));
      const healthy = a.targets.filter((b) => b.facts.counts.total > 0 && b.facts.health.level === 'healthy').sort((x, y) => x.name.localeCompare(y.name, 'cs'));
      const empty = a.targets.filter((b) => b.facts.counts.total === 0);
      groups.push({ key: 'attention', title: 'Vyžadují pozornost', hint: 'Skóre zdraví podle existujícího výpočtu aplikace (blokátory, úkoly po termínu, revize, nepřiřazené úkoly).', total: sorted.length, rows: take(sorted, PER_GROUP).map((b) => projectRow(b, true)) });
      groups.push({ key: 'healthy', title: 'V pořádku', total: healthy.length, collapsed: sorted.length > 0, rows: take(healthy, PER_GROUP).map((b) => projectRow(b, false)) });
      if (empty.length) groups.push({ key: 'empty', title: 'Bez dostatku dat', hint: 'Žádné aktivní úkoly, zdraví nelze posoudit.', total: empty.length, collapsed: true, rows: take(empty, PER_GROUP).map((b) => projectRow(b, false)) });
    }
  }
  const shown = groups.filter((g) => g.total > 0);

  // ---- indicators: counted from task data only
  const ind: BriefIndicator[] = [
    { key: 'overdue', label: 'Po termínu', value: overdue.length, tone: overdue.length ? 'danger' : 'neutral', hint: 'Otevřené úkoly s termínem před dneškem (Europe/Prague).' },
    { key: 'soon', label: week ? 'Do konce týdne' : 'Blíží se termín', value: soon.length, tone: 'neutral', hint: `Otevřené úkoly s termínem od dneška do ${formatDay(limit, true)}. Samotný blížící se termín není riziko.` },
    { key: 'blocked', label: 'Blokované', value: blocked.length, tone: blocked.length ? 'warning' : 'neutral', hint: 'Otevřené úkoly se štítkem „Blokováno“ nastaveným v aplikaci.' },
  ];
  if (focus === 'projects' && a.targets.length > 1) {
    ind.push({ key: 'attention', label: 'Projekty s upozorněním', value: needing.length, tone: needing.length ? 'warning' : 'neutral', hint: 'Projekty, jejichž skóre zdraví (výpočet aplikace) není „v pořádku“.' });
  }
  let indicators = ind;
  if (a.intent === 'focus') {
    const mine = all.filter(({ t }) => t.assignees.some((m) => m.profileId === a.userId));
    indicators = [
      { key: 'mine', label: 'Vaše otevřené úkoly', value: mine.length, tone: 'neutral', hint: 'Otevřené úkoly, kde jste uveden jako řešitel.' },
      { key: 'overdue', label: 'Z toho po termínu', value: mine.filter(isOverdue).length, tone: mine.filter(isOverdue).length ? 'danger' : 'neutral', hint: 'Vaše otevřené úkoly s termínem před dneškem.' },
      { key: 'blocked', label: 'Z toho blokované', value: mine.filter(({ t }) => t.blocked).length, tone: mine.some(({ t }) => t.blocked) ? 'warning' : 'neutral', hint: 'Vaše úkoly se štítkem „Blokováno“.' },
    ];
  }

  // ---- recommendations: rules over verified facts (shown only when there is something to act on)
  const recs: BriefRecommendation[] = [];
  const pool = a.intent === 'focus' ? all.filter(({ t }) => t.assignees.some((m) => m.profileId === a.userId)) : all;
  const od = pool.filter(isOverdue).sort(byDue), sn = pool.filter(isSoon).sort(byDue), bl = pool.filter(({ t }) => t.blocked).sort(byDue);
  const ref = ({ b, t }: T) => ({ type: 'task' as const, id: t.id, projectId: b.id, label: t.title });
  if ((a.intent === 'attention' || a.intent === 'status' || a.intent === 'summary') && needing.length > 1) {
    const w = [...needing].sort((x, y) => x.facts.health.score - y.facts.health.score)[0];
    recs.push({ text: `Začněte projektem ${w.name}`, reason: `Nejnižší skóre zdraví (${w.facts.health.score}/100): ${w.facts.health.reason}.`, ref: { type: 'project', id: w.id, projectId: w.id, label: w.name } });
  }
  if (od.length) recs.push({ text: `Nejdřív vyřešte ${n(od.length, 'úkol', 'úkoly', 'úkolů')} po termínu`,
    reason: `Nejstarší je „${od[0].t.title}“ s termínem ${formatDay(od[0].t.due!, true)} (${relativeDue(od[0].t.due!, today)}).`, ref: ref(od[0]) });
  if (bl.length) recs.push({ text: bl.length === 1 ? `Odblokujte úkol „${bl[0].t.title}“` : `Projděte ${n(bl.length, 'blokovaný úkol', 'blokované úkoly', 'blokovaných úkolů')}`,
    reason: 'Úkoly mají v aplikaci štítek Blokováno; důvod blokace aplikace nezná.', ref: ref(bl[0]) });
  if (sn.length) recs.push({ text: `Naplánujte ${n(sn.length, 'úkol', 'úkoly', 'úkolů')} s blížícím se termínem`,
    reason: `Nejbližší je „${sn[0].t.title}“ – ${formatDay(sn[0].t.due!)} (${relativeDue(sn[0].t.due!, today)}).`, ref: ref(sn[0]) });
  const unassigned = [...od, ...sn].filter(({ t }) => t.assignees.length === 0);
  if (unassigned.length && a.intent !== 'focus') recs.push({ text: 'Přiřaďte řešitele', reason: `${n(unassigned.length, 'úkol s termínem nemá', 'úkoly s termínem nemají', 'úkolů s termínem nemá')} žádného řešitele.`, ref: ref(unassigned[0]) });

  // ---- lead: the short natural answer (counts repeat the indicators above)
  const where = a.allProjects ? `ve ${n(a.targets.length, 'dostupném projektu', 'dostupných projektech', 'dostupných projektech')}` : `v projektu ${a.targets[0].name}`;
  let lead: string;
  if (a.intent === 'attention') {
    lead = needing.length ? `Podle skóre zdraví ${verb(needing.length, 'vyžaduje', 'vyžadují')} pozornost ${n(needing.length, 'projekt', 'projekty', 'projektů')} z ${a.targets.length}.`
      : `Podle skóre zdraví teď ${a.allProjects ? 'žádný projekt' : 'projekt'} nevyžaduje pozornost.`;
  } else if (a.intent === 'status' || a.intent === 'summary') {
    lead = `${a.allProjects ? 'Souhrn' : 'Stav'} ${where}: ${TASKS(all.length)}, ${overdue.length} po termínu, ${n(blocked.length, 'blokovaný', 'blokované', 'blokovaných')}.`;
  } else if (a.intent === 'focus') {
    const mine = pool.length;
    lead = mine ? `Máte ${TASKS(mine)} ${where}; začněte ${od.length ? `těmi po termínu (${od.length})` : 'tím s nejbližším termínem'}.`
      : `Nemáte přiřazený žádný otevřený úkol ${where}.`;
  } else {
    lead = `${where.charAt(0).toUpperCase()}${where.slice(1)} ${overdue.length ? `${verb(overdue.length, 'je', 'jsou')} ${n(overdue.length, 'otevřený úkol', 'otevřené úkoly', 'otevřených úkolů')} po termínu` : 'není žádný otevřený úkol po termínu'}`
      + `, ${week ? `do konce týdne (${formatDay(limit, true)})` : 'v příštích 7 dnech'} ${soon.length ? `${verb(soon.length, 'má', 'mají')} termín ${n(soon.length, 'úkol', 'úkoly', 'úkolů')}` : 'nemá termín žádný další úkol'}.`;
  }

  const notes: string[] = [];
  if ((a.intent === 'deadlines' || week) && noDue) notes.push(`${n(noDue, 'otevřený úkol nemá', 'otevřené úkoly nemají', 'otevřených úkolů nemá')} termín, proto v přehledu chybí.`);
  if (shown.some((g) => g.rows.length < g.total)) notes.push(`Seznamy jsou zkrácené (zobrazeno nejvýše ${PER_GROUP} položek ve skupině, ${MAX_ROWS_TOTAL} celkem); skutečné počty jsou u skupin. Zúžíte je výběrem projektu.`);

  return {
    v: STRUCTURED_VERSION, focus, generatedAt: a.now.toISOString(), today,
    scope: { kind: a.allProjects ? 'all' : 'project', projects: a.targets.length, ...(a.allProjects ? {} : { projectName: a.targets[0].name }), openTasks: all.length,
      ...(a.intent === 'deadlines' || week ? { windowDays: daysBetween(today, limit), windowEnd: limit } : {}) },
    lead, indicators, groups: shown, recommendations: recs.slice(0, 4), notes,
  };
}

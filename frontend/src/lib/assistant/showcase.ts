import { fmtDay, openTasks, type Answer, type AssistantSource, type ProjectBundle, type SourceType } from './core';
import { emptyExtras } from './extras';
import type { Intent } from './intents';

/**
 * RUN 02 (D2) -- prepared AI showcases for the PUBLIC DEMO. The demo visitor never reaches the model: where a signed-in pilot account would
 * get a validated AI interpretation, the demo gets a short interpretation composed by RULES from the same demo data, with the same cited
 * sources, clearly labelled "ukázka". Because it is computed from the live demo rows (not hand-written text with frozen ids), it can never
 * cite a record that does not exist or drift from the dates shifted by refresh_demo_dates(). Pattern from MicroCRM lib/showcase/assistant.ts.
 */
export const SHOWCASE_INTENTS = new Set<Intent>(['summary', 'status', 'focus', 'daily_brief', 'attention', 'risks', 'prepare_meeting', 'deadlines', 'week']);
export const SHOWCASE_TITLE = 'Ukázka interpretace AI';

function cite(list: AssistantSource[], type: SourceType, id: string, projectId: string, label: string): string {
  let s = list.find((x) => x.type === type && x.id === id);
  if (!s) { s = { n: list.length + 1, type, id, projectId, label: label.slice(0, 120) }; list.push(s); }
  return `[${s.n}]`;
}

export function withShowcase(answer: Answer, intent: Intent, targets: ProjectBundle[], today: string, userId: string): Answer {
  if (answer.kind !== 'deterministic' || !SHOWCASE_INTENTS.has(intent) || !targets.length) return answer;
  // RUN 03 production demo: a briefing / search is about its own projects (same scoping as the real model path); an empty search gets nothing
  if (intent === 'search' && !answer.sources.length) return answer;
  const about = intent === 'prepare_meeting' || intent === 'search' ? answer.extras?.focus?.projectIds : undefined;
  if (about?.length) targets = targets.filter((b) => about.includes(b.id));
  const sources = [...answer.sources];
  const lines: string[] = [];
  const all = targets.flatMap((b) => openTasks(b).map((t) => ({ b, t })));
  const overdue = all.filter(({ t }) => t.due && t.due < today).sort((x, y) => (x.t.due! < y.t.due! ? -1 : 1));
  const blocked = all.filter(({ t }) => t.blocked);
  const weakest = [...targets].filter((b) => b.facts.counts.total > 0).sort((x, y) => x.facts.health.score - y.facts.health.score)[0];
  if ((intent === 'focus' || intent === 'daily_brief')) {
    const mine = all.filter(({ t }) => t.assignees.some((a) => a.profileId === userId));
    const pool = mine.length ? mine : all;
    const first = pool.find(({ t }) => t.due && t.due < today) ?? pool.filter(({ t }) => t.due).sort((x, y) => (x.t.due! < y.t.due! ? -1 : 1))[0];
    if (first) lines.push(`Začněte úkolem „${first.t.title}“ ${cite(sources, 'task', first.t.id, first.b.id, first.t.title)} – ${first.t.due! < today ? `je po termínu od ${fmtDay(first.t.due!)}` : `má nejbližší termín ${fmtDay(first.t.due!)}`}.`);
  }
  if (weakest && weakest.facts.health.level !== 'healthy') lines.push(`Nejvíc pozornosti potřebuje ${weakest.name} ${cite(sources, 'project', weakest.id, weakest.id, weakest.name)}: ${weakest.facts.health.reason.toLowerCase()}.`);
  if (blocked[0]) lines.push(`Blokovaný úkol „${blocked[0].t.title}“ ${cite(sources, 'task', blocked[0].t.id, blocked[0].b.id, blocked[0].t.title)} brzdí navazující práci – doporučuji ho probrat jako první.`);
  if (overdue[0] && !lines.some((l) => l.includes(overdue[0].t.title))) lines.push(`Nejstarší úkol po termínu je „${overdue[0].t.title}“ ${cite(sources, 'task', overdue[0].t.id, overdue[0].b.id, overdue[0].t.title)} (od ${fmtDay(overdue[0].t.due!)}).`);
  if (!lines.length) return answer;
  const ex = answer.extras ?? emptyExtras();
  return { ...answer, sources, extras: { ...ex, showcase: true, sections: [{ title: SHOWCASE_TITLE, kind: 'ai', lines: lines.slice(0, 3) }, ...ex.sections] } };
}

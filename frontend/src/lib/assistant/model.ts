import type { AiMessage } from '../../services/ai/types';
import { frameUntrusted, sanitizeDeep, UNTRUSTED_DATA_RULES } from '../intelligence/frame';
import type { Answer, AssistantSource, Intent, MeetingLite, ProjectBundle, SourceType } from './core';

/**
 * V1.2 FP-11 -- the AI INTERPRETATION layer. The model receives only bounded, already-authorised facts (never full records, comments,
 * documents, e-mails or transcripts) and the deterministic draft. It has no tool access and can only write text. Its text is accepted only after
 * server-side checks: every reference must point to a source the facts contained, and every number must already appear in the facts,
 * the draft or the question. Otherwise the deterministic answer is returned instead.
 */

export const ASSISTANT_SYSTEM = `Jste asistent pracovního prostoru ClearSpace (jen pro čtení). Odpovídáte na otázky o projektech, ke kterým má uživatel přístup.
Pravidla:
- Vycházejte VÝHRADNĚ z FACTS a z DRAFT (deterministický přehled spočítaný aplikací). Nic nevymýšlejte: žádné projekty, úkoly, termíny, procenta, řešitele ani rozhodnutí.
- Čísla přebírejte přesně z FACTS nebo DRAFT. Nepočítejte nová čísla a nic neodhadujte.
- Na konkrétní projekt, úkol nebo poradu odkazujte značkou ve tvaru [project:ID], [task:ID] nebo [meeting:ID] přesně podle FACTS.
- Rozlišujte: nejdřív "Fakta" (z dat), potom "Doporučení" (vaše interpretace, jasně označená). Chybějící data výslovně uveďte.
- Nemůžete nic měnit: nevytváříte ani neupravujete úkoly, termíny, porady ani zprávy. Nenabízejte, že to uděláte.
- Odpovídejte stručně (nejvýše 8 řádků), jazykem uživatele, prostým textem; odrážky začínejte "- ". Bez nadpisů a bez tučného písma.
- Aplikace pod vaší odpovědí sama zobrazí přehled úkolů a projektů z DRAFT. Neopakujte ho celý: napište krátké shrnutí a nejdůležitější doporučení.
${UNTRUSTED_DATA_RULES}`;

const MAX_PROJECTS = 12;
const MAX_LIST = 8;

/** Compact, bounded facts for the prompt + the set of references the model may use. */
export function factsForModel(targets: ProjectBundle[], today: string, meeting: MeetingLite | null | undefined, includeMeetingSummary: boolean) {
  const refs = new Map<string, { type: SourceType; id: string; projectId: string; label: string }>();
  const add = (type: SourceType, id: string, projectId: string, label: string) => { refs.set(`${type}:${id}`, { type, id, projectId, label }); return `${type}:${id}`; };
  const projects = targets.slice(0, MAX_PROJECTS).map((b) => {
    const task = (id: string) => {
      const t = b.tasks.get(id);
      return t ? { ref: add('task', t.id, b.id, t.title), title: t.title, due: t.due, assignees: t.assignees.map((a) => a.name) } : null;
    };
    const pick = (ids: string[]) => ids.slice(0, MAX_LIST).map(task).filter(Boolean);
    return {
      ref: add('project', b.id, b.id, b.name),
      name: b.name,
      health: { label: b.facts.health.label, score: b.facts.health.score, reason: b.facts.health.reason },
      counts: b.facts.counts,
      overdue: pick(b.facts.lists.overdueCardIds),
      blocked: pick(b.facts.lists.blockedCardIds),
      dueSoon: pick(b.facts.lists.dueSoonCardIds),
      workload: b.facts.workload.slice(0, 6).map((w) => ({ name: w.name, open: w.open, dueThisWeek: w.dueThisWeek })),
    };
  });
  const out: Record<string, unknown> = { today, projects, omittedProjects: Math.max(0, targets.length - MAX_PROJECTS) };
  if (meeting) {
    out.lastMeeting = { ref: add('meeting', meeting.id, meeting.projectId, meeting.title), title: meeting.title, at: meeting.occurredAt,
      summary: includeMeetingSummary ? meeting.summary : null };
  }
  return { facts: sanitizeDeep(out), refs };
}

export function buildAssistantPrompt(args: {
  question: string; intent: Intent; facts: unknown; draft: string; history: { role: 'user' | 'assistant'; content: string }[];
}): AiMessage[] {
  const history = args.history.slice(-4).map((h) => `${h.role === 'user' ? 'Uživatel' : 'Asistent'}: ${h.content.slice(0, 600)}`).join('\n');
  return [
    { role: 'system', content: ASSISTANT_SYSTEM },
    {
      role: 'user',
      content: [
        'FACTS (spočítala aplikace, závazné):',
        frameUntrusted('FACTS', JSON.stringify(args.facts)),
        'DRAFT (deterministická odpověď aplikace):',
        frameUntrusted('DRAFT', args.draft),
        history ? `Předchozí konverzace (jen pro kontext):\n${frameUntrusted('HISTORY', history)}` : '',
        `Kategorie otázky: ${args.intent}`,
        `Otázka uživatele: ${frameUntrusted('QUESTION', args.question)}`,
      ].filter(Boolean).join('\n\n'),
    },
  ];
}

const REF = /\[(project|task|meeting):([^\]\s]{1,200})\]/g;
const numbersIn = (s: string) => new Set((s.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(',', '.')));

export interface Validated { ok: true; answer: Answer }
export interface Rejected { ok: false; reason: 'empty' | 'unsupported_number' }

/**
 * Accept the model's text only when it is grounded: references are replaced by numbered sources that exist in the facts (unknown ones are
 * dropped), Markdown emphasis is stripped, and every number in the remaining text must already appear in the facts / draft / question.
 */
export function validateModelAnswer(text: string, ctx: {
  refs: Map<string, { type: SourceType; id: string; projectId: string; label: string }>; factsJson: string; draft: string; question: string; projectIds: string[];
}): Validated | Rejected {
  const sources: AssistantSource[] = [];
  let body = text.replace(/\r/g, '').replace(/\*\*|__|^#+\s*/gm, '').trim().slice(0, 4000);
  body = body.replace(REF, (_m, type: string, id: string) => {
    const src = ctx.refs.get(`${type}:${id}`);
    if (!src) return ''; // invented or foreign reference: removed, never linked
    let s = sources.find((x) => x.type === src.type && x.id === src.id);
    if (!s) { s = { n: sources.length + 1, ...src, label: src.label.slice(0, 120) }; sources.push(s); }
    return `[${s.n}]`;
  }).replace(/[ \t]+([.,;:!?])/g, '$1').replace(/ {2,}/g, ' ').trim();
  if (!body) return { ok: false, reason: 'empty' };
  const allowed = new Set([...numbersIn(ctx.factsJson), ...numbersIn(ctx.draft), ...numbersIn(ctx.question)]);
  const checked = body
    .replace(/\[\d+\]/g, '')            // our own citation numbers
    .replace(/^\s*\d+[.)]\s/gm, '');    // list numbering
  for (const n of numbersIn(checked)) if (!allowed.has(n)) return { ok: false, reason: 'unsupported_number' };
  return { ok: true, answer: { kind: 'ai', content: body, sources, projectIds: ctx.projectIds } };
}

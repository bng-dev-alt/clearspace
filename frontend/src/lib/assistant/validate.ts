import { fold } from './intents';
import type { AssistantSource, SourceType } from './core';

/**
 * RUN 02 -- line-level validation of the assistant model's JSON (pure). Adapted from MicroCRM v1.2.0 `src/lib/assistant/validate.ts`
 * (869997c): a factual line survives only if (1) it cites references that exist in the facts sent for THIS question and (2) the cited
 * facts support it -- every number of the line occurs in the cited facts, and the line shares a content-word stem with them (or carries a
 * verbatim quote of >= 12 characters found in them). Unsupported lines are dropped and counted; the user is told how many.
 * Next steps are suggestions (labelled so in the UI) but obey the same reference + number rules; `missing` notes carry no numbers.
 */
export interface RefInfo { type: SourceType; id: string; projectId: string; label: string; parentId?: string; /** the fact text the line must agree with */ text: string }
export interface AiLines { answer: string[]; nextSteps: string[]; missing: string[]; dropped: number; sources: AssistantSource[] }

const WEAK = new Set('about after again also because been before being between both could does doing during each from have having here into just more most other over same should some such than that their them then there these they this those through under until very what when where which while will with would your jsou bylo byla jsme bude nebo jeho jejich tento tato toto ktery ktera ktere kterou kdyz take podle mezi pred prave protoze vsak projekt projektu ukol ukolu ukoly'.split(' '));

function numbers(text: string): { tokens: string[]; runs: Set<string> } {
  const tokens = text.match(/\d(?:[\d\s.,:/-]*\d)?/g) ?? [];
  const runs = text.match(/\d+/g) ?? [];
  return { tokens, runs: new Set([...runs, ...runs.map((r) => r.replace(/^0+(?=\d)/, '')), ...tokens.map((t) => t.replace(/\D/g, ''))]) };
}
/** Every number in `text` occurs in `known` -- as a whole, or (dates "12. 12. 2026" vs "2026-12-12") as all of its parts. */
export const numbersKnown = (text: string, known: Set<string>) => numbers(text).tokens.every((tok) => {
  const parts = tok.match(/\d+/g) ?? [];
  return known.has(tok.replace(/\D/g, '')) || (parts.length > 1 && parts.every((p) => known.has(p) || known.has(p.replace(/^0+(?=\d)/, ''))));
});
const stems = (text: string) => fold(text).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !WEAK.has(w)).map((w) => w.slice(0, 5));

export function supports(line: string, cited: RefInfo[], question: string, quote?: string | null): boolean {
  const body = cited.map((r) => `${r.label} ${r.text}`).join(' \n ');
  if (!numbersKnown(line, new Set([...numbers(body).runs, ...numbers(question).runs]))) return false;
  const q = quote ? fold(quote) : '';
  if (q.length >= 12 && fold(body).includes(q)) return true;
  const words = stems(line);
  if (!words.length) return true;
  const have = new Set(stems(body));
  return words.some((w) => have.has(w));
}

const clean = (v: unknown, max = 500): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\r/g, '').replace(/\*\*|__|^#+\s*/gm, '').replace(/\[(project|task|meeting|item|doc):[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};

/** Parse + validate `{ answer:[{text,refs,quote?}], nextSteps:[{text,refs}], missing:[string] }`. Returns null when nothing usable remains. */
export function validateAiJson(raw: string, refs: Map<string, RefInfo>, question: string): AiLines | null {
  let j: unknown;
  try { j = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { return null; }
  if (!j || typeof j !== 'object') return null;
  const sources: AssistantSource[] = [];
  const num = (r: RefInfo) => {
    let s = sources.find((x) => x.type === r.type && x.id === r.id);
    if (!s) { s = { n: sources.length + 1, type: r.type, id: r.id, projectId: r.projectId, label: r.label.slice(0, 120), ...(r.parentId ? { parentId: r.parentId } : {}) }; sources.push(s); }
    return s.n;
  };
  let dropped = 0;
  const lines = (value: unknown, max: number): string[] => {
    const out: string[] = [];
    for (const e of Array.isArray(value) ? value : []) {
      const o = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
      const text = clean(o.text);
      if (!text) continue;
      const cited = (Array.isArray(o.refs) ? o.refs : []).filter((r): r is string => typeof r === 'string').map((r) => refs.get(r.trim())).filter((r): r is RefInfo => !!r).slice(0, 4);
      const quote = typeof o.quote === 'string' ? o.quote.slice(0, 200) : null;
      if (!cited.length || !supports(text, cited, question, quote)) { dropped += 1; continue; }
      out.push(`${text} ${[...new Set(cited.map(num))].map((k) => `[${k}]`).join('')}`);
      if (out.length >= max) break;
    }
    return out;
  };
  const o = j as Record<string, unknown>;
  const answer = lines(o.answer, 8);
  const nextSteps = lines(o.nextSteps, 4);
  const missing = (Array.isArray(o.missing) ? o.missing : []).map((m) => clean(m, 200)).filter((m): m is string => !!m && !/\d/.test(m)).slice(0, 3);
  if (!answer.length) return null;
  return { answer, nextSteps, missing, dropped, sources };
}

/** Router reply `{ "intent": "<one of ROUTABLE>" }` -> the intent, or null (= stay with the honest limitation). */
export function parseRoute(raw: string, allowed: readonly string[]): string | null {
  try {
    const j = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '')) as { intent?: unknown };
    return typeof j.intent === 'string' && allowed.includes(j.intent) ? j.intent : null;
  } catch { return null; }
}

/**
 * RUN 02 -- the second structured block of an answer ("extras", v1), next to the Priority Briefing (structured.ts). Built by application
 * code (or, for `sections` of kind 'ai', by the model AFTER line-level validation, see validate.ts). Shared by server and browser.
 *
 * Transport: `answer.extras`. Storage: one trailing `{ type: 'extras', v: 1, data }` element in `assistant_messages.sources` (no schema
 * change; the browser splits it off and parses it strictly -- anything malformed is dropped, the text answer always remains).
 */
export const EXTRAS_VERSION = 1 as const;

/** What the next question may lean on ("A co termíny?", "Zkrať tu zprávu"). Ids are re-verified under RLS on every use. */
export interface Focus {
  projectIds: string[];
  meetingId?: string;
  personId?: string;
  draft?: { kind: 'message' | 'follow_up'; short?: boolean; formal?: boolean };
}

export interface Section {
  title: string;
  /** facts = computed from data; suggestions = rules/AI recommendations, labelled as such; ai = validated AI interpretation */
  kind: 'facts' | 'suggestions' | 'ai';
  /** lines may carry [n] citations of the answer's numbered sources */
  lines: string[];
}

export type Action =
  | { kind: 'create_task'; projectId: string; projectName: string; title: string; details?: string }
  | { kind: 'ask'; label: string; question: string };

export interface Draft { kind: 'message' | 'follow_up'; to?: string; subject?: string; body: string }

export interface Extras {
  v: typeof EXTRAS_VERSION;
  sections: Section[];
  draft?: Draft;
  actions: Action[];
  /** short verbatim quotes per numbered source (meeting items, comments, descriptions) */
  evidence: { n: number; quote: string }[];
  /** honest notes on what the data does not contain */
  missing: string[];
  /** how many AI lines were dropped by the citation check */
  dropped?: number;
  /** public demo: a prepared answer composed by rules from demo data (no AI call) */
  showcase?: boolean;
  focus?: Focus;
}

export const emptyExtras = (): Extras => ({ v: EXTRAS_VERSION, sections: [], actions: [], evidence: [], missing: [] });
export const hasExtras = (e: Extras) => e.sections.length > 0 || !!e.draft || e.actions.length > 0 || e.evidence.length > 0 || e.missing.length > 0 || !!e.showcase || !!e.focus;

// ------------------------------------------------------------------ strict browser-side parse

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim().length > 0 ? v.slice(0, max) : null);
const ID = /^[^\s"<>]{1,200}$/;
const id = (v: unknown): string | null => (typeof v === 'string' && ID.test(v) ? v : null);

export function parseFocus(raw: unknown): Focus | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const f = raw as Record<string, unknown>;
  const projectIds = (Array.isArray(f.projectIds) ? f.projectIds : []).map(id).filter((x): x is string => !!x).slice(0, 20);
  const out: Focus = { projectIds };
  const m = id(f.meetingId); if (m) out.meetingId = m;
  const p = id(f.personId); if (p) out.personId = p;
  const d = f.draft as Record<string, unknown> | undefined;
  if (d && (d.kind === 'message' || d.kind === 'follow_up')) out.draft = { kind: d.kind, ...(d.short === true ? { short: true } : {}), ...(d.formal === true ? { formal: true } : {}) };
  return projectIds.length || out.meetingId || out.draft ? out : undefined;
}

export function parseExtras(raw: unknown): Extras | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  if (e.v !== EXTRAS_VERSION) return null;
  const out = emptyExtras();
  for (const s of Array.isArray(e.sections) ? e.sections.slice(0, 10) : []) {
    const r = s as Record<string, unknown>;
    const title = str(r?.title, 120);
    const kind = r?.kind === 'facts' || r?.kind === 'suggestions' || r?.kind === 'ai' ? r.kind : null;
    const lines = (Array.isArray(r?.lines) ? r.lines : []).map((l) => str(l, 600)).filter((l): l is string => !!l).slice(0, 30);
    if (title && kind && lines.length) out.sections.push({ title, kind, lines });
  }
  const d = e.draft as Record<string, unknown> | undefined;
  const body = str(d?.body, 6000);
  if (d && body && (d.kind === 'message' || d.kind === 'follow_up')) {
    out.draft = { kind: d.kind, body };
    const to = str(d.to, 120); if (to) out.draft.to = to;
    const subject = str(d.subject, 200); if (subject) out.draft.subject = subject;
  }
  for (const a of Array.isArray(e.actions) ? e.actions.slice(0, 6) : []) {
    const r = a as Record<string, unknown>;
    if (r?.kind === 'create_task' && id(r.projectId) && str(r.projectName, 120) && str(r.title, 200)) {
      const t: Action = { kind: 'create_task', projectId: id(r.projectId)!, projectName: str(r.projectName, 120)!, title: str(r.title, 200)! };
      const details = str(r.details, 2000); if (details) t.details = details;
      out.actions.push(t);
    } else if (r?.kind === 'ask' && str(r.label, 80) && str(r.question, 300)) {
      out.actions.push({ kind: 'ask', label: str(r.label, 80)!, question: str(r.question, 300)! });
    }
  }
  for (const x of Array.isArray(e.evidence) ? e.evidence.slice(0, 60) : []) {
    const r = x as Record<string, unknown>;
    const quote = str(r?.quote, 400);
    if (typeof r?.n === 'number' && Number.isInteger(r.n) && r.n > 0 && r.n < 1000 && quote) out.evidence.push({ n: r.n, quote });
  }
  out.missing = (Array.isArray(e.missing) ? e.missing : []).map((m) => str(m, 300)).filter((m): m is string => !!m).slice(0, 5);
  if (typeof e.dropped === 'number' && Number.isInteger(e.dropped) && e.dropped > 0 && e.dropped < 100) out.dropped = e.dropped;
  if (e.showcase === true) out.showcase = true;
  const f = parseFocus(e.focus); if (f) out.focus = f;
  return out;
}

export const isExtrasEnvelope = (x: unknown): x is { type: 'extras'; data: unknown } => !!x && typeof x === 'object' && (x as { type?: unknown }).type === 'extras';

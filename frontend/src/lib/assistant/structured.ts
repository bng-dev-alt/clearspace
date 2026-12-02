import { plural } from '../plural';

/**
 * Assistant UX/UI polish -- the STRUCTURED answer contract (v1), shared by the server (builds it) and the browser (validates + renders it).
 *
 * Everything in here is computed by application code from data the caller may read (RLS). It is NEVER produced or altered by the model:
 * the model only writes the short prose answer. The browser treats this block as untrusted input anyway (parseStructured) and falls back
 * to the plain text answer when it is absent or malformed, so historical conversations (no block) and any future/foreign shape keep working.
 *
 * Transport: `answer.structured` in the API response. Storage: one extra element `{ type: 'structured', v: 1, data }` at the END of the
 * existing `assistant_messages.sources` jsonb array (no schema change; the client splits it off again, see assistantService.map).
 */
export const STRUCTURED_VERSION = 1 as const;
export const MAX_ROWS_TOTAL = 60;      // rows (incl. nested) kept in one answer; the real totals are always shown next to the cap
export const MAX_CHILD_ROWS = 40;      // nested task rows under project rows (separate allowance so they cannot starve other groups)
export const MAX_STORED_BYTES = 28_000; // UTF-8 bytes; jsonb::text adds ~15 % and the numbered sources live in the same 64 KiB column

export type Priority = 'High' | 'Medium' | 'Low';
export type BriefFocus = 'tasks' | 'projects';

export interface BriefRow {
  type: 'task' | 'project';
  id: string;
  projectId: string;
  title: string;
  /** shown on task rows when the answer spans several projects */
  projectName?: string;
  /** YYYY-MM-DD (Europe/Prague calendar day) */
  due?: string | null;
  priority?: Priority;
  /** true ONLY when the task carries the existing "Blokováno" tag (a verified indicator, never inferred) */
  blocked?: boolean;
  assignees?: string[];
  /** project rows: the existing health indicator (same formula as the project page) */
  health?: { level: 'healthy' | 'attention' | 'risk'; label: string; score: number; reason?: string };
  counts?: { open: number; overdue: number; dueSoon: number; blocked: number };
  nextDue?: { title: string; due: string } | null;
  children?: BriefRow[];
}

export interface BriefGroup {
  key: string;
  title: string;
  /** one short sentence on how the group is defined (what "counts" as a member) */
  hint?: string;
  /** real number of members; `rows` may hold fewer when capped */
  total: number;
  /** collapsed by default in the first view */
  collapsed?: boolean;
  rows: BriefRow[];
}

export interface BriefIndicator { key: string; label: string; value: number; hint: string; tone?: 'danger' | 'warning' | 'neutral' }

export interface BriefRecommendation {
  text: string;
  /** the verified fact the recommendation is based on */
  reason?: string;
  ref?: { type: 'task' | 'project'; id: string; projectId: string; label: string };
}

export interface StructuredAnswer {
  v: typeof STRUCTURED_VERSION;
  focus: BriefFocus;
  /** ISO instant of the analysis */
  generatedAt: string;
  /** Europe/Prague calendar day the dates were compared against */
  today: string;
  scope: { kind: 'all' | 'project'; projects: number; projectName?: string; openTasks: number; windowDays?: number; windowEnd?: string };
  /** the short natural answer (replaces the long text list for deterministic answers) */
  lead: string;
  indicators: BriefIndicator[];
  groups: BriefGroup[];
  recommendations: BriefRecommendation[];
  /** why there is no AI interpretation (budget used up, failed fact check, model unavailable); the computed answer is shown instead */
  aiNote?: string;
  /** honest data-quality notes (e.g. tasks without a due date that therefore cannot appear in a deadline view) */
  notes: string[];
}

// ------------------------------------------------------------------ dates (Europe/Prague calendar days, DST-safe: UTC arithmetic on keys)

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
export const isDayKey = (s: unknown): s is string => {
  if (typeof s !== 'string') return false;
  const m = DAY.exec(s);
  if (!m) return false;
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return dt.getUTCFullYear() === +m[1] && dt.getUTCMonth() === +m[2] - 1 && dt.getUTCDate() === +m[3];
};
const dayNumber = (key: string) => { const [y, m, d] = key.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86_400_000); };
export const daysBetween = (from: string, to: string) => dayNumber(to) - dayNumber(from);

/** Today's calendar day in Europe/Prague (browser-safe; the server uses the same zone through todayInTz). */
export function pragueDay(now: Date = new Date()): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')}`;
}

export function formatDay(key: string, withYear = false): string {
  const [y, m, d] = key.split('-').map(Number);
  return `${d}. ${m}.${withYear ? ` ${y}` : ''}`;
}

/** "dnes", "zítra", "včera", "za 3 dny", "před 5 dny" -- relative to the given Prague calendar day. */
export function relativeDue(due: string, today: string): string {
  const n = daysBetween(today, due);
  if (n === 0) return 'dnes';
  if (n === 1) return 'zítra';
  if (n === -1) return 'včera';
  if (n > 1) return `za ${n} ${plural(n, 'den', 'dny', 'dnů')}`;
  return `před ${-n} dny`;
}

/** Date and time of the analysis in Europe/Prague, e.g. "2. 12. 2026 14:05". */
export function formatAnalysisTime(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleString('cs-CZ', { timeZone: 'Europe/Prague', day: 'numeric', month: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

// ------------------------------------------------------------------ validation (the browser never trusts the shape)

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null);
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1_000_000 ? v : null);
const ID = /^\S{1,200}$/;
const id = (v: unknown): string | null => (typeof v === 'string' && ID.test(v) ? v : null);

function parseRow(raw: unknown, depth: number, budget: { rows: number }): BriefRow | null {
  if (!raw || typeof raw !== 'object' || budget.rows <= 0) return null;
  const r = raw as Record<string, unknown>;
  const type = r.type === 'task' || r.type === 'project' ? r.type : null;
  const rid = id(r.id), pid = id(r.projectId), title = str(r.title, 200);
  if (!type || !rid || !pid || !title) return null;
  budget.rows -= 1;
  const row: BriefRow = { type, id: rid, projectId: pid, title };
  const pn = str(r.projectName, 120); if (pn) row.projectName = pn;
  if (r.due === null) row.due = null; else if (isDayKey(r.due)) row.due = r.due;
  if (r.priority === 'High' || r.priority === 'Medium' || r.priority === 'Low') row.priority = r.priority;
  if (r.blocked === true) row.blocked = true;
  if (Array.isArray(r.assignees)) row.assignees = r.assignees.map((a) => str(a, 80)).filter((a): a is string => !!a).slice(0, 5);
  const h = r.health as Record<string, unknown> | undefined;
  if (h && (h.level === 'healthy' || h.level === 'attention' || h.level === 'risk') && str(h.label, 60) && int(h.score) !== null) {
    row.health = { level: h.level, label: str(h.label, 60)!, score: int(h.score)! };
    const reason = str(h.reason, 240); if (reason) row.health.reason = reason;
  }
  const c = r.counts as Record<string, unknown> | undefined;
  if (c && int(c.open) !== null && int(c.overdue) !== null && int(c.dueSoon) !== null && int(c.blocked) !== null) {
    row.counts = { open: int(c.open)!, overdue: int(c.overdue)!, dueSoon: int(c.dueSoon)!, blocked: int(c.blocked)! };
  }
  const nd = r.nextDue as Record<string, unknown> | null | undefined;
  if (nd && str(nd.title, 200) && isDayKey(nd.due)) row.nextDue = { title: str(nd.title, 200)!, due: nd.due as string };
  if (depth < 1 && Array.isArray(r.children)) {
    const kids = r.children.map((k) => parseRow(k, depth + 1, budget)).filter((k): k is BriefRow => !!k);
    if (kids.length) row.children = kids;
  }
  return row;
}

/** Strict, bounded parse. Returns null (= show the plain text answer) for anything that is not a valid v1 block. */
export function parseStructured(raw: unknown): StructuredAnswer | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (s.v !== STRUCTURED_VERSION) return null;
  const focus = s.focus === 'projects' ? 'projects' : s.focus === 'tasks' ? 'tasks' : null;
  const lead = str(s.lead, 600);
  const sc = s.scope as Record<string, unknown> | undefined;
  if (!focus || !lead || !sc || !isDayKey(s.today) || typeof s.generatedAt !== 'string' || !Number.isFinite(Date.parse(s.generatedAt))) return null;
  if ((sc.kind !== 'all' && sc.kind !== 'project') || int(sc.projects) === null || int(sc.openTasks) === null) return null;
  const budget = { rows: MAX_ROWS_TOTAL + MAX_CHILD_ROWS };
  const groups: BriefGroup[] = [];
  for (const g of Array.isArray(s.groups) ? s.groups.slice(0, 8) : []) {
    const gr = g as Record<string, unknown>;
    const key = str(gr?.key, 40), title = str(gr?.title, 120);
    if (!key || !title || int(gr.total) === null) continue;
    const rows = (Array.isArray(gr.rows) ? gr.rows : []).map((x) => parseRow(x, 0, budget)).filter((x): x is BriefRow => !!x);
    const group: BriefGroup = { key, title, total: Math.max(int(gr.total)!, rows.length), rows };
    const hint = str(gr.hint, 240); if (hint) group.hint = hint;
    if (gr.collapsed === true) group.collapsed = true;
    groups.push(group);
  }
  const indicators: BriefIndicator[] = [];
  for (const i of Array.isArray(s.indicators) ? s.indicators.slice(0, 5) : []) {
    const ir = i as Record<string, unknown>;
    if (str(ir?.key, 40) && str(ir.label, 60) && int(ir.value) !== null && str(ir.hint, 240)) {
      indicators.push({ key: str(ir.key, 40)!, label: str(ir.label, 60)!, value: int(ir.value)!, hint: str(ir.hint, 240)!,
        tone: ir.tone === 'danger' || ir.tone === 'warning' ? ir.tone : 'neutral' });
    }
  }
  const recommendations: BriefRecommendation[] = [];
  for (const rec of Array.isArray(s.recommendations) ? s.recommendations.slice(0, 5) : []) {
    const rr = rec as Record<string, unknown>;
    const text = str(rr?.text, 300);
    if (!text) continue;
    const out: BriefRecommendation = { text };
    const reason = str(rr.reason, 300); if (reason) out.reason = reason;
    const ref = rr.ref as Record<string, unknown> | undefined;
    if (ref && (ref.type === 'task' || ref.type === 'project') && id(ref.id) && id(ref.projectId) && str(ref.label, 200)) {
      out.ref = { type: ref.type, id: id(ref.id)!, projectId: id(ref.projectId)!, label: str(ref.label, 200)! };
    }
    recommendations.push(out);
  }
  const notes = (Array.isArray(s.notes) ? s.notes : []).map((n) => str(n, 300)).filter((n): n is string => !!n).slice(0, 5);
  const scope: StructuredAnswer['scope'] = { kind: sc.kind, projects: int(sc.projects)!, openTasks: int(sc.openTasks)! };
  const pn = str(sc.projectName, 120); if (pn) scope.projectName = pn;
  if (int(sc.windowDays) !== null) scope.windowDays = int(sc.windowDays)!;
  if (isDayKey(sc.windowEnd)) scope.windowEnd = sc.windowEnd;
  const out: StructuredAnswer = { v: STRUCTURED_VERSION, focus, generatedAt: s.generatedAt, today: s.today as string, scope, lead, indicators, groups, recommendations, notes };
  const aiNote = str(s.aiNote, 400); if (aiNote) out.aiNote = aiNote;
  return out;
}

/** The persisted envelope inside `sources` (see the header). */
export interface StructuredEnvelope { type: 'structured'; v: typeof STRUCTURED_VERSION; data: StructuredAnswer }
export const isEnvelope = (x: unknown): x is { type: 'structured'; data: unknown } => !!x && typeof x === 'object' && (x as { type?: unknown }).type === 'structured';

/** Server side: drop children, then trailing rows, until the stored JSON fits (the real totals stay in `total`). */
export function fitForStorage(s: StructuredAnswer): StructuredAnswer {
  const size = (x: StructuredAnswer) => new TextEncoder().encode(JSON.stringify(x)).length;
  if (size(s) <= MAX_STORED_BYTES) return s;
  const slim: StructuredAnswer = { ...s, groups: s.groups.map((g) => ({ ...g, rows: g.rows.map(({ children: _c, ...r }) => r) })) };
  for (let keep = 20; size(slim) > MAX_STORED_BYTES && keep >= 0; keep -= 5) slim.groups = slim.groups.map((g) => ({ ...g, rows: g.rows.slice(0, keep) }));
  return slim;
}

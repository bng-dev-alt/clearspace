/**
 * FP-06.04 Dashboard 2.0 -- layout model (pattern from MicroCRM's widget grid: position = ORDER in the array, size = column/row span,
 * CSS grid does the placement; no grid library). Pure functions, unit-tested.
 *
 * A saved layout is untrusted input (database row or localStorage of an older app version): `sanitizeLayout` drops unknown and duplicate
 * keys, clamps every span into the widget's limits, appends widgets introduced after the layout was saved (hidden) and falls back to
 * the default when nothing usable is left. Bump REGISTRY_VERSION when keys are renamed (old layouts then start from the default).
 */
export const REGISTRY_VERSION = 1;
export const GRID_COLUMNS = 12;
export const MAX_ROWS = 4;

export type WidgetKey =
  | 'metric-total' | 'metric-in-progress' | 'metric-done' | 'metric-blocked' | 'metric-overdue' | 'metric-mine'
  | 'health' | 'progress' | 'velocity' | 'burndown'
  | 'deadlines' | 'meetings' | 'meeting-intel' | 'workload'
  | 'daily-brief' | 'pi-brief' | 'activity';

export type WidgetCategory = 'Úkoly' | 'Stav projektu' | 'Analytika' | 'Plánování' | 'Tým' | 'Porady' | 'Project Intelligence' | 'Aktivita';

export interface WidgetSpec {
  key: WidgetKey;
  title: string;
  description: string;
  category: WidgetCategory;
  /** default span (columns of 12 / rows) */
  w: number;
  h: number;
  /** below these the widget stops being readable */
  minW: number;
  minH: number;
  maxW?: number;
}

export interface Placement {
  key: WidgetKey;
  w: number;
  h: number;
  on: boolean;
}

export const WIDGETS: readonly WidgetSpec[] = [
  { key: 'metric-total', title: 'Celkem úkolů', description: 'Všechny aktivní (nearchivované) úkoly projektu.', category: 'Úkoly', w: 3, h: 1, minW: 2, minH: 1, maxW: 6 },
  { key: 'metric-in-progress', title: 'V průběhu', description: 'Úkoly ve sloupcích s rolí „Rozpracováno“.', category: 'Úkoly', w: 3, h: 1, minW: 2, minH: 1, maxW: 6 },
  { key: 'metric-done', title: 'Dokončeno', description: 'Úkoly ve sloupcích s rolí „Hotovo“ a podíl z celku.', category: 'Úkoly', w: 3, h: 1, minW: 2, minH: 1, maxW: 6 },
  { key: 'metric-blocked', title: 'Blokováno', description: 'Aktivní úkoly se štítkem Blokováno.', category: 'Úkoly', w: 3, h: 1, minW: 2, minH: 1, maxW: 6 },
  { key: 'metric-overdue', title: 'Po termínu', description: 'Nedokončené úkoly, jejichž termín už uplynul.', category: 'Úkoly', w: 3, h: 1, minW: 2, minH: 1, maxW: 6 },
  { key: 'metric-mine', title: 'Moje úkoly', description: 'Nedokončené úkoly přiřazené vám.', category: 'Úkoly', w: 3, h: 1, minW: 2, minH: 1, maxW: 6 },
  { key: 'health', title: 'Zdraví projektu', description: 'Skóre z dat nástěnky a signály, které ho snižují (bez AI).', category: 'Stav projektu', w: 4, h: 2, minW: 3, minH: 1 },
  { key: 'progress', title: 'Postup a stav úkolů', description: 'Podíl dokončených úkolů a rozložení podle rolí sloupců.', category: 'Stav projektu', w: 4, h: 2, minW: 3, minH: 1 },
  { key: 'velocity', title: 'Velocity', description: 'Dokončené úkoly za týden z historie aktivit.', category: 'Analytika', w: 4, h: 2, minW: 3, minH: 2 },
  { key: 'burndown', title: 'Burndown', description: 'Otevřené úkoly za posledních 14 dní z historie aktivit.', category: 'Analytika', w: 4, h: 2, minW: 3, minH: 2 },
  { key: 'deadlines', title: 'Nadcházející termíny', description: 'Nedokončené úkoly s termínem v příštích 14 dnech a po termínu.', category: 'Plánování', w: 4, h: 2, minW: 3, minH: 1 },
  { key: 'meetings', title: 'Nadcházející porady', description: 'Naplánované porady projektu.', category: 'Porady', w: 3, h: 2, minW: 3, minH: 1 },
  { key: 'meeting-intel', title: 'Z porad', description: 'Poslední AI shrnutí porad a návrhy čekající na rozhodnutí.', category: 'Porady', w: 4, h: 2, minW: 3, minH: 2 },
  { key: 'workload', title: 'Vytížení týmu', description: 'Otevřené úkoly na osobu (mimo Hotovo).', category: 'Tým', w: 4, h: 2, minW: 3, minH: 1 },
  { key: 'daily-brief', title: 'Daily Brief', description: 'Váš poslední uložený denní přehled AI. Nic se negeneruje automaticky.', category: 'Project Intelligence', w: 6, h: 2, minW: 4, minH: 2 },
  { key: 'pi-brief', title: 'Project Brief', description: 'Poslední uložený brief Project Intelligence (sdílený v projektu).', category: 'Project Intelligence', w: 6, h: 2, minW: 4, minH: 2 },
  { key: 'activity', title: 'Nedávná aktivita', description: 'Poslední změny v projektu.', category: 'Aktivita', w: 3, h: 2, minW: 3, minH: 1 },
];

const SPEC = new Map(WIDGETS.map((w) => [w.key, w]));
export const widgetSpec = (key: WidgetKey): WidgetSpec => SPEC.get(key)!;

/** The ClearSpace default: concise metrics, health + both charts, planning and team, then AI and activity. Rows fill exactly 12 columns. */
const DEFAULT_ON: Array<[WidgetKey, number?, number?]> = [
  ['metric-total'], ['metric-in-progress'], ['metric-done'], ['metric-blocked'],
  ['health'], ['velocity'], ['burndown'],
  ['progress'], ['deadlines'], ['workload'],
  ['daily-brief'], ['meetings'], ['activity'],
];

export function defaultLayout(): Placement[] {
  const on = DEFAULT_ON.map(([key, w, h]) => ({ key, w: w ?? widgetSpec(key).w, h: h ?? widgetSpec(key).h, on: true }));
  const used = new Set(on.map((p) => p.key));
  return [...on, ...WIDGETS.filter((w) => !used.has(w.key)).map((w) => ({ key: w.key, w: w.w, h: w.h, on: false }))];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const clampW = (key: WidgetKey, w: number) => { const s = widgetSpec(key); return clamp(Math.round(w), s.minW, s.maxW ?? GRID_COLUMNS); };
export const clampH = (key: WidgetKey, h: number) => clamp(Math.round(h), widgetSpec(key).minH, MAX_ROWS);

/** Untrusted saved layout -> a valid one (see the file header). */
export function sanitizeLayout(raw: unknown, savedVersion: number = REGISTRY_VERSION): Placement[] {
  if (savedVersion !== REGISTRY_VERSION || !Array.isArray(raw)) return defaultLayout();
  const seen = new Set<WidgetKey>();
  const out: Placement[] = [];
  for (const r of raw.slice(0, 60)) {
    if (typeof r !== 'object' || r === null) continue;
    const key = (r as { key?: unknown }).key;
    if (typeof key !== 'string' || !SPEC.has(key as WidgetKey) || seen.has(key as WidgetKey)) continue;
    const k = key as WidgetKey;
    seen.add(k);
    const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    out.push({ key: k, w: clampW(k, num((r as { w?: unknown }).w, widgetSpec(k).w)), h: clampH(k, num((r as { h?: unknown }).h, widgetSpec(k).h)), on: (r as { on?: unknown }).on !== false });
  }
  if (!out.some((p) => p.on)) return defaultLayout();
  for (const w of WIDGETS) if (!seen.has(w.key)) out.push({ key: w.key, w: w.w, h: w.h, on: false });   // added to the catalog later
  return out;
}

/** Moves `key` to the position of `target` (drag and drop). */
export function moveTo(layout: Placement[], key: WidgetKey, target: WidgetKey): Placement[] {
  const from = layout.findIndex((p) => p.key === key);
  const to = layout.findIndex((p) => p.key === target);
  if (from < 0 || to < 0 || from === to) return layout;
  const next = [...layout];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Keyboard / button alternative to dragging: one step earlier (-1) or later (+1) among the VISIBLE widgets. */
export function nudge(layout: Placement[], key: WidgetKey, dir: -1 | 1): Placement[] {
  const visible = layout.filter((p) => p.on);
  const i = visible.findIndex((p) => p.key === key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= visible.length) return layout;
  return moveTo(layout, key, visible[j].key);
}

export function resize(layout: Placement[], key: WidgetKey, w: number, h: number): Placement[] {
  return layout.map((p) => (p.key === key ? { ...p, w: clampW(key, w), h: clampH(key, h) } : p));
}

/** Show (append at the end of the visible widgets) or hide a widget. */
export function setVisible(layout: Placement[], key: WidgetKey, on: boolean): Placement[] {
  const cur = layout.find((p) => p.key === key);
  if (!cur || cur.on === on) return layout;
  const rest = layout.filter((p) => p.key !== key);
  if (!on) return [...rest, { ...cur, on: false }];
  const lastOn = rest.map((p) => p.on).lastIndexOf(true);
  return [...rest.slice(0, lastOn + 1), { ...cur, on: true }, ...rest.slice(lastOn + 1)];
}

export const sameLayout = (a: Placement[], b: Placement[]) => JSON.stringify(a) === JSON.stringify(b);

import { plural, verb } from '../plural';
import { addDaysKey, endOfWeek, fmtDay, fmtTime, fold, openTasks, Sources, type Answer, type MeetingLite, type ProjectBundle, type TaskLite } from './core';
import type { DocLite, ItemLite, TextRow } from './data';
import { emptyExtras, type Action, type Extras, type Focus } from './extras';
import { searchTerms } from './intents';

/**
 * RUN 02 -- deterministic answers for the new capabilities (pure, no I/O, no model). Every fact comes from rows the caller could read
 * (RLS) and carries a per-item citation; suggestions are rules over those facts and are always in a section of kind 'suggestions'.
 * Nothing here writes: actions only OPEN existing UI (a prefilled "new task" dialog the caller must confirm, or a prepared question).
 */

const n = (k: number, one: string, few: string, many: string) => `${k} ${plural(k, one, few, many)}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const pragueKey = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const ITEM_KIND: Record<ItemLite['kind'], string> = { decision: 'Rozhodnutí', action_item: 'Úkol z porady', follow_up: 'Follow-up', risk: 'Riziko', blocker: 'Blokátor', open_question: 'Otevřená otázka' };
const STATE: Record<string, string> = { proposed: 'návrh, čeká na schválení', accepted: 'schváleno', applied: 'převedeno na úkol' };
const COMMIT_KINDS = new Set<ItemLite['kind']>(['action_item', 'follow_up']);

export interface Base { targets: ProjectBundle[]; allProjects: boolean; userId: string; today: string; question: string; editable: Set<string> }
export const scopeLabel = (b: Pick<Base, 'targets' | 'allProjects'>) => (b.allProjects
  ? `ve ${n(b.targets.length, 'dostupném projektu', 'dostupných projektech', 'dostupných projektech')}` : `v projektu ${b.targets[0]?.name ?? ''}`);

function finish(S: Sources, content: string[], extras: Extras, projectIds: string[]): Answer {
  return { kind: 'deterministic', content: content.join('\n'), sources: S.list, projectIds, extras };
}
const projectName = (targets: ProjectBundle[], id: string) => targets.find((b) => b.id === id)?.name ?? '';
const who = (i: ItemLite) => (i.assigneeName ? i.assigneeName : i.ownerText ? `${i.ownerText} (podle přepisu, neověřeno)` : 'bez řešitele');
const due = (i: ItemLite) => (i.dueDate ? `do ${fmtDay(i.dueDate)}` : i.dueText ? `${i.dueText} (podle přepisu, neověřeno)` : 'bez termínu');
const taskById = (targets: ProjectBundle[], id: string | null) => {
  if (!id) return null;
  for (const b of targets) { const t = b.tasks.get(id); if (t) return { b, t }; }
  return null;
};
/** An action item is still open unless its task is done (or it was turned into a comment). */
export function itemOpen(i: ItemLite, targets: ProjectBundle[]): boolean {
  if (!COMMIT_KINDS.has(i.kind) && i.kind !== 'risk' && i.kind !== 'blocker' && i.kind !== 'open_question') return i.state === 'proposed';
  if (i.state !== 'applied') return true;
  const t = taskById(targets, i.appliedCardId);
  return !!t && !t.t.done;
}

function itemLine(S: Sources, i: ItemLite, targets: ProjectBundle[], ev: Extras, withMeta = true): string {
  const ref = S.ref('item', i.id, i.projectId, i.text, i.meetingId ?? undefined);
  if (i.quote) ev.evidence.push({ n: S.num('item', i.id), quote: i.quote });
  const task = taskById(targets, i.appliedCardId);
  const meta = withMeta ? ` — ${COMMIT_KINDS.has(i.kind) ? `${who(i)}, ${due(i)}, ` : ''}${STATE[i.state] ?? i.state}` : '';
  return `- ${i.text} ${ref}${meta}${task ? ` (úkol ${task.t.title} ${S.ref('task', task.t.id, task.b.id, task.t.title)}${task.t.done ? ', hotovo' : ''})` : ''}`;
}

function taskAction(i: ItemLite, m: MeetingLite | null, b: Base): Action | null {
  if (i.state === 'applied' || !b.editable.has(i.projectId)) return null;
  const meta = [m ? `Z porady „${m.title}“ (${fmtDay(pragueKey(m.occurredAt))}).` : 'Ze závěrů porady.', i.assigneeName ? `Řešitel: ${i.assigneeName}.` : i.ownerText ? `Podle přepisu: ${i.ownerText} (neověřeno).` : '', i.dueDate ? `Termín: ${fmtDay(i.dueDate)}.` : ''];
  return { kind: 'create_task', projectId: i.projectId, projectName: projectName(b.targets, i.projectId), title: i.text.slice(0, 200), details: meta.filter(Boolean).join(' ') };
}

// ------------------------------------------------------------------ commitments ("Co jsme si domluvili minule?", "Kdo má splnit závazky?")

export function commitmentsAnswer(b: Base & { items: ItemLite[]; meeting: MeetingLite | null; openOnly: boolean }): Answer {
  const S = new Sources(); const ex = emptyExtras(); const out: string[] = [];
  if (b.openOnly) {
    const open = b.items.filter((i) => COMMIT_KINDS.has(i.kind) && itemOpen(i, b.targets));
    out.push(open.length
      ? `${cap(scopeLabel(b))} ${verb(open.length, 'je', 'jsou')} ${n(open.length, 'otevřený závazek', 'otevřené závazky', 'otevřených závazků')} z porad (úkoly a follow-upy, které ještě nejsou hotové):`
      : `${cap(scopeLabel(b))} není žádný otevřený závazek z porad.`);
    ex.sections.push({ title: 'Otevřené závazky', kind: 'facts', lines: open.slice(0, 15).map((i) => itemLine(S, i, b.targets, ex)) });
    if (open.length > 15) ex.sections[0].lines.push(`- … a dalších ${open.length - 15}.`);
    ex.actions.push(...open.map((i) => taskAction(i, null, b)).filter((a): a is Action => !!a).slice(0, 3));
    if (open.some((i) => !i.assigneeName)) ex.missing.push('U některých závazků řešitele nepotvrdil člověk: jméno pochází z přepisu porady (označeno „neověřeno“).');
    return finish(S, out, { ...ex, focus: { projectIds: [...new Set(open.map((i) => i.projectId))].slice(0, 5) } }, b.targets.map((t) => t.id));
  }
  const m = b.meeting;
  if (!m) return finish(S, [`${cap(scopeLabel(b))} jsem nenašel žádnou proběhlou poradu.`], ex, b.targets.map((t) => t.id));
  const mRef = S.ref('meeting', m.id, m.projectId, m.title);
  const mine = b.items.filter((i) => i.meetingId === m.id);
  const decisions = mine.filter((i) => i.kind === 'decision');
  const commits = mine.filter((i) => COMMIT_KINDS.has(i.kind));
  const open = commits.filter((i) => itemOpen(i, b.targets));
  const when = fmtTime(m.occurredAt);
  if (!mine.length) {
    out.push(`Porada ${m.title} ${mRef} (${when}) nemá uložené závěry z analýzy, takže o závazcích nic neříkám.`);
    ex.missing.push('Závěry porady (rozhodnutí, úkoly) vznikají analýzou přepisu a schválením v detailu porady.');
  } else {
    out.push(`Porada „${m.title}“ ${mRef} (${when}${b.allProjects ? `, projekt ${projectName(b.targets, m.projectId)}` : ''}): `
      + `${n(commits.length, 'závazek', 'závazky', 'závazků')} a ${n(decisions.length, 'rozhodnutí', 'rozhodnutí', 'rozhodnutí')}, z toho otevřené závazky: ${open.length}.`);
    if (decisions.length) ex.sections.push({ title: 'Rozhodnutí', kind: 'facts', lines: decisions.slice(0, 10).map((i) => itemLine(S, i, b.targets, ex)) });
    if (commits.length) ex.sections.push({ title: 'Závazky a kdo je má splnit', kind: 'facts', lines: commits.slice(0, 12).map((i) => itemLine(S, i, b.targets, ex)) });
    if (commits.some((i) => !i.assigneeName)) ex.missing.push('U některých závazků řešitele nepotvrdil člověk: jméno pochází z přepisu porady (označeno „neověřeno“).');
    if (mine.some((i) => i.state === 'proposed')) ex.missing.push('Položky „návrh“ zatím nikdo neschválil; berte je jako podklad, ne jako dohodu.');
    ex.actions.push(...open.map((i) => taskAction(i, m, b)).filter((a): a is Action => !!a).slice(0, 3));
  }
  ex.actions.push({ kind: 'ask', label: 'Připravit follow-up', question: 'Připrav mi follow-up z této porady.' });
  return finish(S, out, { ...ex, focus: { projectIds: [m.projectId], meetingId: m.id } }, [m.projectId]);
}

// ------------------------------------------------------------------ decisions / outstanding decisions

export function decisionsAnswer(b: Base & { items: ItemLite[]; meetings: Map<string, MeetingLite>; outstanding: boolean }): Answer {
  const S = new Sources(); const ex = emptyExtras(); const out: string[] = [];
  const pick = b.outstanding
    ? b.items.filter((i) => (i.kind === 'open_question' && i.state !== 'applied') || (i.kind === 'decision' && i.state === 'proposed'))
    : b.items.filter((i) => i.kind === 'decision' && (i.state === 'accepted' || i.state === 'applied'));
  const proposed = b.items.filter((i) => i.kind === 'decision' && i.state === 'proposed').length;
  out.push(b.outstanding
    ? (pick.length ? `${cap(scopeLabel(b))} ${verb(pick.length, 'je', 'jsou')} ${n(pick.length, 'nevyřešená položka', 'nevyřešené položky', 'nevyřešených položek')} (otevřené otázky a neschválené návrhy rozhodnutí):` : `${cap(scopeLabel(b))} není žádná otevřená otázka ani neschválený návrh rozhodnutí.`)
    : (pick.length ? `${cap(scopeLabel(b))} ${verb(pick.length, 'je', 'jsou')} ${n(pick.length, 'schválené rozhodnutí', 'schválená rozhodnutí', 'schválených rozhodnutí')} z porad${proposed ? `; dalších ${proposed} čeká na schválení` : ''}:` : `${cap(scopeLabel(b))} zatím není žádné schválené rozhodnutí z porad${proposed ? ` (${proposed} čeká na schválení)` : ''}.`));
  const byMeeting = new Map<string, ItemLite[]>();
  for (const i of pick) { const k = i.meetingId ?? ''; byMeeting.set(k, [...(byMeeting.get(k) ?? []), i]); }
  for (const [mid, list] of [...byMeeting.entries()].slice(0, 6)) {
    const m = b.meetings.get(mid);
    const title = m ? `${m.title} (${fmtDay(pragueKey(m.occurredAt))})` : 'Porada';
    if (m) S.ref('meeting', m.id, m.projectId, m.title);
    ex.sections.push({ title, kind: 'facts', lines: list.slice(0, 8).map((i) => itemLine(S, i, b.targets, ex)) });
  }
  if (!b.items.length) ex.missing.push('Rozhodnutí vznikají z analýzy porad a schválením v detailu porady; jiné zdroje rozhodnutí aplikace neeviduje.');
  return finish(S, out, { ...ex, focus: { projectIds: [...new Set(pick.map((i) => i.projectId))].slice(0, 5) } }, b.targets.map((t) => t.id));
}

// ------------------------------------------------------------------ risks, blockers, dependencies

export function risksAnswer(b: Base & { items: ItemLite[] }): Answer {
  const S = new Sources(); const ex = emptyExtras(); const out: string[] = [];
  const blocked: [ProjectBundle, TaskLite][] = [];
  let overdue = 0;
  for (const p of b.targets) for (const t of openTasks(p)) { if (t.blocked) blocked.push([p, t]); if (t.due && t.due < b.today) overdue += 1; }
  const risks = b.items.filter((i) => (i.kind === 'risk' || i.kind === 'blocker') && itemOpen(i, b.targets));
  out.push(`${cap(scopeLabel(b))} ${verb(blocked.length, 'je', 'jsou')} ${n(blocked.length, 'blokovaný úkol', 'blokované úkoly', 'blokovaných úkolů')}, ${n(overdue, 'úkol', 'úkoly', 'úkolů')} po termínu `
    + `a ${n(risks.length, 'otevřené riziko nebo blokátor', 'otevřená rizika nebo blokátory', 'otevřených rizik nebo blokátorů')} z porad.`);
  if (blocked.length) ex.sections.push({ title: 'Blokované úkoly (štítek Blokováno)', kind: 'facts', lines: blocked.slice(0, 10).map(([p, t]) => `- ${t.title} ${S.ref('task', t.id, p.id, t.title)}${b.allProjects ? ` (${p.name})` : ''}${t.assignees.length ? ` · řeší ${t.assignees.map((a) => a.name).join(', ')}` : ' · bez řešitele'}${t.due ? ` · termín ${fmtDay(t.due)}` : ''}`) });
  if (risks.length) ex.sections.push({ title: 'Rizika a blokátory z porad', kind: 'facts', lines: risks.slice(0, 10).map((i) => `- ${ITEM_KIND[i.kind]}: ${itemLine(S, i, b.targets, ex, false).slice(2)} · ${STATE[i.state]}`) });
  const weak = b.targets.filter((p) => p.facts.counts.total > 0 && p.facts.health.level !== 'healthy').sort((x, y) => x.facts.health.score - y.facts.health.score);
  if (weak.length && b.targets.length > 1) ex.sections.push({ title: 'Projekty s nejnižším skóre zdraví', kind: 'facts', lines: weak.slice(0, 5).map((p) => `- ${p.name} ${S.ref('project', p.id, p.id, p.name)}: ${p.facts.health.label}, ${p.facts.health.score}/100 – ${p.facts.health.reason}`) });
  const sug: string[] = [];
  if (blocked.length) sug.push(`Projděte s řešiteli blokované úkoly; důvod blokace aplikace nezná (začněte „${blocked[0][1].title}“ ${S.ref('task', blocked[0][1].id, blocked[0][0].id, blocked[0][1].title)}).`);
  if (risks.length) sug.push('Rizika z porad nejsou úkoly: rozhodněte, která z nich převést na úkol s řešitelem.');
  if (sug.length) ex.sections.push({ title: 'Doporučení', kind: 'suggestions', lines: sug.map((s) => `- ${s}`) });
  ex.missing.push('Závislosti mezi úkoly aplikace neeviduje; jako náhradu ukazuji úkoly se štítkem Blokováno a blokátory z porad.');
  return finish(S, out, { ...ex, focus: { projectIds: b.targets.slice(0, 5).map((t) => t.id) } }, b.targets.map((t) => t.id));
}

// ------------------------------------------------------------------ documents (metadata only)

const DOC_WORDS = /^(dokument|dokumentac|soubor|prilo|podklad|odkaz|docs?$|documentation|files?$|drive|google|kde|najdu|shrn)/;
export function documentsAnswer(b: Base & { docs: DocLite[] }): Answer {
  const S = new Sources(); const ex = emptyExtras();
  const terms = searchTerms(b.question).filter((t) => !DOC_WORDS.test(t) && !b.targets.some((p) => fold(p.name).includes(t)));
  const hit = terms.length ? b.docs.filter((d) => terms.some((t) => fold(d.name).includes(t.slice(0, Math.max(4, t.length - 2))))) : b.docs;
  const out = [hit.length
    ? `${cap(scopeLabel(b))} je připojeno ${n(hit.length, 'dokument', 'dokumenty', 'dokumentů')}${terms.length ? ` odpovídajících „${terms.join(', ')}“` : ''}:`
    : `${cap(scopeLabel(b))} není připojený žádný dokument${terms.length ? ` odpovídající „${terms.join(', ')}“` : ''}.`];
  ex.sections.push({ title: 'Připojené dokumenty', kind: 'facts', lines: hit.slice(0, 15).map((d) => {
    const t = taskById(b.targets, d.cardId);
    return `- ${d.name} ${S.ref('doc', d.id, d.projectId, d.name, d.cardId ?? undefined)} · ${t ? `u úkolu ${t.t.title}` : `u projektu ${projectName(b.targets, d.projectId)}`}${d.modifiedAt ? ` · změněno ${fmtDay(pragueKey(d.modifiedAt))}` : ''}`;
  }) });
  if (hit.length > 15) ex.sections[0].lines.push(`- … a dalších ${hit.length - 15}.`);
  ex.missing.push('Obsah dokumentů aplikace neukládá ani neprochází: vidím jen názvy, typ a místo připojení. Otevřete dokument přes úkol nebo projekt.');
  return finish(S, out, { ...ex, focus: { projectIds: [...new Set(hit.map((d) => d.projectId))].slice(0, 5) } }, b.targets.map((t) => t.id));
}

// ------------------------------------------------------------------ search (titles, descriptions, comments, meeting findings, meeting titles, doc names)

/** Char-by-char fold keeps indices aligned with the original text (Czech letters fold to exactly one char). */
function snippet(text: string, term: string, len = 160): string | null {
  const folded = [...text].map((c) => c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().charAt(0) || ' ').join('');
  const at = folded.indexOf(term);
  if (at < 0) return null;
  const chars = [...text];
  const from = Math.max(0, at - 50);
  return `${from > 0 ? '…' : ''}${chars.slice(from, from + len).join('').replace(/\s+/g, ' ').trim()}${from + len < chars.length ? '…' : ''}`;
}
const stem = (t: string) => (t.length > 6 ? t.slice(0, t.length - 2) : t.length > 4 ? t.slice(0, t.length - 1) : t);

export interface SearchHit { type: 'task' | 'comment' | 'item' | 'meeting' | 'doc'; id: string; projectId: string; label: string; quote: string | null; parentId?: string; score: number; at: string }

export function searchRows(terms: string[], rows: { tasks: TextRow[]; comments: TextRow[]; items: ItemLite[]; meetings: MeetingLite[]; docs: DocLite[] }): SearchHit[] {
  const stems = terms.map(stem);
  const score = (s: string) => { const f = fold(s); return stems.filter((t) => f.includes(t)).length; };
  const quote = (s: string) => { for (const t of stems) { const q = snippet(s, t); if (q) return q; } return null; };
  const need = Math.max(1, Math.ceil(stems.length / 2));
  const hits: SearchHit[] = [];
  for (const t of rows.tasks) { const sc = score(`${t.title} ${t.text}`); if (sc >= need) hits.push({ type: 'task', id: t.id, projectId: t.projectId, label: t.title, quote: quote(t.text) ?? null, score: sc + (score(t.title) ? 0.5 : 0), at: '' }); }
  for (const c of rows.comments) { const sc = score(c.text); if (sc >= need) hits.push({ type: 'comment', id: c.id, projectId: c.projectId, label: `Komentář u „${c.title}“${c.author ? ` (${c.author})` : ''}`, quote: quote(c.text), parentId: c.cardId, score: sc, at: c.createdAt ?? '' }); }
  for (const i of rows.items) { const sc = score(i.text); if (sc >= need) hits.push({ type: 'item', id: i.id, projectId: i.projectId, label: `${ITEM_KIND[i.kind]}: ${i.text}`, quote: i.quote, parentId: i.meetingId ?? undefined, score: sc, at: i.createdAt }); }
  for (const m of rows.meetings) { const sc = score(m.title); if (sc >= need) hits.push({ type: 'meeting', id: m.id, projectId: m.projectId, label: m.title, quote: null, score: sc, at: m.occurredAt }); }
  for (const d of rows.docs) { const sc = score(d.name); if (sc >= need) hits.push({ type: 'doc', id: d.id, projectId: d.projectId, label: d.name, quote: null, parentId: d.cardId ?? undefined, score: sc, at: d.modifiedAt ?? '' }); }
  return hits.sort((x, y) => y.score - x.score || (x.at < y.at ? 1 : -1));
}

const HIT_KIND = { task: 'Úkol', comment: 'Komentář', item: 'Z porady', meeting: 'Porada', doc: 'Dokument' } as const;
export function searchAnswer(b: Base & { hits: SearchHit[]; terms: string[] }): Answer {
  const S = new Sources(); const ex = emptyExtras();
  if (!b.terms.length) return { kind: 'limitation', content: 'Napište prosím, co mám hledat (např. „Co jsme řešili ohledně bezpečnosti?“).', sources: [], projectIds: [] };
  const top = b.hits.slice(0, 10);
  const out = [top.length
    ? `K „${b.terms.join(', ')}“ jsem ${scopeLabel(b)} našel ${n(b.hits.length, 'zmínku', 'zmínky', 'zmínek')}${b.hits.length > 10 ? ' (zobrazuji 10 nejrelevantnějších)' : ''}:`
    : `K „${b.terms.join(', ')}“ jsem ${scopeLabel(b)} nenašel žádnou zmínku v úkolech, komentářích, závěrech porad ani v názvech dokumentů.`];
  ex.sections.push({ title: 'Nalezené zmínky', kind: 'facts', lines: top.map((h) => {
    // comments cite their task (the record that opens); findings cite the item (opens its meeting)
    const ref = h.type === 'comment' ? S.ref('task', h.parentId!, h.projectId, h.label) : S.ref(h.type, h.id, h.projectId, h.label, h.parentId);
    const num = h.type === 'comment' ? S.num('task', h.parentId!) : S.num(h.type, h.id);
    if (h.quote) ex.evidence.push({ n: num, quote: h.quote });
    return `- ${HIT_KIND[h.type]}: ${h.label} ${ref}${b.allProjects ? ` (${projectName(b.targets, h.projectId)})` : ''}`;
  }) });
  ex.missing.push('Prohledávám názvy a popisy úkolů, komentáře, závěry porad, názvy porad a dokumentů. Celé přepisy porad ani obsah dokumentů neprohledávám.');
  return finish(S, out, { ...ex, focus: { projectIds: [...new Set(top.map((h) => h.projectId))].slice(0, 5) } }, b.targets.map((t) => t.id));
}

// ------------------------------------------------------------------ upcoming meetings / meetings in the day or week

export function meetingWindow(question: string, today: string): { from: string; to: string; label: string } {
  const q = fold(question);
  if (/\b(dnes|today)\b|dnesni/.test(q)) return { from: today, to: addDaysKey(today, 1), label: 'dnes' };
  if (/zitr|tomorrow/.test(q)) return { from: addDaysKey(today, 1), to: addDaysKey(today, 2), label: 'zítra' };
  if (/pristi tyden|next week/.test(q)) { const s = addDaysKey(endOfWeek(today), 1); return { from: s, to: addDaysKey(s, 7), label: 'příští týden' }; }
  if (/tyden|tydnu|week/.test(q)) return { from: today, to: addDaysKey(endOfWeek(today), 1), label: `do konce týdne (${fmtDay(endOfWeek(today))})` };
  return { from: today, to: addDaysKey(today, 8), label: 'v příštích 7 dnech' };
}

export function meetingLines(S: Sources, meetings: MeetingLite[], targets: ProjectBundle[], withProject: boolean): string[] {
  return meetings.map((m) => `- ${fmtTime(m.occurredAt)} · ${m.title} ${S.ref('meeting', m.id, m.projectId, m.title)}${withProject ? ` (${projectName(targets, m.projectId)})` : ''}`);
}

export function upcomingAnswer(b: Base & { meetings: MeetingLite[]; label: string }): Answer {
  const S = new Sources(); const ex = emptyExtras();
  const out = [b.meetings.length
    ? `${cap(b.label)} je ${scopeLabel(b)} naplánováno ${n(b.meetings.length, 'porada', 'porady', 'porad')}:`
    : `${cap(b.label)} není ${scopeLabel(b)} naplánovaná žádná porada.`];
  if (b.meetings.length) ex.sections.push({ title: 'Porady', kind: 'facts', lines: meetingLines(S, b.meetings.slice(0, 12), b.targets, b.allProjects) });
  if (b.meetings[0]) ex.actions.push({ kind: 'ask', label: 'Připravit briefing', question: `Připrav mě na poradu ${b.meetings[0].title}.` });
  ex.missing.push('Ukazuji porady uložené v ClearSpace. Soukromé události z vašeho Google Kalendáře sem nepatří.');
  const first = b.meetings[0];
  return finish(S, out, { ...ex, focus: first ? { projectIds: [first.projectId], meetingId: first.id } : { projectIds: b.targets.slice(0, 5).map((t) => t.id) } }, b.targets.map((t) => t.id));
}

// ------------------------------------------------------------------ meeting briefing

export interface BriefingInput extends Base {
  meeting: MeetingLite; project: ProjectBundle; previous: MeetingLite | null; previousSummary: string | null;
  items: ItemLite[]; docs: DocLite[]; meetingDocIds: Set<string>;
}

export function briefingAnswer(b: BriefingInput): Answer {
  const S = new Sources(); const ex = emptyExtras(); const p = b.project; const m = b.meeting;
  const mRef = S.ref('meeting', m.id, m.projectId, m.title); const pRef = S.ref('project', p.id, p.id, p.name);
  const day = pragueKey(m.occurredAt);
  const out = [`Briefing k poradě ${m.title} ${mRef} – ${fmtTime(m.occurredAt)}, projekt ${p.name} ${pRef}. Fakta jsou z dat aplikace; navržené otázky jsou doporučení.`];
  const f = p.facts;
  ex.sections.push({ title: 'Účel a stav projektu', kind: 'facts', lines: [
    `- Účel porady aplikace neeviduje; vycházím z názvu „${m.title}“ a z projektu.`,
    f.counts.total ? `- Projekt: ${f.health.label}, skóre zdraví ${f.health.score}/100 (${f.health.reason}); otevřené úkoly ${f.counts.active}, po termínu ${f.counts.overdue}, blokované ${f.counts.blocked} ${pRef}.` : `- Projekt zatím nemá aktivní úkoly ${pRef}.`,
  ] });
  if (b.previous) {
    const prevRef = S.ref('meeting', b.previous.id, b.previous.projectId, b.previous.title);
    const prev = b.items.filter((i) => i.meetingId === b.previous!.id);
    const lines = [`- Minulá porada: ${b.previous.title} ${prevRef} (${fmtTime(b.previous.occurredAt)}).`];
    for (const i of prev.filter((x) => x.kind === 'decision').slice(0, 5)) lines.push(itemLine(S, i, b.targets, ex));
    if (!prev.length) lines.push(b.previousSummary ? `- Uložené shrnutí (napsala ho dříve AI z přepisu): ${b.previousSummary.slice(0, 400)}` : '- Minulá porada nemá uložené závěry.');
    ex.sections.push({ title: 'Z minulé porady', kind: 'facts', lines });
  } else ex.missing.push('K projektu není žádná dřívější porada, briefing proto nemá „minulé závěry“.');
  const open = b.items.filter((i) => COMMIT_KINDS.has(i.kind) && itemOpen(i, b.targets));
  if (open.length) ex.sections.push({ title: 'Otevřené závazky', kind: 'facts', lines: open.slice(0, 8).map((i) => itemLine(S, i, b.targets, ex)) });
  const tasks = openTasks(p);
  const overdue = tasks.filter((t) => t.due && t.due < b.today).sort((x, y) => (x.due! < y.due! ? -1 : 1));
  const before = tasks.filter((t) => t.due && t.due >= b.today && t.due <= day).sort((x, y) => (x.due! < y.due! ? -1 : 1));
  const blocked = tasks.filter((t) => t.blocked);
  const tl = (t: TaskLite, why: string) => `- ${t.title} ${S.ref('task', t.id, p.id, t.title)} – ${why}${t.assignees.length ? ` · ${t.assignees.map((a) => a.name).join(', ')}` : ' · bez řešitele'}`;
  const taskLines = [...overdue.slice(0, 5).map((t) => tl(t, `po termínu od ${fmtDay(t.due!)}`)), ...blocked.filter((t) => !overdue.includes(t)).slice(0, 4).map((t) => tl(t, 'blokováno')),
    ...before.slice(0, 4).map((t) => tl(t, `termín ${fmtDay(t.due!)} (před poradou)`))];
  if (taskLines.length) ex.sections.push({ title: 'Úkoly k projednání', kind: 'facts', lines: taskLines });
  const risks = b.items.filter((i) => (i.kind === 'risk' || i.kind === 'blocker') && itemOpen(i, b.targets));
  if (risks.length) ex.sections.push({ title: 'Rizika a blokátory', kind: 'facts', lines: risks.slice(0, 5).map((i) => `- ${ITEM_KIND[i.kind]}: ${itemLine(S, i, b.targets, ex, false).slice(2)}`) });
  const questions = b.items.filter((i) => (i.kind === 'open_question' && i.state !== 'applied') || (i.kind === 'decision' && i.state === 'proposed'));
  if (questions.length) ex.sections.push({ title: 'Nevyřešené otázky a rozhodnutí', kind: 'facts', lines: questions.slice(0, 5).map((i) => itemLine(S, i, b.targets, ex)) });
  const docs = b.docs.filter((d) => b.meetingDocIds.has(d.id) || (d.projectId === p.id && !d.cardId));
  if (docs.length) ex.sections.push({ title: 'Podklady', kind: 'facts', lines: docs.slice(0, 6).map((d) => `- ${d.name} ${S.ref('doc', d.id, d.projectId, d.name, d.cardId ?? undefined)}${b.meetingDocIds.has(d.id) ? ' · připojeno k poradě' : ''}`) });

  // suggested questions: RULES over the facts above (labelled as suggestions in the UI)
  const sq: string[] = [];
  for (const t of blocked.slice(0, 2)) sq.push(`Co je potřeba k odblokování „${t.title}“ ${S.ref('task', t.id, p.id, t.title)}?`);
  for (const i of open.filter((x) => (x.dueDate && x.dueDate < b.today)).slice(0, 2)) sq.push(`Jaký je stav závazku „${i.text.slice(0, 80)}“ ${S.ref('item', i.id, i.projectId, i.text, i.meetingId ?? undefined)} (${who(i)})?`);
  for (const i of questions.slice(0, 2)) sq.push(`Rozhodneme dnes: „${i.text.slice(0, 100)}“ ${S.ref('item', i.id, i.projectId, i.text, i.meetingId ?? undefined)}?`);
  if (overdue.length > 2) sq.push(`Které z ${overdue.length} úkolů po termínu přeplánujeme a komu je přidělíme?`);
  if (!sq.length) sq.push('Jsou nějaké nové překážky, které v aplikaci zatím nejsou zapsané?');
  ex.sections.push({ title: 'Navržené otázky na poradu', kind: 'suggestions', lines: sq.map((s) => `- ${s}`) });
  ex.missing.push('Účastníky ani agendu porady aplikace neukládá; celý přepis minulé porady briefing nepoužívá.');
  ex.actions.push({ kind: 'ask', label: 'Kdo má otevřené závazky?', question: 'Kdo má splnit otevřené závazky z minulé porady?' });
  return finish(S, out, { ...ex, focus: { projectIds: [p.id], meetingId: m.id } }, [p.id]);
}

// ------------------------------------------------------------------ drafts (text only, never sent)

export interface Person { id: string; name: string }
/** A team member named in the question ("Petrovi", "pro Janu Novákovou"), among assignees of the target projects. */
export function mentionedPerson(question: string, targets: ProjectBundle[], items: ItemLite[]): Person | null {
  const qw = fold(question).split(/[^a-z]+/).filter((w) => w.length >= 3);
  const people = new Map<string, Person>();
  for (const b of targets) for (const t of b.tasks.values()) for (const a of t.assignees) people.set(a.id, { id: a.id, name: a.name });
  // a person known only from meeting findings (no task) gets a name id, URL-encoded so it survives the strict focus parse (no spaces)
  const known = new Set([...people.values()].map((p) => p.name));
  for (const i of items) if (i.assigneeName && !known.has(i.assigneeName)) { known.add(i.assigneeName); people.set(`n:${i.assigneeName}`, { id: `n:${encodeURIComponent(i.assigneeName)}`, name: i.assigneeName }); }
  const found = [...people.values()].filter((p) => fold(p.name).split(/[^a-z]+/).filter((w) => w.length >= 3)
        // Czech endings change the last vowel of short names too (Eva -> Evu, Petr -> Petrovi): compare the stem
    .some((w) => qw.some((x) => x === w || (x.startsWith(w.slice(0, w.length <= 4 ? w.length - 1 : Math.max(3, w.length - 2))) && x.length - w.length <= 3 && x.length >= w.length - 1))));
  const uniq = [...new Map(found.map((p) => [p.name, p])).values()];
  return uniq.length === 1 ? uniq[0] : null;
}

/** The person a previous draft was for (focus.personId): a member id of a task assignee, or a name id from meeting findings. */
export function personById(id: string, targets: ProjectBundle[]): Person | null {
  if (id.startsWith('n:')) { try { return { id, name: decodeURIComponent(id.slice(2)) }; } catch { return null; } }
  for (const b of targets) for (const t of b.tasks.values()) for (const a of t.assignees) if (a.id === id) return { id: a.id, name: a.name };
  return null;
}

/** Czech vocative of a first name for a greeting ("Ahoj Evo", "Ahoj Petře", "Ahoj Bobe"). A few ending rules, no dictionary: an ending
 *  the rules do not know keeps the nominative (RUN 03 evaluation: "Ahoj Eva," read unnaturally). */
export function vocative(name: string): string {
  const w = name.trim(), l = w.toLowerCase();
  if (!w || /[^\p{L}]/u.test(w) || /[eiíyýouůáéě]$/.test(l) || /ěk$/.test(l)) return w;   // Alice, Jiří, Hugo, Zdeněk: unchanged
  if (l.endsWith('a')) return `${w.slice(0, -1)}o`;                 // Eva -> Evo, Vera -> Vero
  if (l.endsWith('ek')) return `${w.slice(0, -2)}ku`;               // Marek -> Marku
  if (l.endsWith('el')) return `${w.slice(0, -2)}le`;               // Pavel -> Pavle
  if (/[^aeiouyáéíóúůý]r$/.test(l)) return `${w.slice(0, -1)}ře`;   // Petr -> Petře
  if (/[šžčřcjx]$/.test(l)) return `${w}i`;                         // Tomáš -> Tomáši, Ondřej -> Ondřeji
  if (/(k|h|g)$/.test(l)) return `${w}u`;                           // Dominik -> Dominiku
  return `${w}e`;                                                   // Bob -> Bobe, Jan -> Jane, Martin -> Martine
}

export function draftMessageAnswer(b: Base & { person: Person | null; items: ItemLite[]; short: boolean; formal: boolean }): Answer {
  const S = new Sources(); const ex = emptyExtras();
  const lim = b.short ? 3 : 6;
  const first = b.person?.name.split(' ')[0] ?? '';
  const facts: string[] = []; const body: string[] = [];
  const hi = b.formal ? 'Dobrý den,' : b.person ? `Ahoj ${vocative(first)},` : 'Ahoj všichni,';
  if (b.person) {
    const mine: [ProjectBundle, TaskLite][] = [];
    for (const p of b.targets) for (const t of openTasks(p)) if (t.assignees.some((a) => a.id === b.person!.id || a.name === b.person!.name)) mine.push([p, t]);
    const rank = (t: TaskLite) => (t.due && t.due < b.today ? 0 : t.blocked ? 1 : t.due && t.due <= addDaysKey(b.today, 7) ? 2 : 3);
    mine.sort((x, y) => rank(x[1]) - rank(y[1]) || (x[1].due ?? '9').localeCompare(y[1].due ?? '9'));
    const commits = b.items.filter((i) => COMMIT_KINDS.has(i.kind) && i.assigneeName === b.person!.name && itemOpen(i, b.targets));
    const shown = mine.filter(([, t]) => rank(t) < 3).slice(0, lim);
    for (const [p, t] of shown) {
      const why = t.due && t.due < b.today ? `po termínu od ${fmtDay(t.due)}` : t.blocked ? 'blokováno' : `termín ${fmtDay(t.due!)}`;
      body.push(`- ${t.title}${b.allProjects ? ` (${p.name})` : ''} – ${why}`);
      facts.push(`- ${t.title} ${S.ref('task', t.id, p.id, t.title)} – ${why}`);
    }
    for (const i of commits.slice(0, b.short ? 1 : 3)) { body.push(`- ${i.text} – ${due(i)} (závazek z porady)`); facts.push(itemLine(S, i, b.targets, ex)); }
    if (!body.length) return { kind: 'deterministic', content: `${b.person.name} nemá ${scopeLabel(b)} žádný úkol po termínu, blokovaný ani s termínem do 7 dnů, ani otevřený závazek z porad. Zprávu není z čeho sestavit.`, sources: [], projectIds: b.targets.map((t) => t.id), extras: { ...emptyExtras(), focus: { projectIds: b.targets.slice(0, 5).map((t) => t.id), personId: b.person.id } } };
  } else {
    const p = b.targets[0];
    const od = openTasks(p).filter((t) => t.due && t.due < b.today).sort((x, y) => (x.due! < y.due! ? -1 : 1));
    const soon = openTasks(p).filter((t) => t.due && t.due >= b.today && t.due <= addDaysKey(b.today, 7)).sort((x, y) => (x.due! < y.due! ? -1 : 1));
    for (const t of [...od.slice(0, lim), ...soon.slice(0, Math.max(0, lim - od.length))]) {
      const why = t.due! < b.today ? `po termínu od ${fmtDay(t.due!)}` : `termín ${fmtDay(t.due!)}`;
      body.push(`- ${t.title} – ${why}${t.assignees.length ? ` (${t.assignees.map((a) => a.name).join(', ')})` : ''}`);
      facts.push(`- ${t.title} ${S.ref('task', t.id, p.id, t.title)} – ${why}`);
    }
    if (!body.length) body.push('- Žádný úkol není po termínu a v příštích 7 dnech nic nekončí.');
  }
  const intro = b.short ? (b.person ? (b.formal ? 'co je teď potřeba:' : 'co teď hoří:') : `stav projektu ${b.targets[0].name}:`) : b.person ? (b.formal ? 'posílám přehled otevřených úkolů, u kterých je teď potřeba pozornost:' : 'posílám rychlý přehled tvých otevřených věcí, které teď hoří nebo brzy končí:')
    : (b.formal ? `posílám stav projektu ${b.targets[0].name}:` : `krátký stav projektu ${b.targets[0].name}:`);
  const close = b.short ? (b.formal ? 'Děkuji' : 'Díky') : b.formal ? 'Dejte mi prosím vědět, pokud je potřeba něco upřesnit nebo posunout termín.\n\nDěkuji' : (b.person ? 'Dej prosím vědět, jestli tě něco blokuje nebo je potřeba posunout termín.\n\nDíky' : 'Kdo potřebuje s něčím pomoct nebo posunout termín, ozvěte se prosím.\n\nDíky');
  ex.draft = { kind: 'message', ...(b.person ? { to: b.person.name } : {}), body: [hi, '', intro, ...body, '', close].join('\n') };
  ex.sections.push({ title: 'Z čeho koncept vychází', kind: 'facts', lines: facts });
  ex.actions.push({ kind: 'ask', label: 'Zkrátit', question: 'Zkrať tu zprávu.' }, { kind: 'ask', label: b.formal ? 'Méně formálně' : 'Formálněji', question: b.formal ? 'Napiš to méně formálně.' : 'Napiš to formálněji.' });
  const out = [`Koncept zprávy${b.person ? ` (adresát: ${b.person.name})` : ` týmu projektu ${b.targets[0].name}`}${b.short ? ' (zkrácený)' : ''}: ${n(body.length, 'položka', 'položky', 'položek')} z dat aplikace. Nic se neodesílá – text si zkopírujte a upravte.`];
  return finish(S, out, { ...ex, focus: { projectIds: b.targets.slice(0, 5).map((t) => t.id), ...(b.person ? { personId: b.person.id } : {}), draft: { kind: 'message', short: b.short, formal: b.formal } } }, b.targets.map((t) => t.id));
}

export function draftFollowUpAnswer(b: Base & { meeting: MeetingLite | null; items: ItemLite[]; next: MeetingLite | null; summary: string | null; short: boolean; formal: boolean; to?: Person | null }): Answer {
  const S = new Sources(); const ex = emptyExtras(); const m = b.meeting;
  if (!m) return { kind: 'deterministic', content: `${cap(scopeLabel(b))} jsem nenašel proběhlou poradu, ke které bych připravil follow-up.`, sources: [], projectIds: b.targets.map((t) => t.id) };
  const mRef = S.ref('meeting', m.id, m.projectId, m.title);
  const mine = b.items.filter((i) => i.meetingId === m.id);
  const lim = b.short ? 3 : 8;
  const decisions = mine.filter((i) => i.kind === 'decision' && i.state !== 'proposed').slice(0, lim);
  const pending = b.short ? [] : mine.filter((i) => i.kind === 'decision' && i.state === 'proposed').slice(0, 4);
  const tasks = mine.filter((i) => COMMIT_KINDS.has(i.kind)).slice(0, lim);
  const qs = b.short ? [] : mine.filter((i) => i.kind === 'open_question').slice(0, 4);
  if (!mine.length && !b.summary) return { kind: 'deterministic', content: `Porada ${m.title} ${mRef} nemá uložené závěry ani shrnutí, follow-up nemám z čeho sestavit.`, sources: S.list, projectIds: [m.projectId], extras: { ...emptyExtras(), missing: ['Spusťte analýzu porady a schvalte závěry v detailu porady.'], focus: { projectIds: [m.projectId], meetingId: m.id } } };
  const body = [b.formal ? 'Dobrý den,' : b.to ? `Ahoj ${vocative(b.to.name.split(' ')[0])},` : 'Ahoj všichni,', '', b.short ? `shrnutí porady „${m.title}“ (${fmtDay(pragueKey(m.occurredAt))}):` : `${b.formal ? 'děkuji za účast na poradě' : 'díky za poradu'} „${m.title}“ (${fmtDay(pragueKey(m.occurredAt))}). Shrnutí:`];
  const facts: string[] = [];
  const block = (title: string, list: ItemLite[], line: (i: ItemLite) => string) => {
    if (!list.length) return;
    body.push('', `${title}:`, ...list.map(line));
    facts.push(...list.map((i) => itemLine(S, i, b.targets, ex)));
  };
  block('Rozhodnutí', decisions, (i) => `- ${i.text}`);
  block('Ke schválení', pending, (i) => `- ${i.text}`);
  block('Úkoly', tasks, (i) => `- ${i.text} – ${i.assigneeName ?? i.ownerText ?? 'řešitel zatím neurčen'}${i.dueDate ? `, do ${fmtDay(i.dueDate)}` : ''}`);
  block('Otevřené otázky', qs, (i) => `- ${i.text}`);
  if (!mine.length && b.summary) body.push('', b.summary.slice(0, b.short ? 300 : 900));
  if (b.next && !b.short) { body.push('', `Další porada: ${b.next.title}, ${fmtTime(b.next.occurredAt)}.`); facts.push(`- Další porada: ${b.next.title} ${S.ref('meeting', b.next.id, b.next.projectId, b.next.title)}`); }
  // short = the facts only (same decisions / tasks / owners / dates), no next-meeting line and a one-word close
  body.push('', b.short ? (b.formal ? 'Děkuji' : 'Díky') : b.formal ? 'Pokud jsem něco vynechal(a), dejte mi prosím vědět.\n\nDěkuji' : 'Kdyby něco chybělo nebo nesedělo, napište.\n\nDíky');
  ex.draft = { kind: 'follow_up', ...(b.to ? { to: b.to.name } : {}), subject: `Shrnutí porady: ${m.title} (${fmtDay(pragueKey(m.occurredAt))})`, body: body.join('\n') };
  if (facts.length) ex.sections.push({ title: 'Z čeho koncept vychází', kind: 'facts', lines: facts });
  if (!mine.length) ex.missing.push('Porada nemá schválené závěry; text vychází z uloženého shrnutí, které dříve napsala AI z přepisu.');
  if (tasks.some((i) => !i.assigneeName)) ex.missing.push('Některé řešitele nepotvrdil člověk (jméno pochází z přepisu).');
  ex.actions.push({ kind: 'ask', label: 'Zkrátit', question: 'Zkrať tu zprávu.' }, { kind: 'ask', label: b.formal ? 'Méně formálně' : 'Formálněji', question: b.formal ? 'Napiš to méně formálně.' : 'Napiš to formálněji.' });
  return finish(S, [`Koncept follow-upu k poradě ${m.title} ${mRef}${b.to ? ` (adresát: ${b.to.name})` : ''}${b.short ? ' (zkrácený)' : ''}. Nic se neodesílá – text si zkopírujte a upravte.`],
    { ...ex, focus: { projectIds: [m.projectId], meetingId: m.id, ...(b.to ? { personId: b.to.id } : {}), draft: { kind: 'follow_up', short: b.short, formal: b.formal } } }, [m.projectId]);
}

// ------------------------------------------------------------------ people: who owns what, team in progress, waiting for completion, my overdue

export function peopleAnswer(b: Base & { mode: 'owners' | 'team' | 'review' }): Answer {
  const S = new Sources(); const ex = emptyExtras();
  const pick = (t: TaskLite) => (b.mode === 'owners' ? true : b.mode === 'team' ? t.stage === 'doing' || t.stage === 'review' : t.stage === 'review' || t.stage === 'doing');
  const per = new Map<string, { name: string; rows: [ProjectBundle, TaskLite][] }>();
  const none: [ProjectBundle, TaskLite][] = [];
  for (const p of b.targets) for (const t of openTasks(p).filter(pick)) {
    if (!t.assignees.length) { none.push([p, t]); continue; }
    for (const a of t.assignees) { const e = per.get(a.id) ?? { name: a.name, rows: [] }; e.rows.push([p, t]); per.set(a.id, e); }
  }
  const total = new Set([...per.values()].flatMap((e) => e.rows.map(([, t]) => t.id))).size + none.length;
  const what = b.mode === 'owners' ? 'otevřených úkolů' : b.mode === 'team' ? 'rozpracovaných úkolů (sloupce v práci a ke kontrole)' : 'úkolů čekajících na dokončení (v práci a ke kontrole)';
  const out = [total ? `${cap(scopeLabel(b))} ${verb(total, 'je', 'jsou')} ${total} ${what}; podle řešitelů:` : `${cap(scopeLabel(b))} není žádný z ${what}.`];
  if (b.mode === 'review') {
    const rv = b.targets.flatMap((p) => openTasks(p).filter((t) => t.stage === 'review').map((t) => [p, t] as [ProjectBundle, TaskLite]));
    if (rv.length) ex.sections.push({ title: 'Ke kontrole', kind: 'facts', lines: rv.slice(0, 10).map(([p, t]) => `- ${t.title} ${S.ref('task', t.id, p.id, t.title)}${b.allProjects ? ` (${p.name})` : ''} · ${t.assignees.map((a) => a.name).join(', ') || 'bez řešitele'}`) });
  }
  const rows = [...per.values()].sort((x, y) => y.rows.length - x.rows.length || x.name.localeCompare(y.name, 'cs')).slice(0, 10);
  if (rows.length) ex.sections.push({ title: b.mode === 'owners' ? 'Kdo co má na starosti' : 'Na čem tým pracuje', kind: 'facts', lines: rows.map((r) => {
    const ts = r.rows.sort((x, y) => (x[1].due ?? '9').localeCompare(y[1].due ?? '9')).slice(0, 3).map(([p, t]) => `${t.title} ${S.ref('task', t.id, p.id, t.title)}${t.due && t.due < b.today ? ' (po termínu)' : ''}`);
    return `- ${r.name} (${r.rows.length}): ${ts.join('; ')}${r.rows.length > 3 ? '; …' : ''}`;
  }) });
  if (none.length) ex.sections.push({ title: 'Bez řešitele', kind: 'facts', lines: none.slice(0, 6).map(([p, t]) => `- ${t.title} ${S.ref('task', t.id, p.id, t.title)}${b.allProjects ? ` (${p.name})` : ''}`) });
  if (b.mode !== 'owners' && !b.targets.some((p) => [...p.tasks.values()].some((t) => t.stage === 'doing' || t.stage === 'review'))) ex.missing.push('Projekty nemají sloupce s rolí „v práci“ nebo „ke kontrole“, rozpracovanost proto nejde určit.');
  return finish(S, out, { ...ex, focus: { projectIds: b.targets.slice(0, 5).map((t) => t.id) } }, b.targets.map((t) => t.id));
}

export function myOverdueAnswer(b: Base): Answer {
  const S = new Sources(); const ex = emptyExtras();
  const mine: [ProjectBundle, TaskLite][] = [];
  for (const p of b.targets) for (const t of openTasks(p)) if (t.assignees.some((a) => a.profileId === b.userId)) mine.push([p, t]);
  const od = mine.filter(([, t]) => t.due && t.due < b.today).sort((x, y) => (x[1].due! < y[1].due! ? -1 : 1));
  const today = mine.filter(([, t]) => t.due === b.today);
  const out = [od.length ? `Máte ${n(od.length, 'úkol', 'úkoly', 'úkolů')} po termínu ${scopeLabel(b)}${today.length ? ` a ${today.length} s termínem dnes` : ''}:` : `Nemáte žádný úkol po termínu ${scopeLabel(b)}${today.length ? `; dnes končí ${n(today.length, 'úkol', 'úkoly', 'úkolů')}` : ''}.`];
  const line = ([p, t]: [ProjectBundle, TaskLite]) => `- ${t.title} ${S.ref('task', t.id, p.id, t.title)}${b.allProjects ? ` (${p.name})` : ''} – termín ${fmtDay(t.due!)}${t.blocked ? ' · blokováno' : ''}`;
  if (od.length) ex.sections.push({ title: 'Po termínu', kind: 'facts', lines: od.slice(0, 12).map(line) });
  if (today.length) ex.sections.push({ title: 'Termín dnes', kind: 'facts', lines: today.slice(0, 8).map(line) });
  if (!mine.length) ex.missing.push('Nejste uveden(a) jako řešitel žádného otevřeného úkolu (úkoly se přiřazují v detailu úkolu).');
  return finish(S, out, { ...ex, focus: { projectIds: [...new Set(od.map(([p]) => p.id))].slice(0, 5) } }, b.targets.map((t) => t.id));
}

export function helpAnswer(): Answer {
  const ex = emptyExtras();
  ex.sections.push({ title: 'Na co se můžete zeptat', kind: 'facts', lines: [
    '- Priority a termíny: „Co bych měl dnes prioritně řešit?“, „Jaké mám úkoly po termínu?“, „Co mě čeká tento týden?“',
    '- Projekty a tým: „Jak je na tom projekt …?“, „Co blokuje projekt?“, „Na čem pracuje tým?“, „Co se změnilo od poslední porady?“',
    '- Porady: „Co jsme si domluvili na poslední poradě?“, „Jaká rozhodnutí jsme schválili?“, „Připrav mě na zítřejší poradu.“',
    '- Hledání: „Co jsme řešili ohledně bezpečnosti?“, „Kde najdu dokumentaci k projektu?“',
    '- Zprávy: „Připrav zprávu pro …“, „Připrav mi follow-up“, potom „Zkrať tu zprávu.“ (nic se neodesílá)',
  ] });
  ex.missing.push('Rozumím česky i anglicky, odpovídám česky. Obsah dokumentů, e-maily ani celé přepisy porad neprocházím.');
  ex.actions.push({ kind: 'ask', label: 'Priority dne', question: 'Co bych měl dnes prioritně řešit?' }, { kind: 'ask', label: 'Příprava na poradu', question: 'Připrav mě na nejbližší poradu.' });
  return { kind: 'deterministic', content: 'Odpovídám z dat projektů, ke kterým máte přístup, a u každého údaje uvádím zdroj. Nic neměním ani neodesílám.', sources: [], projectIds: [], extras: ex };
}

/** Prepared follow-up chips for the classic intents (multi-turn showcase; only questions, never actions). */
export function followUpChips(intent: string): Action[] {
  const ask = (label: string, question: string): Action => ({ kind: 'ask', label, question });
  switch (intent) {
    case 'status': case 'summary': return [ask('A co termíny?', 'A co termíny?'), ask('Kdo to má na starosti?', 'Kdo to má na starosti?'), ask('Co to blokuje?', 'Co projekt blokuje?')];
    case 'deadlines': case 'week': case 'my_overdue': return [ask('Kdo to má na starosti?', 'Kdo to má na starosti?'), ask('Připravit zprávu týmu', 'Připrav zprávu týmu.')];
    case 'attention': return [ask('Co je blokuje?', 'Co blokuje tyto projekty?')];
    case 'last_meeting': return [ask('Co jsme si domluvili?', 'A co jsme si domluvili minule?'), ask('Follow-up', 'Připrav mi follow-up.')];
    case 'focus': case 'daily_brief': return [ask('Porady dnes', 'Jaké mám dnes porady?')];
    default: return [];
  }
}

export type { Focus };

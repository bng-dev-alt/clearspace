'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { CheckSquare, CalendarClock, Folder, ChevronDown, ArrowUpRight, FileText, MessageSquareQuote, Copy, Check, Plus, CornerDownRight } from 'lucide-react';
import { plural } from '../../lib/plural';
import { sourceHref, type AssistantMessage, type AssistantSourceRef } from '../../services/assistantService';
import {
  formatAnalysisTime, formatDay, pragueDay, relativeDue,
  type BriefGroup, type BriefRow, type StructuredAnswer,
} from '../../lib/assistant/structured';
import type { Action, Extras, Section } from '../../lib/assistant/extras';

/**
 * One assistant turn: (1) short answer, (2) structured working output when the server produced one, (3) recommended procedure,
 * (4) sources and context. Read-only: every row is a plain link to the existing detail page; nothing here changes data.
 */
const KIND_LABEL: Record<string, string> = {
  deterministic: 'Spočítáno z dat aplikace',
  ai: 'Interpretace AI z ověřených dat · odkazy ověřil server',
  clarify: 'Upřesnění',
  limitation: 'Omezení',
};
const SOURCE_ICON = { project: Folder, task: CheckSquare, meeting: CalendarClock, item: MessageSquareQuote, doc: FileText } as const;
const SOURCE_TITLE = { project: 'Projekty', task: 'Úkoly', meeting: 'Porady', item: 'Závěry porad', doc: 'Dokumenty' } as const;
const SOURCE_ORDER = ['project', 'task', 'meeting', 'item', 'doc'] as const;
const FIRST_VIEW = 5;

type Ref = Pick<AssistantSourceRef, 'type' | 'id' | 'projectId'>;
const href = (r: Ref) => sourceHref({ ...r, n: 0, label: '' });

/** Text with `[n]` citations: kept as small superscript links that open the cited item directly (no list of numbers to cross-reference). */
function Cited({ text, sources }: { text: string; sources: AssistantSourceRef[] }) {
  const parts = text.split(/(\[\d+\])/g);
  return (
    <>
      {parts.map((p, i) => {
        const m = /^\[(\d+)\]$/.exec(p);
        if (!m) return <React.Fragment key={i}>{p}</React.Fragment>;
        const s = sources.find((x) => x.n === Number(m[1]));
        if (!s) return null;
        return <sup key={i} className="as-cite"><Link href={sourceHref(s)} title={s.label} aria-label={`Zdroj: ${s.label}`}>{m[1]}</Link></sup>;
      })}
    </>
  );
}
/** Plain paragraphs; "- " lines become a list (per-item citations stay on each item). */
function CitedText({ text, sources }: { text: string; sources: AssistantSourceRef[] }) {
  const lines = text.split('\n').filter((l) => l.trim());
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = () => { if (list.length) blocks.push(<ul key={`l${blocks.length}`} className="as-list">{list.map((l, i) => <li key={i}><Cited text={l} sources={sources} /></li>)}</ul>); list = []; };
  for (const l of lines) {
    if (/^\s*- /.test(l)) { list.push(l.replace(/^\s*- /, '')); continue; }
    flush(); blocks.push(<p key={`p${blocks.length}`} className="as-text"><Cited text={l} sources={sources} /></p>);
  }
  flush();
  return <>{blocks}</>;
}

export function AssistantAnswer({ m, onAsk, busy }: { m: AssistantMessage; onAsk?: (q: string) => void; busy?: boolean }) {
  const s = m.structured ?? null;
  const e = m.extras ?? null;
  const used = collectSources(m.sources, s);
  // a deterministic answer with a structured block shows only its short lead; the long text list is replaced by the rows
  const text = s && m.kind === 'deterministic' ? s.lead : m.content;
  const findings = e?.sections.filter((x) => x.kind !== 'suggestions') ?? [];
  const steps = e?.sections.filter((x) => x.kind === 'suggestions') ?? [];
  return (
    <div className={`as-answer as-kind--${m.kind}`} data-testid="assistant-answer" data-kind={m.kind} data-structured={s ? 'true' : 'false'} data-showcase={e?.showcase ? 'true' : undefined}>
      <span className="as-kind">{e?.showcase ? 'Demo · spočítáno z ukázkových dat' : KIND_LABEL[m.kind] ?? ''}</span>
      <div className="as-direct"><CitedText text={text} sources={m.sources} /></div>
      {s?.aiNote && <p className="as-note" role="note" data-testid="assistant-ai-note">{s.aiNote}</p>}
      {findings.map((x) => <SectionView key={x.title} x={x} sources={m.sources} />)}
      {s && <Briefing s={s} />}
      {s && s.recommendations.length > 0 && <Recommendations s={s} />}
      {steps.map((x) => <SectionView key={x.title} x={x} sources={m.sources} />)}
      {e?.draft && <DraftView d={e.draft} />}
      {e && e.actions.length > 0 && <Actions actions={e.actions} onAsk={onAsk} busy={busy} />}
      {e && (e.missing.length > 0 || e.dropped) && (
        <section className="as-missing" aria-label="Co v datech chybí" data-testid="assistant-missing">
          <h3 className="as-h">Co v datech chybí</h3>
          <ul className="as-list as-fine">{e.missing.map((t) => <li key={t}>{t}</li>)}
            {e.dropped ? <li>{e.dropped} {plural(e.dropped, 'věta AI byla vynechána', 'věty AI byly vynechány', 'vět AI bylo vynecháno')}, protože ji citované zdroje nepotvrdily.</li> : null}</ul>
        </section>
      )}
      <SourcesBlock used={used} s={s} createdAt={m.createdAt} open={m.kind === 'clarify'} evidence={evidenceFor(m, e)} />
    </div>
  );
}

// ------------------------------------------------------------------ RUN 02 sections, draft, actions

function SectionView({ x, sources }: { x: Section; sources: AssistantSourceRef[] }) {
  const tag = x.kind === 'ai' ? (x.title.startsWith('Ukázka') ? 'Ukázka · v ostrém provozu formuluje AI z ověřených dat, v demu připraveno pravidly bez volání AI' : 'AI interpretace · každou větu ověřil server proti citovaným zdrojům')
    : x.kind === 'suggestions' ? 'Doporučení, ne ověřená skutečnost' : null;
  return (
    <section className={`as-sec as-sec--${x.kind}`} aria-label={x.title} data-testid={`assistant-section-${x.kind}`}>
      <h3 className="as-h">{x.title}</h3>
      {tag && <p className="as-fine">{tag}</p>}
      <CitedText text={x.lines.join('\n')} sources={sources} />
    </section>
  );
}

function DraftView({ d }: { d: NonNullable<Extras['draft']> }) {
  const [copied, setCopied] = useState(false);
  const text = `${d.subject ? `Předmět: ${d.subject}\n\n` : ''}${d.body}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); window.setTimeout(() => setCopied(false), 1800); } catch { setCopied(false); }
  };
  return (
    <section className="as-draft" aria-label="Koncept zprávy" data-testid="assistant-draft">
      <div className="as-draft__head">
        <h3 className="as-h">{d.kind === 'follow_up' ? 'Koncept follow-upu' : 'Koncept zprávy'}{d.to ? ` · pro ${d.to}` : ''}</h3>
        <button type="button" className="as-chip-btn" onClick={copy} data-testid="assistant-draft-copy" aria-live="polite">
          {copied ? <><Check size={12} aria-hidden="true" /> Zkopírováno</> : <><Copy size={12} aria-hidden="true" /> Kopírovat</>}
        </button>
      </div>
      {d.subject && <p className="as-draft__subj"><b>Předmět:</b> {d.subject}</p>}
      <pre className="as-draft__body">{d.body}</pre>
      <p className="as-fine">Nic se neodesílá. Text si zkopírujte, upravte a pošlete sami.</p>
    </section>
  );
}

const newTaskHref = (a: Extract<Action, { kind: 'create_task' }>) =>
  `/projects/${encodeURIComponent(a.projectId)}?view=board&newTask=${encodeURIComponent(a.title)}${a.details ? `&newTaskDetails=${encodeURIComponent(a.details)}` : ''}`;

function Actions({ actions, onAsk, busy }: { actions: Action[]; onAsk?: (q: string) => void; busy?: boolean }) {
  const tasks = actions.filter((a): a is Extract<Action, { kind: 'create_task' }> => a.kind === 'create_task');
  const asks = actions.filter((a): a is Extract<Action, { kind: 'ask' }> => a.kind === 'ask');
  return (
    <section className="as-actions" aria-label="Navržené akce" data-testid="assistant-actions">
      {tasks.length > 0 && (
        <>
          <h3 className="as-h">Navržené úkoly</h3>
          <p className="as-fine">Otevře se formulář nové karty s předvyplněným textem; nic se neuloží, dokud ho nepotvrdíte.</p>
          <ul className="as-list">
            {tasks.map((a) => (
              <li key={`${a.projectId}-${a.title}`}>
                <Link href={newTaskHref(a)} className="as-recs__go" data-testid="assistant-action-task"><Plus size={12} aria-hidden="true" /> Vytvořit úkol</Link>{' '}
                <span>{a.title}</span> <span className="as-fine">({a.projectName})</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {asks.length > 0 && onAsk && (
        <div className="as-followups" role="group" aria-label="Navazující otázky">
          {asks.map((a) => (
            <button key={a.question} type="button" className="as-suggestion as-suggestion--sm" disabled={busy} onClick={() => onAsk(a.question)} data-testid="assistant-action-ask">
              <CornerDownRight size={12} aria-hidden="true" /> {a.label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** Evidence quotes keyed by source (type:id), resolved through the answer's own numbering. */
function evidenceFor(m: AssistantMessage, e: Extras | null): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const q of e?.evidence ?? []) {
    const s = m.sources.find((x) => x.n === q.n);
    if (s) out.set(`${s.type}:${s.id}`, [...(out.get(`${s.type}:${s.id}`) ?? []), q.quote].slice(0, 2));
  }
  return out;
}

// ------------------------------------------------------------------ briefing

function Briefing({ s }: { s: StructuredAnswer }) {
  const [today] = useState(() => pragueDay());
  const onlyProject = s.focus === 'projects' && s.groups.reduce((k, g) => k + g.rows.length, 0) === 1;
  const scope = s.scope.kind === 'all' ? `Všechny dostupné projekty (${s.scope.projects})` : `Projekt ${s.scope.projectName ?? ''}`.trim();
  return (
    <section className="as-brief" aria-label="Přehled z dat aplikace" data-testid="assistant-briefing">
      <div className="as-brief__head">
        <h3 className="as-h">Přehled</h3>
        <span className="as-chip" data-testid="assistant-scope-chip">{scope}</span>
      </div>
      <dl className="as-ind" data-testid="assistant-indicators">
        {s.indicators.map((i) => (
          <div key={i.key} className={`as-ind__item as-tone--${i.tone ?? 'neutral'}`} title={i.hint}>
            <dt className="as-ind__l">{i.label}</dt>
            <dd className="as-ind__n">{i.value}</dd>
          </div>
        ))}
      </dl>
      <p className="as-fine">Počty jsou spočítané z dat úkolů, ne odhadnuté AI.{s.today !== today && ` Přehled je z ${formatDay(s.today, true)}; od té doby se údaje mohly změnit (data „před/za“ jsou počítána k dnešku).`}</p>
      {s.groups.length === 0 && <p className="as-empty-note" data-testid="assistant-brief-empty">V tomto přehledu není žádná položka.</p>}
      {s.groups.map((g, idx) => <Group key={g.key} g={g} today={today} startOpen={!g.collapsed && idx < 2} soleProject={onlyProject} />)}
      {s.notes.map((n) => <p key={n} className="as-fine">{n}</p>)}
    </section>
  );
}

function Group({ g, today, startOpen, soleProject }: { g: BriefGroup; today: string; startOpen: boolean; soleProject: boolean }) {
  const [all, setAll] = useState(false);
  const rows = all ? g.rows : g.rows.slice(0, FIRST_VIEW);
  return (
    <details className="as-group" open={startOpen} data-testid={`assistant-group-${g.key}`}>
      <summary className="as-group__sum">
        <ChevronDown size={14} aria-hidden="true" className="as-group__chev" />
        <span className="as-group__t">{g.title}</span>
        <span className="as-group__n">{g.total}</span>
      </summary>
      {g.hint && <p className="as-fine as-group__hint">{g.hint}</p>}
      <ul className="as-rows">
        {rows.map((r) => <li key={`${r.type}-${r.id}`}><Row r={r} today={today} open={soleProject} /></li>)}
      </ul>
      {g.rows.length > FIRST_VIEW && !all && (
        <button type="button" className="as-more" onClick={() => setAll(true)}>Zobrazit dalších {g.rows.length - FIRST_VIEW}</button>
      )}
      {all && g.rows.length > FIRST_VIEW && <button type="button" className="as-more" onClick={() => setAll(false)}>Zobrazit méně</button>}
      {g.total > g.rows.length && <p className="as-fine">Zobrazeno {g.rows.length} z {g.total}.</p>}
    </details>
  );
}

function Due({ due, today }: { due: string; today: string }) {
  const cls = due < today ? 'as-due as-due--over' : 'as-due';
  return <span className={cls}><time dateTime={due}>{formatDay(due, due.slice(0, 4) !== today.slice(0, 4))}</time><span className="as-due__rel">{relativeDue(due, today)}</span></span>;
}

function Row({ r, today, open }: { r: BriefRow; today: string; open: boolean }) {
  if (r.type === 'task') {
    return (
      <div className="as-row" data-testid="assistant-row-task">
        <CheckSquare size={14} className="as-row__ico" aria-hidden="true" />
        <div className="as-row__main">
          <Link href={href(r)} className="as-row__title" data-testid="assistant-row-link">{r.title}</Link>
          <div className="as-row__meta">
            {r.projectName && <span>{r.projectName}</span>}
            {r.assignees && r.assignees.length > 0 && <span>{r.assignees.join(', ')}</span>}
            {r.assignees === undefined && <span>bez řešitele</span>}
          </div>
        </div>
        <div className="as-row__side">
          {r.due ? <Due due={r.due} today={today} /> : <span className="as-due as-due--none">bez termínu</span>}
          {(r.blocked || r.priority === 'High') && (
            <span className="as-flags">
              {r.blocked && <span className="as-flag as-flag--warn" title="Úkol má v aplikaci štítek Blokováno">Blokováno</span>}
              {r.priority === 'High' && <span className="as-flag" title="Priorita nastavená u úkolu">Vysoká priorita</span>}
            </span>
          )}
        </div>
      </div>
    );
  }
  const c = r.counts;
  const tone = r.health?.level === 'risk' ? 'danger' : r.health?.level === 'attention' ? 'warning' : 'neutral';
  const kids = r.children ?? [];
  return (
    <div className="as-row as-row--project" data-testid="assistant-row-project">
      <Folder size={14} className="as-row__ico" aria-hidden="true" />
      <div className="as-row__main">
        <Link href={href(r)} className="as-row__title" data-testid="assistant-row-link">{r.title}</Link>
        <div className="as-row__meta">
          {r.health ? <span className={`as-health as-tone--${tone}`}>{r.health.label} · {r.health.score}/100</span> : <span>bez dostatku dat</span>}
          {c && c.open > 0 && <span>{c.open} {plural(c.open, 'otevřený úkol', 'otevřené úkoly', 'otevřených úkolů')}</span>}
          {c && c.overdue > 0 && <span className="as-over">{c.overdue} po termínu</span>}
          {c && c.dueSoon > 0 && <span>{c.dueSoon} brzy</span>}
          {c && c.blocked > 0 && <span className="as-warn">{c.blocked} blokované</span>}
        </div>
        {r.health?.reason && <p className="as-row__why">Důvod skóre: {r.health.reason}</p>}
        {r.nextDue && <p className="as-row__why">Nejbližší termín: {formatDay(r.nextDue.due, true)} ({relativeDue(r.nextDue.due, today)}) – {r.nextDue.title}</p>}
        {kids.length > 0 && (
          <details className="as-kids" open={open}>
            <summary>Úkoly k řešení ({kids.length})</summary>
            <ul className="as-rows as-rows--nested">{kids.map((k) => <li key={k.id}><Row r={k} today={today} open={false} /></li>)}</ul>
          </details>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ recommended procedure

function Recommendations({ s }: { s: StructuredAnswer }) {
  return (
    <section className="as-recs" aria-labelledby="as-recs-h" data-testid="assistant-recommendations">
      <h3 className="as-h" id="as-recs-h">Doporučený postup</h3>
      <p className="as-fine">Návrh podle pravidel aplikace nad ověřenými údaji výše – je to doporučení, ne ověřená skutečnost.</p>
      <ol className="as-recs__list">
        {s.recommendations.map((r, i) => (
          <li key={i}>
            <span className="as-recs__t">{r.text}</span>
            {r.reason && <span className="as-recs__why">{r.reason}</span>}
            {r.ref && <Link href={href(r.ref)} className="as-recs__go">Otevřít <ArrowUpRight size={12} aria-hidden="true" /><span className="sr-only"> {r.ref.label}</span></Link>}
          </li>
        ))}
      </ol>
    </section>
  );
}

// ------------------------------------------------------------------ sources and context

/** Sources actually used: the cited ones plus every item shown in the structured rows, de-duplicated. */
function collectSources(cited: AssistantSourceRef[], s: StructuredAnswer | null): AssistantSourceRef[] {
  const out = new Map<string, AssistantSourceRef>();
  const add = (type: AssistantSourceRef['type'], id: string, projectId: string, label: string, parentId?: string) => {
    if (!out.has(`${type}:${id}`)) out.set(`${type}:${id}`, { n: out.size + 1, type, id, projectId, label, ...(parentId ? { parentId } : {}) });
  };
  for (const c of cited) add(c.type, c.id, c.projectId, c.label, c.parentId);
  const walk = (r: BriefRow) => { add(r.type, r.id, r.projectId, r.title); r.children?.forEach(walk); };
  s?.groups.forEach((g) => g.rows.forEach(walk));
  return [...out.values()];
}

function SourcesBlock({ used, s, createdAt, open, evidence }: { used: AssistantSourceRef[]; s: StructuredAnswer | null; createdAt: string; open: boolean; evidence: Map<string, string[]> }) {
  const when = formatAnalysisTime(s?.generatedAt ?? createdAt);
  if (!used.length && !s && !when) return null;
  const types = SOURCE_ORDER.filter((t) => used.some((u) => u.type === t));
  return (
    <details className="as-src" open={open} data-testid="assistant-sources">
      <summary className="as-src__sum">
        <ChevronDown size={14} aria-hidden="true" className="as-group__chev" />
        <span>Zdroje a kontext</span>
        <span className="as-src__count">{used.length} {plural(used.length, 'zdroj', 'zdroje', 'zdrojů')}</span>
      </summary>
      <dl className="as-src__meta">
        {s && <><dt>Rozsah</dt><dd>{s.scope.kind === 'all' ? `všechny dostupné projekty (${s.scope.projects})` : `projekt ${s.scope.projectName ?? ''}`} · {s.scope.openTasks} otevřených úkolů{s.scope.windowEnd ? ` · termíny do ${formatDay(s.scope.windowEnd, true)}` : ''}</dd></>}
        {when && <><dt>Analýza</dt><dd>{when} <span className="as-fine">(Europe/Prague{s ? `, termíny porovnané s dnem ${formatDay(s.today, true)}` : ''})</span></dd></>}
        {s && <><dt>Jak se počítá</dt><dd><ul className="as-src__how">{s.indicators.map((i) => <li key={i.key}><b>{i.label}:</b> {i.hint}</li>)}</ul></dd></>}
      </dl>
      {types.map((t) => {
        const Icon = SOURCE_ICON[t];
        return (
          <div key={t} className="as-src__grp">
            <h4 className="as-src__h">{SOURCE_TITLE[t]}</h4>
            <ul className="as-sources" aria-label={SOURCE_TITLE[t]}>
              {used.filter((u) => u.type === t).slice(0, 100).map((u) => (
                <li key={`${u.type}-${u.id}`}>
                  <Link href={sourceHref(u)} data-testid={`assistant-source-${u.type}`}><Icon size={12} aria-hidden="true" /> {u.label}</Link>
                  {evidence.get(`${u.type}:${u.id}`)?.map((q) => <blockquote key={q} className="as-quote" data-testid="assistant-evidence">„{q}“</blockquote>)}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </details>
  );
}

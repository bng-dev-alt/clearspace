'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Sparkles, X, Plus, Trash2, Send, History, AlignLeft, AlignRight, Maximize2, Minus, Expand, RotateCcw } from 'lucide-react';
import { useConfirm } from '../ui/useConfirm';
import { kanbanService, type Project } from '../../services/kanbanService';
import {
  assistantService, AssistantError,
  type AssistantMessage, type ConversationSummary,
} from '../../services/assistantService';
import { AssistantAnswer } from './AssistantAnswer';
import { clampWidth, MAX_WIDTH, MIN_WIDTH, usePanelPlacement, type Placement } from './usePanelPlacement';
import type { Focus } from '../../lib/assistant/extras';

/**
 * V1.2 FP-11 global assistant panel (read-only). Opening it, restoring history, switching project scope or navigating never calls the model:
 * only "Odeslat" (or a suggested question) asks the server, one question at a time.
 */
const SUGGESTIONS = [
  'Co bych měl dnes prioritně řešit?',
  'Hoří nám někde nějaké termíny?',
  'Které projekty vyžadují pozornost?',
  'Co jsme si domluvili na poslední poradě?',
  'Připrav mě na nejbližší poradu.',
  'Co blokuje dokončení projektů?',
  'Na čem pracuje můj tým?',
  'Co se změnilo od poslední porady?',
];
const PLACEMENTS: { id: Placement; label: string; Icon: typeof AlignLeft }[] = [
  { id: 'left', label: 'Vlevo', Icon: AlignLeft },
  { id: 'focused', label: 'Uprostřed', Icon: Maximize2 },
  { id: 'expanded', label: 'Rozbalit na šířku', Icon: Expand },
  { id: 'right', label: 'Vpravo', Icon: AlignRight },
];

export default function AssistantPanel({ onClose, onMinimize, hidden, currentProjectId, showAiTools, initialDraft }: {
  onClose: () => void;
  /** RUN 02: hide the panel but keep it mounted (conversation, draft and scroll stay); Alt+J brings it back. */
  onMinimize?: () => void;
  hidden?: boolean;
  /** The project page you are on (offered as "Aktuální projekt"). */
  currentProjectId: string | null;
  /** owner/admin: links to the existing AI Studio and AI history pages. */
  showAiTools: boolean;
  /** RUN 15: a prepared question placed in the input (never sent: only "Odeslat" asks the server). */
  initialDraft?: string;
}) {
  const [allowed, setAllowed] = useState<boolean | null>(() => (assistantService.available ? null : false));
  // RUN 02: public demo = deterministic answers + prepared showcases; nothing is stored, so the conversation lives only in this panel
  const [demo, setDemo] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [historyReady, setHistoryReady] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [scope, setScope] = useState<string>(() => (currentProjectId ? 'current' : 'all'));
  const [draft, setDraft] = useState(initialDraft ?? '');
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const { placement, setPlacement, width, setWidth } = usePanelPlacement();

  /** `keepConversation` = show that one; null = the most recent; 'none' = refresh the list only and stay on an empty new conversation. */
  const reload = useCallback(async (keepConversation: string | null | 'none') => {
    try {
      const r = await assistantService.recent();
      setConversations(r.conversations);
      const id = keepConversation === 'none' ? null : keepConversation ?? r.conversations[0]?.id ?? null;
      setConversationId(id);
      setMessages(id ? r.messages.filter((m) => m.conversationId === id) : []);
      setHistoryError(null);
    } catch (e) {
      setHistoryError(e instanceof AssistantError ? e.message : 'Historii se nepodařilo načíst.');
    } finally {
      setHistoryReady(true);
    }
  }, []);

  // opening: access check (UX), project list and the stored history -- all free database/server reads, no model call
  useEffect(() => {
    let alive = true;
    if (!assistantService.available) return;
    assistantService.access().then((a) => { if (alive) { setAllowed(a.allowed); setDemo(a.demo); } });
    kanbanService.fetchProjects().then((p) => { if (alive) setProjects(p); }).catch(() => undefined);
    // in parallel, as before (no wait for the access check): the demo account never has stored rows (the server never persists them)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async history load; state is set after the request
    void reload(null);
    inputRef.current?.focus();
    return () => { alive = false; };
  }, [reload]);

  // a new answer can be long: bring the START of the latest turn (its question) into view instead of jumping to the end of the answer
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (pending) { el.scrollTop = el.scrollHeight; return; }
    const q = el.querySelectorAll<HTMLElement>('.as-msg--user');
    const last = q[q.length - 1];
    el.scrollTop = last ? Math.max(0, last.offsetTop - el.offsetTop - 24) : 0;
  }, [messages, pending]);

  const onKeyDown = (e: React.KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };

  // ---- resizing the side panel: pointer drag + keyboard on the separator (the stored width is only a preference; CSS clamps it)
  const side = placement === 'left' ? 'left' : 'right';
  const currentWidth = () => panelRef.current?.getBoundingClientRect().width ?? 520;
  const widthFromPointer = (x: number) => clampWidth(placement === 'left' ? x - (panelRef.current?.getBoundingClientRect().left ?? 0) : window.innerWidth - x, window.innerWidth);
  const dragging = useRef(false);
  const moved = useRef(false);
  const onResizeKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 96 : 32;
    const grow = (placement === 'left' ? 'ArrowRight' : 'ArrowLeft');
    if (e.key === grow || e.key === (placement === 'left' ? 'ArrowLeft' : 'ArrowRight')) {
      e.preventDefault(); e.stopPropagation();
      setWidth(clampWidth(currentWidth() + (e.key === grow ? step : -step), window.innerWidth));
    } else if (e.key === 'Home') { e.preventDefault(); setWidth(MIN_WIDTH); }
    else if (e.key === 'End') { e.preventDefault(); setWidth(clampWidth(MAX_WIDTH, window.innerWidth)); }
  };

  const currentName = currentProjectId ? projects.find((p) => p.id === currentProjectId)?.name : undefined;
  const projectIdForScope = scope === 'all' ? null : scope === 'current' ? currentProjectId : scope;

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || pending) return; // one question at a time (the server also limits per minute)
    setPending(message);
    setError(null);
    setFailed(null);
    try {
      const lastFocus = focus ?? [...messages].reverse().find((m) => m.role === 'assistant' && m.extras?.focus)?.extras?.focus ?? null;
      const r = await assistantService.ask({ message, conversationId, projectId: projectIdForScope, focus: lastFocus });
      const now = new Date().toISOString();
      setConversationId(r.conversationId);
      setFocus(r.answer.extras?.focus ?? null);
      setMessages((prev) => [...prev,
        { id: `q-${now}`, conversationId: r.conversationId, role: 'user', kind: 'question', content: message, sources: [], createdAt: now },
        { id: `a-${now}`, conversationId: r.conversationId, role: 'assistant', kind: r.answer.kind, content: r.answer.content, sources: r.answer.sources, structured: r.answer.structured ?? null, extras: r.answer.extras ?? null, createdAt: now }]);
      setDraft((d) => (d.trim() === message ? '' : d));
      if (r.demo) { /* demo answers are never stored: nothing to report */ }
      else if (!r.persisted) setError('Odpověď se nepodařilo uložit do historie; zůstane jen do zavření panelu.');
      else setConversations((cs) => (cs.some((c) => c.id === r.conversationId) ? cs : [{ id: r.conversationId, title: message.slice(0, 80), lastAt: now }, ...cs]));
    } catch (e) {
      setError(e instanceof AssistantError ? e.message : 'Asistent teď neodpověděl. Zkuste to prosím znovu.');
      setFailed(message);
      setDraft((d) => d || message); // the question is never lost
    } finally {
      setPending(null);
      inputRef.current?.focus();
    }
  };

  const newConversation = () => { setConversationId(null); setMessages([]); setError(null); setFailed(null); setFocus(null); inputRef.current?.focus(); };
  const openConversation = (id: string) => { if (id) { setFocus(null); void reload(id); } };
  const clearConversation = async () => {
    if (!conversationId) return;
    const ok = await confirm({ title: 'Smazat konverzaci', message: 'Konverzace se trvale smaže z vaší historie. Na data projektů to nemá vliv.', confirmLabel: 'Smazat konverzaci', danger: true });
    if (!ok) return;
    try { await assistantService.clear(conversationId); newConversation(); await reload('none'); } catch (e) { setError(e instanceof AssistantError ? e.message : 'Smazání se nepodařilo.'); }
  };
  const clearAll = async () => {
    const ok = await confirm({ title: 'Smazat celou historii', message: 'Smažou se všechny vaše konverzace s asistentem. Na data projektů to nemá vliv.', confirmLabel: 'Smazat vše', danger: true });
    if (!ok) return;
    try { await assistantService.clear(null); newConversation(); setConversations([]); } catch (e) { setError(e instanceof AssistantError ? e.message : 'Smazání se nepodařilo.'); }
  };

  const empty = messages.length === 0 && !pending;
  const scopeOptions = useMemo(() => projects.filter((p) => p.id !== currentProjectId), [projects, currentProjectId]);

  return (
    <aside ref={panelRef} className={`as-panel as-mode-${placement}`} role="dialog" aria-modal="false" aria-labelledby="as-title" onKeyDown={onKeyDown}
      style={width && (placement === 'left' || placement === 'right') ? ({ '--as-w': `${width}px` } as React.CSSProperties) : undefined}
      hidden={hidden} data-testid="assistant-panel" data-placement={placement} data-demo={demo ? 'true' : undefined}>
      {confirmDialog}
      {(placement === 'left' || placement === 'right') && (
        <div className={`as-resize as-resize--${side}`} role="separator" aria-orientation="vertical" tabIndex={0} aria-label="Šířka panelu asistenta (šipky vlevo a vpravo, dvojklik = výchozí)"
          aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH} aria-valuenow={width ? Math.round(width) : undefined} data-testid="assistant-resize"
          onPointerDown={(e) => { dragging.current = true; moved.current = false; e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }}
          onPointerMove={(e) => { if (dragging.current) { moved.current = true; setWidth(widthFromPointer(e.clientX), false); } }}
          onPointerUp={(e) => { if (!dragging.current) return; dragging.current = false; e.currentTarget.releasePointerCapture(e.pointerId); if (moved.current) setWidth(widthFromPointer(e.clientX)); }}
          onPointerCancel={() => { dragging.current = false; }}
          onDoubleClick={() => setWidth(null)} onKeyDown={onResizeKey} />
      )}
      <header className="as-head">
        <div>
          <h2 id="as-title" className="as-title"><Sparkles size={15} aria-hidden="true" /> AI asistent</h2>
          <p className="as-sub">{demo ? 'Demo · ukázková data, bez AI a bez ukládání' : 'Jen čtení · odpovídá z projektů, ke kterým máte přístup'}</p>
        </div>
        <div className="as-head__actions">
          <div className="pi-mode-switch as-pos" role="group" aria-label="Umístění asistenta" data-testid="assistant-position">
            {PLACEMENTS.map(({ id, label, Icon }) => (
              <button key={id} type="button" className={`pi-mode-btn ${placement === id ? 'active' : ''}`} onClick={() => setPlacement(id)}
                aria-pressed={placement === id} aria-label={label} title={label} data-testid={`assistant-pos-${id}`}>
                <Icon size={14} aria-hidden="true" />
              </button>
            ))}
          </div>
          <span className="as-head__sep" aria-hidden="true" />
          <button type="button" className="as-icon-btn" onClick={newConversation} title="Nová konverzace" aria-label="Nová konverzace" data-testid="assistant-new"><Plus size={16} /></button>
          {onMinimize && <button type="button" className="as-icon-btn" onClick={onMinimize} title="Minimalizovat (Alt+J)" aria-label="Minimalizovat asistenta" aria-keyshortcuts="Alt+J" data-testid="assistant-minimize"><Minus size={16} /></button>}
          <button type="button" className="as-icon-btn as-icon-btn--close" onClick={onClose} title="Zavřít (Esc)" aria-label="Zavřít asistenta" data-testid="assistant-close"><X size={16} /></button>
        </div>
      </header>

      {allowed === false ? (
        <div className="as-body as-blocked" data-testid="assistant-unavailable">
          <p>AI asistent je zatím dostupný jen pilotním účtům s povolenou AI. Pro váš účet ho server neaktivoval.</p>
          <p className="pl-muted">Přehled projektů, kalendář a statistiky na nástěnce fungují dál bez AI.</p>
        </div>
      ) : (
        <>
          <div className="as-tools">
            <label className="pl-select as-scope">
              <span>Projekt</span>
              <select className="cs-input" value={scope} onChange={(e) => setScope(e.target.value)} data-testid="assistant-scope">
                <option value="all">Všechny dostupné projekty</option>
                {currentProjectId && <option value="current">Aktuální projekt{currentName ? ` (${currentName})` : ''}</option>}
                {scopeOptions.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            {!demo && conversations.length > 0 && (
              <label className="pl-select as-history">
                <span><History size={11} aria-hidden="true" /> Historie</span>
                <select className="cs-input" value={conversationId ?? ''} onChange={(e) => openConversation(e.target.value)} data-testid="assistant-history">
                  {!conversationId && <option value="">Nová konverzace</option>}
                  {conversations.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              </label>
            )}
          </div>

          <div className="as-body" ref={listRef} aria-live="polite" aria-busy={Boolean(pending)} data-history-ready={historyReady ? 'true' : undefined} data-testid="assistant-messages">
            <div className="as-col">
            {historyError && <p className="as-error" role="alert">{historyError}</p>}
            {demo && <p className="as-note" role="note" data-testid="assistant-demo-note">Ukázkový režim: odpovědi se počítají z ukázkových dat dema, bez volání AI. Konverzace se nikam neukládá a zmizí po zavření panelu.</p>}
            {empty && (
              <div className="as-empty">
                <p>Zeptejte se česky nebo anglicky na priority, termíny, projekty, tým nebo porady. Odpovědi vycházejí z dat aplikace a u každého údaje je odkaz na zdroj. Asistent nic nemění ani neodesílá.</p>
                <div className="as-suggestions" role="group" aria-label="Navržené otázky">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} type="button" className="as-suggestion" onClick={() => void send(s)} disabled={Boolean(pending) || allowed === null} data-testid="assistant-suggestion">{s}</button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) => (m.role === 'user'
              ? <div key={m.id} className="as-msg as-msg--user" data-testid="assistant-question"><p>{m.content}</p></div>
              : <AssistantAnswer key={m.id} m={m} onAsk={(q) => void send(q)} busy={Boolean(pending)} />))}
            {pending && (
              <>
                <div className="as-msg as-msg--user"><p>{pending}</p></div>
                <div className="as-answer as-loading" role="status" data-testid="assistant-loading"><span className="as-dot" aria-hidden="true" /> Hledám v datech projektů…</div>
              </>
            )}
            </div>
          </div>

          {error && (
            <p className="as-error" role="alert" data-testid="assistant-error">{error}
              {failed && <button type="button" className="as-link as-retry" onClick={() => void send(failed)} data-testid="assistant-retry"><RotateCcw size={12} aria-hidden="true" /> Zkusit znovu</button>}
            </p>
          )}
          <form className="as-input" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
            <div className="as-col as-input__row">
            <label htmlFor="as-q" className="sr-only">Otázka pro asistenta</label>
            <textarea id="as-q" ref={inputRef} className="cs-input" rows={2} maxLength={2000} value={draft} placeholder="Na co se chcete zeptat?"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft); } }}
              data-testid="assistant-input" />
            <button type="submit" className="cs-btn cs-btn--primary cs-btn--sm" disabled={!draft.trim() || Boolean(pending) || allowed === null} data-testid="assistant-send">
              <Send size={14} aria-hidden="true" /> {pending ? 'Odesílám…' : 'Odeslat'}
            </button>
            </div>
          </form>
          <footer className="as-foot">
            {!demo && conversationId && <button type="button" className="as-link" onClick={clearConversation} data-testid="assistant-delete"><Trash2 size={12} aria-hidden="true" /> Smazat konverzaci</button>}
            {!demo && conversations.length > 0 && <button type="button" className="as-link" onClick={clearAll} data-testid="assistant-delete-all">Smazat historii</button>}
            {showAiTools && !demo && <><Link href="/ai-control-center" className="as-link">AI Studio</Link><Link href="/ai-history" className="as-link">Historie AI</Link></>}
          </footer>
        </>
      )}
    </aside>
  );
}

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Sparkles, X, Plus, Trash2, Send, CheckSquare, CalendarClock, Folder, History } from 'lucide-react';
import { useConfirm } from '../ui/useConfirm';
import { kanbanService, type Project } from '../../services/kanbanService';
import {
  assistantService, AssistantError, sourceHref,
  type AssistantMessage, type AssistantSourceRef, type ConversationSummary,
} from '../../services/assistantService';

/**
 * V1.2 FP-11 global assistant panel (read-only). Opening it, restoring history, switching project scope or navigating never calls the model:
 * only "Odeslat" (or a suggested question) asks the server, one question at a time.
 */
const SUGGESTIONS = [
  'Hoří nám někde nějaké termíny?',
  'Které projekty vyžadují pozornost?',
  'Co musíme dokončit tento týden?',
  'Kdo má nejvíce otevřených úkolů?',
  'Na co bych se měl dnes soustředit?',
  'Co se od včerejška změnilo?',
  'Připrav mi souhrn aktivních projektů.',
];
const KIND_LABEL: Record<string, string> = {
  deterministic: 'Spočítáno z dat aplikace',
  ai: 'Interpretace AI z ověřených dat · odkazy ověřil server',
  clarify: 'Upřesnění',
  limitation: 'Omezení',
};
const SOURCE_ICON = { project: Folder, task: CheckSquare, meeting: CalendarClock } as const;

export default function AssistantPanel({ onClose, currentProjectId, showAiTools }: {
  onClose: () => void;
  /** The project page you are on (offered as "Aktuální projekt"). */
  currentProjectId: string | null;
  /** owner/admin: links to the existing AI Studio and AI history pages. */
  showAiTools: boolean;
}) {
  const [allowed, setAllowed] = useState<boolean | null>(() => (assistantService.available ? null : false));
  const [projects, setProjects] = useState<Project[]>([]);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [scope, setScope] = useState<string>(() => (currentProjectId ? 'current' : 'all'));
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLElement>(null);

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
    }
  }, []);

  // opening: access check (UX), project list and the stored history -- all free database/server reads, no model call
  useEffect(() => {
    let alive = true;
    if (!assistantService.available) return;
    assistantService.access().then((ok) => { if (alive) setAllowed(ok); });
    kanbanService.fetchProjects().then((p) => { if (alive) setProjects(p); }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async history load; state is set after the request
    void reload(null);
    inputRef.current?.focus();
    return () => { alive = false; };
  }, [reload]);

  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [messages, pending]);

  const onKeyDown = (e: React.KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };

  const currentName = currentProjectId ? projects.find((p) => p.id === currentProjectId)?.name : undefined;
  const projectIdForScope = scope === 'all' ? null : scope === 'current' ? currentProjectId : scope;

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || pending) return; // one question at a time (the server also limits per minute)
    setPending(message);
    setError(null);
    try {
      const r = await assistantService.ask({ message, conversationId, projectId: projectIdForScope });
      const now = new Date().toISOString();
      setConversationId(r.conversationId);
      setMessages((prev) => [...prev,
        { id: `q-${now}`, conversationId: r.conversationId, role: 'user', kind: 'question', content: message, sources: [], createdAt: now },
        { id: `a-${now}`, conversationId: r.conversationId, role: 'assistant', kind: r.answer.kind, content: r.answer.content, sources: r.answer.sources, createdAt: now }]);
      setDraft((d) => (d.trim() === message ? '' : d));
      if (!r.persisted) setError('Odpověď se nepodařilo uložit do historie; zůstane jen do zavření panelu.');
      else setConversations((cs) => (cs.some((c) => c.id === r.conversationId) ? cs : [{ id: r.conversationId, title: message.slice(0, 80), lastAt: now }, ...cs]));
    } catch (e) {
      setError(e instanceof AssistantError ? e.message : 'Asistent teď neodpověděl. Zkuste to prosím znovu.');
      setDraft((d) => d || message); // the question is never lost
    } finally {
      setPending(null);
      inputRef.current?.focus();
    }
  };

  const newConversation = () => { setConversationId(null); setMessages([]); setError(null); inputRef.current?.focus(); };
  const openConversation = (id: string) => { if (id) void reload(id); };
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
    <aside ref={panelRef} className="as-panel" role="dialog" aria-modal="false" aria-labelledby="as-title" onKeyDown={onKeyDown} data-testid="assistant-panel">
      {confirmDialog}
      <header className="as-head">
        <div>
          <h2 id="as-title" className="as-title"><Sparkles size={15} aria-hidden="true" /> AI asistent</h2>
          <p className="as-sub">Jen čtení · odpovídá z projektů, ke kterým máte přístup</p>
        </div>
        <div className="as-head__actions">
          <button type="button" className="pl-icon-btn" onClick={newConversation} title="Nová konverzace" aria-label="Nová konverzace" data-testid="assistant-new"><Plus size={16} /></button>
          <button type="button" className="pl-icon-btn" onClick={onClose} title="Zavřít (Esc)" aria-label="Zavřít asistenta" data-testid="assistant-close"><X size={16} /></button>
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
            {conversations.length > 0 && (
              <label className="pl-select as-history">
                <span><History size={11} aria-hidden="true" /> Historie</span>
                <select className="cs-input" value={conversationId ?? ''} onChange={(e) => openConversation(e.target.value)} data-testid="assistant-history">
                  {!conversationId && <option value="">Nová konverzace</option>}
                  {conversations.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              </label>
            )}
          </div>

          <div className="as-body" ref={listRef} aria-live="polite" data-testid="assistant-messages">
            {historyError && <p className="as-error" role="alert">{historyError}</p>}
            {empty && (
              <div className="as-empty">
                <p>Zeptejte se na stav projektů, termíny, vytížení nebo poslední porady. Odpovědi vycházejí z dat aplikace a mají odkazy na zdroje. Asistent nic nemění.</p>
                <div className="as-suggestions" role="group" aria-label="Navržené otázky">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} type="button" className="as-suggestion" onClick={() => void send(s)} disabled={Boolean(pending) || allowed === null} data-testid="assistant-suggestion">{s}</button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) => <Bubble key={m.id} m={m} />)}
            {pending && (
              <>
                <div className="as-msg as-msg--user"><p>{pending}</p></div>
                <div className="as-msg as-msg--assistant as-loading" role="status" data-testid="assistant-loading">Hledám v datech projektů…</div>
              </>
            )}
          </div>

          {error && <p className="as-error" role="alert" data-testid="assistant-error">{error}</p>}
          <form className="as-input" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
            <label htmlFor="as-q" className="sr-only">Otázka pro asistenta</label>
            <textarea id="as-q" ref={inputRef} className="cs-input" rows={2} maxLength={2000} value={draft} placeholder="Na co se chcete zeptat?"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft); } }}
              data-testid="assistant-input" />
            <button type="submit" className="cs-btn cs-btn--primary cs-btn--sm" disabled={!draft.trim() || Boolean(pending) || allowed === null} data-testid="assistant-send">
              <Send size={14} aria-hidden="true" /> {pending ? 'Odesílám…' : 'Odeslat'}
            </button>
          </form>
          <footer className="as-foot">
            {conversationId && <button type="button" className="as-link" onClick={clearConversation} data-testid="assistant-delete"><Trash2 size={12} aria-hidden="true" /> Smazat konverzaci</button>}
            {conversations.length > 0 && <button type="button" className="as-link" onClick={clearAll} data-testid="assistant-delete-all">Smazat historii</button>}
            {showAiTools && <><Link href="/ai-control-center" className="as-link">AI Studio</Link><Link href="/ai-history" className="as-link">Historie AI</Link></>}
          </footer>
        </>
      )}
    </aside>
  );
}

function Bubble({ m }: { m: AssistantMessage }) {
  if (m.role === 'user') return <div className="as-msg as-msg--user" data-testid="assistant-question"><p>{m.content}</p></div>;
  return (
    <div className={`as-msg as-msg--assistant as-kind--${m.kind}`} data-testid="assistant-answer" data-kind={m.kind}>
      <span className="as-kind">{KIND_LABEL[m.kind] ?? ''}</span>
      <p className="as-text">{m.content}</p>
      {m.sources.length > 0 && (
        <ul className="as-sources" aria-label="Zdroje">
          {m.sources.map((s: AssistantSourceRef) => {
            const Icon = SOURCE_ICON[s.type] ?? Folder;
            return (
              <li key={`${s.type}-${s.id}`}>
                <Link href={sourceHref(s)} data-testid={`assistant-source-${s.type}`}>
                  <span className="as-src-n">[{s.n}]</span> <Icon size={12} aria-hidden="true" /> {s.label}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

import { supabase, hasSupabaseConfig } from '../lib/supabase';
import { parseAiHttpError } from '../lib/ai/clientErrors';
import { isEnvelope, parseStructured, type StructuredAnswer } from '../lib/assistant/structured';

/**
 * V1.2 FP-11 client. Reading and clearing the private history are plain database calls under RLS (free, no model). Asking is the ONLY
 * call that can reach the model, and only after an explicit send.
 */
export type AssistantKind = 'question' | 'deterministic' | 'ai' | 'clarify' | 'limitation';
export interface AssistantSourceRef { n: number; type: 'project' | 'task' | 'meeting'; id: string; projectId: string; label: string }
export interface AssistantMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  kind: AssistantKind;
  content: string;
  sources: AssistantSourceRef[];
  /** validated structured working output (absent for text-only and historical answers) */
  structured?: StructuredAnswer | null;
  createdAt: string;
}
export interface ConversationSummary { id: string; title: string; lastAt: string }

export class AssistantError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

interface Row { id: string; conversation_id: string; role: 'user' | 'assistant'; kind: AssistantKind; content: string; sources: AssistantSourceRef[] | null; created_at: string }

/** `sources` holds the numbered sources and, for newer answers, one trailing `{ type: 'structured', data }` element (split off here). */
export function splitSources(raw: unknown): { sources: AssistantSourceRef[]; structured: StructuredAnswer | null } {
  const list = Array.isArray(raw) ? raw : [];
  const env = list.find(isEnvelope);
  return {
    sources: list.filter((x): x is AssistantSourceRef => !isEnvelope(x) && !!x && typeof x === 'object' && typeof (x as AssistantSourceRef).id === 'string'),
    structured: env ? parseStructured(env.data) : null,
  };
}

const map = (r: Row): AssistantMessage => {
  const { sources, structured } = splitSources(r.sources);
  return { id: r.id, conversationId: r.conversation_id, role: r.role, kind: r.kind, content: r.content, sources, structured, createdAt: r.created_at };
};

export function sourceHref(s: AssistantSourceRef): string {
  const p = encodeURIComponent(s.projectId);
  if (s.type === 'task') return `/projects/${p}?view=board&task=${encodeURIComponent(s.id)}`;
  if (s.type === 'meeting') return `/projects/${p}/meetings/${encodeURIComponent(s.id)}`;
  return `/projects/${p}`;
}

export const assistantService = {
  available: hasSupabaseConfig,

  /** Recent history (own rows; answers about projects you lost access to are hidden by the database). */
  async recent(): Promise<{ messages: AssistantMessage[]; conversations: ConversationSummary[] }> {
    const { data, error } = await supabase.from('assistant_messages')
      .select('id, conversation_id, role, kind, content, sources, created_at').order('created_at', { ascending: false }).limit(200);
    if (error) throw new AssistantError('db', 'Historii asistenta se nepodařilo načíst.');
    const messages = ((data ?? []) as Row[]).map(map).reverse();
    const conv = new Map<string, ConversationSummary>();
    for (const m of messages) {
      const c = conv.get(m.conversationId);
      if (!c) conv.set(m.conversationId, { id: m.conversationId, title: m.role === 'user' ? m.content.slice(0, 80) : 'Konverzace', lastAt: m.createdAt });
      else c.lastAt = m.createdAt;
    }
    return { messages, conversations: [...conv.values()].sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1)) };
  },

  async ask(p: { message: string; conversationId: string | null; projectId: string | null }): Promise<{ conversationId: string; persisted: boolean; answer: Omit<AssistantMessage, 'id' | 'conversationId' | 'role' | 'createdAt'> }> {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new AssistantError('unauthenticated', 'Pro použití asistenta se musíte přihlásit.');
    let res: Response;
    try {
      res = await fetch('/api/intelligence/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: p.message, conversationId: p.conversationId ?? undefined, projectId: p.projectId ?? undefined }),
      });
    } catch {
      throw new AssistantError('network', 'Spojení se serverem selhalo. Zkuste to prosím znovu.');
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { const e = parseAiHttpError(res.status, body, 'Asistent teď neodpověděl.'); throw new AssistantError(e.code, e.message); }
    if (body?.answer) body.answer.structured = parseStructured(body.answer.structured); // never trust the shape; null = plain text answer
    return body;
  },

  /** Deletes one conversation (or all history with null), including answers hidden after a lost membership. */
  async clear(conversationId: string | null): Promise<void> {
    const { error } = await supabase.rpc('clear_assistant_history', { p_conversation_id: conversationId });
    if (error) throw new AssistantError('db', 'Historii se nepodařilo smazat.');
  },

  /** UX only (the server decides): may this account use AI at all? */
  async access(): Promise<boolean> {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return false;
    const res = await fetch('/api/intelligence/access', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: '{}' }).catch(() => null);
    if (!res?.ok) return false;
    return Boolean((await res.json().catch(() => ({}))).aiOwner);
  },
};

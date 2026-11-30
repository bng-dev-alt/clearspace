import { supabase, hasSupabaseConfig } from '../../lib/supabase';
import { aiClient } from './aiClient';

/**
 * FP-06.07: the person's saved results of durable AI analyses (table ai_outputs, written only by the server after a successful,
 * validated generation). Loading never calls the model and never reserves quota. Results are personal (RLS: own rows, while a member).
 */
export type SavedAiFeature = 'daily_brief' | 'project_manager' | 'capacity_planning' | 'risk_analysis' | 'improve';

export interface SavedAiMeta {
  generatedAt: string | null;
  /** true = inputs unchanged since generation; false = data changed (may be outdated); null = unknown (just generated, not saved) */
  fresh: boolean | null;
  /** false = shown but could not be saved (e.g. a newer result exists or saving failed) */
  saved: boolean;
}

export interface SavedAiEntry<T> {
  output: T;
  meta: SavedAiMeta;
}

// In-memory copy so a reopened panel shows the last result at once (still re-checked with the server). Keyed by user; cleared on a
// change of user so one person's result is never shown to another in the same tab.
const cache = new Map<string, SavedAiEntry<unknown>>();
let cacheUser: string | null = null;

async function session(): Promise<{ token: string; userId: string } | null> {
  if (!hasSupabaseConfig) return null;
  const { data } = await supabase.auth.getSession();
  const s = data.session;
  if (!s?.access_token) return null;
  if (cacheUser !== s.user.id) { cache.clear(); cacheUser = s.user.id; }
  return { token: s.access_token, userId: s.user.id };
}

export const savedAiKey = (feature: SavedAiFeature, projectId: string, subject = '') => `${projectId}\u0000${feature}\u0000${subject}`;

// One generation per subject at a time in this tab: a panel that is closed and reopened mid-generation joins the running request
// instead of paying for a second one.
const inflight = new Map<string, Promise<SavedAiEntry<unknown>>>();

export const savedAiOutputs = {
  running<T>(key: string): Promise<SavedAiEntry<T>> | null {
    return (inflight.get(key) as Promise<SavedAiEntry<T>> | undefined) ?? null;
  },
  /** Starts `run` unless a generation for `key` is already running (then returns that one). */
  single<T>(key: string, run: () => Promise<SavedAiEntry<T>>): Promise<SavedAiEntry<T>> {
    const cur = inflight.get(key) as Promise<SavedAiEntry<T>> | undefined;
    if (cur) return cur;
    const p = run().then((e) => { cache.set(key, e); return e; });
    inflight.set(key, p);
    const clear = () => { if (inflight.get(key) === p) inflight.delete(key); };
    p.then(clear, clear);
    return p;
  },
  cached<T>(key: string): SavedAiEntry<T> | null {
    return (cache.get(key) as SavedAiEntry<T> | undefined) ?? null;
  },
  remember<T>(key: string, entry: SavedAiEntry<T>) {
    cache.set(key, entry);
  },
  forget(key: string) {
    cache.delete(key);
  },

  /** The saved result + freshness, or null when nothing is saved. Throws on a network/server error (the caller keeps what it shows). */
  async load<T>(feature: SavedAiFeature, body: Record<string, unknown>): Promise<SavedAiEntry<T> | null> {
    const s = await session();
    if (!s) return null;
    const projectId = (body.projectId as string | undefined) ?? aiClient.getActiveProject();
    if (!projectId) return null;
    const res = await fetch(`/api/intelligence/saved?feature=${encodeURIComponent(feature)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.token}` },
      body: JSON.stringify({ ...body, projectId }),
    });
    if (res.status === 403) return null;          // no AI access: nothing of one's own can be saved either
    if (!res.ok) throw new Error('Uložený výsledek se nepodařilo načíst.');
    const j = (await res.json()) as { saved: { output: T; generatedAt: string; fresh: boolean } | null };
    if (!j.saved) return null;
    return { output: j.saved.output, meta: { generatedAt: j.saved.generatedAt, fresh: j.saved.fresh, saved: true } };
  },

  /** Removes the person's saved result (e.g. a task suggestion that was accepted or rejected). Own rows only (RLS). */
  async discard(feature: SavedAiFeature, projectId: string, subject = ''): Promise<void> {
    cache.delete(savedAiKey(feature, projectId, subject));
    if (!(await session())) return;
    await supabase.from('ai_outputs').delete().eq('project_id', projectId).eq('feature', feature).eq('subject', subject);
  },
};

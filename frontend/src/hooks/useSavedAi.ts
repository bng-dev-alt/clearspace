'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { aiClient } from '../services/ai/aiClient';
import { savedAiKey, savedAiOutputs, type SavedAiFeature, type SavedAiMeta } from '../services/ai/savedAiOutputs';

/**
 * FP-06.07: one durable AI result per (person, project, feature, subject).
 *   * Opening shows the last result at once (memory), then the saved one from the server with its freshness. No model call.
 *   * `autoGenerate` (explicit "open this AI tool" actions only): generates once when NOTHING is saved yet. Never on stale data,
 *     never on navigation or reload when something is saved.
 *   * `generate()` is the explicit regenerate: one request at a time; while it runs the previous result stays; on failure the previous
 *     result stays and the error is shown; a late answer for another project/task or an older request is dropped.
 */
export interface UseSavedAiOptions<T> {
  feature: SavedAiFeature;
  endpoint: string;
  label: string;
  projectId: string | null | undefined;
  subject?: string;
  /** Request body for both generation and the freshness check (same inputs = same fingerprint). */
  body: Record<string, unknown>;
  enabled: boolean;
  autoGenerate?: boolean;
  /** Turns the API response into the result (throw to reject). Default: `response.parsed`. */
  pick?: (response: { parsed?: unknown }) => T;
}

export type SavedAiPhase = 'idle' | 'checking' | 'ready' | 'empty';

export function useSavedAi<T>(o: UseSavedAiOptions<T>) {
  const projectId = o.projectId ?? aiClient.getActiveProject() ?? '';
  const key = savedAiKey(o.feature, projectId, o.subject ?? '');
  const [state, setState] = useState<{ key: string; result: T | null; meta: SavedAiMeta | null; phase: SavedAiPhase }>(() => {
    const c = savedAiOutputs.cached<T>(key);
    return { key, result: c?.output ?? null, meta: c?.meta ?? null, phase: c ? 'ready' : 'idle' };
  });
  const [generatingKey, setGeneratingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(key);
  const seq = useRef(0);
  const bodyRef = useRef(o.body);
  const optsRef = useRef(o);

  // a different project/task: never show the previous subject's result
  if (state.key !== key) {
    const c = savedAiOutputs.cached<T>(key);
    setState({ key, result: c?.output ?? null, meta: c?.meta ?? null, phase: c ? 'ready' : 'idle' });
  }
  // latest props for callbacks and async continuations (synced after every commit, before the load effect below)
  useEffect(() => {
    keyRef.current = key;
    bodyRef.current = o.body;
    optsRef.current = o;
  });

  const settle = useCallback(async (k: string, p: Promise<{ output: T; meta: SavedAiMeta }>) => {
    const mine = ++seq.current;
    setGeneratingKey(k);
    setError(null);
    try {
      const entry = await p;
      if (mine !== seq.current || keyRef.current !== k) return false;   // another subject is shown now
      setState({ key: k, result: entry.output, meta: entry.meta, phase: 'ready' });
      return true;
    } catch (err) {
      if (mine === seq.current && keyRef.current === k) setError(err instanceof Error ? err.message : 'Generování selhalo.');
      return false;
    } finally {
      if (mine === seq.current) setGeneratingKey(null);
    }
  }, []);

  const generate = useCallback(() => {
    const k = keyRef.current;
    const p = savedAiOutputs.single<T>(k, async () => {
      const { endpoint, label, pick } = optsRef.current;
      const res = await aiClient.fetchAi(endpoint, label, bodyRef.current);
      const out = pick ? pick(res) : (res?.parsed as T);
      if (out == null) throw new Error('AI vrátila neplatný výsledek. Předchozí výsledek zůstává.');
      const savedAt: string | null = res?.saved?.generatedAt ?? null;
      return { output: out, meta: { generatedAt: savedAt ?? new Date().toISOString(), fresh: true, saved: savedAt !== null || res?.deterministic === true } };
    });
    return settle(k, p);
  }, [settle]);

  useEffect(() => {
    if (!o.enabled || !projectId) return;
    let alive = true;
    const k = key;
    const running = savedAiOutputs.running<T>(k);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- joining a generation that is already running (external promise)
    if (running) { void settle(k, running); return () => { alive = false; }; }
    setState((s) => (s.key === k && s.phase === 'idle' ? { ...s, phase: 'checking' } : s));
    savedAiOutputs
      .load<T>(o.feature, { ...bodyRef.current, projectId })
      .then((entry) => {
        if (!alive || keyRef.current !== k) return;
        if (entry) {
          savedAiOutputs.remember(k, entry);
          setState({ key: k, result: entry.output, meta: entry.meta, phase: 'ready' });
        } else {
          setState((s) => (s.key === k && s.result ? s : { key: k, result: null, meta: null, phase: 'empty' }));
          if (optsRef.current.autoGenerate && !savedAiOutputs.cached(k)) void generate();
        }
      })
      .catch(() => {
        // the check failed: keep whatever is shown; no automatic paid call when we do not know what is saved
        if (alive && keyRef.current === k) setState((s) => (s.key === k ? { ...s, phase: s.result ? 'ready' : 'empty' } : s));
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the body is read through a ref; re-check only when the subject changes
  }, [o.enabled, key]);

  const discard = useCallback(async () => {
    const k = keyRef.current;
    seq.current++;
    setState({ key: k, result: null, meta: null, phase: 'empty' });
    await savedAiOutputs.discard(optsRef.current.feature, projectId, optsRef.current.subject ?? '');
  }, [projectId]);

  return { result: state.result, meta: state.meta, phase: state.phase, generating: generatingKey === key, error, generate, discard };
}

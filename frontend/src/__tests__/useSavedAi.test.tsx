import { describe, test, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

// FP-06.07 client behaviour. The server is mocked: `load` = the saved-results route, `fetchAi` = a generation.
const h = vi.hoisted(() => ({
  saved: {} as Record<string, unknown>,
  loadCalls: [] as string[],
  fetchCalls: 0,
  fetchImpl: null as null | ((body: Record<string, unknown>) => Promise<unknown>),
}));

vi.mock('../lib/supabase', () => ({
  hasSupabaseConfig: true,
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: 't', user: { id: 'u1' } } } }) },
    from: () => ({ delete: () => ({ eq: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }) }) }),
  },
}));
vi.mock('../services/ai/aiClient', () => ({
  aiClient: {
    getActiveProject: () => null,
    fetchAi: async (_e: string, _l: string, body: Record<string, unknown>) => {
      h.fetchCalls += 1;
      return h.fetchImpl ? h.fetchImpl(body) : { parsed: { v: `gen-${h.fetchCalls}` }, saved: { generatedAt: '2026-11-30T09:00:00Z' } };
    },
  },
}));

global.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body ?? '{}'));
  const key = `${body.projectId}:${body.subject ?? ''}`;
  h.loadCalls.push(key);
  const s = h.saved[key];
  return { ok: true, status: 200, json: async () => ({ saved: s ?? null }) } as Response;
}) as typeof fetch;

import { useSavedAi } from '../hooks/useSavedAi';

type R = { v: string };
const opts = (projectId: string, extra: Partial<Parameters<typeof useSavedAi<R>>[0]> = {}) => ({
  feature: 'daily_brief' as const, endpoint: '/api/ai/daily-brief', label: 'x', projectId, body: {}, enabled: true, ...extra,
});
let n = 0;
const pid = () => `p${++n}`;   // fresh project per test: the module-level cache must not leak between tests

beforeEach(() => { h.saved = {}; h.loadCalls = []; h.fetchCalls = 0; h.fetchImpl = null; });

describe('useSavedAi', () => {
  test('a saved result is shown on open (and after a remount = reload) without any model call', async () => {
    const p = pid();
    h.saved[`${p}:`] = { output: { v: 'saved' }, generatedAt: '2026-11-29T08:00:00Z', fresh: false };
    const { result, unmount } = renderHook(() => useSavedAi<R>(opts(p, { autoGenerate: true })));
    await waitFor(() => expect(result.current.result).toEqual({ v: 'saved' }));
    expect(result.current.meta).toMatchObject({ fresh: false, saved: true });
    expect(h.fetchCalls).toBe(0);                       // stale is shown as stale -- never regenerated automatically
    unmount();
    const again = renderHook(() => useSavedAi<R>(opts(p, { autoGenerate: true })));
    expect(again.result.current.result).toEqual({ v: 'saved' });   // instantly from memory
    await waitFor(() => expect(h.loadCalls.length).toBe(2));
    expect(h.fetchCalls).toBe(0);
  });

  test('autoGenerate only when nothing is saved; without it nothing is generated', async () => {
    const p = pid();
    const quiet = renderHook(() => useSavedAi<R>(opts(p)));
    await waitFor(() => expect(quiet.result.current.phase).toBe('empty'));
    expect(h.fetchCalls).toBe(0);
    const p2 = pid();
    const auto = renderHook(() => useSavedAi<R>(opts(p2, { autoGenerate: true })));
    await waitFor(() => expect(auto.result.current.result).toEqual({ v: 'gen-1' }));
    expect(h.fetchCalls).toBe(1);
  });

  test('a failed regeneration keeps the previous result and shows the error', async () => {
    const p = pid();
    h.saved[`${p}:`] = { output: { v: 'saved' }, generatedAt: '2026-11-29T08:00:00Z', fresh: true };
    const { result } = renderHook(() => useSavedAi<R>(opts(p)));
    await waitFor(() => expect(result.current.result).toEqual({ v: 'saved' }));
    h.fetchImpl = async () => { throw new Error('AI vrátila neúplný výsledek. Předchozí uložený výsledek zůstává.'); };
    await act(async () => { await result.current.generate(); });
    expect(result.current.result).toEqual({ v: 'saved' });
    expect(result.current.error).toMatch(/Předchozí/);
    expect(result.current.generating).toBe(false);
  });

  test('double click and close+reopen during a generation make ONE request', async () => {
    const p = pid();
    let release!: () => void;
    h.fetchImpl = () => new Promise((r) => { release = () => r({ parsed: { v: 'once' }, saved: { generatedAt: 'x' } }); });
    const first = renderHook(() => useSavedAi<R>(opts(p)));
    await waitFor(() => expect(first.result.current.phase).toBe('empty'));
    act(() => { void first.result.current.generate(); void first.result.current.generate(); });
    first.unmount();
    const second = renderHook(() => useSavedAi<R>(opts(p)));
    await waitFor(() => expect(second.result.current.generating).toBe(true));
    await act(async () => { release(); });
    await waitFor(() => expect(second.result.current.result).toEqual({ v: 'once' }));
    expect(h.fetchCalls).toBe(1);
  });

  test('project A -> B -> A: each shows its own result; a late answer for A never shows on B', async () => {
    const a = pid(); const b = pid();
    h.saved[`${b}:`] = { output: { v: 'B' }, generatedAt: 'x', fresh: true };
    let release!: () => void;
    h.fetchImpl = () => new Promise((r) => { release = () => r({ parsed: { v: 'A-new' }, saved: { generatedAt: 'y' } }); });
    const { result, rerender } = renderHook(({ p }) => useSavedAi<R>(opts(p)), { initialProps: { p: a } });
    await waitFor(() => expect(result.current.phase).toBe('empty'));
    act(() => { void result.current.generate(); });
    rerender({ p: b });
    await waitFor(() => expect(result.current.result).toEqual({ v: 'B' }));
    expect(result.current.generating).toBe(false);
    await act(async () => { release(); });
    expect(result.current.result).toEqual({ v: 'B' });
    rerender({ p: a });
    expect(result.current.result).toEqual({ v: 'A-new' });       // A's finished result is remembered for A
  });

  test('task-level: the subject is part of the key (task A -> task B -> task A)', async () => {
    const p = pid();
    h.saved[`${p}:k1`] = { output: { v: 'k1' }, generatedAt: 'x', fresh: true };
    const { result, rerender } = renderHook(({ s }) => useSavedAi<R>(opts(p, { feature: 'improve', subject: s, body: { subject: s } })), { initialProps: { s: 'k1' } });
    await waitFor(() => expect(result.current.result).toEqual({ v: 'k1' }));
    rerender({ s: 'k2' });
    expect(result.current.result).toBeNull();
    await waitFor(() => expect(result.current.phase).toBe('empty'));
    rerender({ s: 'k1' });
    expect(result.current.result).toEqual({ v: 'k1' });
  });
});

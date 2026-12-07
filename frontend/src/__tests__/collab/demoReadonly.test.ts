import { afterEach, describe, expect, test, vi } from 'vitest';
import type { NextRequest } from 'next/server';

/**
 * RUN 02 security fix: the server's two shared entry points refuse the shared public demo account before any database or provider access
 * (the database refuses its writes too, migration 2600 / SQL suite 93). Identity comes from the verified JWT user, never the client.
 */
const h = vi.hoisted(() => ({ email: 'demo@example.test', touched: [] as string[] }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u-1', email: h.email, user_metadata: {} } }, error: null }) },
    from: (t: string) => { h.touched.push(`from:${t}`); throw new Error('db touched'); },
    rpc: (n: string) => { h.touched.push(`rpc:${n}`); return Promise.resolve({ data: null, error: null }); },
  }),
}));

const env = { NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', DEMO_VISITOR_EMAIL: 'Demo@Example.test', AI_ALLOW_ALL_AUTHENTICATED: '1', NODE_ENV: 'development' };
const TOKEN = `Bearer ${'x'.repeat(40)}`;
afterEach(() => { vi.unstubAllEnvs(); h.touched = []; h.email = 'demo@example.test'; });
const stub = () => { for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v); };

describe('server guards against the shared demo account', () => {
  test('invitation / integration callers (Google, hub, notifications): 403 demo_readonly, nothing touched', async () => {
    stub();
    const { authenticateCaller } = await import('../../lib/collab/invitationServer');
    await expect(authenticateCaller(TOKEN)).rejects.toMatchObject({ status: 403, code: 'demo_readonly' });
    expect(h.touched).toEqual([]);
    h.email = 'alice@example.test';
    await expect(authenticateCaller(TOKEN)).resolves.toMatchObject({ userId: 'u-1' });
  });

  test('AI / transcription gateway: refused unless the route serves the demo on purpose (assistant, access)', async () => {
    stub();
    const { authenticate } = await import('../../lib/ai/gateway');
    const req = { headers: new Headers({ authorization: TOKEN }) } as unknown as NextRequest;
    await expect(authenticate(req)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(authenticate(req, { gate: false })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(authenticate(req, { gate: false, allowDemo: true })).resolves.toMatchObject({ user: { email: 'demo@example.test' } });
    h.email = 'alice@example.test';
    await expect(authenticate(req)).resolves.toMatchObject({ tier: 'dev' });   // normal users unchanged (local AI_ALLOW_ALL_AUTHENTICATED)
    expect(h.touched).toEqual([]);
  });
});

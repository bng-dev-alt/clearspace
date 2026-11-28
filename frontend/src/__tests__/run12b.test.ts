import { describe, test, expect, vi, afterEach } from 'vitest';
import { randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { keyFromBase64, open, seal } from '../lib/google/crypto';
import { resolveDestination } from '../lib/hub/server';
import type { HubConfig } from '../lib/hub/config';
import { aiServerSecret, aiTier } from '../lib/ai/owner';

/** RUN 12B: focused regressions for the application-side fixes (the database side is covered by supabase/tests/run12b_http.mjs + 87_*). */
const PILOT = 'aaaaaaaa-0000-4000-8000-000000000001';
const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002';

afterEach(() => vi.unstubAllEnvs());

describe('hub: the pilot list applies to inbound traffic (one resolver for every handler)', () => {
  const cfg = { serverSecret: 's'.repeat(40) } as unknown as HubConfig;
  const db = (createdBy: string | null) => ({ rpc: vi.fn(async () => ({ data: { id: 'd1', projectId: 'p1', status: 'active', createdBy }, error: null })) }) as unknown as SupabaseClient;

  test('a destination created by a pilot account resolves', async () => {
    vi.stubEnv('HUB_PILOT_USER_IDS', PILOT);
    expect((await resolveDestination(db(PILOT), cfg, 'slack', 'k'))?.id).toBe('d1');
  });
  test('a destination of an account outside the pilot (or an empty list) is treated as not linked', async () => {
    vi.stubEnv('HUB_PILOT_USER_IDS', PILOT);
    expect(await resolveDestination(db(OTHER), cfg, 'telegram', 'k')).toBeNull();
    expect(await resolveDestination(db(null), cfg, 'telegram', 'k')).toBeNull();
    vi.stubEnv('HUB_PILOT_USER_IDS', '');
    expect(await resolveDestination(db(PILOT), cfg, 'slack', 'k')).toBeNull();
  });
});

describe('Google token envelopes: only full 128-bit GCM tags', () => {
  const ring = { current: keyFromBase64(randomBytes(32).toString('base64')) };
  test('round trip works and a truncated tag is refused', () => {
    const env = seal(ring, 'refresh-token', 'aad');
    expect(open(ring, env, 'aad')).toBe('refresh-token');
    const parts = env.split('.');
    const short = [...parts.slice(0, 4), Buffer.from(parts[4], 'base64url').subarray(0, 4).toString('base64url')].join('.');
    expect(() => open(ring, short, 'aad')).toThrow();
  });
});

describe('AI: server secret and the local allow-all switch', () => {
  test('the AI server secret falls back to the STT secret and needs 32+ characters', () => {
    expect(aiServerSecret({ AI_SERVER_SECRET: 'x'.repeat(40) })).toBe('x'.repeat(40));
    expect(aiServerSecret({ STT_SERVER_SECRET: 'y'.repeat(40) })).toBe('y'.repeat(40));
    expect(aiServerSecret({ AI_SERVER_SECRET: 'short' })).toBeNull();
    expect(aiServerSecret({})).toBeNull();
  });
  test('AI_ALLOW_ALL_AUTHENTICATED opens AI only in local development (never a production build or any Vercel deployment)', () => {
    expect(aiTier(OTHER, { AI_ALLOW_ALL_AUTHENTICATED: '1', NODE_ENV: 'development' })).toBe('dev');
    expect(aiTier(OTHER, { AI_ALLOW_ALL_AUTHENTICATED: '1', NODE_ENV: 'production' })).toBeNull();
    expect(aiTier(OTHER, { AI_ALLOW_ALL_AUTHENTICATED: '1', NODE_ENV: 'development', VERCEL_ENV: 'preview' })).toBeNull();
  });
});

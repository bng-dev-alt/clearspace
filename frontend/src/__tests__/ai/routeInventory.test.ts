import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// Structural guard: every handler under /api/ai and /api/intelligence must go through the owner-gated gateway
// (runAi / runStt / runSttDelete -> authenticate()), re-export one that does, or be the explicit capability check.
// A new route that talks to a provider without one of these fails here instead of shipping ungated.
const API = join(__dirname, '../../app/api');
const GATED = /\b(runAi|runStt|runSttDelete)\b/;
// RUN 10: the live-transcription route gates itself: owner/demo tier via authenticate(req) (gate ON), then the meeting pilot list,
// then the tier's STT permission -- all before any provider call. Checked explicitly below.
const SELF_GATED = new Set(['intelligence/meetings/live/route.ts', 'intelligence/assistant/route.ts']);
// FP-06.07: reads the caller's saved AI result -- loadSavedAi() authenticates with the gate ON, never reserves quota or calls a provider.
const SAVED_ROUTE = 'intelligence/saved/route.ts';
const REEXPORT = /export \{ POST \} from '(\.\.\/)+ai\/[a-z-]+\/route'/;
const ALLOWED_OTHER = new Set(['intelligence/access/route.ts']); // authenticate(req,{gate:false}); answers {aiOwner, stt, live, schedule, ai (caller's own limits)}

function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? routes(p) : n === 'route.ts' ? [p] : [];
  });
}

describe('AI/STT route inventory', () => {
  const files = routes(API).map((f) => relative(API, f)).filter((f) => f.startsWith('ai/') || f.startsWith('intelligence/'));

  it('finds the expected routes', () => {
    expect(files.length).toBeGreaterThanOrEqual(18);
  });

  it.each(files)('%s is owner-gated', (f) => {
    if (ALLOWED_OTHER.has(f) || SELF_GATED.has(f) || f === SAVED_ROUTE) return;
    const src = readFileSync(join(API, f), 'utf8');
    expect(GATED.test(src) || REEXPORT.test(src)).toBe(true);
  });

  it('saved-results route: only loadSavedAi (gate ON inside) or a gated 401/400, no provider, no quota', () => {
    const src = readFileSync(join(API, SAVED_ROUTE), 'utf8');
    expect(src).toMatch(/loadSavedAi\(req, /);
    expect(src).not.toMatch(/runAi|runStt|fetch\(|gate: false/);
    const gw = readFileSync(join(__dirname, '../../lib/ai/gateway.ts'), 'utf8');
    const body = gw.slice(gw.indexOf('export async function loadSavedAi'));
    expect(body).toContain('await authenticate(req);');
    expect(body).not.toMatch(/reserve\(|feature\.run\(|ai_reserve/);
  });

  it('assistant route: every non-pilot, non-demo caller is refused before any data access; ledger before every provider call; read-only', () => {
    const src = readFileSync(join(API, 'intelligence/assistant/route.ts'), 'utf8');
    // RUN 02 (D2): the gate is evaluated in the route because the public demo visitor passes it in a restricted mode (deterministic only)
    expect(src).toContain('auth = await authenticate(req, { gate: false, allowDemo: true });');   // RUN 02: one of the two routes the demo may reach
    const refuse = src.indexOf("if (!demo && !auth.tier) throw new AiGatewayError('ai_owner_only'");
    expect(refuse).toBeGreaterThan(src.indexOf('const demo = isDemoVisitor(auth.user);'));
    expect(refuse).toBeLessThan(src.indexOf('listAccessibleProjects('));
    expect(refuse).toBeLessThan(src.indexOf('const db = auth.db'));
    // the demo never reaches the model, the ledger or persistence
    expect(src).toContain('const useModel = !demo && modelConfigured();');
    expect(src).toContain('if (demo) return respond({ conversationId, intent, demo, persisted: false');
    expect(src.indexOf('if (demo) return respond(')).toBeLessThan(src.indexOf("rpc('persist_assistant_turn'"));
    expect(src.indexOf('pending = await reserve(')).toBeLessThan(src.indexOf('aiService.executeAssistantJson('));
    expect(src.indexOf('const rid = await reserve(')).toBeLessThan(src.indexOf('aiService.executeAssistantRoute('));
    // the only write is the caller's private conversation through the server-secret RPC
    expect(src).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    expect([...src.matchAll(/\.rpc\('([a-z_]+)'/g)].map((m) => m[1])).toEqual(['persist_assistant_turn']);
    for (const f of ['core.ts', 'data.ts', 'model.ts', 'answers.ts', 'intents.ts', 'extras.ts', 'validate.ts', 'showcase.ts', 'briefing.ts', 'demo.ts']) {
      const lib = readFileSync(join(__dirname, '../../lib/assistant', f), 'utf8');
      expect(lib, f).not.toMatch(/\.(insert|update|upsert|delete)\(/);
      // reads only; the single RPC is the read-only STABLE permission check used to hide task actions from viewers
      expect([...lib.matchAll(/\.rpc\('([a-z_]+)'/g)].map((m) => m[1]), f).toEqual(f === 'data.ts' ? ['can_edit_project'] : []);
      expect(lib, f).not.toMatch(/functionDeclarations|toolConfig|\btools\s*:|service_role|SERVICE_ROLE/);
    }
  });

  it('access route uses authenticate with the gate off and nothing else', () => {
    const src = readFileSync(join(API, 'intelligence/access/route.ts'), 'utf8');
    expect(src).toContain('authenticate(req, { gate: false, allowDemo: true })');
    expect(src).not.toMatch(/runAi|runStt|fetch\(/);
  });

  it('RUN 02 security: only the assistant and the access question opt the demo account in; every other route refuses it', () => {
    const optIn = readdirSync(API, { recursive: true }).map(String).filter((f) => f.endsWith('route.ts'))
      .filter((f) => readFileSync(join(API, f), 'utf8').includes('allowDemo: true')).map((f) => f.replace(/\\/g, '/')).sort();
    expect(optIn).toEqual(['intelligence/access/route.ts', 'intelligence/assistant/route.ts']);
  });

  it('live route: authenticate with the gate ON, pilot + STT permission checked before the provider client is created', () => {
    const src = readFileSync(join(API, 'intelligence/meetings/live/route.ts'), 'utf8');
    expect(src).toContain('await authenticate(req);');
    expect(src).not.toContain('gate: false');
    const auth = src.indexOf('await authenticate(req)');
    const pilot = src.indexOf('inLivePilot(cfg, auth.user.id)');
    const stt = src.indexOf('!policy.stt.allowed');
    const provider = src.indexOf('new SonioxClient(');
    expect(auth).toBeGreaterThan(0);
    expect(pilot).toBeGreaterThan(auth);
    expect(stt).toBeGreaterThan(pilot);
    expect(provider).toBeGreaterThan(stt);
    expect(src).not.toMatch(/fetch\(/);
  });

  it('no rewrites or middleware can route around the handlers', () => {
    const root = join(__dirname, '../..');
    expect(readFileSync(join(root, '../next.config.ts'), 'utf8')).not.toMatch(/rewrites\s*\(/);
    for (const m of ['middleware.ts', 'proxy.ts']) expect(() => statSync(join(root, m))).toThrow();
  });
});

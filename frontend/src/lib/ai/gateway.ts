import { NextRequest, NextResponse } from 'next/server';
import { createClient, SupabaseClient, User } from '@supabase/supabase-js';
import { AiResponse } from '../../services/ai/types';
import { Column } from '../../types/kanban';
import { loadBoard } from './board';
import { buildProjectContext, type ContextPurpose, type ProjectContext } from '../intelligence/context';
import { AiGatewayError, AiProviderError } from './errors';
import { aiServerSecret, aiTier, type AiTier } from './owner';
import { policyFor, type AiPolicy } from './policy';

/**
 * AI gateway -- jediná cesta k Gemini.
 *
 * Každé volání /api/ai/* prochází stejnou řadou kroků:
 *   1. Content-Type + limit velikosti těla
 *   2. ověření identity (Supabase JWT z hlavičky Authorization)
 *   3. validace vstupu (feature.parse)
 *   4. ai_reserve(): oprávnění k projektu + rate limit + denní rozpočet,
 *      ATOMICKY a PŘED voláním providera (viz migrace, sekce 7)
 *   5. kontext projektu se načte NA SERVERU pod identitou volajícího (RLS) --
 *      boardu poslanému klientem se nevěří
 *   6. volání Gemini s modelem a limity určenými serverem
 *   7. ai_complete(): doúčtování skutečné spotřeby / chyby
 *
 * Co to NENÍ: tvrdý strop výdajů. Je to omezení frekvence a odhadovaného
 * rozpočtu tokenů na uživatele plus globální frekvence; skutečný strop musí
 * nastavit kvóta/billing u Google.
 */

export interface AiRunContext<I> {
  input: I;
  /** Board načtený serverem (prázdný, pokud feature projekt nepotřebuje). */
  board: Column[];
  project: { id: string; name: string } | null;
  /** Plný kontext z Project Context Engine (jen u featur s `contextPurpose`, jinak null). */
  context: ProjectContext | null;
  /** Klient s identitou volajícího (RLS). Feature jím čte vlastní data (např. přepis porady). */
  db: SupabaseClient;
  /** Výsledek `feature.prepare` (např. načtená porada a přepis). */
  prepared: unknown;
}

export interface AiFinalizeContext<I> extends AiRunContext<I> {
  response: AiResponse;
  /** Výstup modelu po `parseModelJson` (jen u structured featur). */
  parsed: unknown;
  /** Id řádku v ledgeru `ai_requests` (provenience). */
  requestId: string;
}

export interface AiFeature<I> {
  /** Název v ledgeru (ai_requests.feature). */
  name: string;
  /** Feature pracuje s projektem: vyžaduje projectId a členství. */
  needsProject: boolean;
  maxBodyBytes?: number;
  /** Strop výstupních tokenů dané featury (jen pro odhad rezervace). */
  maxOutputTokens: number;
  /** true = odpověď je JSON (parsed), false = čistý text (chat). */
  structured: boolean;
  /** Je-li nastaveno, server sestaví kontext přes Project Context Engine (fakta, zdroje, rámovaný text). */
  contextPurpose?: ContextPurpose;
  /** Volitelné: na jakou kartu se má kontext zaměřit (má přednost při ořezu). Karta musí patřit do projektu. */
  contextFocus?(input: I): { cardId?: string } | undefined;
  parse(body: Record<string, unknown>): I;
  /**
   * Volitelné: výsledek, který se spočítá deterministicky z kontextu bez volání modelu (nic se neúčtuje, žádný řádek
   * v ledgeru). Vrací-li objekt, odpověď má stejný tvar jako AI odpověď (`parsed`), jen `model: 'deterministic'`.
   * Běží až po načtení kontextu pod identitou volajícího, tedy po autorizaci.
   */
  precompute?(args: { input: I; board: Column[]; project: { id: string; name: string } | null; context: ProjectContext | null }): Record<string, unknown> | null;
  /** Volitelné: úprava ověřeného JSON výstupu modelu před odesláním (např. skóre zdraví z faktů, ne od modelu). */
  postprocess?(args: { input: I; parsed: unknown; context: ProjectContext | null }): unknown;
  /**
   * Volitelné: běží po načtení kontextu a PŘED rezervací kvóty (nic se neúčtuje). Smí vyhodit AiGatewayError,
   * např. 409 když je výsledek už uložený (idempotence bez zbytečného volání providera).
   */
  prepare?(args: { db: SupabaseClient; input: I; projectId: string; context: ProjectContext | null }): Promise<unknown>;
  /** Volitelné: kolik dalšího textu `prepare` přidá do promptu (např. přepis); započítá se do rezervace kvóty. */
  estimateExtraChars?(prepared: unknown): number;
  run(ctx: AiRunContext<I>): Promise<AiResponse>;
  /**
   * Volitelné: po úspěšném volání modelu (spotřeba je už doúčtovaná). Validuje a ukládá výstup pod identitou volajícího
   * a vrací pole, která se přidají do odpovědi. Chyba zde už nevrací zpět peníze, ale ledger zůstává přesný.
   */
  finalize?(ctx: AiFinalizeContext<I>): Promise<Record<string, unknown>>;
}

const DEFAULT_MAX_BODY = 256 * 1024;

// --- kroky ---

export async function readJsonBody(req: NextRequest, maxBytes: number): Promise<Record<string, unknown>> {
  const ct = req.headers.get('content-type') || '';
  if (!/^application\/json\b/i.test(ct)) {
    throw new AiGatewayError('unsupported_media_type', 'Požadavek musí mít Content-Type application/json.');
  }
  const declared = Number(req.headers.get('content-length') || 0);
  if (declared > maxBytes) {
    throw new AiGatewayError('payload_too_large', 'Požadavek je příliš velký.');
  }
  const text = await req.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new AiGatewayError('payload_too_large', 'Požadavek je příliš velký.');
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new AiGatewayError('bad_request', 'Tělo požadavku není platný JSON.');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AiGatewayError('bad_request', 'Tělo požadavku musí být JSON objekt.');
  }
  return body as Record<string, unknown>;
}

export interface Authenticated {
  user: User;
  /** Úroveň rozhodnutá na serveru z ověřeného user.id (viz owner.ts / policy.ts); null jen u `gate:false` (dotaz "mám přístup?"). */
  tier: AiTier | null;
  /** Klient s identitou volajícího -- všechny dotazy procházejí RLS. */
  db: SupabaseClient;
}

/**
 * `gate: false` jen pro dotaz "mám přístup?" (/api/intelligence/access); všechny ostatní cesty ověřují seznam vlastníků ZDE, na serveru,
 * po ověření JWT. Žádný klientský příznak o oprávnění nerozhoduje.
 */
export async function authenticate(req: NextRequest, opts: { gate?: boolean } = {}): Promise<Authenticated> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (process.env.NEXT_PUBLIC_FORCE_DEMO === '1' || !url || !anon) {
    throw new AiGatewayError(
      'ai_demo_disabled',
      'AI funkce vyžadují přihlášení přes Supabase a v demo režimu nejsou dostupné.'
    );
  }

  const header = req.headers.get('authorization') || '';
  const match = /^Bearer\s+([A-Za-z0-9._~+/=-]{20,4096})$/.exec(header);
  if (!match) {
    throw new AiGatewayError('unauthenticated', 'Pro použití AI se musíte přihlásit.');
  }
  const token = match[1];

  const db = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) {
    throw new AiGatewayError('unauthenticated', 'Přihlášení vypršelo nebo je neplatné. Přihlaste se prosím znovu.');
  }
  const tier = aiTier(data.user.id);
  if (opts.gate !== false && !tier) {
    throw new AiGatewayError('ai_owner_only', 'AI funkce jsou zatím dostupné jen vlastníkovi instalace.');
  }
  return { user: data.user, tier, db };
}

async function reserve(
  db: SupabaseClient,
  feature: string,
  projectId: string | null,
  reservedTokens: number,
  limits: AiPolicy
): Promise<string> {
  const secret = aiServerSecret();
  if (!secret) {
    console.error('[ai-gateway] no AI server secret configured');
    throw new AiGatewayError('ai_unavailable', 'AI služba je dočasně nedostupná.');
  }
  const { data, error } = await db.rpc('ai_reserve', {
    p_server_secret: secret,
    p_feature: feature,
    p_project_id: projectId,
    p_reserved_tokens: reservedTokens,
    p_limit_per_minute: limits.perMinute,
    p_global_limit_per_minute: limits.globalPerMinute,
    p_daily_token_budget: limits.dailyTokenBudget,
  });
  // Fail closed: chybí-li migrace nebo DB neodpovídá, AI se nespustí.
  if (error || !Array.isArray(data) || data.length !== 1) {
    console.error('[ai-gateway] ai_reserve failed', error?.code);
    throw new AiGatewayError('ai_unavailable', 'AI služba je dočasně nedostupná.');
  }
  const row = data[0] as { allowed: boolean; request_id: string | null; reason: string | null };
  if (row.allowed && row.request_id) return row.request_id;

  switch (row.reason) {
    case 'forbidden':
      throw new AiGatewayError('forbidden', 'K tomuto projektu nemáte přístup.');
    case 'budget_exceeded':
      throw new AiGatewayError('budget_exceeded', 'Byl vyčerpán denní rozpočet AI. Zkuste to prosím zítra.');
    case 'global_rate_limited':
      throw new AiGatewayError('ai_unavailable', 'AI služba je teď vytížená. Zkuste to prosím za chvíli.');
    default:
      throw new AiGatewayError('rate_limited', 'Příliš mnoho AI požadavků. Zkuste to prosím za minutu.');
  }
}

async function complete(
  db: SupabaseClient,
  requestId: string,
  status: 'succeeded' | 'failed',
  info: { model?: string; usage?: AiResponse['usage']; errorCode?: string; startedAt: number }
): Promise<void> {
  const { error } = await db.rpc('ai_complete', {
    p_server_secret: aiServerSecret(),
    p_request_id: requestId,
    p_status: status,
    p_model: info.model ?? null,
    p_prompt_tokens: info.usage?.promptTokens ?? 0,
    p_completion_tokens: info.usage?.completionTokens ?? 0,
    p_error_code: info.errorCode ?? null,
    p_duration_ms: Date.now() - info.startedAt,
  });
  // Doúčtování nesmí shodit odpověď; rezervace dál platí jako horní odhad.
  if (error) console.error('[ai-gateway] ai_complete failed', error.code);
}

/**
 * Odhad rezervace tokenů: ~3 znaky na token vstupu + strop výstupu. Do vstupu patří tělo požadavku, server-načtený
 * kontext a režie, kterou klient neposílá, ale model ji dostane (systémová instrukce, bezpečnostní pravidla, schéma).
 */
export const PROMPT_OVERHEAD_CHARS = 4000;
export function estimateReservation(bodyChars: number, contextChars: number, maxOutputTokens: number): number {
  return Math.min(1_000_000, Math.ceil((bodyChars + contextChars + PROMPT_OVERHEAD_CHARS) / 3) + maxOutputTokens);
}

/** Hrubý odhad znaků, které board přidá do promptu (tituly, popisy, komentáře, checklisty + režie na kartu). */
export function estimateBoardChars(columns: Column[]): number {
  let n = 0;
  for (const col of columns)
    for (const c of col.cards) {
      if (c.archived) continue;
      n += 100 + c.title.length + (c.details?.length ?? 0);
      for (const m of c.comments ?? []) n += m.content.length;
      for (const i of c.checklist ?? []) n += i.text.length;
    }
  return n;
}

export function requireProjectId(body: Record<string, unknown>): string {
  const id = body.projectId;
  if (typeof id !== 'string' || id.length === 0 || id.length > 200) {
    throw new AiGatewayError('bad_request', 'Chybí identifikátor projektu.');
  }
  return id;
}

/** Odpověď modelu -> JSON (strukturované featury). Jediná kopie parseru. */
export function parseModelJson(content: string): unknown {
  let text = content.trim();
  const think = text.lastIndexOf('</think>');
  if (think !== -1) text = text.slice(think + 8).trim();
  text = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first !== -1 && last > first) text = text.slice(first, last + 1);
  try {
    return JSON.parse(text);
  } catch {
    throw new AiGatewayError('bad_model_output', 'AI vrátila neplatný formát dat. Zkuste to prosím znovu.');
  }
}

export function errorResponse(err: AiGatewayError): NextResponse {
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
  if (err.code === 'rate_limited' || err.code === 'budget_exceeded') headers['Retry-After'] = '60';
  return NextResponse.json({ error: err.message, code: err.code }, { status: err.status, headers });
}

export async function runAi<I>(req: NextRequest, feature: AiFeature<I>): Promise<NextResponse> {
  const startedAt = Date.now();
  let requestId: string | null = null;
  let auth: Authenticated | null = null;

  try {
    const body = await readJsonBody(req, feature.maxBodyBytes ?? DEFAULT_MAX_BODY);
    auth = await authenticate(req);
    const policy = policyFor(auth.tier ?? 'dev'); // tier je po authenticate() (gate zapnutý) vždy daný; 'dev' jen pro typ

    const input = feature.parse(body);
    const projectId = feature.needsProject ? requireProjectId(body) : null;

    // Kontext se načte NEJDŘÍV pod identitou volajícího (RLS): nečlen projekt nevidí -> 403 `forbidden`
    // dřív, než se cokoli rezervuje nebo volá provider. Teprve pak se rezervuje kvóta podle SKUTEČNÉ
    // velikosti promptu (tělo + server-načtený kontext), ne jen podle těla požadavku.
    let board: Column[] = [];
    let project: { id: string; name: string } | null = null;
    let context: ProjectContext | null = null;
    let contextChars = 0;
    if (projectId) {
      if (feature.contextPurpose) {
        context = await buildProjectContext(auth.db, projectId, {
          purpose: feature.contextPurpose,
          focus: feature.contextFocus?.(input),
        });
        board = context.columns;
        project = context.project;
        contextChars = context.rendered.length;
      } else {
        const loaded = await loadBoard(auth.db, projectId);
        board = loaded.columns;
        project = loaded.project;
        contextChars = estimateBoardChars(board);
      }
    }

    const pre = feature.precompute?.({ input, board, project, context }) ?? null;
    if (pre) {
      // Deterministický výsledek nestojí tokeny, ale NENÍ zadarmo bez omezení: bere se z per-minutového limitu a zapíše se do
      // ledgeru (model 'deterministic', 0 tokenů), aby se opakovanými voláními nedala donekonečna zatěžovat DB.
      const shortcutId = await reserve(auth.db, feature.name, projectId, 0, policy);
      await complete(auth.db, shortcutId, 'succeeded', { model: 'deterministic', usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }, startedAt });
      return NextResponse.json(
        { content: JSON.stringify(pre), model: 'deterministic', usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }, parsed: pre, deterministic: true },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    let prepared: unknown = null;
    if (feature.prepare && projectId) {
      prepared = await feature.prepare({ db: auth.db, input, projectId, context });
      contextChars += feature.estimateExtraChars?.(prepared) ?? 0;
    }

    // Odhad: ~3 znaky na token vstupu + strop výstupu dané featury.
    const reserved = estimateReservation(JSON.stringify(body).length, contextChars, feature.maxOutputTokens);
    requestId = await reserve(auth.db, feature.name, projectId, reserved, policy);

    let response: AiResponse;
    try {
      response = await feature.run({ input, board, project, context, db: auth.db, prepared });
    } catch (err) {
      if (err instanceof AiGatewayError) throw err; // např. prázdný board -> 400
      if (err instanceof AiProviderError) {
        throw new AiGatewayError(err.code, err.message);
      }
      console.error('[ai-gateway] provider call failed', (err as Error)?.name);
      throw new AiGatewayError('ai_failed', 'Služba AI selhala. Zkuste to prosím znovu.');
    }

    let parsed = feature.structured ? parseModelJson(response.content) : undefined;
    if (feature.structured && feature.postprocess) {
      parsed = feature.postprocess({ input, parsed, context });
      response = { ...response, content: JSON.stringify(parsed) };
    }

    const finishedId = requestId;
    await complete(auth.db, requestId, 'succeeded', {
      model: response.model,
      usage: response.usage,
      startedAt,
    });
    requestId = null;

    // Validace + uložení výstupu až po doúčtování: spotřeba tokenů je v ledgeru přesná i když uložení selže.
    const extra = feature.finalize
      ? await feature.finalize({ input, board, project, context, db: auth.db, prepared, response, parsed, requestId: finishedId })
      : {};

    // Featury s `finalize` vracejí jen ověřený výsledek (ne surový výstup modelu).
    const body_ = feature.finalize
      ? { model: response.model, usage: response.usage, ...extra }
      : feature.structured
        ? { ...response, parsed }
        : { ...response };
    return NextResponse.json(body_, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const gw =
      err instanceof AiGatewayError
        ? err
        : new AiGatewayError('ai_failed', 'Služba AI selhala. Zkuste to prosím znovu.');
    if (!(err instanceof AiGatewayError)) console.error('[ai-gateway] unexpected', (err as Error)?.name);
    if (auth && requestId) {
      await complete(auth.db, requestId, 'failed', { errorCode: gw.code, startedAt });
    }
    return errorResponse(gw);
  }
}

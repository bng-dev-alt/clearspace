import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { AiGatewayError } from '../../../../lib/ai/errors';
import { authenticate, complete, errorResponse, estimateReservation, readJsonBody, reserve, type Authenticated } from '../../../../lib/ai/gateway';
import { aiServerSecret } from '../../../../lib/ai/owner';
import { policyFor } from '../../../../lib/ai/policy';
import { optStr, str } from '../../../../lib/ai/validate';
import { todayInTz } from '../../../../lib/intelligence/facts';
import { meetingPiEnabled } from '../../../../lib/intelligence/context';
import { aiService } from '../../../../services/ai/aiService';
import { classifyIntent, clarifyAnswer, deterministicAnswer, mentionedProjects, type Answer, type NamedProject } from '../../../../lib/assistant/core';
import { listAccessibleProjects, loadActivities, loadBundles, loadHistory, loadLastMeeting, startOfYesterdayPrague } from '../../../../lib/assistant/data';
import { buildBriefing } from '../../../../lib/assistant/briefing';
import { fitForStorage, type StructuredAnswer } from '../../../../lib/assistant/structured';
import { buildAssistantPrompt, factsForModel, validateModelAnswer } from '../../../../lib/assistant/model';

/**
 * V1.2 FP-11 global assistant (read-only). Same gate as every /api/intelligence route: verified login + the server-side AI allowlist
 * (authenticate), ledger + per-minute limit + daily token budget (ai_reserve / ai_complete). Every read uses the caller's JWT client
 * (RLS); a project id from the client is used only when it is in the caller's own project list. No tool calling, no writes to project
 * data: the only write is the caller's private conversation (persist_assistant_turn, server secret).
 */
const FEATURE = 'workspace_assistant';
const MODEL_INTENTS = new Set(['summary', 'focus', 'other']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
const modelConfigured = () => Boolean(process.env.GEMINI_API_KEY?.trim());

export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  let auth: Authenticated | null = null;
  let pending: string | null = null;
  try {
    const body = await readJsonBody(req, 16 * 1024);
    auth = await authenticate(req);
    const policy = policyFor(auth.tier ?? 'dev');
    const message = str(body.message, 'message', 2000, { min: 1 }).trim();
    if (!message) throw new AiGatewayError('bad_request', 'Napište otázku.');
    const scopeId = optStr(body.projectId, 'projectId', 200);
    const resumed = typeof body.conversationId === 'string' && UUID.test(body.conversationId);
    const conversationId = resumed ? (body.conversationId as string) : randomUUID();
    const now = new Date();
    const today = todayInTz(now);

    // ---- which projects: never more than the caller's own list (RLS) ----
    const projects = await listAccessibleProjects(auth.db);
    const scoped = scopeId ? projects.find((p) => p.id === scopeId) : undefined;
    if (scopeId && !scoped) throw new AiGatewayError('forbidden', 'K tomuto projektu nemáte přístup.');
    const named = mentionedProjects(message, projects);
    let targets: NamedProject[];
    let answer: Answer | null = null;
    if (named.length === 1) targets = named;
    else if (named.length > 1 && scoped && named.some((p) => p.id === scoped.id)) targets = [scoped];
    else if (named.length > 1) { targets = []; answer = clarifyAnswer(named); }
    else targets = scoped ? [scoped] : projects;
    const allProjects = !scoped && named.length !== 1;

    // ---- deterministic layer ----
    const intent = classifyIntent(message);
    let note: string | null = null;
    let ledgerId: string | null = null;
    let meeting = null;
    let structured: StructuredAnswer | null = null;
    if (!answer) {
      const bundles = await loadBundles(auth.db, targets, now);
      const ids = targets.map((p) => p.id);
      const since = startOfYesterdayPrague(today);
      const activities = intent === 'changes' ? await loadActivities(auth.db, ids, since) : [];
      meeting = intent === 'last_meeting' ? await loadLastMeeting(auth.db, ids, now) : null;
      answer = deterministicAnswer({ intent, targets: bundles, allProjects, userId: auth.user.id, today, activities, meeting, since });
      // structured working output: counted from the same authorised bundles, never model-written (see lib/assistant/structured.ts)
      structured = answer.kind === 'deterministic' ? buildBriefing({ intent, question: message, targets: bundles, allProjects, userId: auth.user.id, today, now }) : null;

      // ---- AI interpretation (only for summary / focus / free questions, only on this explicit request) ----
      if (MODEL_INTENTS.has(intent) && modelConfigured()) {
        const { facts, refs } = factsForModel(bundles, today, meeting, meetingPiEnabled());
        const history = resumed ? await loadHistory(auth.db, conversationId) : [];
        const messages = buildAssistantPrompt({ question: message, intent, facts, draft: answer.content, history });
        try {
          pending = await reserve(auth.db, FEATURE, targets.length === 1 ? targets[0].id : null,
            estimateReservation(JSON.stringify(messages).length, 0, 1200), policy);
        } catch (e) {
          if (!(e instanceof AiGatewayError) || e.code !== 'budget_exceeded') throw e;
          note = 'Denní rozpočet AI je vyčerpaný, odpověď je spočítaná jen z dat.';
        }
        if (pending) {
          try {
            const res = await aiService.executeAssistant(messages);
            await complete(auth.db, pending, 'succeeded', { model: res.model, usage: res.usage, startedAt });
            ledgerId = pending; pending = null;
            const v = validateModelAnswer(res.content, { refs, factsJson: JSON.stringify(facts), draft: answer.content, question: message,
              projectIds: answer.projectIds.length ? answer.projectIds : ids });
            if (v.ok) answer = v.answer;
            else note = 'Odpověď AI neprošla kontrolou faktů (obsahovala údaje, které v datech nejsou), proto zobrazuji odpověď spočítanou přímo z dat.';
          } catch {
            await complete(auth.db, pending as string, 'failed', { errorCode: 'ai_failed', startedAt });
            pending = null;
            note = 'AI interpretace teď není k dispozici, odpověď je spočítaná jen z dat.';
          }
        }
      }
    }
    if (note && answer.kind !== 'ai') answer = { ...answer, content: `${answer.content}\n\n${note}` };
    if (note && structured) structured = { ...structured, aiNote: note };   // the structured view replaces the text list, so it must carry the notice too

    // a deterministic answer costs no tokens but still counts toward the per-minute limit (same rule as feature.precompute)
    if (!ledgerId) {
      ledgerId = await reserve(auth.db, FEATURE, null, 0, policy);
      await complete(auth.db, ledgerId, 'succeeded', { model: 'deterministic', usage: ZERO, startedAt });
    }

    // the structured block is stored as one extra element at the end of `sources` (no schema change; the client splits it off again)
    if (structured) structured = fitForStorage(structured);
    const stored = structured ? [...answer.sources, { type: 'structured', v: structured.v, data: structured }] : answer.sources;
    const { error } = await auth.db.rpc('persist_assistant_turn', {
      p_server_secret: aiServerSecret(), p_conversation_id: conversationId, p_question: message, p_answer: answer.content.slice(0, 8000),
      p_kind: answer.kind, p_sources: stored, p_project_ids: answer.projectIds, p_request_id: ledgerId,
    });
    if (error) console.error('[assistant] persist failed', error.code);

    return NextResponse.json({
      conversationId, intent, persisted: !error, createdAt: new Date().toISOString(),
      answer: { kind: answer.kind, content: answer.content, sources: answer.sources, projectIds: answer.projectIds, ...(structured ? { structured } : {}) },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const gw = err instanceof AiGatewayError ? err : new AiGatewayError('ai_failed', 'Asistent teď neodpověděl. Zkuste to prosím znovu.');
    if (!(err instanceof AiGatewayError)) console.error('[assistant] unexpected', (err as Error)?.name);
    if (auth && pending) await complete(auth.db, pending, 'failed', { errorCode: gw.code, startedAt });
    return errorResponse(gw);
  }
}

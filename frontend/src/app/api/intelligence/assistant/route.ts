import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { AiGatewayError } from '../../../../lib/ai/errors';
import { authenticate, complete, errorResponse, estimateReservation, readJsonBody, reserve, type Authenticated } from '../../../../lib/ai/gateway';
import { aiServerSecret } from '../../../../lib/ai/owner';
import { policyFor, type AiPolicy } from '../../../../lib/ai/policy';
import { optStr, str } from '../../../../lib/ai/validate';
import { todayInTz } from '../../../../lib/intelligence/facts';
import { meetingPiEnabled } from '../../../../lib/intelligence/context';
import { aiService } from '../../../../services/ai/aiService';
import {
  addDaysKey, clarifyAnswer, deterministicAnswer, endOfWeek, mentionedProjects, Sources, type Answer, type AssistantSource, type MeetingLite, type NamedProject, type ProjectBundle,
} from '../../../../lib/assistant/core';
import { classifyIntent, fold, isFollowUp, ROUTABLE, searchTerms, sinceLastMeeting, type Intent } from '../../../../lib/assistant/intents';
import {
  listAccessibleProjects, loadActivities, loadBundles, loadComments, loadDocuments, loadEditable, loadHistory, loadItems, loadLastMeeting,
  loadMeetingById, loadMeetingDocIds, loadMeetings, loadMeetingSummary, loadTaskTexts, startOfYesterdayPrague, type ItemLite,
} from '../../../../lib/assistant/data';
import {
  briefingAnswer, commitmentsAnswer, decisionsAnswer, documentsAnswer, draftFollowUpAnswer, draftMessageAnswer, followUpChips, helpAnswer,
  meetingLines, meetingWindow, mentionedPerson, personById, myOverdueAnswer, peopleAnswer, risksAnswer, searchAnswer, searchRows, upcomingAnswer, type Base, type SearchHit,
} from '../../../../lib/assistant/answers';
import { emptyExtras, EXTRAS_VERSION, parseFocus, type Extras, type Focus } from '../../../../lib/assistant/extras';
import { buildBriefing } from '../../../../lib/assistant/briefing';
import { fitForStorage, type StructuredAnswer } from '../../../../lib/assistant/structured';
import { buildAssistantJsonPrompt, buildRouterPrompt, factsForModel } from '../../../../lib/assistant/model';
import { parseRoute, validateAiJson } from '../../../../lib/assistant/validate';
import { withShowcase } from '../../../../lib/assistant/showcase';
import { isDemoVisitor } from '../../../../lib/assistant/demo';

/**
 * Global assistant (read-only). Two layers: deterministic facts from data the caller may read (RLS, the caller's JWT client) -> optional
 * AI interpretation (validated line by line against those facts) -> structured response with per-item citations.
 *  * Pilot accounts (server allowlist): ledger + per-minute limit + daily token budget (ai_reserve / ai_complete); private conversation
 *    persisted through persist_assistant_turn (server secret). No tool calling, no writes to project data.
 *  * PUBLIC DEMO visitor (RUN 02, D2): deterministic answers + prepared showcases only. NEVER a model call, NEVER persisted (the demo is
 *    one shared account, so stored history would leak between visitors), no write actions. Decided here, on the server.
 */
const FEATURE = 'workspace_assistant';
const MODEL_INTENTS = new Set<Intent>(['summary', 'focus', 'daily_brief', 'other', 'search', 'prepare_meeting']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
const modelConfigured = () => Boolean(process.env.GEMINI_API_KEY?.trim());

const demoHits = new Map<string, number[]>(); // ponytail: per-instance limiter for the demo (no ledger row, no tokens); 20 questions / minute
function demoLimit(key: string) {
  const now = Date.now(); const recent = (demoHits.get(key) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 20) throw new AiGatewayError('rate_limited', 'Příliš mnoho dotazů. Zkuste to prosím za minutu.');
  demoHits.set(key, [...recent, now]); if (demoHits.size > 5000) demoHits.clear();
}
/** 00:00 of a Prague calendar day as an ISO instant. */
const midnight = (day: string) => startOfYesterdayPrague(addDaysKey(day, 1));
const pragueDay = (iso: string) => todayInTz(new Date(iso));

/** Merge the AI layer's sources into the deterministic list (deterministic numbering stays valid for the sections). */
function mergeAi(det: AssistantSource[], ai: AssistantSource[], lines: string[]): { sources: AssistantSource[]; lines: string[] } {
  const S = new Sources(); S.list = [...det];
  const map = new Map(ai.map((s) => [s.n, S.ref(s.type, s.id, s.projectId, s.label, s.parentId)]));
  return { sources: S.list, lines: lines.map((l) => l.replace(/\[(\d+)\]/g, (m, k: string) => map.get(Number(k)) ?? '')) };
}

export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  let auth: Authenticated | null = null;
  let pending: string | null = null;
  try {
    const body = await readJsonBody(req, 16 * 1024);
    auth = await authenticate(req, { gate: false, allowDemo: true });
    const demo = isDemoVisitor(auth.user);
    if (!demo && !auth.tier) throw new AiGatewayError('ai_owner_only', 'AI funkce jsou zatím dostupné jen vlastníkovi instalace.');
    if (demo) demoLimit(auth.user.id);
    const policy: AiPolicy | null = demo ? null : policyFor(auth.tier ?? 'dev');
    const useModel = !demo && modelConfigured();
    const message = str(body.message, 'message', 2000, { min: 1 }).trim();
    if (!message) throw new AiGatewayError('bad_request', 'Napište otázku.');
    const scopeId = optStr(body.projectId, 'projectId', 200);
    const resumed = typeof body.conversationId === 'string' && UUID.test(body.conversationId);
    const conversationId = resumed ? (body.conversationId as string) : randomUUID();
    const now = new Date();
    const today = todayInTz(now);
    const db = auth.db;

    // ---- which projects: never more than the caller's own list (RLS)
    const projects = await listAccessibleProjects(db);
    const known = new Set(projects.map((p) => p.id));
    const scoped = scopeId ? projects.find((p) => p.id === scopeId) : undefined;
    if (scopeId && !scoped) throw new AiGatewayError('forbidden', 'K tomuto projektu nemáte přístup.');

    // ---- conversation focus: stored with the caller's last answer (own rows, RLS) or, for the never-persisted demo, sent by the client.
    // Either way only a HINT: project ids must be in the caller's list, meetings are re-read under RLS.
    const history = !demo && resumed ? await loadHistory(db, conversationId) : { turns: [], focus: undefined };
    const rawFocus: Focus | undefined = history.focus ?? parseFocus(body.focus);
    const focus: Focus | undefined = rawFocus ? { ...rawFocus, projectIds: rawFocus.projectIds.filter((id) => known.has(id)) } : undefined;

    let intent = classifyIntent(message);
    let routed = false;
    let ledgerId: string | null = null;

    // ---- bounded LLM router: only when no rule matched (pilot accounts with a model; never the demo)
    if (intent === 'other' && useModel && policy) {
      try {
        const msgs = buildRouterPrompt(message, history.turns.filter((t) => t.role === 'user').map((t) => t.content));
        const rid = await reserve(db, FEATURE, null, estimateReservation(JSON.stringify(msgs).length, 0, 200), policy);
        try {
          const res = await aiService.executeAssistantRoute(msgs);
          await complete(db, rid, 'succeeded', { model: res.model, usage: res.usage, startedAt });
          const r = parseRoute(res.content, ROUTABLE);
          if (r) { intent = r as Intent; routed = true; }
        } catch { await complete(db, rid, 'failed', { errorCode: 'ai_failed', startedAt }); }
      } catch (e) { if (!(e instanceof AiGatewayError) || (e.code !== 'budget_exceeded' && e.code !== 'rate_limited')) throw e; }
    }

    // ---- draft revision ("Zkrať tu zprávu") re-runs the previous draft from the same facts with another variant
    let short = false, formal = false, revising = false;
    if (intent === 'revise_draft') {
      revising = true;
      if (!focus?.draft) {
        return respond({ conversationId, intent, demo, persisted: false, answer: { kind: 'limitation', content: 'Nemám rozpracovaný koncept zprávy, který bych mohl upravit. Napište třeba „Připrav zprávu pro …“ nebo „Připrav mi follow-up“.', sources: [], projectIds: [] } });
      }
      const q = fold(message);
      short = /(zkrat|kratsi|strucn|shorter|shorten)/.test(q) ? true : !!focus.draft.short;
      formal = /(neformaln|less formal|mene formal)/.test(q) ? false : /(formaln|more formal)/.test(q) ? true : !!focus.draft.formal;
      intent = focus.draft.kind === 'message' ? 'draft_message' : 'draft_follow_up';
    }

    // ---- targets: chosen project > named project > focus (follow-up) > all accessible
    const named = mentionedProjects(message, projects);
    const followUp = !scoped && named.length === 0 && !!focus?.projectIds.length && (isFollowUp(message) || !!focus.draft && intent.startsWith('draft'));
    let targets: NamedProject[];
    let answer: Answer | null = null;
    if (named.length === 1) targets = named;
    else if (named.length > 1 && scoped && named.some((p) => p.id === scoped.id)) targets = [scoped];
    else if (named.length > 1) { targets = []; answer = clarifyAnswer(named); }
    else if (scoped) targets = [scoped];
    else if (followUp) targets = projects.filter((p) => focus!.projectIds.includes(p.id));
    else targets = projects;
    const allProjects = !scoped && named.length !== 1 && !(followUp && targets.length === 1);
    const focusMeetingId = followUp || intent === 'draft_follow_up' ? focus?.meetingId : undefined;

    let note: string | null = null;
    let structured: StructuredAnswer | null = null;
    let bundles: ProjectBundle[] = [];
    let modelExtra: { items?: ItemLite[]; hits?: SearchHit[] } = {};
    let lastMeeting: MeetingLite | null = null;
    if (!answer) {
      bundles = await loadBundles(db, targets, now);
      const ids = targets.map((p) => p.id);
      // only intents that can propose a task need the (read-only) permission check
      const editable = demo || !['commitments', 'owners'].includes(intent) ? new Set<string>() : await loadEditable(db, ids);
      const base: Base = { targets: bundles, allProjects, userId: auth.user.id, today, question: message, editable };
      const pastMeetings = () => loadMeetings(db, ids, { to: now.toISOString(), desc: true, limit: 100 });
      const focusMeeting = async () => (focusMeetingId ? loadMeetingById(db, focusMeetingId).then((m) => (m && ids.includes(m.projectId) ? m : null)) : null);

      switch (intent) {
        case 'help': answer = helpAnswer(); break;
        case 'commitments':
        case 'owners': {
          if (intent === 'owners' && !focusMeetingId) { answer = peopleAnswer({ ...base, mode: 'owners' }); break; }
          const openOnly = /(otevren|nesplnen|nevyresen|vsechn|\bopen\b|pending|all )/.test(fold(message));
          const items = await loadItems(db, ids, { kinds: ['decision', 'action_item', 'follow_up'] });
          const past = await pastMeetings();
          const fm = await focusMeeting();
          const withItems = new Set(items.map((i) => i.meetingId));
          const meeting = fm && Date.parse(fm.occurredAt) <= now.getTime() ? fm : past.find((m) => withItems.has(m.id)) ?? past[0] ?? null;
          answer = commitmentsAnswer({ ...base, items, meeting, openOnly });
          modelExtra = { items };
          break;
        }
        case 'decisions': {
          let items = await loadItems(db, ids, { kinds: ['decision', 'open_question'] });
          const past = await pastMeetings();
          const meetings = new Map(past.map((m) => [m.id, m]));
          // RUN 03: "What did we decide in the last meeting?" = the latest past meeting that has decisions, not every meeting
          if (/(posledni|minul|predchozi|last|previous)[a-z]* (porad|schuz|meeting|jednani|call|sync)/.test(fold(message))) {
            const last = past.find((m) => items.some((i) => i.meetingId === m.id));
            if (last) items = items.filter((i) => i.meetingId === last.id);
          }
          answer = decisionsAnswer({ ...base, items, meetings, outstanding: /(nevyresen|otevren|outstanding|open|cek|pending|neschval)/.test(fold(message)) });
          break;
        }
        case 'risks': answer = risksAnswer({ ...base, items: await loadItems(db, ids, { kinds: ['risk', 'blocker'] }) }); break;
        case 'documents': answer = documentsAnswer({ ...base, docs: await loadDocuments(db, ids) }); break;
        case 'search': {
          const terms = searchTerms(message).filter((t) => !targets.some((p) => allProjects ? false : fold(p.name).includes(t)));
          const [tasks, comments, items, meetings, docs] = await Promise.all([loadTaskTexts(db, ids), loadComments(db, ids), loadItems(db, ids),
            loadMeetings(db, ids, { desc: true, limit: 200 }), loadDocuments(db, ids)]);
          const hits = searchRows(terms, { tasks, comments, items, meetings, docs });
          answer = searchAnswer({ ...base, hits, terms });
          modelExtra = { hits };
          break;
        }
        case 'upcoming_meetings': {
          const w = meetingWindow(message, today);
          const from = w.label === 'dnes' || w.from !== today ? midnight(w.from) : now.toISOString();
          answer = upcomingAnswer({ ...base, meetings: await loadMeetings(db, ids, { from, to: midnight(w.to), limit: 40 }), label: w.label });
          break;
        }
        case 'prepare_meeting': {
          const upcoming = await loadMeetings(db, ids, { from: now.toISOString(), to: midnight(addDaysKey(today, 15)), limit: 40 });
          const fm = await focusMeeting();
          const q = fold(message);
          const tomorrow = addDaysKey(today, 1);
          const byTitle = upcoming.filter((m) => fold(m.title).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !/^(porad|schuz|meeting|projekt)/.test(w)).some((w) => q.includes(w.slice(0, Math.max(4, w.length - 2)))));
          const meeting = (fm && Date.parse(fm.occurredAt) > now.getTime() ? fm : null)
            ?? (/zitr|tomorrow/.test(q) ? upcoming.find((m) => pragueDay(m.occurredAt) === tomorrow) : undefined)
            ?? (byTitle.length === 1 ? byTitle[0] : undefined) ?? upcoming[0] ?? null;
          const project = meeting ? bundles.find((b) => b.id === meeting.projectId) : undefined;
          if (!meeting || !project) {
            answer = { kind: 'deterministic', content: `V příštích 14 dnech není ${allProjects ? 've vašich projektech' : `v projektu ${targets[0]?.name ?? ''}`} naplánovaná žádná porada${/zitr|tomorrow/.test(q) ? ' na zítřek' : ''}, ke které bych připravil briefing.`, sources: [], projectIds: ids };
            break;
          }
          // the last meeting that already took place (another upcoming one between now and the target is not "previous")
          const [prev] = await loadMeetings(db, [project.id], { to: new Date(Math.min(Date.parse(meeting.occurredAt), now.getTime())).toISOString(), desc: true, limit: 1 });
          const previous = prev ?? null;
          const [items, docs, meetingDocIds, previousSummary] = await Promise.all([loadItems(db, [project.id]), loadDocuments(db, [project.id]),
            loadMeetingDocIds(db, meeting.id), previous ? loadMeetingSummary(db, previous.id) : Promise.resolve(null)]);
          answer = briefingAnswer({ ...base, meeting, project, previous, previousSummary: meetingPiEnabled() || demo ? previousSummary : null, items, docs, meetingDocIds });
          modelExtra = { items: items.filter((i) => i.meetingId === previous?.id || i.state !== 'applied') };
          break;
        }
        case 'draft_message': {
          const items = await loadItems(db, ids, { kinds: ['action_item', 'follow_up'] });
          const fromFocus = focus?.personId ? personById(focus.personId, bundles) : null;
          // a newly named person always wins; the previous draft's recipient is kept only for a revision / unnamed follow-up
          const person = mentionedPerson(message, bundles, items) ?? fromFocus;
          if (!person && targets.length !== 1) {
            answer = { kind: 'clarify', content: 'Pro koho má zpráva být? Napište jméno člena týmu (např. „Připrav zprávu pro Petra“), nebo vyberte projekt pro zprávu celému týmu.', sources: [], projectIds: [] };
            break;
          }
          answer = draftMessageAnswer({ ...base, person, items, short, formal });
          break;
        }
        case 'draft_follow_up': {
          const fm = await focusMeeting();
          const past = await pastMeetings();
          const items = await loadItems(db, ids);
          const withItems = new Set(items.map((i) => i.meetingId));
          const meeting = fm && Date.parse(fm.occurredAt) <= now.getTime() ? fm : past.find((m) => withItems.has(m.id)) ?? past[0] ?? null;
          const [next] = meeting ? await loadMeetings(db, [meeting.projectId], { from: now.toISOString(), limit: 1 }) : [];
          const summary = meeting && (meetingPiEnabled() || demo) ? await loadMeetingSummary(db, meeting.id) : null;
          // RUN 03: a named recipient ("Připrav follow-up pro Petra", "Change the recipient to Petr") or, while revising, the previous one
          const to = mentionedPerson(message, bundles, items) ?? (revising && focus?.personId ? personById(focus.personId, bundles) : null);
          answer = draftFollowUpAnswer({ ...base, meeting, items, next: next ?? null, summary, short, formal, to });
          break;
        }
        case 'team': answer = peopleAnswer({ ...base, mode: 'team' }); break;
        case 'review': answer = peopleAnswer({ ...base, mode: 'review' }); break;
        case 'my_overdue': answer = myOverdueAnswer(base); break;
        default: {
          // classic intents (deterministic layer of V1.2) + RUN 02 additions: daily brief = focus + today's meetings; week + meetings
          const core: Intent = intent === 'daily_brief' ? 'focus' : intent;
          let since = startOfYesterdayPrague(today);
          let sinceMeeting: MeetingLite | undefined;
          if (core === 'changes' && sinceLastMeeting(message)) { [sinceMeeting] = await pastMeetings(); if (sinceMeeting) since = sinceMeeting.occurredAt; }
          const activities = core === 'changes' ? await loadActivities(db, ids, since) : [];
          lastMeeting = core === 'last_meeting' ? await loadLastMeeting(db, ids, now) : null;
          answer = deterministicAnswer({ intent: core, targets: bundles, allProjects, userId: auth.user.id, today, activities, meeting: lastMeeting, since });
          structured = answer.kind === 'deterministic' ? buildBriefing({ intent: core, question: message, targets: bundles, allProjects, userId: auth.user.id, today, now }) : null;
          const ex = emptyExtras();
          if (intent === 'daily_brief' || intent === 'week') {
            const w = intent === 'week' ? { from: today, to: addDaysKey(endOfWeek(today), 1) } : { from: today, to: addDaysKey(today, 1) };
            const ms = await loadMeetings(db, ids, { from: midnight(w.from), to: midnight(w.to), limit: 20 });
            const S = new Sources(); S.list = [...answer.sources];
            ex.sections.push({ title: intent === 'week' ? 'Porady do konce týdne' : 'Dnešní porady', kind: 'facts', lines: ms.length ? meetingLines(S, ms, bundles, allProjects) : ['- Žádná porada.'] });
            answer = { ...answer, sources: S.list };
          }
          if (sinceMeeting) { const S = new Sources(); S.list = [...answer.sources]; answer = { ...answer, content: `Od porady ${sinceMeeting.title} ${S.ref('meeting', sinceMeeting.id, sinceMeeting.projectId, sinceMeeting.title)}:\n${answer.content}`, sources: S.list }; }
          if (lastMeeting) ex.focus = { projectIds: [lastMeeting.projectId], meetingId: lastMeeting.id };
          answer = { ...answer, extras: ex };
        }
      }

      // ---- AI interpretation (pilot accounts only, only on this explicit request, only for interpretation-worthy intents)
      // a search with no hit has nothing to interpret: the model would only pad it with unrelated advice (RUN 03 evaluation)
      if (useModel && policy && MODEL_INTENTS.has(intent) && answer.kind === 'deterministic' && !(intent === 'search' && !modelExtra.hits?.length)) {
        // only the projects this answer is about (the briefing's project, the projects of the search hits), never every accessible one
        const about = new Set(answer.extras?.focus?.projectIds?.length && (intent === 'prepare_meeting' || intent === 'search') ? answer.extras.focus.projectIds : bundles.map((b) => b.id));
        const { facts, info } = factsForModel(bundles.filter((b) => about.has(b.id)), today, lastMeeting, meetingPiEnabled(), modelExtra);
        const draft = [answer.content, ...(answer.extras?.sections ?? []).flatMap((s) => [s.title, ...s.lines])].join('\n').slice(0, 6000);
        const messages = buildAssistantJsonPrompt({ question: message, intent, facts, draft, history: history.turns });
        try {
          pending = await reserve(db, FEATURE, targets.length === 1 ? targets[0].id : null, estimateReservation(JSON.stringify(messages).length, 0, 1200), policy);
        } catch (e) {
          if (!(e instanceof AiGatewayError) || e.code !== 'budget_exceeded') throw e;
          note = 'Denní rozpočet AI je vyčerpaný, odpověď je spočítaná jen z dat.';
        }
        if (pending) {
          try {
            const res = await aiService.executeAssistantJson(messages);
            await complete(db, pending, 'succeeded', { model: res.model, usage: res.usage, startedAt });
            ledgerId = pending; pending = null;
            const v = validateAiJson(res.content, info, message);
            if (v) {
              const merged = mergeAi(answer.sources, v.sources, [...v.answer, ...v.nextSteps]);
              const ex: Extras = answer.extras ?? emptyExtras();
              const sections = [...ex.sections];
              if (!structured) sections.unshift({ title: 'Z dat aplikace', kind: 'facts', lines: answer.content.split('\n') });
              const steps = merged.lines.slice(v.answer.length);
              if (steps.length) sections.push({ title: 'Doporučené další kroky (AI)', kind: 'suggestions', lines: steps.map((l) => `- ${l}`) });
              answer = { ...answer, kind: 'ai', content: merged.lines.slice(0, v.answer.length).join('\n'), sources: merged.sources,
                extras: { ...ex, sections, missing: [...ex.missing, ...v.missing].slice(0, 5), ...(v.dropped ? { dropped: v.dropped } : {}) } };
            } else note = 'Odpověď AI neprošla kontrolou faktů (žádná věta neměla oporu v citovaných datech), proto zobrazuji odpověď spočítanou přímo z dat.';
          } catch {
            await complete(db, pending as string, 'failed', { errorCode: 'ai_failed', startedAt });
            pending = null;
            note = 'AI interpretace teď není k dispozici, odpověď je spočítaná jen z dat.';
          }
        }
      }
      if (demo) answer = withShowcase(answer, intent, bundles, today, auth.user.id);
    }
    if (note && answer.kind !== 'ai') answer = { ...answer, content: `${answer.content}\n\n${note}` };
    if (note && structured) structured = { ...structured, aiNote: note };

    // ---- extras: focus for the next question, prepared follow-up questions; the demo never gets a write action
    const ex: Extras = answer.extras ?? emptyExtras();
    if (!ex.focus && answer.projectIds.length && answer.projectIds.length <= 5) ex.focus = { projectIds: answer.projectIds };
    if (!ex.actions.length) ex.actions = followUpChips(intent);
    if (demo) ex.actions = ex.actions.filter((a) => a.kind !== 'create_task');
    answer = { ...answer, extras: ex };
    if (routed) ex.missing = [...ex.missing, 'Otázku zařadil jazykový model (žádné pravidlo jí neodpovídalo).'].slice(0, 5);

    if (demo) return respond({ conversationId, intent, demo, persisted: false, answer, structured });

    // a deterministic answer costs no tokens but still counts toward the per-minute limit (same rule as feature.precompute)
    if (!ledgerId) {
      ledgerId = await reserve(db, FEATURE, null, 0, policy!);
      await complete(db, ledgerId, 'succeeded', { model: 'deterministic', usage: ZERO, startedAt });
    }
    // the structured blocks are stored as trailing elements of `sources` (no schema change; the client splits them off again)
    if (structured) structured = fitForStorage(structured);
    // order kept backward compatible: numbered sources, then extras, and the V1.2 structured block stays the LAST element
    const stored: unknown[] = [...answer.sources, { type: 'extras', v: EXTRAS_VERSION, data: ex }];
    if (structured) stored.push({ type: 'structured', v: structured.v, data: structured });
    const { error } = await db.rpc('persist_assistant_turn', {
      p_server_secret: aiServerSecret(), p_conversation_id: conversationId, p_question: message, p_answer: answer.content.slice(0, 8000),
      p_kind: answer.kind, p_sources: stored, p_project_ids: answer.projectIds, p_request_id: ledgerId,
    });
    if (error) console.error('[assistant] persist failed', error.code);
    return respond({ conversationId, intent, demo, persisted: !error, answer, structured });
  } catch (err) {
    const gw = err instanceof AiGatewayError ? err : new AiGatewayError('ai_failed', 'Asistent teď neodpověděl. Zkuste to prosím znovu.');
    if (!(err instanceof AiGatewayError)) console.error('[assistant] unexpected', (err as Error)?.name);
    if (auth && pending) await complete(auth.db, pending, 'failed', { errorCode: gw.code, startedAt });
    return errorResponse(gw);
  }
}

function respond(r: { conversationId: string; intent: string; demo: boolean; persisted: boolean; answer: Answer; structured?: StructuredAnswer | null }) {
  const a = r.answer;
  return NextResponse.json({
    conversationId: r.conversationId, intent: r.intent, demo: r.demo, persisted: r.persisted, createdAt: new Date().toISOString(),
    answer: { kind: a.kind, content: a.content, sources: a.sources, projectIds: a.projectIds, ...(r.structured ? { structured: r.structured } : {}), ...(a.extras ? { extras: a.extras } : {}) },
  }, { headers: { 'Cache-Control': 'no-store' } });
}

# RUN 02 · Login & Assistant Unification (2026-12-07)

Branch `run02/login-assistant-unification` (from `main` `f2f9aae`). **Not merged, not pushed, not deployed.** Production (`7906e12`,
`dpl_3v9Jkg96…`), its database and its environment are unchanged. No paid AI or transcription call was made (fake Gemini, no Soniox key).
Baseline: `docs/CLEARSPACE_MICROCRM_PARITY_AUDIT.md` (RUN 01); reference MicroCRM v1.2.0 (code `869997c`, read-only).
Owner decisions D1–D8 as approved for RUN 02 (D5: "Vývoj MVP" is kept untouched; D6: Soniox EU support now, switch in RUN 03; D7: UI Czech only).

## 1. What changed (files)

| Area | Files |
|---|---|
| Intent catalogue CZ/EN (26 intents, specific before generic), follow-up detection, search terms | `lib/assistant/intents.ts` (new) |
| Deterministic answers for the new capabilities | `lib/assistant/answers.ts` (new): commitments, decisions, risks, documents, search, upcoming meetings, **meeting briefing**, message / follow-up drafts, owners / team / review, my overdue, help |
| Answer contract "extras" (sections facts/suggestions/ai, draft, actions, evidence, missing, focus) + strict browser parse | `lib/assistant/extras.ts` (new) |
| AI layer: JSON contract, **line-level citation validation** (MicroCRM `supports()` port), bounded LLM router | `lib/assistant/validate.ts` (new), `lib/assistant/model.ts`, `services/ai/aiService.ts`, `services/ai/schemas.ts` |
| Reads (caller's JWT → RLS) for meetings, findings, comments, descriptions, documents, permission check | `lib/assistant/data.ts` |
| Demo showcases + demo identity | `lib/assistant/showcase.ts`, `lib/assistant/demo.ts` (new) |
| Route | `app/api/intelligence/assistant/route.ts`, `app/api/intelligence/access/route.ts` (+`assistantDemo`) |
| Panel / answer UI | `components/assistant/AssistantPanel.tsx`, `AssistantAnswer.tsx`, `usePanelPlacement.ts`, `components/layout/Navbar.tsx`, `app/globals.css` |
| Prefilled task dialog (D4) | `components/AddCardModal.tsx`, `app/projects/[projectId]/page.tsx` (`?newTask=&newTaskDetails=`) |
| Login + public palette (D1, D8) | `app/login/page.tsx` + `login.css` (rewritten, no inline styles / `!important`), `lib/designStyle.ts`, `contexts/ThemeContext.tsx`, `components/auth/DemoFlag.tsx` |
| Dropdowns | `app/monograph.css` (long labels truncate before the chevron; rest of the CONTROLS 1.3 system unchanged) |
| Soniox EU (D6) | `lib/stt/soniox.ts`, `lib/stt/live.ts` |
| Demo date refresh | migration `20261209002500_run02_demo_dates.sql` + rollback, `app/api/demo/enter/route.ts` |
| Privacy text (D3) | `components/legal/PrivacyContent.tsx` §3e |
| Tests / preview | `__tests__/assistant/run02.test.ts`, `__tests__/stt/sonioxRegion.test.ts`, `supabase/tests/92_run02_demo_dates.test.sql`, `e2e/run02.spec.ts`, `e2e/support/fake-gemini.mjs`, `scripts/run02-seed.mjs`, `scripts/run02-preview.sh` |

## 2. Assistant retrieval architecture

```
question ─► intents.ts (rules, CZ/EN) ──no rule──► bounded router (pilot accounts only, ≤200 tokens, ledgered) ─► intent | "other"
         ─► targets: chosen project > named project > conversation focus (follow-up) > all accessible projects   (never outside the caller's list)
         ─► reads with the CALLER's JWT client (RLS): boards, meetings, findings, comments, descriptions, document metadata
         ─► deterministic answer (answers.ts / core.ts) + Priority Briefing (briefing.ts)   ← facts, counts, dates, owners: always code
         ─► [pilot accounts, interpretation intents only] Gemini JSON {answer[], nextSteps[], missing[]} ─► validate.ts line by line
         ─► structured response: direct answer · findings · priorities · recommended steps · draft · actions · missing · collapsed sources
```
* **No embeddings, no vector DB, no agents, no tools.** Search = bounded reads (≤ 1 500 tasks, ≤ 1 000 comments, ≤ 300 findings / documents
  per question, `ponytail` comment in `data.ts`) + accent-folded stem matching in code. Upgrade path for large workspaces: a
  `SECURITY INVOKER` full-text function (still the caller's identity) — not needed at today's data volume (RUN 01 §12).
* **Multi-turn focus**: every answer carries `focus {projectIds, meetingId?, personId?, draft?}`. Pilot accounts: read back from the
  caller's own stored last answer (RLS); demo: sent by the browser (never stored). Always a hint only: project ids are intersected with the
  caller's list, meetings are re-read under RLS. Follow-ups: "A co termíny?", "Kdo to má na starosti?", "A co jsme si domluvili minule?",
  "Zkrať tu zprávu." (same facts, short variant), "Napiš to formálněji.", "Připrav mi follow-up."
* **Model input (D3)**: bounded facts of the projects the answer is about (briefing: the meeting's project; search: the projects of the
  hits), structured meeting findings (no transcript quotes), search snippets of descriptions / comments (≤ 300 chars), ≤ 4 history turns
  framed untrusted. **Never** raw transcripts, files, e-mails, other members' Google data.
* **Validation**: a line survives only if it cites ≥ 1 reference that was sent for THIS question, every number in it occurs in the cited
  facts (or the question), and it shares a content stem with them (or carries a ≥ 12-char verbatim quote). Dropped lines are counted and
  shown ("N vět AI bylo vynecháno"). Nothing usable → the deterministic answer + note. Prompt injection in task text cannot add a line
  (it has no supported citation); unit test + seed probe ("Texty produktových stránek").
* **Limits unchanged**: `ai_reserve` per-minute + daily token ledger, 1 200 output tokens; the router is a separate small ledgered call;
  deterministic answers still count toward the per-minute limit (0 tokens).

## 3. Permission enforcement (security gate)

| Check | How | Evidence |
|---|---|---|
| Workspace / project membership, roles, visibility | every read uses `auth.db` (caller's JWT) → existing RLS (`is_project_member`); project ids from the client accepted only if in the caller's own list | `routeInventory.test.ts` (reads only; no service role in any assistant module), E2E "every cited source belongs to a project the caller can read" (alice / bob / vera) |
| Meetings, findings, transcripts | `meetings`, `intelligence_items`, `intelligence_runs` read under RLS; transcripts never read by the assistant | code; `91_*` / `81_*` SQL suites unchanged |
| Comments, descriptions | `task_comments` / `cards` under RLS (the card join is RLS-checked too) | E2E decoys: Olga's "bezpečnost" project and Bob's private task never appear |
| Documents | `external_resource_links` **metadata** only (name, type, where attached); contents never fetched; no Google token of anyone is used | `documentsAnswer` + E2E |
| Private Gmail / Calendar | not read at all (`gmail_link_sources`, `calendar_link_sources` untouched) | code review |
| Conversation ownership | unchanged migration 2400 (own rows, hidden after lost access, server-only writes) | SQL `91_workspace_assistant` |
| Suggested actions | only "create task" proposals, only where `can_edit_project` (read-only STABLE check) is true → viewers get none; the action opens the existing dialog prefilled, the insert is the normal RLS-checked one after explicit confirmation | unit + E2E (vera: none; alice: dialog prefilled, card count unchanged) |
| Citations | built from rows the caller read; links open the normal pages, which apply the same RLS | unit tests (per-item `[n]`) |
| Demo (shared account) | server-side: `isDemoVisitor` (DEMO_VISITOR_EMAIL only; the user-editable metadata flag is never trusted on the server) → no model, no ledger row, **no persistence**, no task action, per-instance limit 20/min | E2E "server enforces…" (0 fake-Gemini calls, 0 stored rows) |

Gate change (deliberate): the route calls `authenticate(req, { gate: false })` and refuses every caller that is neither on the AI allowlist
nor the demo visitor **before any data access** (`ai_owner_only`). The inventory test now asserts that order instead of the old one-liner.
No cross-user or cross-workspace leak was found (unit, SQL 3 025 assertions, E2E 36/36 Chromium).

## 4. Response structure

Direct answer (1–3 sentences, cited) → findings (fact sections, each line cited) → Priority Briefing (existing, deterministic) →
recommended steps (rule or validated AI, labelled "Doporučení, ne ověřená skutečnost") → draft (copy, never sent) → actions
(prefilled task dialog / follow-up question chips) → "Co v datech chybí" → collapsed "Zdroje a kontext" with **verbatim evidence quotes**
for meeting findings and search hits. Simple questions stay one paragraph (empty blocks are not rendered). Storage: extras ride in
`assistant_messages.sources` as `{type:'extras'}` *before* the V1.2 structured block (which stays last; old rows render as before).

## 5. Meeting briefing (`prepare_meeting`)

Target meeting: the follow-up focus, "zítra" → tomorrow's meeting, a unique title match, else the next meeting in 14 days. Facts: purpose
(the app stores none → says so), project health and counts, previous meeting of the same project + its decisions (or its stored summary,
labelled AI-written), open commitments with verified vs. transcript owners, overdue / blocked / due-before-the-meeting tasks, open risks and
blockers, unresolved questions and unapproved decisions, documents attached to the meeting or project. Suggestions (rules, labelled):
questions to ask (unblock X, status of overdue commitment Y, decide Z, reschedule N overdue tasks). Associations only through existing
`meeting.project_id` and `meeting_resource_links`; no auto-prepare, no background job, no new table, no cache (cheap deterministic core).

## 6. Public demo (D2)

Deterministic answers from the demo data + **prepared AI showcases** (`showcase.ts`): for interpretation intents a 1–3 line interpretation is
composed by rules from the same live demo rows with the same citations, labelled "Ukázka · v ostrém provozu formuluje AI…, v demu připraveno
pravidly bez volání AI". Because it is computed (not hand-written with frozen ids) it cannot cite a missing record or drift after the date
refresh. Panel in demo: note "Ukázkový režim…", no history picker, no delete, no AI tools links, no task actions; Flow palette as the starting default, switchable by the visitor
(RUN 03 hotfix, `docs/run03-release/README.md` §10).

**Date refresh** (migration 2500, `refresh_demo_dates(p_server_secret)`): called by `/api/demo/enter` right after signing the visitor in.
Shifts, by the days since the anchor (first anchor = project `created_at` day): `cards.due_date` (+`updated_at`), `meetings.occurred_at`,
open `intelligence_items.due_date`, `activity_logs.created_at`, `task_comments.created_at` — **only** projects where the flagged demo visitor
is a VIEWER and not owner; needs the AI server secret; idempotent per day (anchor rows locked); runs as a system change (JWT claims cleared
inside the function, so existing event triggers record nothing; restored before return). `session_replication_role` is deliberately NOT
used: the SQL harness proved hosted Supabase forbids it for the migration owner. Dataset review: production data was NOT read in RUN 02 (no production
access by scope). From the RUN 01 inventory the `DEMO-CONSULTANCY` set (14 projects, 190 tasks, 159 comments, 35 meetings, 63 findings)
covers every new capability, so no production data was added; the only concrete defect, frozen dates, is fixed by 2500. To verify in
RUN 03 on the replica. The local preview uses its own synthetic seed (`run02-seed.mjs`). "Vývoj MVP" (presentation account) is not a demo-visitor viewer project → never shifted, never touched (D5).

### Demo welcome dialog

`components/auth/DemoWelcome.tsx` (composition after MicroCRM v1.2.0, ClearSpace content), on the existing `ModalShell` (focus trap, Esc,
backdrop, phone sheet); shown by `DemoFlag` on the first app page of a visitor session. State = `sessionStorage['clearspace-demo-welcome']`
only — nothing is written to the shared account or to `localStorage`; normal users never get it (same `user_metadata.demo` signal as the
rest of the demo UI). Actions: "O aplikaci" → `/informace`, "Prozkoumat demo" (initial focus). The local switcher clears the tab session,
so each switch to the demo shows it again. Test: `e2e/run02-demo-welcome-a11y.spec.ts` (32/32: Chromium, WebKit desktop / iPad / iPhone).

### Demo account read-only (security fix, RELEASE BLOCKER resolved in this branch)

**Finding (pre-existing, also in production):** the public demo hands every visitor a real Supabase session of ONE shared account. RLS let
that account create / edit / delete projects of its own, edit its profile and workspace, invite people to its own projects (invitation
e-mails sent from ClearSpace's domain), store layouts and notification state, and, through GoTrue, change its own password, e-mail and
metadata. Production check (read only, 2026-12-07): the live login bundle contains the active "OTEVŘÍT DEMO" entry, `/api/demo/enter`
exists (GET → 405), and the production schema has the same RLS rules (`projects` INSERT `auth.uid() = user_id`, migrations ≤ 2400) →
**production is affected.** No production data was read or written.

**Fix (migration 2600 + server guards), enforced in the database and on the server, not by hiding buttons:**

| Layer | Control |
|---|---|
| Registry | `demo_accounts` (no client access) filled only by `register_demo_account(server secret)`, which `/api/demo/enter` calls BEFORE it returns the session — **fail closed** (no registration → 503, no session). A self-set `user_metadata.demo` means nothing. |
| Tables | `zz_demo_readonly` statement trigger on every public table (56; the two server-only demo tables excluded): any INSERT / UPDATE / DELETE by a registered demo identity → 42501 "Ukázkový účet je jen ke čtení." Covers direct PostgREST writes, every RPC (also SECURITY DEFINER ones: `auth.uid()` stays the caller), server routes using the caller's JWT, ledger reservations (no paid AI / transcription), assistant history. SQL suite 93 fails if a future table lacks the trigger (`demo_guard_all_tables()`). |
| Storage | three RESTRICTIVE policies on `storage.objects` (upload / change / delete). |
| Auth | trigger on `auth.users` (e-mail, phone, password, user metadata frozen) and `auth.mfa_factors` (no MFA enrolment) for registered demo identities — best effort: hosted Supabase may refuse triggers in `auth`; the migration then only NOTICEs (fallback: enable **Secure password change** and keep **Secure email change** in Supabase Auth). |
| Server | `authenticateCaller` (invitations, Google, Slack / Telegram hub, notifications) and the AI / STT gateway refuse the demo (403); only the assistant (deterministic demo mode) and the access question opt in (`allowDemo`, asserted by `routeInventory.test.ts`). |
| System work | `refresh_demo_dates` keeps working: it runs with the JWT claims cleared (no demo uid), keyed on the registry instead of metadata. |
| UI | `DemoFlag` asks the registry (`is_demo_account`, cached per user and tab); create-project CTAs are hidden for the demo; appearance stays local (localStorage), untouched. |

Verification: SQL harness ALL PASSED (3 099 assertions, scenarios A + hosted-role E; suite 93: 37 per scenario — every write path,
roles unchanged, registry, date shift, coverage, auth guard); migration apply → rollback → re-apply on the preview stack; E2E
`run02-demo-readonly.spec.ts` 14/14 on Chromium + WebKit (direct REST / RPC / Storage / GoTrue / server-route attacks, owner / member /
viewer rights unchanged); unit `demoReadonly.test.ts`; demo walkthrough with no refused read and no UI error; welcome dialog and AI
showcases unchanged. Security review (sub-agent, read only): no high-confidence vulnerability in the branch.

**Operator procedure (demo password / metadata change):** in SQL, `BEGIN; SET LOCAL clearspace.demo_admin = 'on'; UPDATE auth.users …;
COMMIT;` — or `DELETE FROM public.demo_accounts WHERE user_id = …;`, change it in the dashboard, and the next demo entry registers it again.

**Immediate production measure (owner, before RUN 03; recommended now):** stop new demo sessions and end existing ones — in Supabase
Auth **ban the demo account** (reversible) *or* remove `DEMO_VISITOR_PASSWORD` from Vercel and redeploy the same build; then sign the
account out of all sessions. Afterwards run the read-only audit below; re-enable the demo only after migration 2600 + this code are live.

```sql
-- read only: what the shared demo account created or touched in production
WITH d AS (SELECT id FROM auth.users WHERE email = '<DEMO_VISITOR_EMAIL>')
SELECT 'own projects' AS what, count(*) FROM public.projects WHERE user_id = (SELECT id FROM d)
UNION ALL SELECT 'invitations sent', count(*) FROM public.invitations WHERE invited_by = (SELECT id FROM d)
UNION ALL SELECT 'workspace members of its workspace', count(*) FROM public.workspace_members WHERE owner_id = (SELECT id FROM d)
UNION ALL SELECT 'comments authored', count(*) FROM public.task_comments WHERE author_id = (SELECT id FROM d)
UNION ALL SELECT 'dashboard layouts', count(*) FROM public.dashboard_layouts WHERE user_id = (SELECT id FROM d)
UNION ALL SELECT 'mfa factors', count(*) FROM auth.mfa_factors WHERE user_id = (SELECT id FROM d);
```

## 7. Soniox EU (D6) — prepared, not switched

One region for every Soniox endpoint: `sonioxRegion()` (`us` default = today's production; `eu` | `jp` | `in`; unknown value → config error,
no silent US fallback). Async REST `https://api.eu.soniox.com/v1`, temporary real-time keys from the same regional client, real-time
WebSocket `wss://stt-rt.eu.soniox.com/transcribe-websocket` (`RT_HOSTS`). Test seams stay ignored in production. CSP: ClearSpace sets no
`connect-src` (`next.config.ts`), so no change is needed. Diarization / async / real-time / analysis / stored transcripts: unchanged code.

Environment (RUN 03, after the owner creates a **separate ClearSpace API key in the existing EU Soniox project**):

| Where | Variable | Value |
|---|---|---|
| Vercel Production (+ Preview if used) | `SONIOX_REGION` | `eu` |
| Vercel Production | `SONIOX_API_KEY` | the new ClearSpace key from the EU project (never the MicroCRM key) |
| local `.env.local` (only for a real EU test, RUN 03) | same two | same; mocks need neither |

Switch order (RUN 03): set both variables together → redeploy → one real EU async job + one live segment (owner-approved budget) →
privacy text update below. Keys are project- and region-bound: a US key with `eu` (or the reverse) fails closed with 401.

## 8. Migration 2500

Additive (one table without client grants, one `SECURITY DEFINER` function with `search_path = public, pg_temp`, `EXECUTE` to
`authenticated` but gated by the server secret + demo flag + viewer scope). Idempotent (`IF NOT EXISTS`, `CREATE OR REPLACE`, marker).
Rollback: `supabase/rollback/20261209002500_run02_demo_dates.down.sql` (drops both; shifted dates stay, which is the demo's intended state).
Verified: `supabase/tests/run.sh` → ALL PASSED, 3 025 assertions in scenario A (superuser) **and** scenario E (hosted non-superuser role);
20 new assertions (secret, flag, viewer scope, foreign / member projects untouched, idempotency, no activity events, identity restored).
**Not applied to production.** The app works without it (demo entry ignores a missing function).

## 9. Local preview

```
frontend/scripts/run02-preview.sh up     # own stack cs-run02-sb (55690-55699, loopback), migrations incl. 2500, synthetic seed
frontend/scripts/run02-preview.sh app    # fake Gemini 127.0.0.1:55696 + app http://127.0.0.1:3525
frontend/scripts/run02-preview.sh down   # stops app, fake Gemini, stack (data kept)
```
**One-click switch** (no manual sign-out): `http://127.0.0.1:3525/__preview.html` (two buttons), or directly `…?as=owner` (presentation
account "Alice") and `…?as=demo` (public demo visitor). Source `scripts/run02-switch.html`; the preview script copies it into `public/` of
the disposable copy `Dev/Apps/ClearSpace/_run02-preview/frontend` only, so no build or deployment can contain it; no auth code changed.
The demo entry keeps its existing limit (8 entries / 10 min); the switch applies to every tab of that address.
The copy must be recreated from the repository (`cp -cR V1/frontend _run02-preview/`), never patched with a multi-source `rsync`: a stray
root `app/` silently overrides `src/app` after a restart (this happened once and produced stale-code WebKit failures). Other identities for permission checks (password in the stack's accounts file, never needed for the two links
above): bob (member), vera (viewer), olga (unrelated workspace). **Mocked providers:** Gemini = local fake (deterministic canned JSON, intentionally includes lines the validator
must drop), Soniox = off. Local rate limit 30/min (product default 10).

Acceptance questions (Czech; the assistant also understands English):
1. „Co bych měl dnes prioritně řešit?" · 2. „Jak je na tom projekt Corvane e-shop?" → „A co termíny?" → „Kdo to má na starosti?"
3. „Co jsme si domluvili na poslední poradě?" → „Připrav mi follow-up." → „Zkrať tu zprávu." → „Napiš to formálněji."
4. „Připrav mě na zítřejší schůzku." · 5. „Co blokuje dokončení projektů?" · 6. „Co jsme řešili ohledně bezpečnosti?"
7. „Kde najdu dokumentaci k projektu Nexus?" · 8. „Připrav zprávu pro Boba." · 9. „Jaké máme porady tento týden?"
10. „What did we decide in the last meeting?" · 11. „Co se změnilo od poslední porady?" · 12. Demo: „Co bych měl dnes prioritně řešit?"

## 10. Tests (all local; 0 paid calls)

| Suite | Result |
|---|---|
| Vitest (full, outside the sandbox) | 1 809 / 1 809 passed |
| Assistant unit | 111 (existing 55 + RUN 02 56: intents CZ/EN ×36, follow-ups, commitments, briefing, drafts, search, validation, injection, extras parse, demo, showcase) |
| SQL harness | ALL PASSED, 3 025 assertions (scenarios A + E), incl. 20 for migration 2500 |
| E2E Chromium (preview stack) | 36/36 on a clean run: `run02.spec.ts` 14 + `assistant-ux` + `v12-workspace` + `overview` (back-to-back reruns can hit the global 60/min AI limit → 503, environment) |
| E2E WebKit 26.5 (2026-12-07, owner approved the download) | desktop 41/41 · iPad (810 px) 40 passed + 1 skipped (asserts the desktop rail, hidden ≤ 900 px) · no application defect found; assistant specs now open the panel from whichever button the layout shows |
| Login accessibility (`run02-login-a11y.spec.ts`) | 16/16 on Chromium, WebKit desktop, iPad, iPhone: 0 axe WCAG 2.0/2.1 A+AA violations (light, dark, with error shown), names/structure, keyboard path with visible focus, ≥ 16 px fields on phone |
| Typecheck / lint / build | `tsc` 0 errors · `eslint` 0 errors, 11 pre-existing warnings in untouched files · `next build` OK · `check-production-bundle.sh` all ok |

## 11. Deferred (LATER) and known limitations

* Full CS/EN UI; English answer templates (answers are Czech by design, D7). About page redesign (RUN 04). Product marketing.
* Assistant write actions (create task from the assistant itself) — the prefilled existing dialog covers D4.
* Dependencies between tasks (no data model; the assistant says so and uses the Blokováno tag + meeting blockers).
* Meeting purpose / agenda / attendees in the briefing (not stored by the app). Briefing caching / auto-prepare.
* Recording recovery (IndexedDB) for Soniox; Soniox RT reconnect.
* Czech vocative in drafts ("Ahoj Bob," not "Bobe"); drafts are deterministic templates (AI polishing LATER).
* Search is substring/stem based (no ranking by meaning); bounded row caps per question.
* VoiceOver on a physical device was not run (axe + keyboard checks only).

## 12. RUN 03 scope and release gates

1. Owner: separate ClearSpace key in the EU Soniox project; approved paid-eval budget (proposal ≤ 40 Gemini calls / ≤ 0.50 USD + 1 EU async
   job + 1 live segment).
2. Real-model battery (CZ 20 turns + EN 10 turns incl. injection + decoy user): 0 invented facts, 0 foreign sources, dropped-line rate
   reviewed; router accuracy on unmatched questions.
3. WebKit E2E and login axe: done in RUN 02 (§10); repeat on the release candidate build, plus a physical iPad / VoiceOver spot check.
4. Migration 2500: encrypted backup → rehearsal on a production replica (apply, `refresh_demo_dates` with the real demo visitor, rollback,
   re-apply) → apply.
5. Vercel env: `SONIOX_REGION=eu` + new key (only with step 2's EU test), `DEMO_VISITOR_*` unchanged, no other change.
6. Privacy: §3e (already updated in this branch for Gemini context), **then** the Soniox paragraph: replace "US" processing with the EU
   region for transcription only — draft in §13. Do not claim EU-only processing for the whole application (Gemini, Vercel, Supabase differ).
7. Staged build → 152 deploy checks + new: demo assistant non-persistent, `refresh_demo_dates` refuses anon → promote → checks on the domain.
8. Product Knowledge Pack reconciliation (UPDATE), RUN cleanup.
9. **Demo read-only (2600):** immediate measure + read-only audit above; then backup → replica rehearsal (apply, check that the auth guard
   was installed as the hosted `postgres` role — else enable Secure password change —, demo entry, rollback, re-apply) → apply 2600
   **BEFORE** promoting this code (the demo entry fails closed with 503 until `register_demo_account` exists) → re-enable the demo.

## 13. Privacy text draft for RUN 03 (Soniox EU) — not yet live

> **Přepis porad (Soniox):** zvuk porady a jeho přepis zpracovává poskytovatel Soniox v **datovém centru v EU** (region EU projektu
> Soniox). Ostatní zpracovatelé (Google Gemini pro volitelné AI funkce, hosting Vercel, databáze Supabase) mají vlastní regiony uvedené
> v bodě …; ClearSpace jako celek proto netvrdí zpracování výhradně v EU.

Publish only after the EU switch is live and verified (RUN 03 step 6).

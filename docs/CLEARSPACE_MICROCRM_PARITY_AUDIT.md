# ClearSpace × MicroCRM V1.2.0 — RUN 01 Parity & Gap Analysis (2026-12-07)

Analysis only. No runtime code, database, environment variable, deployment or MicroCRM file was changed; no paid AI or transcription call was
made. Evidence = code read at the commits below, plus a read-only look at both public login pages in a browser (1440 × 900).

| | ClearSpace (target) | MicroCRM (read-only reference) |
|---|---|---|
| Repository | `Dev/Apps/ClearSpace/V1`, branch `main` = `origin/main` `f2f9aae` (docs on top of `7906e12`) | `Dev/MicroCRM-style`, HEAD `a248f3f` = tag `v1.2.0` (`e00df05`) + 2 doc files; code `869997c` (`git diff --stat v1.2.0 HEAD`: docs only) |
| Production | `clearspace.luffast.com` = `dpl_3v9Jkg96…` = `7906e12` (RUN 15.1, 2026-12-04), tag `run15-1-complete` | `microcrm.luffast.com` = V1.2.0 (2026-12-07) |
| Stack | Next.js 16.4.6, React 19.2.4, Supabase (RLS, client JWT), `@google/genai`, custom CSS tokens (Monograph) | Next.js 16.3.2, React 19.2.8, Supabase + Drizzle (server-side, RLS closed), plain `fetch` to Gemini/Soniox, Tailwind 4, next-themes |

---

## 1. Executive verdict

**ClearSpace is much closer to MicroCRM than the brief assumes.** It already has a two-layer assistant (deterministic facts + validated AI
interpretation), server-verified citations, persistent private conversations, a structured "Priority Briefing" answer, left/centre/right
resizable panel, Soniox async + real-time transcription with diarization, Meeting Intelligence with evidence quotes and human review → task,
a read-only public demo, and per-browser Light/Dark/System independent of the palette. Several MicroCRM pieces were in fact *ported from
ClearSpace* (MicroCRM `src/lib/showcase/assistant-panel.ts:2`, `src/lib/transcription/soniox.ts:6`).

What is really missing is narrower:
1. **Login/public identity**: no fixed public palette (the login page follows whatever palette/theme the browser last stored), no CS/EN switch,
   no bottom feature strip.
2. **Assistant breadth**: 10 intents vs 17; nothing for meeting commitments, meeting preparation, search over tasks/comments/meeting items/
   linked documents, message drafts, upcoming meetings; no conversation focus for follow-up questions; AI text is free prose (not a cited JSON
   contract validated line by line).
3. **Demo**: the assistant is hidden for the demo visitor; the demo dataset's dates are frozen at 2026-12-01 (aging daily); one shared demo
   account would leak conversation history between visitors if the assistant were simply switched on.

**No authorization weakness was found in the current assistant read path** (code review, §8; not re-tested dynamically in this run). The
critical security work for RUN 02 is to keep that property while adding search, meeting briefing and actions, and to make the demo assistant
non-persistent.

**Three RUNs are realistic** (RUN 01 this analysis, RUN 02 one consolidated implementation, RUN 03 verification + release), provided Soniox EU
migration and write-actions stay out of the mandatory scope (§12).

---

## 2. Verified current ClearSpace state

| Area | State | Evidence |
|---|---|---|
| Release | V1 frozen + V1.2 + RUN 15/15.1 in production (`7906e12`); CI red on Lint only (3 older warnings) | `docs/run15/RELEASE.md`, `docs/TECH_DEBT.md:15` |
| Design system | Monograph (tokens in `app/monograph.css`), palettes **Original** (olive accent, default) and **Flow** (neutral), Light / Dark / System | `lib/designStyle.ts:26-32`, `contexts/ThemeContext.tsx`, `monograph.css:399-440` |
| Theme persistence | localStorage per browser (`clearspace-theme`, `clearspace-palette`), applied by a head script before first paint; survives sign-out/sign-in; palette independent of mode | `ThemeContext.tsx`, `app/layout.tsx:38` |
| Auth | Supabase email/password; OAuth buttons behind `NEXT_PUBLIC_ENABLE_OAUTH`; registration behind `NEXT_PUBLIC_ENABLE_REGISTER` (off in prod); DEV `?login=auto` only in dev builds | `app/login/page.tsx:12-31`, `lib/devLogin.ts` |
| Public demo | **On in prod** (button visible on the live page). `POST /api/demo/enter` signs in ONE shared read-only visitor account (project role `viewer`, not on AI allowlist), server-held credentials, 8 req / 10 min per IP per instance | `app/api/demo/enter/route.ts` |
| Team / roles | owner / admin / member / viewer per project, enforced in DB (`is_project_member`); no inherited workspace-admin access to projects | `migrations/…collaboration.sql`, `docs/demo-refresh/README.md` §2 |
| AI provider | Google Gemini via `@google/genai`; `GEMINI_MODEL` (prod `gemini-3.6-flash`); `/api/ai/*` denied by Vercel firewall, `/api/intelligence/*` behind allowlist | `services/ai/model.ts:2-8`, `docs/v1.2/README.md` |
| AI cost protection | `ai_reserve` ledger: per-minute limit (10/user, demo tier 2), daily token budget (200k default, demo tier 20k; presenter pilot 40k/day 2/min) | `lib/ai/policy.ts:36-63` |
| Assistant | **Production-enabled** for the owner + presenter allowlist only; others see "AI not activated". Deterministic layer + validated Gemini interpretation, structured briefing, persistence (migration 2400) | `app/api/intelligence/assistant/route.ts`, `lib/assistant/*` (1 538 lines incl. UI) |
| Meeting Intelligence | **Production pilot** (presenter): Soniox async (`stt-async-v6`) + real-time (`stt-rt-v6`), diarization, Gemini analysis with quotes, `intelligence_items` (decision / action_item / follow_up / risk / blocker / open_question) with human review → create/link card or comment | `lib/stt/soniox.ts`, `lib/stt/live.ts`, `lib/intelligence/meetingBrief.ts`, migration 0500 l.347-380 |
| Meeting preparation | **Missing** (no pre-meeting briefing). Overview agenda lists upcoming meetings only | `lib/overview.ts:143` |
| Integrations | Google Drive (`drive.file`), Gmail (`readonly`), Calendar (read) — live pilot, Google app in Testing; Slack + Telegram hub — live pilot | `README.md` |
| Demo data | `DEMO-CONSULTANCY 1.0.0`: 14 projects, 190 tasks, 159 comments, 539 activities, 35 meetings (20 scripted transcripts), 63 meeting items; Google content partly linked (Gmail 57, Calendar 29); dates anchored once at seed time | `docs/demo-refresh/README.md` §3, `DEMO_REFRESH/seed/seed.mjs` (`anchor = todayPrague()`) |
| Tests | 124 Vitest files, 46 Playwright files (Chromium + WebKit), SQL harness 00–91 incl. `10_rls_isolation`, `91_workspace_assistant`, black-box deploy checks 152 | `frontend/src/__tests__`, `frontend/e2e`, `frontend/supabase/tests` |
| Known limitations | assistant intent order bug ("porady tento týden" → last meeting); no descriptions/comments in AI facts; one cross-project focus answer omitted a task (cap); starter project "Vývoj MVP" pollutes demo answers; Soniox region **US** in prod (EU not configured) | `docs/TECH_DEBT.md:320-336`, `docs/run10/PRIVACY.md:35` |

## 3. Verified MicroCRM reference state (v1.2.0)

* **Assistant** (`src/lib/assistant/*`): 17 regex intents CZ/EN (`intents.ts`, `types.ts:11-29`); rules first, **LLM router only when no rule
  matches** (≤ 200 tokens, ≤ 3 routable intents, `answer.ts:281-305, 437-461`); per-intent SQL retrievers + Postgres FTS (`'simple'` config,
  accent folding via `translate()`, no index, no embeddings — `db/repository/assistant.ts:61-110`); entity resolution with clarify
  (`answer.ts:263-278`); **JSON answer contract** `answer[{text,sources,quote}] / findings / nextSteps{task} / missing / email`
  (`answer.ts:91`); **line-level citation validation** `supports()` (numbers in cited text + stem overlap or ≥ 12-char verbatim quote,
  `validate.ts:104-114`), dropped-line counter, draft number checks; conversation focus (`assistant_conversations.focus`), last 2 questions to
  the router only; `create_task` action with two-step confirm, `applyActionOnce` row lock + unique claim, duplicate-task detection; daily cap
  40 AI answers/user, 20 AI calls / 10 min shared limit (`ai/rate-limit.ts`).
* **UI**: launcher bubble, floating / docked left / docked right / expanded, minimized-but-mounted, `Alt+J`, resizable 380–960 px, phone
  full-screen (`assistant-frame.tsx`); `AnswerView` order: headline → direct answer (AI mark, source chips) → findings → next steps → deterministic
  `FactList` → email draft → embedded briefing → actions → collapsed evidence with live original text (`assistant-panel.tsx:522-790`). No
  markdown lib, no tables, no streaming. Full CS/EN dictionary (cookie `microcrm-locale`).
* **Meeting Intelligence**: Soniox EU (`api.eu.soniox.com`, `wss://stt-rt.eu.soniox.com`, `SONIOX_REGION` default `eu`), async + RT,
  diarization + speaker rename, IndexedDB recording recovery, Groq rollback, rich MI schema (`ai/validate.ts:62-79`) with verbatim evidence,
  confirm-once task creation. **Meeting Briefing** (`lib/briefing/*`): deterministic context + numbered sources, cited facts vs uncited
  suggestions, deterministic when no history, cached per context hash, opt-in auto-prepare with caps.
* **Login**: left `bg-primary` panel (wordmark, headline, lead, **bottom 4-column strip "02 Klienti · 03 Projekty · 04 Schůzky · 05 Kalendář"**,
  `monograph-login-form.tsx:52-59`), right ruled form "00 · Přihlásit se", demo block with hint, footer © + About + Privacy + CS/EN radiogroup.
  **No appearance selector on login.** Signed-out visitors and the demo always get `PUBLIC_PALETTE = "graphite"` server-side
  (`lib/palette.ts:19,31`); mode = next-themes (`system` default), independent of palette.
* **Demo**: no shared Supabase session — HMAC cookie, 4 h TTL, banned demo identity; writes and AI refused by `requireMember()` and the rate
  limiter; 1 669 rows; **`refresh_demo_dates()` shifts dates daily on entry** (`drizzle/0020`); AI showcases are **hand-written and
  pre-computed** (6 assistant scenarios per language, `lib/showcase/assistant.ts`), 0 live AI calls.
* **Ownership**: single-user (`user_id` everywhere, Drizzle with explicit filters, Data API closed). **No team model** — its ownership logic
  must not be transferred.
* **Evaluation**: `eval-fixture.ts` (user A + decoy user B), `intents/acceptance/assistant/conversation` tests (80), opt-in paid batteries with a
  guard proxy and budget (`docs/run05-assistant/`: last battery 0 issues, $0.083; live eval 12 calls, $0.0135, injection obeyed 0).

## 4. Login page gap analysis

Live comparison (1440 × 900, browser with stored Dark + Flow): both pages are already the same two-panel Monograph composition (big display
headline left, ruled form right, outline "OTEVŘÍT DEMO", About/Privacy links).

| Item | MicroCRM | ClearSpace | Gap → proposal |
|---|---|---|---|
| Public palette | fixed Graphite for signed-out + demo, server-rendered | follows the browser's stored palette (`clearspace-palette`) and theme — verified live: `data-palette=flow`, `data-theme=dark` on `/login` | **Gap.** Fixed public palette on public routes and for the demo visitor, without overwriting the stored preference |
| Which palette | Graphite (MicroCRM token) | Flow is ClearSpace's existing neutral palette (light grey / near-black, visually the Graphite equivalent); Original = olive brand | **Use Flow as the public palette** (no new tokens). Porting Graphite = NOT NEEDED. Owner decision D1 |
| Light/Dark/System | follows system/stored mode; no selector on login | follows stored mode; no selector on login | parity; keep. Mode stays independent of palette in both |
| Bottom feature strip | `02–05` ruled strip, hidden < lg | missing | **Add.** MicroCRM reuses its nav numbers. ClearSpace rail = 01 Přehled · 02 Projekty · 03 Board · 04 Kalendář · 05 Tým (`MonographNav.tsx:30-35`). Proposed (rail numbers kept, implemented capabilities only): **01 PŘEHLED · 02 PROJEKTY · 04 KALENDÁŘ · 05 TÝM**; alternative without rail numbers: PŘEHLED · PROJEKTY · PORADY · ASISTENT (D8). Labels only, no claims |
| Form header | "00 · Přihlásit se" + h2 | "Vítejte zpět" | align to "00 · PŘIHLÁSIT SE" / "Přihlášení do ClearSpace" |
| Demo block | "nebo" divider, hint "Bez registrace… jen ke čtení" | button + "Vyzkoušejte ClearSpace bez registrace." | copy alignment ("jen ke čtení") |
| Language | CS/EN radiogroup in footer, cookie | auto-detect from `navigator.language`, no switch; only hero copy has EN (`COPY`), form is CS only | **Add CS/EN switch** (localStorage), translate the login form + strip + footer only |
| Footer | © + About + Privacy + language | © on left panel; About + Privacy under form | move to one footer row like MicroCRM |
| Motion | none specific | `lg-in` entrance, reduced-motion aware | keep ClearSpace's (better) |
| Implementation | Tailwind component | inline styles overridden by `monograph.css:309-317, 629` with `!important` | refactor `app/login/page.tsx` to classes (smaller, no `!important` fights); same for `/register` |
| Logout | lands on login with public palette | lands on login with user's palette | solved by the public-palette rule |

Reusable: MicroCRM `lib/palette.ts` (36 lines) as the *rule* (signed-out/demo → public); the strip markup pattern. Not reusable as code
(Tailwind vs CSS tokens).

## 5. AI Assistant architecture comparison

| Aspect | MicroCRM | ClearSpace | Verdict |
|---|---|---|---|
| Provider/model | Gemini via fetch, `gemini-3.5-flash-lite`, JSON mode | Gemini via `@google/genai` gateway, `gemini-3.6-flash`, text | keep ClearSpace gateway; add JSON mode for the assistant call |
| Prompt | answer / prepare / email / revise / router prompts | one system prompt, facts + draft + 4 history turns framed untrusted (`lib/assistant/model.ts`) | adapt: task-specific prompts (answer, prepare_meeting, draft) |
| Intents | 17, CZ+EN | 10, CZ only (`core.ts:14-33`), first-match order bug | **extend** (§7) and fix ordering; reuse the MicroCRM regex style |
| Routing | rules → LLM router fallback (≤ 200 tok) | rules → `other` → AI interpretation of generic facts | **adapt router** for unmatched questions (cheap, bounded) |
| Retrieval | per-intent SQL + FTS, no embeddings | per-intent RLS reads (board bundles, activity, last meeting) | **add RLS-safe search** (§13); no embeddings (no limitation justifies them) |
| Entity resolution | contacts/companies/deals, clarify | projects only, clarify on ambiguity (`mentionedProjects`) | extend to meetings + members (assignee names) |
| Output schema | JSON answer/findings/nextSteps/missing/email | deterministic `Answer` + code-built `StructuredAnswer` v1 (`structured.ts`); AI = prose | **adopt JSON contract for the AI layer**, keep code-built structure |
| Validation | per-line `supports()`, dropped counter | whole-text: refs must exist, every number must exist (`validateModelAnswer`) | **port `validate.ts` line-level check** (pure, 215 lines) on top of ClearSpace's number rule |
| Citations | `[S#]` from retrieval book | `[project|task|meeting:ID]` → numbered sources from facts only | keep ClearSpace refs; add `item:`/`comment:`/`doc:` types |
| History | conversation table + focus; router sees 2 questions | `assistant_messages` (private, hidden on lost access); model sees 4 turns only for AI intents | **add focus** (last project/meeting) to resolve follow-ups deterministically |
| Page context | regex on URL, server re-verified | `currentProjectId` from client, accepted only if in caller's list | parity; extend to meeting page |
| Suggested actions | `create_task`, two-step confirm, idempotent | none (read-only by design, privacy §3e) | **non-writing actions** (open / prefilled "Nová karta" dialog / copy draft) — see §13 |
| Duplicate prevention | request_key claim + open-task match | one question at a time in UI | add existing-task match for task suggestions |
| Errors | `aiStatus` + retry | deterministic fallback + note | parity; add retry button |
| Limits | 40 AI answers/day, 20 calls/10 min | ledger per-minute + daily tokens, 1 200 output tokens | **ClearSpace is better** (token ledger); keep |
| Observability | console only, tokens not persisted | ledger rows (model, usage, status, no text) | ClearSpace better |

## 6. Assistant UX and response presentation

| Item | MicroCRM | ClearSpace | Proposal |
|---|---|---|---|
| Launcher | bottom-right bubble | rail utility "AI asistent" + phone bottom-bar AI button (`Navbar.tsx:348, 539`) | keep (fits the rail); no bubble |
| Floating / left / right | floating, docked L/R, expanded | left / centred window / right, resizable, ≤ 767 px full screen (`AssistantPanel.tsx`) | add **expanded** (wide centred) — reuse the centred mode with a wider max |
| Minimized | hidden but mounted, Esc minimizes | Esc closes; conversation restored from DB | add minimize (keep mounted) — small |
| Shortcut | Alt+J | none for assistant (⌘I = Project Intelligence) | add ⌥J / Alt+J |
| History, new, delete | `<details>` popover | history list, new, delete one/all | parity |
| Input | textarea, Enter/Shift+Enter, IME | same (`AssistantPanel.tsx:249`) | parity |
| Loading | pulsing dot, `aria-busy`, `aria-live` status | "Odesílám…", `aria-live` list | add status line + `aria-busy` |
| Streaming | no | no | NOT NEEDED |
| Answer order | headline → answer → findings → next steps → facts → draft → briefing → actions → evidence | question → short answer → Přehled (structured) → Doporučený postup → Zdroje a kontext (`AssistantAnswer.tsx`) | **keep ClearSpace order**, add: *Zjištění* (AI findings, cited), *Další kroky / akce*, *Koncept zprávy* (copy), *Co v datech chybí* |
| Tables | none | none (row lists with nested tasks) | optional compact table only for workload/deadlines; lists are fine |
| Evidence | collapsed, live original text | collapsed sources with scope, time, computation note | add short evidence quote for meeting items / comments |
| Localization | full CS/EN | CS only | assistant copy CS/EN (answer in question language); app UI stays CS (NOT NEEDED to translate the app) |
| Motion | 280 ms shift, reduced-motion | motion system v2 (`docs/MOTION.md`), reduced-motion | parity |

Smallest path: extend `AssistantAnswer.tsx` (237 lines) with three optional blocks fed by the new JSON contract; no new renderer, no markdown
library. Simple questions keep the one-paragraph answer (structured blocks render only when non-empty).

## 7. ClearSpace-specific capability matrix

D = deterministic is sufficient · AI = model genuinely needed · Perm = permission rule.

| Question | Data source (exists) | Today | Missing | D / AI | Perm |
|---|---|---|---|---|---|
| Co bych měl dnes prioritně řešit? | cards, column roles, due, tags, assignees | `focus` + briefing | — | D (+AI wording) | RLS project membership |
| Jaké mám úkoly po termínu? | cards.due_date, assignees | `deadlines` (all tasks) | "mám" → filter to caller's assignee | D | same |
| Co mě čeká tento týden? | cards + meetings + linked events | `week` = tasks only | add meetings + attached events (reuse `lib/overview.ts buildAgenda`) | D | same; own Google events only for the caller |
| Připrav mi přehled dne | same as RUN 15 Přehled | partial | intent `daily_brief` reusing `lib/overview.ts` | D (+AI summary) | same |
| Které projekty jsou ohrožené? | health score | `attention` | — | D | same |
| Co blokuje dokončení projektu? | `Blokováno` tag, overdue, open risks/blockers in `intelligence_items` | tag only | add meeting blockers/risks; no dependency model exists → say so | D | same |
| Aktuální stav projektu | facts | `status` | — | D | same |
| Co se změnilo od poslední schůzky? | activity_logs, meetings.occurred_at | `changes` = since yesterday | `since` = last meeting of the project | D | same |
| Které termíny se blíží? | cards | `deadlines` | — | D | same |
| Na čem pracuje můj tým? | assignees, column roles | `workload` (counts) | list in-progress tasks per person | D | same |
| Které úkoly čekají na dokončení? | column role (review/in progress) | partial | filter by column role | D | same |
| Nevyřešené závislosti | — (no dependency model) | — | **not available** → honest limitation; blocked tag as proxy | — | — |
| Závazky z poslední týmové schůzky | `intelligence_items` kind action_item/follow_up, review_state accepted/applied, assignee, due_date, evidence | not used | intent `commitments` | D | meeting RLS (`is_project_member`) |
| Kde najdu dokumentaci k projektu? | `external_resource_links` (Drive names, URLs), task files | — | intent `documents` (list by project/keyword) | D | shared link metadata only; never the linking user's token |
| Jaké požadavky jsme schválili? | `intelligence_items` kind `decision` accepted/applied | — | `decisions` | D | meeting RLS |
| Co jsme řešili ohledně bezpečnosti? | card titles/descriptions, comments, meeting items, transcripts, doc names | — | intent `search` (FTS, RLS) | D retrieval + AI summary of snippets | invoker search; **privacy text update** if snippets go to Gemini (D3) |
| Shrň dostupné podklady | search results + linked docs (metadata only) | — | `search` + AI summary | AI | same; document *contents* are not stored → only names/metadata |
| Připrav mě na zítřejší schůzku | meetings (upcoming), prior meetings' items, open tasks, deadlines, attached events | — | `prepare_meeting` briefing | D core + optional AI agenda | meeting RLS |
| Co jsme si domluvili na poslední schůzce? | last meeting + summary + items | `last_meeting` (summary only, `MEETING_PI_ENABLED`) | add items list (decisions/action items) | D | same |
| Kdo má splnit jednotlivé závazky? | items.assignee_member_id / owner_text / due_date | — | part of `commitments` (human-set assignee preferred, AI `owner_text` labelled unverified) | D | same |
| Připrav zprávu pro člena týmu | person's open/overdue tasks + commitments | — | `draft_message` (text only, never sent) | AI | same; no sending |
| Navrhni follow-up na základě schůzky | meeting items + summary | — | `draft_follow_up` | AI | same |

## 8. Team permissions and security

**How the current assistant enforces permissions (verified in code):**
* Every read uses the caller's JWT client (`auth.db`) → RLS (`lib/assistant/data.ts:6-50`, `lib/overview.ts:11`). Projects = owner OR
  `project_members` via `is_project_member`; meetings/transcripts/runs readable by project members (migration 0500 l.184, 282, 338).
* Client `projectId` is accepted only if it is in the caller's own list (403 otherwise, `route.ts:46-47`); named projects resolve only
  within that list; model references are accepted only if they exist in the facts sent (`validateModelAnswer`).
* Persistence: `persist_assistant_turn` (definer, AI server secret, tied to the caller's succeeded ledger row, membership checked for
  every `project_id`); SELECT policy `user_id = auth.uid() AND assistant_projects_readable(project_ids)` → answers disappear when access is
  lost (migration 2400 l.57-58). History load is RLS-scoped (`loadHistory`). The structured block lives in the same row → same rule.
* Sources link to records whose pages apply the same RLS; links never grant access.

**Findings / risks for RUN 02 (none is a live weakness today):**

| # | Risk | Severity | Required control |
|---|---|---|---|
| S1 | **Shared demo account**: the demo visitor is one Supabase user; if the assistant were enabled as-is, `assistant_messages` (history restore) would show one visitor's questions to every other visitor | Release blocker for any demo assistant | demo identity: no persistence (ephemeral answers in memory), no AI calls, prepared showcases only; server-side check of `user_metadata.demo`, not just hidden buttons |
| S2 | New search must not bypass RLS | Blocker if violated | `SECURITY INVOKER` SQL function (or PostgREST queries) with the caller's JWT; never service role; SQL harness test with a non-member decoy |
| S3 | Gmail/Calendar sources (`gmail_link_sources`, `calendar_link_sources`) are private per user; content is fetched with the linking user's token | High | assistant uses only shared `external_resource_links` metadata; never calls Google with another member's token; own calendar events only for the caller (existing `/api/calendar/events` rule) |
| S4 | Suggested actions vs viewer role | Medium | no new write path: actions open the existing UI (prefilled dialog) whose insert is RLS-checked; hide task actions where the caller's project role is `viewer` |
| S5 | More data to Gemini (descriptions, comments, transcript snippets) changes the privacy promise in §3e | Medium (legal/trust) | owner decision D3; if yes: update `PrivacyContent.tsx` §3e, keep `MEETING_PI_ENABLED` gate for transcript content, cap snippet sizes |
| S6 | Meeting-level privacy does not exist (all project members read transcripts) | Info (existing model) | assistant must not be *more* permissive; no change proposed |
| S7 | Prompt injection via task/comment/transcript text | Medium | keep `frameUntrusted` + no tools + line-level validation; add the MicroCRM injection eval case |
| S8 | Draft messages could include data of another project | Low | drafts built only from facts of projects in the caller's list; validation of refs/numbers as today |

MicroCRM's ownership model (Drizzle + `user_id` filters, RLS closed) is **not** transferable: ClearSpace correctly relies on RLS with the
user's JWT, which already covers team membership.

## 9. Meeting Intelligence and Soniox

| Aspect | MicroCRM | ClearSpace | Gap |
|---|---|---|---|
| Provider | Soniox (default), Groq rollback | Soniox only | Groq fallback NOT NEEDED |
| Region | **EU** async + RT | async supports `SONIOX_REGION` (default `us`, `lib/stt/soniox.ts:50-65`); **RT host hard-coded US** (`lib/stt/live.ts:15`); prod = US (`docs/run10/PRIVACY.md:35`) | EU = config + 1 small change (RT host map, port MicroCRM `soniox-rt-host.ts`, 33 lines) + CSP + privacy text + EU Soniox project/key. **LATER / optional** (not an assistant dependency) |
| Async / RT | both | both (`stt-async-v6`, `stt-rt-v6`, temporary keys) | parity |
| Diarization | on, rename speakers | on, human-named speakers (`withSpeakerNames`); speakers not merged across RT segments | parity (TECH_DEBT l.148) |
| Recording recovery | IndexedDB chunks + banner | none; network outage = transcript gap | LATER |
| Retry/fallback | one POST, `client_reference_id` recovery, cron sync | sweep/sync routes, ledger | parity enough |
| Analysis schema | summary, decisions, action items, commitments, risks, open questions, CRM updates, deal signals, follow-up email | summary + items decision / action_item / follow_up / risk / blocker / open_question with evidence quotes, support linked/unverified | ClearSpace schema fits internal work; CRM fields NOT NEEDED |
| Task creation | confirm once | review → create_card / link_card / comment, `applied_at`, `dedupe_key` | **ClearSpace better** |
| Historical compatibility | legacy Groq format reader | contract/validator versions on runs | parity |
| Meeting Briefing | cited facts + suggestions, cached by context hash, auto-prepare | **missing** | **MUST** as assistant intent `prepare_meeting` (deterministic core; AI only for agenda/questions; no new table, no auto-prepare) |

## 10. Demo and dataset quality

| Aspect | MicroCRM | ClearSpace | Recommendation |
|---|---|---|---|
| Size | 1 669 rows, 4 stories | 14 projects, 190 tasks, 159 comments, 539 activities, 35 meetings (20 transcripts), 63 items, Gmail 57 / Calendar 29 links | **sufficient** for the assistant; no replacement |
| Team coverage | n/a (single user) | assignees from the existing team | sufficient |
| Date consistency | daily shift `refresh_demo_dates()` on entry | anchored once (2026-12-01) → every day more "overdue" | **MUST**: bounded date-shift function for demo-owned projects (delta = today − last anchor), called by `/api/demo/enter` |
| Noise | — | starter project "Vývoj MVP" with July overdue tasks in demo answers | owner deletes it (D5) |
| AI showcases | 6 precomputed scenarios/lang | none (AI hidden for demo) | **MUST**: 6–8 precomputed ClearSpace showcases (CS/EN) rendered with the real answer component, labelled "ukázka"; deterministic questions run live (0 tokens) |
| Access | HMAC cookie, banned identity | shared Supabase viewer session | keep; add server-side demo checks (S1) |
| Cost | 0 AI calls | 0 (AI hidden) | keep 0: demo never reaches `aiService` |
| Reset | manual reseed | manual reseed (seed.mjs) | keep |

## 11. Reuse opportunities

| MicroCRM piece | Class | Note |
|---|---|---|
| `lib/assistant/validate.ts` (215, pure) | **Reuse with adaptation** | line-level `supports()`, dropped counter, draft numbers check; map `S#` to ClearSpace refs |
| `lib/assistant/intents.ts` regex catalogue (359) | Reuse with adaptation | CZ/EN pattern style + `classifyAll`; ClearSpace vocabulary (projekt, úkol, porada, závazek) |
| Router prompt + bounded router call (`answer.ts:108-117, 437-461`) | Reuse with adaptation | through ClearSpace gateway + ledger |
| JSON answer contract (`answer.ts:91`, `types.ts`) | Reuse with adaptation | drop `email`→`draft`, drop CRM fields |
| `lib/briefing/schema.ts` (127) + cited-facts vs suggestions split | Reuse with adaptation | ClearSpace inputs: prior meeting items, tasks, attached events |
| `lib/showcase/assistant.ts` pattern | Reuse with adaptation | precomputed demo answers with ClearSpace data |
| `drizzle/0020_demo_date_refresh.sql` idea | Reuse with adaptation | ClearSpace tables + demo project scope |
| `lib/palette.ts` rule | Reuse with adaptation (rule only) | public palette = Flow |
| `transcription/soniox-rt-host.ts` (33) | Direct reuse (LATER) | only with Soniox EU |
| `eval-fixture.ts` user A + decoy B, battery/guard-proxy approach | Reuse with adaptation | RUN 03 real eval |
| Ledger, RLS model, gateway, `frameUntrusted`, structured briefing, resizable panel, MI review/apply | **ClearSpace solution is better** | keep |
| Drizzle ownership model, CRM MI fields, Groq fallback, Tailwind components, `create_task` server write | **Do not reuse** | different architecture / scope |

No shared package or monorepo: copy small pure modules with a header comment naming the source commit (`869997c`); both apps stay
independently deployable.

## 12. MUST-HAVE / LATER / NOT NEEDED

**MUST-HAVE (RUN 02)**
1. Login: public palette Flow (signed-out + demo, storage untouched), CS/EN switch, bottom strip, form header/demo copy alignment, footer row; refactor inline styles.
2. Assistant intents: fix ordering; add `my_overdue`, `daily_brief`, `upcoming` (tasks + meetings + attached events), `commitments`, `decisions`, `documents`, `search`, `prepare_meeting`, `draft_message`, `draft_follow_up`, `help`; CZ+EN patterns; `changes` since last meeting.
3. LLM router fallback for unmatched questions (bounded, ledgered).
4. Conversation focus (last project / meeting / person) for follow-ups.
5. AI layer: JSON contract + line-level validation; render *Zjištění*, *Další kroky*, *Koncept*, *Co chybí* in `AssistantAnswer`.
6. RLS-safe search (invoker function) over card titles/descriptions, comments, meeting items, meeting titles, linked document names (transcripts only if D3 = yes).
7. Suggested actions without new write paths (open record, prefilled new-task dialog, copy draft), viewer-aware, duplicate hint.
8. Panel: expanded mode, minimize, Alt+J, status/`aria-busy`, retry.
9. Assistant copy CS/EN (answers in the question's language).
10. Demo: assistant visible for demo in deterministic + showcase mode, no persistence, no AI; date refresh; S1 server-side guard.
11. Tests (unit, SQL harness, E2E) per §14.

**LATER**: Soniox EU switch; recording recovery (IndexedDB); write actions from the assistant (`create_task` with confirm/idempotency);
meeting briefing caching/auto-prepare; full app EN localization; dependency model between tasks; Soniox RT reconnect; TD-4.

**NOT NEEDED**: embeddings / vector DB / agents (no limitation justifies them: data volume is small, FTS + structured data cover every
question in §7); streaming; Groq fallback; Graphite palette port; CRM-specific MI fields; shared monorepo/package; launcher bubble.

## 13. Proposed implementation architecture (RUN 02)

* `lib/assistant/intents.ts` (new, pure): CZ/EN regex catalogue + `classifyAll` → replaces `RULES` in `core.ts`.
* `lib/assistant/router.ts`: `routeWithModel()` only when no rule matched; ≤ 200 output tokens; same `reserve/complete` ledger, feature `workspace_assistant`.
* `lib/assistant/data.ts`: add `loadCommitments`, `loadDecisions`, `loadUpcoming` (reuse `lib/overview.ts`), `loadDocuments`, `search()` — all with `auth.db`.
* Migration **2500** (additive): `assistant_search(p_query text, p_project_ids text[], p_limit int)` `SECURITY INVOKER`, accent-folded
  `to_tsvector('simple', translate(…))` like MicroCRM, union of cards / comments / intelligence_items / meetings / external_resource_links names,
  returns `(type, id, project_id, title, snippet ≤ 300 chars, rank)`; plus `refresh_demo_dates()` (definer, server secret, hard-scoped to the
  demo owner's projects). Optional `focus jsonb` on assistant conversation = a column on `assistant_messages` (no new table).
* `lib/assistant/validate.ts` (adapted from MicroCRM) + `model.ts` JSON prompt variants (answer / prepare_meeting / draft).
* `lib/assistant/briefing.ts`: add `prepare_meeting` structured view (deterministic: previous decisions, open action items with owners, overdue/blocked tasks of the project, upcoming deadlines before the meeting, attached docs).
* UI: `AssistantAnswer.tsx` (+findings, next steps, draft with copy, missing, action buttons), `AssistantPanel.tsx` (expanded, minimize, shortcut, retry), `lib/assistant/copy.ts` (CS/EN strings).
* Demo: `lib/assistant/showcase.ts` (precomputed answers), route branch `isDemo(auth)` → deterministic only, `persist=false`; `/api/demo/enter` calls the date refresh.
* Login: `app/login/page.tsx` + `login.css`, `contexts/ThemeContext.tsx`/head script: public palette on `/login`, `/register`, `/about`, `/privacy`, `/portfolio` and for the demo user, without writing storage.

## 14. RUN 02 scope and acceptance criteria

Scope = §12 MUST 1–11. Acceptance:
* Login at 390 / 820 / 1440 / 2560 px, Chromium + WebKit: Flow palette regardless of stored palette; Light/Dark/System still applied; after
  sign-in the user's own palette returns; CS/EN switch persists; strip hidden < lg like MicroCRM; axe 0 serious.
* Each §7 question (CS and EN wording) returns the right intent, correct numbers vs DB, every source opens a record the caller can read.
* Multi-turn: "Jak je na tom projekt X?" → "A co termíny?" → "Kdo to má?" resolves X without repeating it.
* AI answers: every kept line cites existing sources; an injected instruction in a task/comment/transcript is not obeyed; unsupported numbers drop the line (counter shown).
* Permissions (SQL harness + API): non-member decoy gets 0 rows from `assistant_search`; viewer sees no task-creating action; demo user: no
  persistence (two parallel demo sessions see no shared history), 0 ledger AI rows, showcases labelled.
* Read-only: board bytes identical before/after any assistant answer (extend `assistant-ux.spec.ts`).
* Cost: no model call on open/restore/navigate; deterministic intents 0 tokens; router + answer ≤ budget; budget exhausted → deterministic fallback.
* `npm run test`, SQL harness, E2E (fake Gemini), lint no new warnings; no paid call in RUN 02.

## 15. RUN 03 scope and release gates

1. Real-model evaluation (owner-approved budget, e.g. ≤ 40 calls / ≤ $0.50 via the presenter tier): 20-turn CS + 10-turn EN battery
   adapted from MicroCRM `docs/run05-assistant/`, incl. injection and decoy-user cases; 0 invented facts, 0 foreign sources.
2. Migration 2500 rehearsal on a production replica (apply, exact rollback, re-apply) after encrypted backup.
3. Staged build → deploy checks 152 + new checks (assistant search refuses anonymous, demo assistant non-persistent) → promote → checks on the domain.
4. Production smoke: login public palette (signed out, demo, member), demo assistant showcases, presenter live questions (counted in budget).
5. Accessibility (axe + VoiceOver spot check), Chromium + WebKit, iPad/phone layouts of the panel.
6. Rollback plan: promote `dpl_3v9Jkg96…` (`7906e12`); migration additive → no DB rollback.
7. Product Knowledge Gate (UPDATE of the existing pack), RUN cleanup.

## 16. Complexity assessment

| Work package | Size | Risk |
|---|---|---|
| Login + public palette + CS/EN | S | low (theme head-script timing) |
| Intents/router/focus/copy | M | medium (regex coverage, CS morphology) |
| JSON contract + line validation + renderer | M | medium |
| Search RPC + documents/commitments/decisions/briefing | M | **security-critical** (RLS) |
| Suggested actions (non-writing) | S | low |
| Demo mode + showcases + date refresh | M | medium (shared account, definer scoping) |
| Tests | M | — |

RUN 02 overall: **L** (estimate 2 500–3 500 changed lines incl. tests, one additive migration). RUN 03: **M**.

## 17. Recommended model and effort

* **RUN 02**: Opus 5.5, effort **high** (multi-file, RLS-sensitive, one migration). Use subagents only for independent test writing.
* **RUN 03**: Opus 5.5, effort **medium–high** (production migration + paid eval governance); test execution can be delegated to Sonnet 5.5.

## 18. External configuration requirements

* RUN 02: none (fake Gemini locally).
* RUN 03: owner approval of the paid-eval budget; Vercel env unchanged unless D2 adds a flag (e.g. `ASSISTANT_DEMO_ENABLED=1`).
* LATER (Soniox EU): EU Soniox project + API key with temporary-key permission, `SONIOX_REGION=eu`, CSP update, DPA/privacy text.

## 19. Open decisions and blockers

| # | Decision | Default proposed |
|---|---|---|
| D1 | Public palette: Flow (existing neutral) vs Original (olive brand) | Flow |
| D2 | Enable the assistant for the public demo (deterministic + precomputed showcases, no AI, no persistence) | yes |
| D3 | May task descriptions, comments and transcript snippets be sent to Gemini for search summaries (privacy §3e change)? | yes for descriptions/comments/meeting items; transcripts only with `MEETING_PI_ENABLED` |
| D4 | Assistant write actions (create task) now or LATER | LATER (prefilled dialog now) |
| D5 | Delete the starter project "Vývoj MVP" in the presentation account | yes, before RUN 03 |
| D6 | Soniox EU migration timing | separate, after RUN 03 |
| D7 | English: assistant + login only, app UI stays Czech | yes |
| D8 | Login strip: rail-numbered (01 Přehled · 02 Projekty · 04 Kalendář · 05 Tým) or capability strip (Přehled · Projekty · Porady · Asistent) | rail-numbered (same principle as MicroCRM) |

No blocker prevents RUN 02. Pre-existing open gates (Google OAuth Testing, TD-4, physical iPad, red Lint CI) are unchanged and are not part of this scope.

---

## Consolidated comparison matrix

| Capability | MicroCRM | ClearSpace | Gap | Proposed solution | Priority |
|---|---|---|---|---|---|
| Public login palette | fixed Graphite | follows stored palette | yes | Flow on public routes + demo | MUST |
| Login CS/EN | radiogroup | auto-detect only | yes | switch + form copy | MUST |
| Login feature strip | 02–05 strip | none | yes | rail-numbered strip (D8) | MUST |
| Light/Dark/System independent of palette | yes | yes | — | keep | — |
| Intent coverage | 17 CZ/EN | 10 CZ | yes | +11 intents, CZ/EN | MUST |
| LLM fallback routing | yes | no (generic AI) | yes | bounded router | MUST |
| Retrieval | SQL + FTS | RLS reads, no search | yes | invoker FTS function | MUST |
| Embeddings/RAG | no | no | — | none | NOT NEEDED |
| Structured AI output | JSON contract | prose | yes | JSON + line validation | MUST |
| Deterministic structured view | FactList | Priority Briefing | — | keep (better) | — |
| Citations | validated per line | validated refs + numbers | partial | add per-line check | MUST |
| Multi-turn focus | yes | history to model only | yes | focus column | MUST |
| Suggested actions | create_task confirm | none | yes | non-writing actions | MUST (writes LATER) |
| Message / follow-up drafts | email draft | none | yes | `draft_message`, `draft_follow_up` | MUST |
| Meeting briefing | yes | none | yes | `prepare_meeting` | MUST |
| Meeting commitments | yes | data exists, not used | yes | `commitments` intent | MUST |
| Panel docking/resize | yes | yes | — | keep | — |
| Expanded / minimize / shortcut | yes | no | yes | add | MUST |
| Streaming | no | no | — | — | NOT NEEDED |
| Cost protection | call counts | token ledger | — | keep ClearSpace | — |
| Team permissions | none (single user) | RLS membership | — | keep; S1–S8 | MUST (controls) |
| Soniox | EU async + RT | US async + RT | region | EU switch | LATER |
| Recording recovery | IndexedDB | none | yes | port recorder recovery | LATER |
| MI review → task | confirm once | review/apply + dedupe | — | keep (better) | — |
| Demo AI showcases | 6 precomputed | none | yes | precomputed showcases | MUST |
| Demo dates | daily refresh | frozen | yes | `refresh_demo_dates` | MUST |
| Demo isolation | per-visitor cookie | shared account | risk | no persistence for demo | MUST |
| Real AI eval | battery + guard | 3–4 live acceptance calls | yes | RUN 03 battery | MUST (RUN 03) |

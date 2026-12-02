# V1.2 Workspace Intelligence (2026-12-01)

A specifically approved, bounded extension of the frozen V1 (the feature-freeze record in `docs/ROADMAP.md` stays the historical context;
the freeze applies again after V1.2). Goal: ClearSpace as a workspace for running several projects at once. No new provider, no new OAuth
scope, no new AI subscription, no AI that changes project data. Operational evidence is in the private run report outside this repository.

| Item | What changed | Where |
|---|---|---|
| FP-08 | Rail = exactly **01 Projekty · 02 Board · 03 Kalendář · 04 Tým**. The numbered AI section and the contextual project layer (Porady, Intel) are gone from the rail; the features are not | `components/layout/MonographNav.tsx`, `Navbar.tsx` |
| FP-09 | Rail bottom utilities: **AI asistent**, **Vzhled** (the existing theme + palette state), **O aplikaci** (`/about`) | `components/layout/AppearanceMenu.tsx` |
| FP-10 | Project overview: **Seznam** (default) and **Dlaždice**, search, filter, sort; deterministic statistics | `components/dashboard/ProjectList.tsx`, `lib/workspaceOverview.ts` |
| FP-11 | Global **AI asistent** BASIC, read-only (UX/UI polish: `docs/assistant-ux/README.md`) | `lib/assistant/*`, `app/api/intelligence/assistant`, `components/assistant/AssistantPanel.tsx`, migration 2400 |
| FP-12 | Global **Kalendář** across accessible projects, read-only | `app/calendar`, `components/calendar/GlobalCalendar.tsx`, `lib/globalCalendar.ts`, `services/globalCalendarService.ts` |
| FP-13 | Project tabs **02.1 Přehled · 02.2 Board · 02.3 Kalendář · 02.4 Porady**; "Dashboard" is shown as Přehled (internal ids unchanged) | `app/projects/[projectId]/page.tsx` |
| FP-14 | **Upravit pomocí AI** next to the task description (new-task dialog, task drawer) | `lib/ai/describeCleanup.ts`, `components/ai/DescriptionAiAssist.tsx` |

## Navigation (FP-08, FP-09, FP-13)
* **01 Projekty** → `/`. **02 Board** → the project you are in, otherwise the last opened one (`?view=board`). The remembered project is
  checked first (RLS read); a deleted or no longer accessible project is forgotten and you land on Projekty. The project page itself stores
  the id only when the project loaded. **03 Kalendář** → `/calendar`. **04 Tým** → `/team`.
* Where the removed shortcuts went: **Porady** = project tab 02.4 (unchanged route `/projects/<id>/meetings`); **Project Intelligence** = the
  button in the project toolbar (and ⌘I); **AI Studio / Historie AI** = links in the assistant panel (owner/admin), routes unchanged.
* **Vzhled** is a second entry point to the SAME appearance state as the account menu (`ThemeContext`: Original / Flow, Světlý / Tmavý / Podle
  systému, stored per browser, applied by the head script before the first paint). Escape closes it and returns focus.
* Project tabs: Přehled is the initial view **only when nothing is stored** (`board_view_mode`); a stored choice is kept; `?view=dashboard|board|calendar`
  is an explicit deep link (it also becomes the stored choice, like a click). Phones: the same four numbered sections in the bottom bar plus an
  AI button; the account menu keeps appearance, linked accounts, notification preferences and now O aplikaci.

## Project overview (FP-10)
* **Data:** two RLS queries for all accessible projects (columns; light cards by the indexed `cards.project_id`, limit 5 000 with an honest
  "partial" notice). No per-project queries, nothing filtered only in the browser beyond what RLS returned, no AI call.
* **Columns:** Projekt (+ created date), **Postup** (done / active tasks by **column role**, archived excluded = the board/dashboard rule FP-01;
  "Bez úkolů" instead of 0 %), **Stav** (the existing health score: V pořádku / Vyžaduje pozornost / V ohrožení; **Bez dostatku dat** without
  active tasks), **Termín** (projects have no deadline field, so it is the *nearest open-task deadline*, labelled so, overdue marked and counted),
  **Poslední změna** (latest `cards.updated_at`). Member counts were left out (no cheap reliable source).
* Search (diacritics-insensitive), filters (all, needs attention, overdue tasks, owned by me), sort (name, created, nearest deadline, progress,
  last change; missing values last). The same controls drive both views, so switching keeps them. The view is stored per browser
  (`projects_view_mode`, the same mechanism as the board's view switch). Creation, AI project generation and deletion are unchanged; the row
  opens the project, delete is a separate button. Phones: each project is a compact block.

## Global calendar (FP-12)
* **Sources** (visible range only — 6-week month grid or one week — one RLS query per source for all projects):
  open task deadlines (`cards.due_date`, a calendar day, never shifted by a time zone; archived never shown; completed only with "Dokončené
  úkoly"), meetings (`meetings.occurred_at/ends_at`, Meet link reused), events attached to a project (`external_resource_links`, shared
  metadata), and on request the **viewer's own** Google events (`/api/calendar/events`: the caller's own token on the server, never stored,
  never shown to anyone else, the same toggle as in the project calendar).
* **De-duplication:** an attached event that belongs to a meeting (`meeting_resource_links`) is shown once, as the meeting; the same Google event
  attached at project and task level once per project; an own event that is already attached to a visible project once, as the attached event.
* Views month / week / list (phones start on the list), previous / next / Dnes, filters: project, task assignee (incl. "Moje úkoly"), type,
  completed tasks, own Google layer. Every item has a kind icon, a project tag and a border hue — never colour alone.
* Clicking opens a read-only detail with the authorised source: the task (board + drawer), the meeting detail, the project calendar (attached
  event) or Google Calendar (own event). Scheduling and editing stay in the project. No new write API, no new sync, no new scope. Disconnected or
  expired Google = a message; internal deadlines and meetings keep working.

## Global AI assistant (FP-11)
**Two layers.**
1. *Deterministic* (`lib/assistant/core.ts`): the route loads the caller's projects (RLS), resolves a project mentioned by name (diacritics,
   Czech endings; two candidates → it asks instead of guessing), classifies the question (status, deadlines, this week, needs attention,
   workload, focus today, last meeting, changes since yesterday, summary) and computes the answer from the same rules as the board and
   dashboard (`computeProjectFacts`). Answers carry numbered sources (project, task, meeting) that link to the record.
2. *AI interpretation* (`lib/assistant/model.ts`), only for summary, focus and free questions: the existing gateway and provider (Gemini),
   bounded facts JSON (≤ 12 projects, ≤ 8 tasks per list, no descriptions, comments, documents, e-mails or transcripts), the deterministic
   draft and up to 4 earlier turns, all framed as untrusted data. The model has no tool access. Its text is accepted only if every reference
   exists in the facts (others are removed) and every number already appears in the facts / draft / question; otherwise the deterministic
   answer is shown with a note. Meeting summaries reach the model only with the existing `MEETING_PI_ENABLED` switch.
* Answers are labelled *Spočítáno z dat aplikace*, *Interpretace AI z ověřených dat*, *Upřesnění* or *Omezení*. Unsupported questions get an
  honest list of what is supported. The assistant never creates, edits or deletes project data.
* **Authorisation:** `POST /api/intelligence/assistant` = the same gate as every `/api/intelligence` route (verified login, server-side AI
  allowlist / tier, `ai_reserve` ledger with per-minute limit and daily budget). Every read uses the caller's JWT (RLS); a client project id is
  used only if it is in the caller's own list (else 403); a project named by the user or the model is resolved only within that list.
* **Conversation persistence** (migration **2400**, `assistant_messages`): private per person; written only by the server
  (`persist_assistant_turn`, AI server secret, tied to a succeeded ledger request of the same person; each answer must use only projects the
  person is a member of). An answer is **hidden as soon as the person loses access to any project it used** (RLS). Delete one conversation or
  all history (`clear_assistant_history`, also removes hidden answers). Retention: 90 days, newest 400 rows per person. The panel stays open
  across pages in the tab and restores the conversation after reload or a new session.
* **Cost controls:** no model call on page load, opening the panel, restoring history, changing scope or navigating; one question at a time;
  deterministic answers cost no tokens (still one ledger row and one per-minute slot, like the existing deterministic shortcuts); the model
  call is capped at 1 200 output tokens; budget exhausted → deterministic answer with a note.

## Task description cleanup (FP-14)
* "Upravit pomocí AI" under the description field of the new-task dialog and of the task drawer. Only on click; only the draft (≤ 6 000
  characters) and the task title are sent — no project, files, e-mails or transcripts; works for an unsaved draft. Not the existing Improve Task
  (which plans: criteria, risks, checklist).
* The prompt asks to fix spelling and grammar, structure the text and keep meaning, language, names, numbers, dates, requirements, conditions
  and uncertainty; nothing may be added. A deterministic guard rejects a result that contains numbers or dates the draft did not have (e.g. an
  invented deadline), an empty result or a much longer one, and reports numbers that disappeared.
* The result is a preview: **Použít text** / **Zahodit** / **Znovu**. Nothing is saved by the AI call. In the dialog the task is created only by
  "Přidat kartu"; in the drawer the applied text behaves like a manual edit of the description (saved when you leave the field). If the draft
  changes during the request, the late result is dropped. Failures keep the original text. Same gateway, limits and ledger
  (`/api/intelligence/describe`, feature `describe_cleanup`).

## Final UX acceptance fixes (FP-15 – FP-17, closure)
| Item | Cause (found in the browser) | Fix | Where |
|---|---|---|---|
| FP-15 Vzhled | On laptop-height windows the rail content (four tall tabs + three utilities) is taller than the window, so the utilities ended partly below the fold; the popover was pinned to the viewport bottom instead of the button and sat inside the rail's stacking context (z 85), below the assistant panel and dialogs | Utilities sticky at the rail bottom; popover portalled to `<body>`, placed next to the button and clamped to the viewport (re-placed on resize/scroll); focus moves to the current choice once placed (also in Safari, which does not focus clicked buttons); arrows / Home / End; Escape returns focus; Tab or an outside press closes. Same `ThemeContext` state as the account menu | `components/layout/AppearanceMenu.tsx`, `monograph.css` |
| FP-16 Informace | The rail's O aplikaci opened the public `/about` page, outside the app | `/informace` (signed-in, inside the app shell): tabs **O aplikaci · Případová studie · Ochrana osobních údajů**. The three texts are shared server components (`components/legal/*Content.tsx`) used by both shells; the public `/about`, `/portfolio`, `/privacy` stay anonymous with their own header and only link to each other; links inside the app view stay in the app | `app/informace`, `components/legal/` |
| FP-17 alignment | The information pages reused the left-aligned `.settings-page` column (`margin: 0`, 760 px) under a full-width header and hero: on wide screens the text hugged the left edge and headings and content started at different x | One centred column for header, hero text and content (`--info-w`: 760 px text for About / privacy, 1120 px for the case study) with the same `--page-pad`; aligned and symmetric from 390 to 2560 px | `globals.css`, `components/legal/PublicPage.tsx` |

Privacy policy (version 1. 12. 2026): new section **3e** for the AI assistant and the description cleanup as implemented (who may use them;
what is sent to Gemini and what never; meeting summaries only where `MEETING_PI_ENABLED` is on; conversation retention 90 days / 400 messages,
deletion, hiding after a lost membership; the request ledger holds no text). The retention list and the processor line were extended; no
existing disclosure was removed or reworded. About and the case study describe V1.2; the assistant is marked as verified by simulation only.

## Production availability
* The assistant and the cleanup use the **existing** pilot path: `/api/intelligence/*` behind the AI allowlist (owner + the presenter's demo
  tier with its 40 000 tokens/day, 2 requests/min). The Vercel firewall rule (deny `/api/ai`) and the quotas are unchanged; nobody new gets AI.
* Other signed-in accounts see the panel with the message that AI is not activated for them; the overview, calendar and board work without AI.
* Live AI answers in production were **not** exercised (no paid calls); they were verified locally against the fake model. Any broader access
  needs a separate owner decision.

## Deployment
Production since 2026-12-01: application commit `cf66e2a` (staged build → black-box checks 152/152 → promote → 152/152 on the domain).
Migration **2400** applied before the promote after an encrypted backup and a rehearsal on a replica of production (apply, exact rollback,
re-apply). Rollback of the application = promote the previous deployment (`d2e0d2d`); it ignores the additive migration, so no DB rollback is
needed. No paid AI call was made in production.

Closure (FP-15 – FP-17) in production since 2026-12-01: commit `4b0b2f1` (`dpl_9SAQ3yT638ghQvw7NWfoV7mJAAy5`), no migration, black-box checks
152/152 staged and on the domain. Rollback: promote `dpl_oQYJ6FonJM45wdQ5wQpKW7YZMmDR` (`cf66e2a`).

## Verification
Unit tests (`workspaceOverview`, `globalCalendar`, `assistant/core`, `ai/describeCleanup`, `routeInventory`, `monographNav`), the SQL harness
(`91_workspace_assistant`), Playwright in demo mode (`header-nav.spec.ts`) and on the local stack with fake Gemini (`v12-workspace.spec.ts`),
black-box deployment checks (assistant and describe routes refuse anonymous callers). Results: private report.

# RUN 15 – Global Overview & Command Center (2026-12-04)

An owner-requested, bounded extension of the frozen V1 (same rules as V1.2: no new provider, OAuth scope, AI subscription, migration or
permission model). Goal: the start page answers *what should I deal with now* across every accessible project, not only *which projects exist*.
Operational evidence (screenshots, logs, the local data set) is in the private run folder outside this repository.

| Item | What changed | Where |
|---|---|---|
| Přehled | New start page `/`: header, four KPIs, Priority Briefing, Vyžaduje pozornost, Dnes a nadcházející, Stav projektů, Poslední aktivita | `components/overview/OverviewPage.tsx`, `lib/overview.ts`, `app/page.tsx`, `globals.css` (`ov-*`) |
| Navigation | Rail / bottom bar **01 Přehled · 02 Projekty · 03 Board · 04 Kalendář · 05 Tým**; project tabs are now **03.1–03.4** | `components/layout/MonographNav.tsx`, `Navbar.tsx`, `monograph.css` |
| Projekty | The project list moved from `/` to `/projects` (unchanged component); `?filtr=pozornost` / `?filtr=po-terminu` preselect the filter | `app/projects/page.tsx`, `components/dashboard/ProjectDashboard.tsx` |
| Calendar loader | `loadInternalCalendar(start, end, { tasks: false })`: meetings + attached events only (the overview takes deadlines from the boards it already read) | `services/globalCalendarService.ts` |
| Assistant | The panel accepts a prepared question (`initialDraft`) via the `cs:assistant-open` window event; nothing is sent until the person presses Odeslat | `components/assistant/AssistantPanel.tsx`, `Navbar.tsx` |
| O aplikaci | Section *Přehled: co dnes řešit* (purpose, data, Briefing without AI, limits) | `components/legal/AboutContent.tsx` |

## Routes, start page and deep links
* `/` = **01 Přehled** for every signed-in session (login, registration, invitation acceptance and the DEV login already pushed to `/`, so no
  redirect was added). `/projects` = **02 Projekty** (before RUN 15 `/projects` had no page). Project, task (`?task=`), meeting, calendar,
  OAuth and invitation URLs are unchanged. **03 Board** without a remembered project now lands on `/projects` (was `/`).
* The first-sign-in behaviour is unchanged: an account without any project gets the starter project *Vývoj MVP* (the start page always made
  this call: `kanbanService.fetchProjects(userId)`). The overview itself writes nothing else.
* Known, unchanged: an anonymous deep link redirects to `/login`, and after signing in the app goes to `/` (there is no return-URL mechanism).

## Blocks and their data (all reads with the caller's own Supabase client: RLS decides what exists)
| Block | Definition | Source |
|---|---|---|
| Po termínu | Open task (not archived, not in a column with the done role) with a deadline before today | `loadOverviewBoards` (columns + light cards, shared with the project list) |
| Dnes | Open task with today's deadline | same |
| Příštích 7 dní | Open task with a deadline from tomorrow to today + 7 (today is not repeated) | same |
| Aktivní projekty | Accessible project with at least one open task, "z N dostupných" | same |
| Priority Briefing | Up to 4 recommendations (3 on phones) from the existing deterministic `buildBriefing` (intent *attention*, or *focus* in "Jen moje úkoly"); labelled *Spočítáno z dat aplikace · bez AI* | `lib/assistant/briefing.ts` (unchanged) |
| Vyžaduje pozornost | One row per task, fixed order shown on the page: overdue → blocked (`Blokováno` tag) → deadline within 2 days with high priority or nobody assigned → projects whose existing health is *V ohrožení*; inside a tier earlier deadline, then priority | `lib/overview.ts#rankAttention` |
| Dnes a nadcházející | Task deadlines (same open tasks), meetings and Google events attached to a project, today + 7 days, grouped by day; a linked event that belongs to a meeting is shown once (as the meeting); a multi-day event once | `buildAgenda` + `loadInternalCalendar({ tasks: false })` |
| Stav projektů | 5 projects (4 on phones): existing health first, then overdue count, nearest deadline; same progress / status / deadline cells as the list | `computeProjectOverview`, `ProjectList` cells |
| Poslední aktivita | 7 newest significant events (task created / completed / archived / deadline / assignment, comment, project and member changes, attached Drive file, e-mail or event – the last two without subject or title); *Nové* = somebody else's change after your previous visit in this browser | `activity_logs` (RLS `is_project_member`), `describeActivity` |

* **Time zone:** days are Europe/Prague (the app's single business time zone, as in the assistant and the project list). Timed meetings are
  shown in the browser's local time, like the global calendar.
* **Jen moje úkoly** (per-browser choice, default *Všechny úkoly* like the calendar and the assistant): filters TASKS to those where the
  account is an assignee; meetings, events, project status and activity do not change, project rows leave the attention list.
* **Requests per load:** projects (1), columns + cards (2), meetings + attached events (+ meeting links when there are events) (2–3),
  activity (1, limit 30). No polling: data reload when the tab becomes visible again after 60 s. No Google, Slack or Telegram call, no model call.

## Security
* No service-role client, no new API route, no migration, no policy change. Aggregates are computed in the browser from rows RLS returned.
* Personal Google events are never read on the overview (the global calendar still reads them on demand). Activity texts for Gmail / Calendar
  carry no subject or title (RUN 03/04 design).
* Access removed → the next load no longer contains the project, its numbers, meetings or activity (E2E).
* Demo visitor (viewer, `user_metadata.demo`): the overview has no write control; the AI button is hidden like every AI entry point.
* AI cost: opening the overview calls no model; *Zeptat se AI asistenta* only opens the existing panel with a prepared question (E2E proves
  zero model calls against the fake Gemini). The assistant keeps its allowlist, quotas and rate limits.

## RUN 15.1 – layout fix and global motion polish
* **Přehled layout:** the four lower sections now sit in two independent column stacks (left: Vyžaduje pozornost + Stav projektů = what needs
  action; right: Dnes a nadcházející + Poslední aktivita = time). A short attention list no longer leaves a hole beside a tall agenda. DOM order
  = visual order = keyboard order; below 1100 px the same order in one column (attention, projects, agenda, activity).
* **Motion system v2 for the whole app:** one token scale, one rule set, catalogue and measurements in [`docs/MOTION.md`](../MOTION.md).
* **Performance fixes found by runtime measurement:** the first open of every code-split surface waited ~300 ms (React reveals suspended
  content no sooner than that); `preloadable()` renders the loaded code directly and fetches it when the browser is idle (assistant
  305 → 14 ms, project dashboard 308 → 9 ms, Project Intelligence 315 → 13 ms). Back to a list restores its scroll position (was always the top).
* Tests: `e2e/motion.spec.ts` (6), `src/__tests__/scrollRestore.test.tsx`, a landed-card case in `dragAndDrop.test.tsx`; one race in
  `supabase-runtime.spec.ts` (read-back before the background write finished) now waits for the write.

## Motion
One entrance per tab session (sections rise 8 px and fade in, 45 ms stagger, 380 ms, the Monograph `--ease-enter`); nothing on refreshes.
Rows added by *Zobrazit další* fade up (220 ms). Hover only where a pointer can hover (`@media (hover: hover)`), the whole attention / agenda
row is the link's hit target. Skeleton lines keep the layout stable while loading. `prefers-reduced-motion` turns all of it off (the
Monograph global rule plus an explicit one). No count-up animation of numbers.

## Tests
* Unit: `src/__tests__/overview.test.ts` (KPI boundaries day 0/7/8, done/archived/invalid dates, "mine", ranking and dedupe, agenda dedupe and
  privacy, greeting across DST, Czech summary agreement), `monographNav.test.tsx` (five sections, 03.x tabs).
* Stack E2E: `e2e/overview.spec.ts` (needs `E2E_SUPABASE_URL`; with `E2E_FAKE_GEMINI_URL` it also proves zero model calls): numbers against
  seeded data, cross-user isolation in DOM and every response, links and deep links, KPI filter, "Jen moje úkoly", revoked access, new
  account, AI button sends nothing, partial failure without fabricated zeros, navigation, phone + dark, read-only demo visitor.
* Updated: `header-nav.spec.ts` (five sections, list at `/projects`; an outside click moved off the taller rail; the palette focus colour is
  polled – that single read was flaky before RUN 15 too), `a11y.spec.ts` / `reflow.spec.ts` (+ `/projects`), `meeting-audio.spec.ts`,
  `supabase-hosted.spec.ts` (project list at `/projects`).

## Later (not implemented)
Customisable or drag-and-drop dashboard, manager reports, capacity planning, predictive analytics, a new notification system, "waiting for a
reply" (no reliable data source), Slack / Telegram communication in the activity feed, meetings as activity events, server-side "last visit"
(today per browser), a return-URL after login, an RPC for very large workspaces (today one `in` list of project ids, like the project list).

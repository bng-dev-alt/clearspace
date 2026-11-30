# Final Product Polish (2026-11-30)

The last substantial polish of ClearSpace V1 before the Product Training Hub BASIC phase. No new integrations, no new AI agents, no
redesign of the identity: Monograph stays, Classic is no longer selectable. The private run report (operational evidence) is outside the
public repository.

| Item | What changed | Where |
|---|---|---|
| FP-01 | Board summary counts by **semantic column role**, sums all columns with a role, excludes archived cards; same numbers as the dashboard. Default columns get explicit roles; migration 2200 backfills only untouched template columns | `lib/dashboardStats.ts` (`computeBoardSummary`), `services/storage/seedBoard.ts`, `supabase/migrations/20261206002200_*` |
| FP-02 | Public pages keep their lead on laptop heights (≤ 900 px) | `globals.css` (`.public-page-hero`) |
| FP-03 | Public contact on `/portfolio`: **deferred** (no approved contact data) | – |
| FP-04 | gitleaks 8.30.1 over published history, branch and tree: no real secret; reviewed fixtures in `.gitleaksignore` | `.gitleaksignore` |
| FP-05 | Fake Gemini's deliberately wrong answers: **closed without product change** (they test the hallucination filter) | – |
| FP-06.01 | No decorative emoji in system UI (lucide icons or plain type); a source test guards it | `__tests__/noSystemEmoji.test.ts` |
| FP-06.02 | Header = wordmark · search (board) · notifications · account menu | `components/layout/Navbar.tsx` |
| FP-06.03 | Monograph only, Light default | `lib/designStyle.ts`, `contexts/ThemeContext.tsx` |
| FP-06.04 | Customizable Dashboard 2.0 | `components/dashboardStats/*`, `lib/dashboardLayout.ts` |
| FP-06.05 | Integration Center (Propojené účty) | `app/settings/page.tsx`, `components/settings/ConnectedAccountsOverview.tsx` |
| FP-06.06 | Rail project layer (Porady, Intel) | `components/layout/MonographNav.tsx` |
| FP-06.07 | Durable AI results saved and reopened without a model call | `lib/ai/gateway.ts`, `hooks/useSavedAi.ts`, migration 2300 |

## FP-01 column roles
* The summary never compares column names. A column's role is its explicit `role`, else the old name heuristic (`columnRole`).
* Migration **2200** sets a role only when a column is unambiguously the untouched template column: id `<project>-column-<n>` **and** the
  template name of position n **and** no role yet **and** no person's choice (`role_source = 'user'`). Renamed and custom columns are left
  alone (a NOTICE counts them). Every change is recorded in `fp01_column_role_backfill`, so the rollback restores exactly those rows.
* Legacy demo boards (localStorage) get the same rule in the client (`withTemplateRoles`).

## FP-06.03 appearance
* `<html data-style="monograph">` is set by the head script before the first paint for everyone; a stored `clearspace-style = existing`
  from older versions is removed. `setDesignStyle` can no longer switch to Classic.
* Theme: people without a saved choice get **Light**; a saved Light / Dark / Podle systému is kept. The choice lives in the account menu.
* Remaining internal legacy: the Classic CSS is the base layer `monograph.css` overrides; `NEXT_PUBLIC_ENABLE_MONOGRAPH=0` still builds the
  old Classic look as an internal rollback only (not user-selectable). Removing Classic code is out of scope.

## FP-06.04 Dashboard 2.0
* **Mechanism** (pattern from MicroCRM's widget grid, no new dependency): a 12-column CSS grid; a widget's position is its order in the
  layout array, its size a column/row span. Edit mode: drag a widget onto another, resize from the corner, or use the buttons (earlier /
  later, narrower / wider, lower / taller, remove) and the arrow keys on the grip; changes are announced to screen readers. Tablet: half or
  full width; phone: number tiles in pairs, everything else full width.
* **Persistence:** per person **and** per project in `dashboard_layouts` (RLS: own rows only, project rows only while a member), plus one
  personal default (`project_id IS NULL`) set with "Použít ve všech projektech". Load order: own layout for the project → personal default
  → built-in default. Every saved layout is sanitized on read (unknown/duplicate keys dropped, spans clamped, widgets added later appended
  hidden) and versioned (`registry_version`). Saving is debounced; "Obnovit výchozí" restores the built-in default.
* **Catalog** (17 widgets, all from data the app already has): Celkem úkolů, V průběhu, Dokončeno, Blokováno, Po termínu, Moje úkoly ·
  Zdraví projektu (score + signals, no AI), Postup a stav úkolů (by column role) · Velocity, Burndown (kept from before) · Nadcházející
  termíny · Nadcházející porady, Z porad (latest AI meeting summaries + proposals waiting for a decision) · Vytížení týmu · Daily Brief (the
  person's saved brief), Project Brief (the project's saved PI brief) · Nedávná aktivita.
* **Default:** four task metrics; Health, Velocity, Burndown; Progress, Deadlines, Team workload; Daily Brief, Meetings, Activity.
* No widget calls a model or polls; each source is loaded once per project (one query each). Empty data = an honest empty state.
* **LATER (not built):** calendar events (personal Google data, privacy), communication hub status, attached documents, milestones (no data
  model), completion trend beyond Velocity.

## FP-06.05 Integration Center
* Three categories side by side (one column on phones) as an accessible tab list: **Google Workspace** (personal account), **Osobní
  oznámení** (only you), **Projektová komunikace** (shared with the team: the project Slack app, your linked chat accounts). Each tile shows
  its purpose, its real state, the account and the state of every service: Aktivní · Pozastaveno · Nepřipojeno · Vyžaduje autorizaci ·
  Není na serveru, and Pilotní režim where the server runs a pilot. Icons and words, never colour alone.
* The selected category is managed below on the full width. All three cards stay mounted, so a running pairing keeps polling and every
  card reports its state. `?sekce=google|oznameni|projekty`, old `#google/#oznameni/#projekty` links and the OAuth returns select the
  category. Consent texts, permission summaries and confirmation dialogs are unchanged (longer explanations stay in expandable sections).

## FP-06.06 navigation decision
Under the numbered folder tabs a quieter **project layer** (no number, smaller type, hairline) offers **Porady** and **Intel** for the
project you are in, elsewhere for the last opened one (the same project "02 Board" opens; the label says which). Not added: Kalendář and
Dashboard (one click away in the board's view switch) and Komunikace (it depends on a per-project server switch the rail cannot know without
an extra request, so it could lead nowhere). Phones keep the numbered bottom bar.

## FP-06.07 saved AI results
| Output | Before | Now | Scope | Freshness |
|---|---|---|---|---|
| Daily Brief (modal and dashboard) | lost on close; re-generated (and billed) on every open | saved; one result shared by both views | personal | server context fingerprint (incl. today's date) |
| AI Project Manager | lost on close; re-generated on open | saved; an outdated analysis preselects no changes | personal | context fingerprint |
| Kapacity týmu | lost on close; re-generated on open | saved | personal | context fingerprint + team |
| Risk analysis | re-generated on **every** open | saved | personal | context fingerprint |
| Improve task | lost on close / task switch | saved per task; removed on accept, reject or task deletion | personal, per task | the task's own content |
| Project Brief, meeting analyses | already saved (`intelligence_runs`) | unchanged, not duplicated | project | existing |
| PI chat, resource Q&A, Voice Copilot, generate project/backlog/sprint previews | ephemeral | **intentionally ephemeral** (conversations, commands, previews that become board data when accepted) | – | – |

* **Storage:** `ai_outputs` (migration 2300): the latest successful, validated result per (person, project, feature, subject). No history.
  Results stay personal, as they always were: a member of the same project does not see another person's saved brief.
* **Write path:** only the AI gateway, after the ledger request is completed, through `persist_ai_output` (server secret, membership, a
  succeeded ledger row of the same person and feature, 256 KB cap). A result from an older request never replaces a newer one.
* **Validation:** a model answer that misses the fields the UI needs is a failed request (`bad_model_output`); the saved result stays.
* **Loading:** `POST /api/intelligence/saved?feature=…` returns the saved result and whether its inputs are unchanged. Same authentication
  and allowlist as generation; **no quota reservation, no model call**.
* **Client:** `useSavedAi` shows the last result immediately, then the saved one with its state ("Aktuální" / "může být zastaralý" /
  "Brief je z …"). Opening a tool generates only when nothing is saved yet; nothing regenerates on navigation, reload or data changes.
  One generation per subject at a time (also across a closed and reopened panel); failures keep the previous result.
* Resource analysis no longer sends a made-up description of the file as if it were its content; it says the content was not read.

## Deployment
Production since 2026-11-30: application commit `3889b0e`; database migrations 2200 + 2300 applied after an encrypted backup and a rehearsal
on a replica of production (both rollbacks verified). Black-box deployment checks 148/148. Live AI generation was not exercised in
production (no paid calls); the AI persistence was verified locally against a fake model.

## Verification
Unit tests, the SQL harness (incl. `89_fp01_column_roles`, `90_final_polish_user_state`), Playwright in demo mode (`dashboard.spec.ts`,
`header-nav.spec.ts`, FP-02 in `a11y.spec.ts`) and on the local stack with fake Gemini (`ai-persistence.spec.ts`). Results of this run:
see the private report; `/portfolio` states verification levels.

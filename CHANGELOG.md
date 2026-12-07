# ClearSpace V1 – changelog

Release history before this file: `docs/ROADMAP.md` (per RUN, with deployment ids and tags).

## V1.3 — Login & Assistant Unification (released 2026-12-07)
RUN 02 + RUN 03. Details: `docs/run02-unification/README.md`, release record `docs/run03-release/README.md`.

### Changed in RUN 03 (verification)
- Demo date shift only for explicitly designated demo projects, anchored on the seed day; meeting end moves with its start.
- Assistant: questions about all projects are never follow-ups; Czech vocative and number agreement; recipient change for drafts;
  "last meeting" decisions; English "to" is not a Czech pronoun; no model call for an empty search; no gender guess, no invented approver.
- Soniox EU verified with the real provider and switched on for production; privacy text states the configured region.

### Added
- Assistant: 26 intents understood in Czech and English (answers in Czech): daily priorities, my overdue tasks, upcoming meetings,
  commitments and decisions from meetings, risks / blockers, owners / team / waiting for completion, changes since the last meeting,
  search over task titles, descriptions, comments, meeting findings and document names, linked documents (metadata only), meeting briefing,
  message and follow-up drafts (never sent) with "shorter / more formal" revisions, help.
- Multi-turn follow-ups through a re-verified conversation focus ("A co termíny?", "Kdo to má na starosti?", "Zkrať tu zprávu.").
- Response blocks: cited findings, recommended steps, draft with copy, suggested actions (prefilled existing task dialog; never for viewers),
  "what the data does not contain", verbatim evidence quotes in the collapsed sources.
- AI layer: cited JSON contract validated line by line; bounded LLM router for questions no rule matches (pilot accounts only, ledgered).
- Panel: expanded (wide) mode, minimize with Alt+J, busy status, retry.
- Public demo assistant: deterministic answers + labelled prepared showcases; no AI call, nothing stored, no write action.
- Public demo welcome dialog (once per visitor session, never for normal users): what the demo shows, synthetic read-only data, no live AI.
- Migration 2500 `refresh_demo_dates`: keeps the demo dataset's dates current (viewer projects of the demo visitor only).
- Soniox regional configuration for every endpoint (`SONIOX_REGION=eu` ready; production unchanged until RUN 03).

### Security
- Public demo account is read-only in the database (migration 2600: registry, statement guard on every table, storage policies, frozen
  credentials) and on the server (invitation / integration / AI / transcription routes refuse it). Fixes a pre-existing weakness that also
  affects production (the shared account could create projects, edit its profile and send invitations).

### Changed
- Login page rebuilt on tokens (no inline styles): fixed public palette Flow on public pages and for the demo, numbered strip 02–05 of the
  app's own work areas, Light / Dark / System switch, About and Privacy in the footer. Signed-in users keep their own palette.
- Privacy §3e describes the extended (bounded) assistant context sent to Gemini and the demo behaviour.
- Status answers name the next deadline in the future (an overdue task is no longer called "the next deadline").
- Native selects truncate long labels before the chevron.

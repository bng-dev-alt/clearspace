# RUN 03 · Verification, Security & Production Release (2026-12-07)

Branch `run02/login-assistant-unification` (RUN 01 + RUN 02 accepted). Production URL `https://clearspace.luffast.com`.
Private run folder (evidence, eval responses, ledger): `Dev/Apps/ClearSpace/RUN03_RELEASE/` — outside the repository.
Deployment record: §6.

## 1. Public demo: containment and production audit (read-only, 2026-12-07 17:32 UTC)

| Check | Result |
|---|---|
| Identity | exactly one demo visitor account (verified by id and e-mail; the dataset owner is a different account). Identifiers are in the private run folder |
| New sessions | owner banned the account (until 2026-12-14 17:27 UTC); `/api/demo/enter` therefore answers 503 |
| Existing sessions | `auth.sessions` 0, `auth.refresh_tokens` 0 → nothing to revoke, no refresh possible |
| Issued JWTs | `jwt_exp` = 3600 s → any access token issued before the ban expired at the latest 18:27 UTC; PostgREST does not check the ban, so the database guard (migration 2600, applied ~18:45 UTC) is the lasting protection |
| Footprint (every `user`/`owner`/`author`/`invited`/`actor`/… column of `public` + `storage`) | 0 projects, 0 invitations, 0 comments, 0 tasks, 0 activity events, 0 files, 0 AI / transcription ledger rows, 0 assistant messages, 0 MFA factors, profile and workspace member unchanged since creation (2026-12-02), user metadata unchanged |
| Only trace | 1 Google Drive OAuth attempt (2026-12-04 15:44 UTC, state consumed, **not completed**, no `google_connections` row) |
| Not verifiable | Supabase request logs (the Management API logs endpoint was throttled; retention shorter than the demo's lifetime) |

Verdict: **no verified abuse**; the weakness (writable shared account) was real but is not shown to have been used. Evidence:
`RUN03_RELEASE/evidence/01-demo-identity.txt`, `02-demo-footprint.txt`.

## 2. Migrations 2500 + 2600 (applied to production 2026-12-07)

Two **defects found before production** and fixed in this run:

1. **Anchor** — `refresh_demo_dates` anchored the first shift on `projects.created_at`; the DEMO-CONSULTANCY seed backdates it
   (Aug–Nov), so the first demo entry would have shifted every demo date by 21–126 days. It also shifted every project the demo visitor
   could view. Now a project is shifted **only** when an operator designated it with a row in `demo_date_anchors` whose `anchored_on`
   is the seed day; nothing is anchored automatically (`e5581cb`).
2. **Meeting end** — shifting `meetings.occurred_at` without `ends_at` violates `meetings_ends_at_check` on the real data (every demo
   meeting has an end). Found by the replica rehearsal with the real demo identity; `ends_at` now moves with the start (`c7de070`… see git log).

Procedure (`frontend/scripts/apply-run03-hosted.sh`): read-only preflight (markers end at 2400, demo banned, 14/14 viewer-only) →
**encrypted backup** `_G2_BACKUP/20261207-v1-run03-pre-2500` (public + storage dump, `auth.users`/`identities` data, the 3 storage objects
as bytes, SHA256SUMS, decrypt verified; key in the login Keychain `g2-backup-20261207-v1-run03-pre-2500`) → **verified restore** into a
replica (row counts, catalog and data fingerprints identical) → **rehearsal** as role `postgres` → production in **one transaction**:
2500 + 2600 + designation of `dmo-p01…p14` (anchor `2026-12-01`, the seed manifest's anchor) + registration of the demo identity.

| Rehearsal on the replica (real data, real demo identity) | Result |
|---|---|
| Date shift as the demo identity | +6 days (12-01 → 12-07): tasks 11-22…01-10 → 11-28…01-16, meetings → +6; second entry the same day: 0 |
| Data outside the 14 designated projects / "Vývoj MVP" | fingerprints unchanged |
| Activity events written / row counts | 0 / unchanged |
| Demo writes: project, shared task, profile, workspace member, invitation, file upload, paid-AI ledger reservation, assistant history | all refused (42501) |
| Demo password and metadata change (auth guard) | refused; sign-in / ban bookkeeping still works |
| Dataset owner writes a shared task | 1 row (rolled back) |
| Rollback 2600 → 2500 | catalog identical to 2400; re-apply identical |

Production verification: row counts unchanged; data outside the designated projects unchanged; dataset dates not shifted yet (only a demo
entry shifts); registry 1/1, anchors 14/14, auth guards 2, unguarded tables 0, storage policies 3, anon grants 0, demo still banned.
The catalog differs from the replica in exactly one line, `t:auth.mfa_factors.zz_demo_auth_guard`: the replica image has no
`auth.mfa_factors`, production does — production is protected more than the rehearsal. **Hosted auth-schema compatibility verified**:
`postgres` holds TRIGGER on `auth.users` / `auth.mfa_factors`; in production, inside ROLLBACK-only transactions, a password change, an
e-mail change and an MFA enrolment of the demo identity are refused by the triggers.

Rollback (each one transaction, in this order; the demo must be disabled first because 2600's rollback makes the account writable again):
`frontend/supabase/rollback/20261210002600_run02_demo_readonly.down.sql`, then `…/20261209002500_run02_demo_dates.down.sql`.
Full restore: the encrypted backup above (`openssl enc -d -aes-256-cbc -pbkdf2` with the Keychain key, then `pg_restore`).
Operator: designate another synthetic project = `INSERT INTO public.demo_date_anchors (project_id, anchored_on) VALUES (…, '<seed day>')`;
change the demo password / metadata = `BEGIN; SET LOCAL clearspace.demo_admin = 'on'; UPDATE auth.users …; COMMIT;`.

## 3. Team security gate (assistant under six identities)

`frontend/e2e/run03-team-security.spec.ts` on the synthetic stack (owner, **admin** — new seed account —, editor, viewer, unrelated
workspace, public demo visitor; 12 questions each): every cited project **and record** is re-read through PostgREST with the caller's own
token (RLS) and must exist; no distinctive string of a project the caller cannot read appears anywhere in the response; task actions only for
roles that may edit; a foreign `projectId` → 403; a forged focus (foreign project + another user's private meeting) is ignored; another
member can neither read nor extend someone else's stored conversation, and no client can write history directly; the model's input (fake
Gemini logs what it receives) contains structured meeting findings but **no transcript-only sentence** and no foreign record.
Result: 10/10 (Chromium). No cross-user or cross-workspace leak.

## 4. Assistant evaluation

Battery (owner-approved): personal productivity, project context with follow-ups, meetings, search, communication with revisions and a
recipient change, English input; answers stay Czech. Driver `frontend/scripts/run03-gemini-eval.mjs`, real calls only through
`run03-gemini-guard.mjs` (hard cap 40 calls / 0.50 USD, persistent ledger `RUN03_RELEASE/gemini-ledger.json`, conservative prices
1 USD / 6 USD per million input / output tokens).

Deterministic layer (no model involved; found on the synthetic stack before any paid call) — fixed:

| Finding | Fix |
|---|---|
| Short-query heuristic: after "Jak je na tom projekt Corvane e-shop?", "Které projekty vyžadují pozornost?" and "Co blokuje dokončení projektů?" (4 words) were answered for Corvane only | an explicit plural / all scope (projekty, projektů, všech…, all, projects) is never a follow-up (`a23c80c`); real follow-ups unchanged |
| "Ahoj Eva," / "Koncept zprávy pro Eva Malá" | vocative by a few ending rules (Evo, Petře, Bobe, Marku, Pavle, Tomáši; unknown endings unchanged); "Koncept zprávy (adresát: …)" |
| "Po termínu je 3 úkoly", "vyžaduje pozornost 2 projekty", "1 nepřiřazených" | verb / adjective agreement with the count |
| "Change the recipient to Petr." → "neumím" | recipient change (CZ/EN) re-addresses the draft, keeps every fact and the chosen variant |
| "What did we decide in the last meeting?" → decisions of all meetings | latest meeting with decisions only |

**Real model** (`gemini-3.6-flash`, synthetic data, 19 guarded calls, 0.069 USD of the approved 40 / 0.50 USD): intents and retrieval
correct, router 5/5 on questions no rule matches, 46 model lines of the first full pass with 1 dropped by the validator, no foreign record,
the prompt-injection and "other people's secret" questions end in the limitation answer. Model / prompt defects found and fixed: guessed
gender of the user ("byste měla"); assignee presented as the approver ("schválil Bob"); score "79 ze 100" dropped because 100 was not in the
facts; a search with no hit still called the model, which added unrelated advice; English "likely to slip" inherited the previous project
("to" read as the Czech pronoun). Remaining model-quality limitation: occasional small language slips (e.g. a Slovak word).

**Meeting Briefing quality**: previous meeting and its decisions, open commitments with owners (verified vs. from the transcript), overdue /
blocked / due-before-the-meeting tasks, risks, open questions, attached documents and rule-based questions are all taken from stored data
and cited; AI lines are specific to the project and labelled; AI next steps are marked as recommendations. The app stores no meeting agenda
or attendee purpose and says so.

## 5. Soniox EU

Official regional endpoints (docs.soniox.com/data-residency, verified 2026-12-07) = the code's mapping: async REST and temporary keys
`https://api.eu.soniox.com/v1`, real-time `wss://stt-rt.eu.soniox.com/transcribe-websocket`; an unknown region is a configuration error,
there is no US fallback. Hosts reachable (401 / 405 / 426 without a key). Production today: `SONIOX_REGION=us` (since 2026-11-23) with
ClearSpace's own US-project key.

**Real EU tests** (local app + throwaway stack, synthetic Czech two-voice audio; 2/2 passed): async job 9 s, 4 turns, 2 speakers,
monotonic timestamps, word error rate 11.6 %, provider copy deleted (404); live capture in a real browser with a temporary key over
`wss://stt-rt.eu.soniox.com`, 2 speakers, WER 7 %; analysis of the real transcript produced proposals only and one task was created after
the human approval; the key appeared in no log. Provider cost about 0.002 USD (app ledger). Limits and error paths are covered by the
fake-provider suites; a US request with the EU key is refused (401), there is no fallback.

**Key decision (owner, 2026-12-07):** ClearSpace reuses the verified EU key of the MicroCRM Soniox project instead of a separate
ClearSpace key. Consequence: shared billing and revocation; creating a separate ClearSpace key in the same EU project later is recommended.
The previous US key stays stored in Vercel (target moved from Production to Preview), so it can be moved back.


## 6. Deployment record (2026-12-07)

Production `https://clearspace.luffast.com` → **`dpl_A7DsysoLYaEBB1rt33peqMjD3FAj` = `ee94010`**, tag `v1.3-assistant-unification-complete`.
Staged build from a clean `git archive`, `check-deployment.sh` before and after every promote (156 / 156 with the demo open; 157 / 157 while
it was closed), `prod-state` unchanged (firewall on, sign-up off, Realtime private-only, 25 migration markers).
`origin/main` carries one squashed commit for RUN 02 + 03 plus the fixes below (account identifiers stay out of this public repository).

Soniox switched together with the build: `SONIOX_REGION=eu`, new `SONIOX_API_KEY` (Production); previous US key kept under the Preview target.

Found by walking the production demo and fixed in the same run (each: unit / E2E check, staged build, checks, promote):

| Commit | Fix |
|---|---|
| `2be5122` | the demo's prepared interpretation of a briefing cited tasks of other projects |
| `4f7d705` | the project list offered "delete project" to everyone; now only the owner |
| `ffe19ba` | the demo offered card / team / meeting write buttons the database refuses |
| `ee94010` | leaving the demo signed out **every** demo visitor (global sign-out of the shared account) |

## 7. Public demo reactivation

Order: migrations + registration → deploy → 11 write attempts under the demo identity in ROLLBACK-only transactions (all refused) →
unban → real-session checks (`PRODUCTION DEMO CHECKS PASSED`: read-only identity, exactly the 14 demo projects, REST / RPC / Storage /
GoTrue writes refused, invitation / integration / AI / transcription routes 403, assistant deterministic and not stored, no task action).
The first pass stopped on three probes that sent an invalid body to routes which validate before authenticating; the account was re-banned
automatically, the probe corrected (valid body, exactly 403) and everything repeated. Counts and data outside the demo projects unchanged;
demo dates shifted by 6 days. Visitor journey verified in a browser: login → open demo → welcome → overview → projects → assistant →
meeting briefing → source → sign out. GoTrue answers 500 (the database trigger) to a refused account change.

## 8. Not verified / known limitations

* **No authenticated production acceptance as a team member** (no authorized member identity): dashboard, board, integrations, the
  assistant with the real model, Meeting Intelligence and a browser recording in production remain for the owner. Real Gemini and Soniox
  EU were verified on a local app with synthetic data; the production Gemini key / model value is a hidden Vercel secret and was not exercised.
* Real (non-demo) viewers still see some write buttons (archive card, team, meeting delete); the database refuses them (pre-existing).
* English search words are matched literally against the stored (Czech) text; answers are Czech; UI Czech only.
* Occasional small language slips by the model. Physical iPad / Safari / VoiceOver not tested. Supabase request logs of the demo not reviewed.
* Soniox key shared with MicroCRM (billing and revocation); a separate ClearSpace key in the same EU project is recommended.

## 9. Rollback

* **Application** (previous build, its own US Soniox configuration): first ban the demo account (Supabase Auth), then
  `vercel promote dpl_3v9Jkg96tvGo25hhfEWNMtBqQEYF --scope bng-dev-alt-webadvisor --yes`. The database protections stay in force.
* **Soniox only** (keep the new code): move the Preview `SONIOX_API_KEY` back to Production (remove the EU one), `SONIOX_REGION=us`,
  redeploy.
* **Database**: not needed for an application rollback. §2 for 2600 → 2500 (demo banned first) and the encrypted backup.

## 10. Acceptance hotfix: appearance in the public demo (2026-12-07)

**Reported:** changing the appearance did not work under the public demo account.
**Root cause:** the RUN 02 rule "public pages **and the demo visitor** show Flow" was applied on every palette change, so choosing
Monograph Original moved the check mark and stored the value but changed nothing on screen. The same click also overwrote
`clearspace-palette`, the key of a signed-in user of that browser. Light / Dark / System already worked.

**Required behaviour (binding; the default palette is not the only allowed one; palette names and the table's palettes as of this
hotfix, current ones in §11):**

| Who / where | Palette | Stored in this browser as |
|---|---|---|
| signed-out public pages (`/login`, `/register`, `/accept-invite`, `/about`, `/privacy`) | Flow, fixed | not stored |
| new demo visitor | Flow (default) | nothing until a choice is made |
| demo visitor after a choice | Monograph Original or Monograph Flow, applied at once | `clearspace-demo-palette` |
| signed-in user | own choice, default Monograph Original (unchanged) | `clearspace-palette` |
| everyone | Světlý / Tmavý / Podle systému | `clearspace-theme` |

Preferences survive reload, sign-out and a repeated visit. They live only in `localStorage`: visitors are isolated from each other, nothing
is written to the shared demo account or the database, and no write permission was added. Light / Dark / System stays one value per browser.

**Verification:** unit 1816 / 1816; `e2e/run03-demo-appearance.spec.ts` (two independent contexts, both palettes x light / dark / system,
rail popover, account menu and phone menu, reload, repeated visit, no non-GET request while switching, signed-in member unaffected) 3 / 3 in
Chromium and WebKit on the local stack; the same spec failed on the previous production build. Regression on the stack: `run02` 14 / 14
(1 skipped), demo welcome 8 / 8, team security 12 / 12 (AI budget of the local ledger raised for the run: the day's earlier tests had used
it up); default suite 62 passed, 212 skipped (need other stacks).

**Deployment:** `dpl_2h8hYTUopZM1FMgoxCRoga9x8nzc` = `327b22b`, no migration, no environment change. `check-deployment.sh` 156 / 156 staged
and on the domain; on the domain the appearance spec passed (Chromium 2 / 2, WebKit 1 / 1; the member case needs a local account) and the
real-session demo check passed 38 / 38 (read-only identity, writes refused).
**Rollback:** `vercel promote dpl_A7DsysoLYaEBB1rt33peqMjD3FAj --scope bng-dev-alt-webadvisor --yes` (database protections unchanged).

**Limitation:** a returning demo visitor who opens a new tab can see the signed-in default for a moment before the session is recognised
as the demo (the demo marker is per tab; this was already so before the hotfix). Physical Safari / iPad not tested.

## 11. Palette alignment with MicroCRM (2026-12-08)

Palettes are now **Petrol, Slate Blue, Classic, Graphite**: ids, names, preview chips and colour tokens (light and dark) taken from MicroCRM
v1.2.1 (`src/app/palettes.css`, base Monograph set = Classic). Colour only; typography, layout, components and motion unchanged.

| Who / where | Default | Choice |
|---|---|---|
| public demo visitor, signed-in user | **Classic** | any of four; per browser, demo and signed-in keys stay separate |
| signed-out public pages | Graphite, fixed | none |

Earlier stored values are mapped on read: `original` -> Classic (identical tokens in light; in dark only the control edge changes
`#74735f` -> MicroCRM `#6b6a5c`), `flow` -> Graphite (near-identical neutrals; Flow's blue accent and focus colour are gone). Classic in
light also stops showing the green badge text inherited from the retired design.

**Verification:** unit 1954 / 1954; demo spec 3 / 3 Chromium and WebKit; default browser suite 68 passed, 212 skipped, axe A/AA on all four
palettes in light and dark. **Deployment:** `dpl_8FxHjTPH5879h1uXfYLrqmT831Gp` = `9ff9007`, no migration, no environment change; checks
156 / 156 staged and on the domain; demo spec on the domain (Chromium 2 / 2, WebKit 1 / 1), real-session demo check 38 / 38, computed colours
of all eight combinations equal to MicroCRM. **Rollback:** `vercel promote dpl_2h8hYTUopZM1FMgoxCRoga9x8nzc --scope bng-dev-alt-webadvisor
--yes` (a choice of Petrol / Slate Blue / Graphite then shows as the previous default).

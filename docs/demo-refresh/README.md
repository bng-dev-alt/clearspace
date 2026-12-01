# Demo workspace refresh & presentation readiness (2026-12-01)

Feature freeze unchanged: no new product functionality. Operational evidence (backups, manifests, isolation probes, seed scripts) is in the
private run folder outside this repository.

## 1. Alignment fix (code, production `2843e55`)
On wide screens five pages did not use the centred column of Projekty / Přehled / Board / Kalendář (1600 px, centred next to the rail):

| Page | Before (1920 px) | Cause | Fix |
|---|---|---|---|
| Porady (list + detail) | content pinned to the rail, 456 px empty on the right | Monograph rule `.mi-page { max-width: 1400px; margin: 0 }` | `max-width: 1600px; margin: 0 auto` (`monograph.css`) |
| Propojené účty (`/settings`) | pinned to the rail, 560 px empty on the right | `.settings-page--center` only set a width; the base `.settings-page { margin: 0 }` won | centred 1600 px column (`globals.css`) |
| Tým | centred but 1200 px: content 200 px inside the heading edge | `.team-main { max-width: 1200px }` | 1600 px |
| AI Studio | centred but 1200 px | inline `maxWidth: '1200px'` | 1600 px, padding `var(--page-pad)` |
| Historie AI | centred but 1000 px | inline `maxWidth: '1000px'` | 1600 px |

Unchanged (already correct): Projekty, Přehled, Board, project calendar, global calendar, Informace (FP-17 reading column).
E2E `header-nav.spec.ts` "demo refresh": every page above is centred with the standard width and no horizontal scroll at
2560 / 1920 / 1366 / 820 / 390 px (Chromium, WebKit desktop / iPad / iPhone); the test fails on the previous CSS.

## 2. Accounts and project access (data, no code)
* Project access = owner (`projects.user_id`) OR a `project_members` row whose workspace member is linked to the user
  (`is_project_member`). There is **no** inherited workspace-admin access to projects. Every read of the demo account goes through
  these RLS rules (pages, Board, calendars, search, dashboard, AI assistant, Project Intelligence, meetings, activity, API routes).
* The presentation account (ADR RUN 09-01) owned the 14 old CSD-CORVANE presentation projects. They were **moved, not deleted**, to the
  owner's private account (ownership + owner membership; every task, comment, link and activity row kept; reversible SQL rehearsed on a
  restored replica, exact rollback verified). The presentation account was never a member of the owner's private projects.
* The presentation account now owns the new fictional dataset only (plus the app's auto-created starter project, see §5).

## 3. Demonstration dataset `DEMO-CONSULTANCY` 1.0.0
An unnamed fictional digital consultancy with 14 fictional clients (CZ, SK, SE, DE, AT, GB, FR, US, international): e-commerce and order
automation, WMS/ERP integration, websites, n8n/Make automation, booking + reminders, custom CRM and lead scoring, GA4/GTM/Consent Mode,
internal order-management app, multilingual web, inquiry automation, AI-assisted support, PM digitalisation, BI/reporting, internal
service development. 190 tasks (6 semantic columns, priorities, tags, assignees from the existing team, deadlines incl. overdue and
blocked work, 103 checklist items), 159 comments (shown as *imported*), 539 activity events (drive Velocity / Burndown — no metric is
stored separately), 35 meetings (20 past with transcripts, 15 upcoming/without transcript), 63 meeting items.

**Simulated artefacts, clearly marked:** the 20 transcripts are written scripts, not recordings; the meeting analyses were NOT produced by
AI — their run shows the model "ukázková data (simulace, bez volání AI)"; the human review states (approved / turned into a task) are
fixtures. Raw transcript, proposal, approved decision and accepted action item stay separate exactly as in the product.

## 4. Live AI acceptance (production, presentation account)
Within the owner-approved budget (max 5 paid calls; 3 used): deterministic answer (0 tokens), single-project AI summary with
server-verified references (all figures match the database), AI description cleanup on an unsaved draft (meaning, dates and numbers kept;
nothing saved), conversation persistence after reload, ledger rows without text. Found: the cleanup's number guard rejects a correct
result when the model reformats a date (`12.12.2026` → `12. 12. 2026`) — safe failure, see TECH_DEBT.

## 5. Limitations / open owner decisions
* App starter project "Vývoj MVP" was auto-created in the presentation account (the app creates one when an account has no project) in
  the minutes between the access change and the seed; its 6 overdue July tasks appear in demo answers. Deletion awaits the owner.
* Google (Gmail / Drive / Calendar) population needs a new consent of the demo Google account for the existing seeder; fixtures are
  prepared (57 threads, 45 documents, 48 events, reserved domains only, no Meet links). Old RUN 06 Google content of the demo account and
  any mail forwarded by its aliases remain reachable through ClearSpace's Google dialogs for that account.
* Slack / Telegram: no record was sent; 105 demonstration records prepared as fixtures (no dedicated demo channels exist).
* The assistant sees names, deadlines, counts and assignees, not task descriptions: it can name blocked tasks but not explain why.
  "Jaké máme porady tento týden?" is answered as "last meeting" (intent rule).
* A direct URL to another account's project meetings page shows an empty "Porady" page instead of a no-access notice (no data is shown).
* Release gates unchanged: Google OAuth Testing, TD-4, Soniox limits, physical iPad. Public registration stays off.

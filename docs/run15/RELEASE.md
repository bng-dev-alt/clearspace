# RUN 15 + 15.1 release (DEPLOYED 2026-12-04)

**Status:** in production since 2026-12-04 ~18:27 CET after the owner's approval: `https://clearspace.luffast.com` → `dpl_3v9Jkg96tvGo25hhfEWNMtBqQEYF`
= `7906e12` (tag `run15-1-complete`, pushed). Preflight 27× ok; staged build `check-deployment.sh` **152/152**; after promote **152/152** on the
domain; production protections unchanged (firewall on, sign-up off, Realtime private-only, 23 migration markers, hub cron and webhooks in place).
Rollback: `vercel promote dpl_4vAjQkd4bwk6YQZkh19cVJecpcsg --scope bng-dev-alt-webadvisor --yes` (`7b60055`); no DB rollback needed.
Not done: `hosted-verify.sh` (writes accounts into production) and a signed-in check of Přehled in production (owner's manual acceptance).

## What ships
* 01 Přehled at `/` (RUN 15), project list at `/projects`, rail 01–05, project tabs 03.x.
* RUN 15.1: independent overview columns, motion system v2 (`docs/MOTION.md`), instant first open of code-split surfaces, scroll restore on
  back. CSS, client components and tests only.
* **No migration, no new API route, no environment variable, no permission or policy change, no change to AI quotas, registration, the
  demo kill switch or the firewall.**

## Gates (local, 2026-12-04)
| Gate | Result |
|---|---|
| Typecheck | clean |
| Lint (`src`) | unchanged baseline: 1 pre-existing error (`login/page.tsx:34`), 1 pre-existing warning |
| Unit (Vitest) | 1749 / 1749 |
| E2E demo mode (Chromium) | 62 passed, 3 skipped by design |
| E2E local stack: overview, V1.2, assistant, demo UX, AI persistence, R6, runtime, resources, collaboration, Project Intelligence | 59 + 5 passed (one race in `supabase-runtime` fixed in the test) |
| E2E local stack + mocks: Google Drive, Gmail, Calendar, meetings, meeting-flow, meeting-audio | 38 passed, 1 skipped by design |
| E2E Hub (Slack / Telegram mocks) | 1 passed (full hub flow) |
| WebKit engine (desktop, iPad landscape / portrait, iPhone; light / dark; reduced motion) | 9 / 9 |
| axe WCAG 2.1 AA (overview, 8 combinations), keyboard order | 0 violations, order = visual order |
| Runtime audit, 19 interactions, CPU 1× and 4× | 0 frames > 34 ms, 0 long tasks, CLS 0 |
| Production build + `check-production-bundle.sh` | ok |
| Hosted Supabase verification (`hosted-verify.sh`) | **not run**: it writes disposable accounts into the hosted production project with the service-role key; run it as part of the approved deploy if wanted |

## Deploy steps (after approval) — same procedure as V1.2
1. `git push origin main --follow-tags` (from the `V1` checkout).
2. Staged build from a clean `git archive` of `main` (procedure in `docs/RELEASE_PLAN.md`), not promoted.
3. `MODE=vercel DEPLOYMENT=<staged-url> frontend/scripts/check-deployment.sh <staged-url>` → all ok.
4. Manual look at the staged URL: Přehled (light / dark), a project board, the assistant; physical iPad / Safari if available.
5. Promote; `frontend/scripts/check-deployment.sh https://clearspace.luffast.com` → all ok.
6. Rollback = promote the deployment that was production before step 5 (note its `dpl_…` id before promoting). No DB rollback is needed.

## After the deploy
Product Knowledge Pack: incremental update of the affected sections (delta prepared in the private run folder). PortfolioHub and Product
Training Hub: their own runs from the updated handoff package.

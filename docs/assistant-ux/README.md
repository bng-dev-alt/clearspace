# AI Assistant UX/UI polish (owner-approved exception to the V1 feature freeze)

Scope: presentation of the existing read-only assistant (FP-11) as classic conversation **plus** a structured working output. No new AI
provider, no write tool, no permission change; `/api/ai` stays denied by the firewall; quotas, allowlist, RLS and server-side link
validation are untouched. No DB migration, no deployment (local preview only until the owner approves).

## What changed
| Area | Change |
|---|---|
| Panel position | Left / Centred floating window / Right — the same three positions as the task-detail drawer. Switch sits in the assistant top bar next to "Nová konverzace" and "Zavřít". Remembered in `localStorage` (`assistant_panel_mode`; until chosen, the task-detail position `task_detail_mode` is used). |
| Width | Side panel resizable (drag handle or keyboard on the `role="separator"`: ←/→ 32 px, Shift 96 px, Home/End, double-click = default). Stored in `assistant_panel_width`; CSS clamps it to the viewport (`min(var(--as-w), 100vw − 240px)`), so a stored width can never push the panel off a small screen. ≤ 767 px: full screen, switch and handle hidden (same rule as the task drawer). Left position starts after the Monograph rail (≥ 901 px). |
| Look | Airier desktop layout (32–40 px padding, 36 px between sections, 14 px row padding, 0.9375 rem body, secondary text `--text-secondary`), flat answers instead of boxed bubbles, colour only for real signals (overdue, Blokováno, health). Tokens only → light and dark. |
| Answer structure | (1) question, (2) short natural answer, (3) **Přehled** (structured, only for status/summary/deadlines/week/attention/focus), (4) **Doporučený postup**, (5) collapsible **Zdroje a kontext**. Workload, last meeting, changes, clarify, limitation and free questions keep the plain text answer. |
| Sources | `[n]` markers are small superscript links straight to the cited item; the numbered list moved into the collapsed "Zdroje a kontext" (count of sources actually used, scope, analysis time in Europe/Prague, how each number is computed). Clarify answers keep the candidate list open. |

## Response contract (backward compatible)
`POST /api/intelligence/assistant` → `answer.structured?: StructuredAnswer` (v1, `lib/assistant/structured.ts`). Optional; absent for text-only
answers, older servers and historical rows. Built **only by code** (`lib/assistant/briefing.ts`) from the same RLS-authorised bundles as the
deterministic answer — never by the model, never from model text. Persisted as one trailing element `{ type: 'structured', v: 1, data }` of the
existing `assistant_messages.sources` jsonb array (no schema change); `splitSources` separates it again. The browser validates it strictly
(`parseStructured`: versions, enums, day keys, id shapes, lengths, ≤ 100 rows) and falls back to the text answer on anything unexpected.
`fitForStorage` keeps it under 28 000 UTF-8 bytes (the column CHECK is 64 KiB incl. the numbered sources); real totals are kept in `group.total`.

Facts vs. recommendations:
* Indicators / rows / flags are counted from task data: **Po termínu** (open, due before today), **Blíží se termín** (today … +7 d, or end of week; *not* a risk by itself), **Blokované** (only the existing `Blokováno` tag), **Projekty s upozorněním** (existing health score ≠ "v pořádku").
* "Doporučený postup" = rules over those facts (overdue first, then blocked, then upcoming, then unassigned), each with the verified fact it rests on; shown only when non-empty; labelled as recommendation, not fact. It never states a reason for a block (the app does not know it).
* The model layer (summary/focus/free questions only, validated as before) writes only the short prose; the system prompt now asks for ≤ 8 lines and not to repeat the list the app shows. If the model is skipped/rejected the existing notice is shown (`structured.aiNote`).
* Project-first vs task-first: attention/status/summary and "projekt*" in a deadline question → project rows (tasks nested, collapsible); otherwise task rows. Scope chip says "Všechny dostupné projekty (N)" or "Projekt X" — a cross-project answer is never labelled as the current project.
* Dates are Europe/Prague calendar days (UTC arithmetic on day keys, DST-safe); relative wording ("před 3 dny") is computed against *today* when viewed; an old answer says it is from an earlier day.

## Tests (all run locally against a throw-away stack + fake Gemini; no paid AI call was made)
* `src/__tests__/assistant/briefing.test.ts` (counts == rows, no archived/done/no-date tasks, blocked only with the tag, project-first rules, caps, parse/round-trip, DST, Prague "today") and `panel.test.tsx` (position, remembered position/width, keyboard resize, preserved controls, text/historical/structured/AI/empty rendering).
* `e2e/assistant-ux.spec.ts` (needs `E2E_SUPABASE_URL` + `E2E_FAKE_GEMINI_URL`, same as `v12-workspace.spec.ts`): API contract and isolation, read-only (cards byte-identical), persistence of the structure across reload, positions 1440 px / 390 px, drag + keyboard resize, working row link opens the task, expandable lists/sources, keyboard, AI-unavailable notice, dark theme.
* Screenshots BEFORE/AFTER: `ASSISTANT_UX/screenshots/{before,after}` next to the repo.

## Known limitations
* Intent matching is still keyword based (e.g. "porady tento týden" hits the meeting rule); unchanged by this work (see TECH_DEBT).
* Structured rows are capped (25 per group, 60 rows + 40 nested) — totals are always shown, lists beyond the cap are not reachable from the panel; narrow with the project picker.
* The "Blokováno" indicator counts open tasks only, while the existing health reason ("N blokátory") also counts a blocked card sitting in the Done column.
* Rolling back to a build older than this change would render the trailing `structured` element of stored `sources` as a broken source link (stored answers are otherwise unaffected). Forward-only; no migration involved.
* The AI text is still free prose (validated for numbers and references); its recommendations are not parsed into the structured "Doporučený postup".
* No functional task checkboxes or other write actions by design.

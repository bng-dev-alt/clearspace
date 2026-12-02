# UX polish: dropdowns, selects and filter toolbars (2026-12-02)

Scope: owner-approved UX-only exception to the feature freeze. No business logic, no integrations, no data, no deployment.
Branch `polish/dropdown-controls` (from `main` 12c2da8), not pushed, not deployed.

## What was inconsistent (before)
- Three different native-select looks: custom chevron (`.toolbar-select`), the browser's own chevron (`.cs-input`, `.form-input`, `.drawer-select`, `.mi-page`),
  and unstyled ones; heights 32 / 34 / 41 / 43 px side by side in one toolbar.
- Filter toggle (26 px), search (34 px), selects (32 px) and the project list controls (41 px) did not share a height.
- Menu panels: five looks (column menu and assignee picker with inline styles, radius 8 px, ad-hoc shadows; tag menu with blue hover; profile menu).
- Inline `fontSize` on selects (column menu, project team, generate-tasks) defeated the 16 px iOS rule.
- Tag filter trigger and column menu had no `aria-expanded` / Escape handling.

## What changed
All visual rules live in ONE block, **"CONTROLS 1.3"** at the end of `frontend/src/app/monograph.css` (scoped under `html[data-style="monograph"]`, so the
`monographScope` test still holds), using only existing tokens (`--surface`, `--mg-input`, `--text*`, `--accent`, `--border*`, `--mg-rule`, `--shadow-md`,
`--dur-fast`, `--ease-out/-enter`, `--font-*`). New tokens: `--ctl-h` (40 px; 44 px on phones / coarse pointers) and `--mg-chevron` (one chevron per theme).

| Control | Change |
|---|---|
| every native `<select>` (project list, calendar, board filters, task drawer, modals, Porady forms, team modal) | one look: `--ctl-h` height, ink border, 2 px corner, 14 px sans (16 px on phones), one chevron, hover/focus from the global Monograph rules; stays a NATIVE `<select>` |
| tag filter trigger (`button.toolbar-select`) | same box as a select; open state (`aria-expanded`) = ink border; now has `aria-haspopup`, `aria-expanded`, `aria-controls`, `aria-pressed` on options, Escape closes and returns focus |
| toolbar search, filter toggle, clear-filters, view switch, text fields next to selects | same `--ctl-h` |
| expanded board filters | equal-width grid (4 per row desktop, fewer on narrow, one column on phones) instead of ragged pills |
| menu panel (`.cs-menu`, tag menu, assignee picker, profile menu, notifications, appearance popover, mention list) | one panel: ink rule on top, square, `--shadow-md`, one open animation (`mg-menu-in`) |
| menu item (`.cs-menu__item`, tag items, profile items, appearance items) | one item: 36 px (44 px touch), hover = one surface step, selected = ink bar + weight, keyboard focus = global olive ring |
| column menu (`ColumnHeader.tsx`) | inline styles replaced by the shared `.cs-menu*` classes (new, in `design-system.css`, token-based so it also works without Monograph); `aria-haspopup`, `aria-expanded`, Escape |
| assignee picker (`MultiAssigneeSelect.tsx`) | panel look moved from inline style to `.multi-select-dropdown` (globals.css); trigger gets `aria-haspopup` / `aria-expanded` |
| inline select styles removed | `ProjectTeamModal`, `GenerateTasksModal`, `GenerateSprintModal`, project page "transfer column" select |

Files: `monograph.css`, `design-system.css`, `globals.css`, `TagDropdown.tsx`, `ColumnHeader.tsx`, `MultiAssigneeSelect.tsx`, `ProjectTeamModal.tsx`,
`GenerateTasksModal.tsx`, `GenerateSprintModal.tsx`, `projects/[projectId]/page.tsx`.

## Verification (real Chromium; local dev stack, DEV login `?login=auto`; nothing touched in production)
- Screenshots Original/Flow x Light/Dark x 1440 / 390 px, 17 scenes x 4 x 2 = 132 before/after pairs: `docs/ux-controls-polish/compare.html` (curated 40 pairs
  in this folder; the full set stayed in the session notes folder).
- Script check (all 4 variants, 1440 and 390 px; project list, calendar, board filters, task drawer, new meeting): every visible `<select>` is 40 px
  (desktop) / 44 px (phone), 14 px / 16 px font, `appearance: none`, chevron present. Found and fixed a miss in `.mi-page` (Porady forms) this way.
- Keyboard: tag menu and column menu: Enter opens (`aria-expanded` false -> true), Escape closes and focus returns to the trigger (all 4 variants).
- `tsc --noEmit` clean; `eslint src`: 0 errors (1 pre-existing warning in `ProjectIntelligenceDrawer.tsx`); vitest 120 files / 1693 tests pass.
- Playwright (own demo-mode server): Chromium `header-nav, kanban, dashboard, a11y (axe, Flow light + dark), ios-zoom, reflow, touch-tabs, r6-quality,
  monograph-style`: 53 passed, 17 skipped (need a live stack: calendar/meetings), 1 failed = the palette focus-outline assertion
  (`header-nav.spec.ts:181`, expects `rgb(42, 79, 196)`). WebKit desktop/iPad/iPhone for `ios-zoom, a11y, header-nav`: 61 passed, 1 failed = the same assertion.
  The same assertion fails identically on unmodified `main` 12c2da8 in this environment (checked in a second worktree, 2 runs), i.e. it is not caused by
  this change; it is the one documented as unresolved in `docs/TECH_DEBT.md`. Not edited, not skipped.
- Not verified: real iOS Safari / VoiceOver (emulation only); `meetings`/`calendar` specs (skipped without their stack); native OS picker rendering
  (the open list of a native `<select>` is drawn by the OS and was not restyled by design).

## Left as is, on purpose
- Native `<select>` option lists (OS-drawn). Chevron colour is a fixed per-theme ink, not a per-palette token.
- Assignee trigger "Přiřadit členy..." is a dashed inline-styled chip (not field-height); assignee member rows keep inline styles.
- Project/Calendar filter selects truncate long values on 390 px ("Všechny proj...") — as before; 1 column on phones would cost a lot of height.
- Text inputs outside toolbars/forms with inline sizes (e.g. read-only invite link, checklist inputs) were not touched.
- Tag list scrolls at 160 px (last row half visible by design of the scroll area).

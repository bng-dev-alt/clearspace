# Final Polish 1.1 — Monograph Flow palette and calmer motion (2026-11-30)

Two owner-approved refinements on top of Final Product Polish. No redesign: same components, fonts, typography, layout and icons.
Status: branch `polish/1.1-palette-motion`, **not merged, not deployed** (waiting for the owner's visual approval).

## 1. Palette "Monograph Flow"
* **Source:** Flowcraft (`Dev/Automatization Academy`), `src/styles/tokens.css` as of Experiment B `c90fbad` (unchanged on Flowcraft
  `main` since; read only, nothing in Flowcraft was changed).
* **Mechanism:** a token layer only. `<html data-palette="flow">` switches the colour tokens in `monograph.css`; no attribute =
  **Monograph Original** (the default, unchanged). No component CSS is duplicated. Classic stays hidden.
* **Choice:** account menu → *Barevná paleta* (Monograph Original / Monograph Flow, each with a four-colour swatch); phone menu → under
  *Vzhled*. Independent of Světlý / Tmavý / Podle systému.
* **Persistence:** `localStorage['clearspace-palette']` (`flow` or absent), the same mechanism as the theme: survives reload, sign-out
  and sign-in in the same browser. The head script applies it before `<body>` is parsed (no frame of the wrong palette). Anything else
  stored → Original. The internal rollback build (`NEXT_PUBLIC_ENABLE_MONOGRAPH=0`) ignores it.
* **Focus:** all Monograph focus rules use one token `--mg-focus` (= `--accent` in Original, so Original is unchanged; Flowcraft's
  information blue in Flow).

| Flowcraft token | light | dark | ClearSpace token(s) |
|---|---|---|---|
| `--bg` | `#f4f4f3` | `#080808` | `--bg-page`, `--hero-veil` |
| `--pane` | `#ffffff` | `#121212` | `--surface`, `--surface-1`, glass/card surfaces |
| `--inset` | `#efefee` | `#1c1c1c` | `--surface-2` |
| `--chrome` | `#ececeb` | `#0d0d0d` | `--mg-sunken` (rail, sunken bars) |
| `--line` | `#dedede` | `#2c2c2c` | `--border` |
| `--input` | `#858585` | `#6b6b6b` | `--border-strong`, `--mg-input` |
| `--ink` | `#111111` | `#f5f5f5` | `--text`, `--accent` (primary fill), `--mg-rule` |
| `--ink-2` | `#3a3a3a` | `#cfcfcf` | `--text-secondary`, `--accent-hover` |
| `--ink-3` | `#5c5c5c` | `#a3a3a3` | `--text-muted` |
| `--wire` | `#2a4fc4` | `#8eaaff` | `--mg-olive` (selection marks), `--accent-text` (links), `--mg-focus`, `--accent-ring` |
| `--wire-soft` | `#e9eefb` | `#151d36` | `--accent-soft` |
| `--pass` / `-soft` | `#1c6b37` / `#e7f2ea` | `#5cc480` / `#0f2417` | `--success(-text)` / `--success-soft` |
| `--warn` / `-soft` | `#8a5300` / `#f8eedc` | `#f2b44d` / `#2b1f0a` | `--warning(-text)`, `--accent-yellow` / `--warning-soft` |
| `--fail` / `-soft` | `#b3261e` / `#fbebe9` | `#ff8272` / `#2d1411` | `--danger` / `--danger-soft` |
| `--scrim` | `rgba(10,10,10,.42)` | `rgba(0,0,0,.66)` | `--overlay` |
| `--shadow-overlay` | `0 24px 48px -24px rgba(0,0,0,.32)` | `0 24px 48px -20px rgba(0,0,0,.8)` | `--shadow-lg` |
| *(derived)* | `#e6e6e5` | `#242424` | `--surface-3` (hover step; Flowcraft has no such token) |

Contrast: 46 foreground/background pairs of both Flow themes are checked against WCAG AA in `palette.test.tsx`, read straight from
`monograph.css`; axe (WCAG 2.1 A/AA) runs on Flow light and dark in four browsers.

## 2. Motion refinement (after Flowcraft Experiment B)
Inventory (Monograph): 46 rules used `--transition-base` / `--spring-transition` = `all 120ms` (every property, layout included, very
short); dialogs and the account menu had no entrance; the Integration Center panel, expandable sections and the dashboard catalog
popped in; several modals blurred the whole screen behind them; workload bars animated `width`; widget reordering jumped.

| Token / interaction | Before | After |
|---|---|---|
| `--transition-base`, `--spring-transition` | `all 120ms (0.2,0,0,1)` | colour, background, border, shadow, opacity, transform, outline, fill, stroke — `150ms`, standard curve |
| `--ease-enter` (new in ClearSpace, from Flowcraft) | – | `cubic-bezier(0.22, 1, 0.36, 1)` |
| `--dur-press` / `--dur-fast` / `--dur-base` / `--dur-enter` / `--dur-exit` | – / 120 / 200 / – / – | 90 / 150 / 200 / 220 / 140 ms |
| Account menu, notifications, multi-select dropdown | appeared instantly / 200 ms | open from the trigger, 160 ms, opacity + 6 px + scaleY .98 |
| Dialogs (`cs-modal`, the AI modals) | AI modals instant, full-screen blur | scrim fades 180 ms, panel rises 220 ms on the entrance curve; no backdrop blur |
| Task drawer | 280 ms in, 230 ms out (ease-in) | 260 ms in on the entrance curve, 180 ms out |
| Integration Center category, dashboard view, catalog, expandable sections, AI error | instant | content settles 6 px, transform only (full contrast from the first frame) |
| Dashboard edit mode | instant | edit strips arrive 160 ms; widgets that move on reorder glide 240 ms (FLIP, transform only); press 90 ms |
| Buttons | primary lifted on any hover (also touch) | lift 1 px only with a fine pointer; press sinks + scale .985 in 90 ms |
| Kanban card details on hover | three different timings | one curve, 200 ms, opacity delayed 40 ms |
| Hero collapse | 420 ms grid-rows + padding | 260 ms on the entrance curve |
| Workload bars | `width 0.3s` (layout) | `transform: scaleX` (composite) |
| Inline `transition: all …` in components | 13 | 0 (token or the single property) |

Reduced motion: unchanged rule — every animation and transition off (audited: 0 elements with a transition on board and dashboard).

## 3. Dashboard widget headings (owner's acceptance correction)
The widget headings were 11 px mono labels (the same style as the descriptions under them), while an empty-state title inside a widget
was 18 px display type, so the hierarchy read upside down. Now, in all 17 widgets and all four appearance combinations:

| Element | Before | After |
|---|---|---|
| Widget heading (desktop) | 11 px IBM Plex Mono 500, uppercase | **16 px Barlow Condensed 600**, uppercase, line-height 1.15 |
| Widget heading (≤ 700 px) | 11 px | **15 px** |
| Description under the heading | 11.2 px IBM Plex Mono | unchanged (11.2 px) |
| Empty-state title inside a widget | 18 px Barlow Condensed | 14 px IBM Plex Sans 600, secondary colour |
| Metric figures / labels | 36 px / 11 px | unchanged |
| Classic base (internal) | 13.6 px | 15.2 px |

Measured in a real browser at 1920, 1440, 1280, 1024, 820 and 390 px with all 17 widgets shown and one widget at minimum width: one
heading size per width, no clipping, no wrapped heading, no horizontal overflow.

## LATER (owner, recorded only)
Team page: more cohesive alignment and desktop composition; the member invitation form better integrated; more contact information per
member; a member detail inspired by MicroCRM. Not implemented in this RUN.

## Verification
Unit 1628/1628 · lint 0 errors · typecheck · build · bundle guard · `npm audit` 0 · demo E2E 153 + 57 (Chromium, WebKit desktop/iPad/
iPhone) incl. palette persistence (reload, sign-out/in), focus colour, motion tokens and axe on Flow · hub + notifications 2/2 ·
meetings/AI/Google subset 31 + live 3 · gitleaks on the branch 0. Screenshots of all four combinations and a motion video: private review
folder `ClearSpace/FINAL_POLISH_1.1/`.

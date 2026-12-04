# ClearSpace motion system (v2, RUN 15.1)

One set of motion rules for the whole app (Monograph, light and dark, Original and Flow palettes). The goal is a calm, precise desktop
feel: **the input answers at once, content arrives softly, and nothing makes you wait.** Motion is used where it tells you something
(where a thing came from, where it went, what changed). It is never decoration.

Source of truth: tokens in `frontend/src/app/globals.css` (`:root`, "Motion"); rules in `frontend/src/app/monograph.css` ("MOTION
SYSTEM v2"); keyframes `mg-*` in `globals.css`. Guard rails: `e2e/motion.spec.ts`, `e2e/header-nav.spec.ts` (motion test),
`src/__tests__/scrollRestore.test.tsx`, `src/__tests__/dragAndDrop.test.tsx`.

## Tokens

| Token | Value | Use |
|---|---|---|
| `--ease-out` | `cubic-bezier(0.2, 0, 0, 1)` | state changes: hover, colour, press release |
| `--ease-enter` | `cubic-bezier(0.22, 1, 0.36, 1)` | arrivals: menus, views, dialogs settle without overshoot |
| `--ease-exit` | `cubic-bezier(0.4, 0, 1, 1)` | departures accelerate away |
| `--ease-panel` | `cubic-bezier(0.32, 0.72, 0, 1)` | large surfaces (drawers, side panels): a longer, calmer glide |
| `--dur-press` | 90 ms | press feedback |
| `--dur-fast` | 150 ms | hover, colour, focus |
| `--dur-menu` | 160 ms | menus and popovers |
| `--dur-base` | 200 ms | small state changes, chevrons, expand |
| `--dur-enter` | 220 ms | dialogs, inline panels |
| `--dur-view` | 240 ms | page and view content settling in |
| `--dur-panel` | 300 ms | drawers and side panels |
| `--dur-exit` | 160 ms | anything leaving (faster than it came) |
| `--dur-hold` | 160 ms | loading indicators stay invisible this long |
| `--stagger` | 45 ms | sequenced entrances (first visit of Přehled only) |

Use a token, never a literal. A new value is a new token with a stated use.

## Rules

1. **Respond within one frame.** Press states (`:active`) answer within `--dur-press`. Nothing waits for an animation to finish:
   content is interactive from its first frame, and a new click interrupts whatever is running.
2. **Transform and opacity only** for movement. Text-bearing surfaces (pages, views, drawers, side panels) arrive by **transform
   only**, so they have full contrast from the first frame. Opacity is for scrims, menus and popovers. Layout properties are animated
   only in the two deliberate cases below.
3. **Arrive softly, leave quickly.** Entrances use `--ease-enter` or `--ease-panel`; exits use `--ease-exit` and `--dur-exit`.
4. **One motion per change.** A page change is one settle of its content, not a cascade. Nested surfaces do not animate twice.
5. **No motion in peripheral vision.** No infinite loops in view (status dots pulse twice, then rest), nothing tied to scroll, no
   animated numbers.
6. **Hover is for pointers.** Hover effects and hover reveals exist only with `(hover: hover) and (pointer: fine)`. On touch the first
   tap acts (iPadOS treats a hover transition as the first tap otherwise; RUN 13).
7. **Reduced motion turns everything off** (`prefers-reduced-motion: reduce`, rule near the top of `monograph.css`). Scroll jumps are
   instant there too.
8. **No flash of loading.** Page-level loading indicators (`.mg-loading`, overview skeletons, `.dash-loading`) are invisible for
   `--dur-hold`; on a fast load they never appear. Their space is kept, so nothing shifts.
9. **Code-split surfaces open at once.** A lazily loaded drawer, panel or view uses `preloadable()` (`src/lib/preloadable.tsx`), not
   `next/dynamic`: `React.lazy` suspends on first render and React reveals suspended content no sooner than about 300 ms later. The
   code is fetched when the browser is idle (`usePreloadOnIdle`); data still loads only when the surface opens.

## Catalogue (what moves, and how)

| Interaction | Motion |
|---|---|
| Page change (rail, links, back) | `main` settles 6 px up, `--dur-view`, `--ease-enter`, transform only |
| Project view switch (board, calendar, dashboard) and settings categories | the view settles the same way |
| First visit of Přehled in a tab | sections rise in reading order, `--stagger` apart (once per tab session) |
| Menus, popovers, mention list, dashboard edit strip | `mg-menu-in` (fade + 6 px), `--dur-menu`, from the trigger |
| Dialogs | scrim fades (`--dur-enter`), panel rises 8 px with a 1% scale |
| Task drawer, AI assistant panel | slides in from its edge, `--dur-panel`, `--ease-panel`, solid; drawer closes in `--dur-exit` |
| Drawer mode switch (right / left / focused) | morphs on `--dur-panel` / `--ease-panel` (deliberate layout animation 1) |
| Buttons | 1 px lift on hover (fine pointer only), sink on press |
| Rail tabs, utilities, view tabs, KPI tiles, list rows | colour on hover; one surface step on press |
| Disclosure chevrons | rotate `--dur-base` |
| Board: drop target | column tints and outlines in `--dur-fast` |
| Board: dragged card | fades to 35% in place |
| Board: card dropped in another column | settles 4 px and its ink bar glows once (1.1 s), so the eye finds where it went |
| Board: card details | open on a resting pointer only (200 ms hover intent); sweeping across the board no longer pushes cards around |
| Hero collapse | height on `--dur-panel` / `--ease-panel` (deliberate layout animation 2, on toggle only) |
| Theme and palette switch | instant, every transition suppressed for that frame (deliberate, Final Polish) |
| Back / forward | the list returns to the scroll position you left (`useScrollRestore`), once its rows are there |
| Spinners | one speed, 900 ms |

## Measured (RUN 15.1, production build, local stack, Chromium)

| | Before | After |
|---|---|---|
| First open of the AI assistant (click to panel in DOM) | 305 ms | 9-14 ms |
| First switch to a project's dashboard view | 308 ms | 9 ms |
| First open of Project Intelligence | 315 ms | 13 ms |
| Scroll position after back to the project list (scrolled to 512 px) | 0 px | 512 px |
| Frames over 34 ms, long tasks, layout shift (19 interactions, CPU 1x and 4x) | 0 / 0 / 0 | 0 / 0 / 0 |

Scripts: `RUN15_OVERVIEW/r151/audit.mjs` (frames, long tasks, CLS, React commits, every running animation per interaction),
`probe-lazy.mjs`, `probe-scroll.mjs`, `webkit-motion.mjs` (private run folder, not in the repository).

## Not done on purpose

- No animation library: CSS and the Web Animations API cover every case.
- No page cross-fade (View Transitions): a 6 px settle reads as precise; a cross-fade blurs two pages into one for a moment.
- No exit animation for the assistant panel: it is a non-modal side panel and closing it gives the page back immediately.
- No list re-order animation for filtering and sorting: rows update in place (large lists stay cheap).

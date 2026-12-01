# Demo UX polish (2026-12-02): Porady timeline, task-detail order, collapsible connected resources

Approved, narrowly scoped changes after the manual acceptance of the refreshed demo workspace. No new product functionality, no data-model change,
no migration. The Czech clean-up of the demonstration data is a data operation and is documented in the private run report.

## 1. Porady — chronological timeline (Variant B)
`components/meetings/MeetingList.tsx`, `lib/meetings/groups.ts` (`splitTimeline`, `meetingState`), `meetings.css` (`.mi-tl*`).
* Two sections under the existing breadcrumb / heading / **Nová porada**: **01 Nadcházející porady** (planned today / this week / later and a
  live transcript running or paused now; nearest first) and **02 Historie porad** (meetings with a transcript, also a stopped unfinished
  capture, and meetings whose planned time is over without one; newest first).
* Row = date column (two-digit day in the condensed display face, Czech month name in capitals, year only when it is not the current year)
  + one card that is the link to the meeting: title, `14:00–14:30 · 30 min · Přepis k dispozici (vložený text) · Google Meet`, one status chip,
  and "N položky čekají na schválení". A continuous rule joins the date column; phones use a narrower date column and no arrow.
* Status wording comes only from stored state: **Plánováno** (no transcript, planned time not over), **Bez přepisu** (no transcript, time over),
  *Přepis k dispozici* (a transcript revision exists; shown as metadata, not as a chip), **Ke schválení** (analysis ready, items waiting),
  **Schváleno** (analysis ready, nothing waiting, at least one item accepted or applied), plus the existing live / processing / error states.
  A planned meeting never claims a transcript.
* `meetingService.itemCounts()` (one query) replaces the pending-only count: pending, approved (accepted + applied) and total valid items.
* Unchanged: the 1600 px centred page, meeting detail, permissions, approval workflow, `data-testid`s of the list and links.

## 2. Task detail — order and "Připojené zdroje"
`components/board/TaskDetailDrawer.tsx`, `ConnectedResources.tsx`; the four panels got two optional props (`embedded`, `onCount`).
* Order: properties → Popis → Checklist → Komentáře → **Připojené zdroje** → Historie aktivit. Comments no longer sit behind four empty sections.
* **PŘIPOJENÉ ZDROJE** groups **Přílohy**, **Google Disk**, **E-maily**, **Události** (the last three only with a backend project, as before). Each is an
  independent disclosure (`button[aria-expanded]` + labelled region, Enter / Space) showing its icon, name, real count and a chevron.
* Empty sections start collapsed, sections with resources start expanded; the user's choice wins; a section that had resources stays open when its
  last one is removed. State lives in the component keyed by task id (no leakage between tasks, none persisted).
* The panels stay mounted (hidden) so every section reports its count from the one request it already made when the task opened — expanding or
  collapsing starts no request, no Google call, no AI call. Upload, drag and drop, limits, Drive Picker, Gmail and Calendar linking, removal,
  permission checks and the privacy notes are unchanged and live inside the expanded section.

## Tests
Unit: `__tests__/intelligence/meetingGroups.test.ts` (timeline split, ordering, statuses), `__tests__/board/connectedResources.test.tsx`.
Stack E2E (`e2e/demo-ux.spec.ts`, real GoTrue / PostgREST / RLS + fake Gemini): sections and ordering, Czech date column, honest statuses
from stored state, Ke schválení → Schváleno from real analysis items, centred column at 2560 … 390 px, section order in all three modes,
collapsed/expanded defaults and counts, independence, keyboard, no request on toggle, upload inside the section, tablet and phone.
Existing specs that open the drawer (`task-resources`, `google-drive`, `gmail`, `calendar`, `feature-updates`) expand their section with
`e2e/support/resources.ts#openResource` (waits for the count first: a section with resources expands itself).

import { describe, expect, it } from 'vitest';
import {
  filterEvents, linkedEvents, meetingEvents, personalEvents, projectTag, shiftAnchor, taskEvents, visibleRange, localKey, type GKind,
} from '../../lib/globalCalendar';

const ALL: Set<GKind> = new Set(['task', 'meeting', 'linked', 'personal']);
const isDone = (c: { role: string | null; name: string }) => c.role === 'done';

describe('FP-12 global calendar: ranges', () => {
  it('month = 42 days from the Monday before the 1st, across a year boundary', () => {
    const r = visibleRange('month', new Date(2027, 0, 15));
    expect(localKey(r.start)).toBe('2026-12-28');
    expect(r.days).toHaveLength(42);
    expect(localKey(r.end)).toBe('2027-02-08');
  });
  it('week = Monday..Sunday; navigation moves by a week / a month', () => {
    const r = visibleRange('week', new Date(2026, 11, 6)); // Sunday
    expect(r.days.map(localKey)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(localKey(shiftAnchor('week', new Date(2026, 11, 30), 1))).toBe('2027-01-06');
    expect(localKey(shiftAnchor('month', new Date(2026, 11, 31), 1))).toBe('2027-01-01'); // never skips a short month
  });
});

describe('FP-12 sources', () => {
  it('tasks: archived and invalid dates never appear; done is marked; overdue only when open', () => {
    const ev = taskEvents([
      { id: 'a', title: 'A', due_date: '2026-11-30', archived: false, project_id: 'p', columns: { role: 'todo', name: 'X' } },
      { id: 'b', title: 'B', due_date: '2026-11-30', archived: false, project_id: 'p', columns: { role: 'done', name: 'Shipped' } },
      { id: 'c', title: 'C', due_date: '2026-12-02', archived: true, project_id: 'p' },
      { id: 'd', title: 'D', due_date: '2026-02-30', archived: false, project_id: 'p' },
      { id: 'e', title: 'E', due_date: '2026-12-03T23:30:00', archived: false, project_id: 'p',
        card_assignees: [{ member: { id: 'm1', full_name: 'Eva', profile_id: 'u1' } }] },
    ], '2026-12-01', isDone);
    expect(ev.map((e) => e.cardId)).toEqual(['a', 'b', 'e']);
    expect(ev[0]).toMatchObject({ overdue: true, done: false });
    expect(ev[1]).toMatchObject({ overdue: false, done: true });
    // a deadline is a calendar DAY: a time after it never shifts it to another day
    expect(ev[2].days).toEqual(['2026-12-03']);
  });

  it('a linked event that belongs to a meeting is shown once, as the meeting; double task+project links once per project', () => {
    const links = linkedEvents([
      { id: 'L1', project_id: 'p', name: 'Porada', external_id: 'evt1', event_start: '2026-12-02T09:00:00Z', event_end: '2026-12-02T10:00:00Z', event_all_day: false, event_time_zone: null, event_recurring: false, provider_state: 'ok' },
      { id: 'L2', project_id: 'p', name: 'Demo', external_id: 'evt2', event_start: '2026-12-03', event_end: '2026-12-04', event_all_day: true, event_time_zone: null, event_recurring: false, provider_state: 'ok' },
      { id: 'L3', project_id: 'p', name: 'Demo', external_id: 'evt2', event_start: '2026-12-03', event_end: '2026-12-04', event_all_day: true, event_time_zone: null, event_recurring: false, provider_state: 'ok' },
    ], new Set(['L1']));
    expect(links.map((l) => l.linkId)).toEqual(['L2']);
    // all-day: Google's date as-is, end exclusive -- one day, never shifted by a time zone
    expect(links[0].days).toEqual(['2026-12-03']);
    const m = meetingEvents([{ id: 'M', project_id: 'p', title: 'Porada', occurred_at: '2026-12-02T09:00:00Z', ends_at: null, conference_url: 'https://meet.google.com/abc-defg-hij' }]);
    expect(m[0]).toMatchObject({ kind: 'meeting', meetingId: 'M', conferenceUrl: 'https://meet.google.com/abc-defg-hij' });
  });

  it('own events: an event already attached to a project is not repeated; deleted ones are dropped', () => {
    const own = personalEvents([
      { id: 'evt2', title: 'Demo', start: '2026-12-03', end: '2026-12-04', allDay: true, timeZone: null, recurring: false, private: false, state: 'ok', htmlLink: null },
      { id: 'evt9', title: 'Lékař', start: '2026-12-03T08:00:00Z', end: '2026-12-03T09:00:00Z', allDay: false, timeZone: null, recurring: false, private: true, state: 'ok', htmlLink: null },
      { id: 'evtX', title: 'Zrušeno', start: '2026-12-03T08:00:00Z', end: '2026-12-03T09:00:00Z', allDay: false, timeZone: null, recurring: false, private: false, state: 'deleted', htmlLink: null },
    ], new Set(['evt2']));
    expect(own.map((e) => e.key)).toEqual(['p-evt9']);
    expect(own[0]).toMatchObject({ projectId: null, isPrivate: true });
  });
});

describe('FP-12 filters', () => {
  const ev = [
    ...taskEvents([
      { id: 'a', title: 'A', due_date: '2026-12-01', archived: false, project_id: 'p1', columns: { role: 'todo', name: 'X' }, card_assignees: [{ member: { id: 'm1', full_name: 'Eva', profile_id: 'u1' } }] },
      { id: 'b', title: 'B', due_date: '2026-12-01', archived: false, project_id: 'p2', columns: { role: 'done', name: 'X' } },
    ], '2026-12-01', isDone),
    ...personalEvents([{ id: 'x', title: 'Moje', start: '2026-12-01', end: '2026-12-02', allDay: true, timeZone: null, recurring: false, private: false, state: 'ok', htmlLink: null }], new Set()),
  ];
  const base = { projectId: null, kinds: ALL, showDone: false, assignee: null, userId: 'u1' };
  it('completed tasks only on request', () => {
    expect(filterEvents(ev, base).map((e) => e.key)).toEqual(['t-a', 'p-x']);
    expect(filterEvents(ev, { ...base, showDone: true }).map((e) => e.key)).toEqual(['t-a', 't-b', 'p-x']);
  });
  it('a project filter hides other projects and personal events; type and assignee filters', () => {
    expect(filterEvents(ev, { ...base, projectId: 'p1' }).map((e) => e.key)).toEqual(['t-a']);
    expect(filterEvents(ev, { ...base, kinds: new Set<GKind>(['personal']) }).map((e) => e.key)).toEqual(['p-x']);
    expect(filterEvents(ev, { ...base, assignee: 'me' }).map((e) => e.key)).toEqual(['t-a', 'p-x']);
    expect(filterEvents(ev, { ...base, assignee: 'me', userId: 'someone-else' }).map((e) => e.key)).toEqual(['p-x']);
  });
  it('project tags are short, stable and diacritics-free', () => {
    expect(projectTag('Corvane')).toBe('COR');
    expect(projectTag('Řízení skladu Nexus')).toBe('RSN');
  });
});

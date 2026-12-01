import { describe, expect, test } from 'vitest';
import { groupMeetings, meetingGroup, startsSoon } from '../../lib/meetings/groups';
import { plural } from '../../lib/plural';
import type { Meeting } from '../../services/meetingService';

// Wednesday 2026-12-02 10:00 local
const NOW = new Date(2026, 11, 2, 10, 0, 0).getTime();
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString();
const mk = (id: string, occurredAt: string, extra: Partial<Meeting> = {}): Meeting => ({
  id, projectId: 'p', title: id, occurredAt, sourceKind: 'audio', status: 'draft', currentRevision: null, speakerNames: {}, languageHint: null,
  createdAt: at(1, 9), audio: {} as Meeting['audio'], endsAt: null, conferenceUrl: null, createdBy: null, live: { state: 'idle', ms: 0, segments: 0 }, ...extra,
});

describe('RUN 11 #15/#22 meeting groups (presentation only)', () => {
  test('today / this week / later / overdue / done / live', () => {
    expect(meetingGroup(mk('a', at(2, 14)), NOW)).toBe('today');
    expect(meetingGroup(mk('b', at(6, 9)), NOW)).toBe('week');          // Sunday of the same week
    expect(meetingGroup(mk('c', at(7, 9)), NOW)).toBe('later');         // next Monday
    expect(meetingGroup(mk('d', at(1, 9), { endsAt: at(1, 10) }), NOW)).toBe('overdue');
    expect(meetingGroup(mk('e', at(1, 9), { currentRevision: 'r1', status: 'transcribed' }), NOW)).toBe('done');
    expect(meetingGroup(mk('f', at(2, 9), { live: { state: 'live', ms: 1, segments: 0 } }), NOW)).toBe('live');
    expect(meetingGroup(mk('g', at(1, 9), { live: { state: 'stopped', ms: 1, segments: 2 } }), NOW)).toBe('live');
    // a meeting that is running right now (started 9:30, ends 11:00) is still "today", not overdue
    expect(meetingGroup(mk('h', at(2, 9, 30), { endsAt: at(2, 11) }), NOW)).toBe('today');
  });

  test('start-transcript hint only for today, within 15 min or running, nothing started', () => {
    expect(startsSoon(mk('a', at(2, 10, 10)), NOW)).toBe(true);
    expect(startsSoon(mk('b', at(2, 9, 30), { endsAt: at(2, 11) }), NOW)).toBe(true);
    expect(startsSoon(mk('c', at(2, 14)), NOW)).toBe(false);
    expect(startsSoon(mk('d', at(6, 9)), NOW)).toBe(false);
  });

  test('group order and sorting: upcoming ascending, past descending', () => {
    const g = groupMeetings([mk('late', at(2, 16)), mk('old', at(1, 9), { endsAt: at(1, 10) }), mk('early', at(2, 11)), mk('older', at(1, 7), { endsAt: at(1, 8) })], NOW);
    expect(g.map((x) => x.group)).toEqual(['today', 'overdue']);
    expect(g[0].items.map((m) => m.id)).toEqual(['early', 'late']);
    expect(g[1].items.map((m) => m.id)).toEqual(['old', 'older']);
  });

  test('Czech plural agreement', () => {
    expect([0, 1, 2, 4, 5, 22].map((n) => `${n} ${plural(n, 'návrh', 'návrhy', 'návrhů')}`))
      .toEqual(['0 návrhů', '1 návrh', '2 návrhy', '4 návrhy', '5 návrhů', '22 návrhů']);
  });
});

import { meetingState, splitTimeline } from '../../lib/meetings/groups';

describe('Porady timeline (demo UX polish)', () => {
  const none = { pending: 0, approved: 0, total: 0 };
  test('two sections: upcoming nearest first, history newest first (done and overdue together)', () => {
    const list = [
      mk('later', at(20, 9)), mk('today', at(2, 14)), mk('week', at(5, 9)),
      mk('old-done', at(1, 9), { currentRevision: 'r', status: 'ready' }), mk('older-overdue', at(1, 7), { endsAt: at(1, 8) }), mk('newest-done', at(2, 9), { currentRevision: 'r', status: 'transcribed' }),
    ];
    const t = splitTimeline(list, NOW);
    expect(t.upcoming.map((m) => m.id)).toEqual(['today', 'week', 'later']);
    expect(t.history.map((m) => m.id)).toEqual(['newest-done', 'old-done', 'older-overdue']);
  });

  test('a live transcript running or paused now is upcoming; a stopped, unfinished one is history', () => {
    const t = splitTimeline([mk('live', at(2, 9), { live: { state: 'live', ms: 1, segments: 0 } }), mk('later', at(9, 9)), mk('paused', at(2, 8), { live: { state: 'paused', ms: 1, segments: 1 } }),
      mk('stopped', at(1, 9), { live: { state: 'stopped', ms: 1, segments: 2 } })], NOW);
    expect(t.upcoming.map((m) => m.id)).toEqual(['paused', 'live', 'later']);
    expect(t.history.map((m) => m.id)).toEqual(['stopped']);
    expect(meetingState(mk('stopped', at(1, 9), { live: { state: 'stopped', ms: 1, segments: 2 } }), undefined, NOW)).toMatchObject({ key: 'unfinished', label: 'Přepis nedokončen' });
  });

  test('status wording comes only from stored state', () => {
    const s = (m: Meeting, c = none) => meetingState(m, c, NOW);
    expect(s(mk('p', at(3, 9)))).toMatchObject({ key: 'planned', label: 'Plánováno', transcript: false });
    expect(s(mk('o', at(1, 9), { endsAt: at(1, 10) }))).toMatchObject({ key: 'no_transcript', label: 'Bez přepisu', transcript: false });
    expect(s(mk('t', at(1, 9), { currentRevision: 'r', status: 'transcribed' }))).toMatchObject({ key: 'transcript', label: null, transcript: true });
    expect(s(mk('r', at(1, 9), { currentRevision: 'r', status: 'ready' }), { pending: 2, approved: 1, total: 3 })).toMatchObject({ key: 'review', label: 'Ke schválení', pending: 2 });
    expect(s(mk('a', at(1, 9), { currentRevision: 'r', status: 'ready' }), { pending: 0, approved: 2, total: 3 })).toMatchObject({ key: 'approved', label: 'Schváleno' });
    // everything rejected: no "Schváleno" claim
    expect(s(mk('x', at(1, 9), { currentRevision: 'r', status: 'ready' }), { pending: 0, approved: 0, total: 2 })).toMatchObject({ key: 'transcript', label: null });
    expect(s(mk('u', at(1, 9), { status: 'transcribing' }))).toMatchObject({ key: 'transcribing', transcript: false });
    expect(s(mk('l', at(2, 9), { live: { state: 'live', ms: 1, segments: 0 } }))).toMatchObject({ key: 'live', label: 'Přepis běží' });
  });
});

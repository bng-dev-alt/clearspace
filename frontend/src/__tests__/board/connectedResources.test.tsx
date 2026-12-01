import React from 'react';
import { describe, expect, test, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ calls: { drive: 0, gmail: 0, calendar: 0, files: 0 }, counts: { files: 0, drive: 0, gmail: 0, calendar: 0 } }));

vi.mock('../../components/board/TaskResourcesSection', async () => {
  const React = await import('react');
  function Files({ onCount, embedded }: { onCount?: (n: number) => void; embedded?: boolean }) { React.useEffect(() => { h.calls.files++; onCount?.(h.counts.files); }, [onCount]); return <div data-testid="task-resources-section" data-embedded={String(embedded)}>přílohy-obsah</div>; }
  return { default: Files };
});
vi.mock('../../components/drive/DriveLinksPanel', async () => {
  const React = await import('react');
  function Drive({ onCount }: { onCount?: (n: number) => void }) { React.useEffect(() => { h.calls.drive++; onCount?.(h.counts.drive); }, [onCount]); return <div data-testid="task-drive-section">disk-obsah</div>; }
  return { default: Drive };
});
vi.mock('../../components/gmail/GmailLinksPanel', async () => {
  const React = await import('react');
  function Gmail({ onCount }: { onCount?: (n: number) => void }) { React.useEffect(() => { h.calls.gmail++; onCount?.(h.counts.gmail); }, [onCount]); return <div data-testid="task-gmail-section">gmail-obsah</div>; }
  return { default: Gmail };
});
vi.mock('../../components/calendar/CalendarLinksPanel', async () => {
  const React = await import('react');
  function Cal({ onCount }: { onCount?: (n: number) => void }) { React.useEffect(() => { h.calls.calendar++; onCount?.(h.counts.calendar); }, [onCount]); return <div data-testid="task-calendar-section">kalendar-obsah</div>; }
  return { default: Cal };
});

import ConnectedResources from '../../components/board/ConnectedResources';

const props = { taskId: 't1', cardTitle: 'Úkol', uploadedBy: 'Já', onAddSubtaskToChecklist: () => {}, projectId: 'p1', showGoogle: true, canEdit: true };
const toggle = (k: string) => screen.getByTestId(`resources-toggle-${k}`);

beforeEach(() => { h.calls = { drive: 0, gmail: 0, calendar: 0, files: 0 }; h.counts = { files: 0, drive: 0, gmail: 0, calendar: 0 }; });

describe('Připojené zdroje', () => {
  test('one group heading, four disclosures; empty ones are collapsed with count 0', async () => {
    render(<ConnectedResources {...props} />);
    expect(screen.getByRole('heading', { name: 'Připojené zdroje' })).toBeTruthy();
    for (const k of ['attachments', 'drive', 'gmail', 'calendar']) {
      await waitFor(() => expect(screen.getByTestId(`resources-count-${k}`).textContent).toBe('0'));
      expect(toggle(k).getAttribute('aria-expanded')).toBe('false');
    }
    expect(screen.getByTestId('task-drive-section').closest('[hidden]')).toBeTruthy();
  });

  test('sections with resources are expanded; each opens and closes independently; several may stay open', async () => {
    h.counts = { files: 2, drive: 0, gmail: 3, calendar: 0 };
    render(<ConnectedResources {...props} />);
    await waitFor(() => expect(toggle('attachments').getAttribute('aria-expanded')).toBe('true'));
    expect(screen.getByTestId('resources-count-gmail').textContent).toBe('3');
    expect(toggle('gmail').getAttribute('aria-expanded')).toBe('true');
    expect(toggle('drive').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle('drive'));
    expect(toggle('drive').getAttribute('aria-expanded')).toBe('true');
    expect(toggle('attachments').getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle('attachments'));
    expect(toggle('attachments').getAttribute('aria-expanded')).toBe('false');
    expect(toggle('gmail').getAttribute('aria-expanded')).toBe('true');
  });

  test('expanding or collapsing starts no new work: every panel mounted once', async () => {
    render(<ConnectedResources {...props} />);
    await waitFor(() => expect(screen.getByTestId('resources-count-calendar').textContent).toBe('0'));
    const before = { ...h.calls };
    for (const k of ['attachments', 'drive', 'gmail', 'calendar']) { fireEvent.click(toggle(k)); fireEvent.click(toggle(k)); }
    expect(h.calls).toEqual(before);
    expect(before).toEqual({ files: 1, drive: 1, gmail: 1, calendar: 1 });
  });

  test('without a backend project only the attachments section exists; panels are embedded (no second heading)', async () => {
    render(<ConnectedResources {...props} showGoogle={false} />);
    expect(screen.queryByTestId('resources-drive')).toBeNull();
    expect(screen.getByTestId('task-resources-section').getAttribute('data-embedded')).toBe('true');
  });

  test('a different task starts again from its own counts (keyed by task in the drawer)', async () => {
    const { rerender } = render(<ConnectedResources key="t1" {...props} />);
    await waitFor(() => expect(screen.getByTestId('resources-count-gmail').textContent).toBe('0'));
    fireEvent.click(toggle('gmail'));
    expect(toggle('gmail').getAttribute('aria-expanded')).toBe('true');
    rerender(<ConnectedResources key="t2" {...props} taskId="t2" />);
    await waitFor(() => expect(screen.getByTestId('resources-count-gmail').textContent).toBe('0'));
    expect(toggle('gmail').getAttribute('aria-expanded')).toBe('false');
  });
});

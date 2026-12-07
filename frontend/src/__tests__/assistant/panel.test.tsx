import React from 'react';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssistantMessage } from '../../services/assistantService';
import type { Column } from '../../types/kanban';
import { bundleProject } from '../../lib/assistant/core';
import { buildBriefing } from '../../lib/assistant/briefing';

const NOW = new Date();
const day = (n: number) => { const d = new Date(NOW); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const state = vi.hoisted(() => ({ messages: [] as unknown[] }));
vi.mock('../../services/assistantService', async (orig) => {
  const real = await orig<typeof import('../../services/assistantService')>();
  return {
    ...real,
    assistantService: {
      available: true,
      access: async () => ({ allowed: true, demo: false }),
      recent: async () => {
        const messages = state.messages as AssistantMessage[];
        return { messages, conversations: messages.length ? [{ id: 'c1', title: 'Test', lastAt: '2026-12-02T10:00:00Z' }] : [] };
      },
      ask: vi.fn(), clear: vi.fn(),
    },
  };
});
vi.mock('../../services/kanbanService', () => ({ kanbanService: { fetchProjects: async () => [{ id: 'p1', name: 'Corvane' }] } }));

import AssistantPanel from '../../components/assistant/AssistantPanel';
import { PLACEMENT_KEY, WIDTH_KEY } from '../../components/assistant/usePanelPlacement';

const member = (id: string, name: string) => ({ id, fullName: name, initials: '', avatarColor: '', createdAt: '' });
const cols: Column[] = [{ id: 'c', name: 'K řešení', role: 'todo', cards: [
  { id: 't1', title: 'Migrace databáze', details: '', dueDate: day(-4), priority: 'High', assignees: [member('m', 'Eva Malá')] },
  { id: 't2', title: 'Certifikát', details: '', dueDate: day(2), tag: 'Blokováno' },
  ...Array.from({ length: 8 }, (_, i) => ({ id: `x${i}`, title: `Další ${i}`, details: '', dueDate: day(-1 - i) })),
] }];
const bundle = bundleProject({ id: 'p1', name: 'Corvane' }, cols, NOW);
const today = (() => { const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague' }).format(NOW); return p; })();
const structured = buildBriefing({ intent: 'deadlines', question: 'termíny', targets: [bundle], allProjects: false, userId: 'u', today, now: NOW })!;
const turn = (answer: Partial<AssistantMessage>): AssistantMessage[] => [
  { id: 'q1', conversationId: 'c1', role: 'user', kind: 'question', content: 'Hoří nám termíny?', sources: [], createdAt: '2026-12-02T10:00:00Z' },
  { id: 'a1', conversationId: 'c1', role: 'assistant', kind: 'deterministic', content: 'Dlouhý seznam\n- 1. 1. · Starý text [1]', sources: [{ n: 1, type: 'task', id: 't1', projectId: 'p1', label: 'Migrace databáze' }], createdAt: '2026-12-02T10:00:01Z', ...answer },
];

beforeEach(() => { localStorage.clear(); state.messages = []; });
const open = async () => { render(<AssistantPanel onClose={() => {}} currentProjectId={null} showAiTools />); await screen.findByTestId('assistant-input'); };

describe('assistant panel placement', () => {
  it('defaults to the right, switches left / centred, and remembers the choice', async () => {
    await open();
    const panel = screen.getByTestId('assistant-panel');
    expect(panel).toHaveAttribute('data-placement', 'right');
    expect(screen.getByTestId('assistant-pos-right')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('assistant-pos-left'));
    expect(panel).toHaveAttribute('data-placement', 'left');
    expect(localStorage.getItem(PLACEMENT_KEY)).toBe('left');
    fireEvent.click(screen.getByTestId('assistant-pos-focused'));
    expect(panel).toHaveAttribute('data-placement', 'focused');
    expect(screen.queryByTestId('assistant-resize')).toBeNull();                 // only a side panel is resizable
  });
  it('a fresh mount restores the stored position; without one it follows the task-detail position; junk falls back to right', async () => {
    localStorage.setItem(PLACEMENT_KEY, 'focused');
    const a = render(<AssistantPanel onClose={() => {}} currentProjectId={null} showAiTools={false} />);
    expect(await screen.findByTestId('assistant-panel')).toHaveAttribute('data-placement', 'focused');
    a.unmount();
    localStorage.removeItem(PLACEMENT_KEY); localStorage.setItem('task_detail_mode', 'left');
    const b = render(<AssistantPanel onClose={() => {}} currentProjectId={null} showAiTools={false} />);
    expect(await screen.findByTestId('assistant-panel')).toHaveAttribute('data-placement', 'left');
    b.unmount();
    localStorage.setItem(PLACEMENT_KEY, 'bottom'); localStorage.removeItem('task_detail_mode');
    render(<AssistantPanel onClose={() => {}} currentProjectId={null} showAiTools={false} />);
    expect(await screen.findByTestId('assistant-panel')).toHaveAttribute('data-placement', 'right');
  });
  it('the side panel is resizable from the keyboard; the width is stored, clamped, and reset by double click', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    await open();
    const sep = screen.getByTestId('assistant-resize');
    expect(sep).toHaveAttribute('role', 'separator');
    fireEvent.keyDown(sep, { key: 'ArrowLeft' });                                 // right panel: left = wider (jsdom measures 0 -> clamped to the minimum)
    expect(Number(localStorage.getItem(WIDTH_KEY))).toBeGreaterThanOrEqual(380);
    fireEvent.keyDown(sep, { key: 'End' });
    expect(Number(localStorage.getItem(WIDTH_KEY))).toBe(960);
    expect(screen.getByTestId('assistant-panel').style.getPropertyValue('--as-w')).toBe('960px');
    fireEvent.keyDown(sep, { key: 'Home' });
    expect(localStorage.getItem(WIDTH_KEY)).toBe('380');
    fireEvent.doubleClick(sep);
    expect(localStorage.getItem(WIDTH_KEY)).toBeNull();
    expect(screen.getByTestId('assistant-panel').style.getPropertyValue('--as-w')).toBe('');
  });
  it('keeps the existing controls: new conversation, close (and Escape), project picker, history picker, AI tools', async () => {
    state.messages = turn({});
    const onClose = vi.fn();
    render(<AssistantPanel onClose={onClose} currentProjectId="p1" showAiTools />);
    await screen.findByTestId('assistant-answer');
    expect(screen.getByTestId('assistant-new')).toBeInTheDocument();
    expect(screen.getByTestId('assistant-scope')).toBeInTheDocument();
    expect(screen.getByTestId('assistant-history')).toBeInTheDocument();
    expect(screen.getByTestId('assistant-delete')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'AI Studio' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByTestId('assistant-panel'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('assistant-close'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('assistant answers', () => {
  it('a historical text-only answer renders as before: its text, an inline citation link, and sources behind "Zdroje a kontext"', async () => {
    state.messages = turn({});
    await open();
    const a = await screen.findByTestId('assistant-answer');
    expect(a).toHaveAttribute('data-structured', 'false');
    expect(within(a).getByText(/Dlouhý seznam/)).toBeInTheDocument();
    expect(within(a).getByRole('link', { name: 'Zdroj: Migrace databáze' })).toHaveAttribute('href', '/projects/p1?view=board&task=t1');
    expect(within(a).queryByTestId('assistant-briefing')).toBeNull();
    const src = within(a).getByTestId('assistant-sources');
    expect(src).not.toHaveAttribute('open');
    expect(within(src).getByText('1 zdroj')).toBeInTheDocument();
  });
  it('a structured answer shows the short lead (not the long text), indicators, groups, verified links, recommendations and a source count', async () => {
    state.messages = turn({ structured });
    await open();
    const a = await screen.findByTestId('assistant-answer');
    expect(a).toHaveAttribute('data-structured', 'true');
    expect(within(a).queryByText(/Dlouhý seznam/)).toBeNull();
    expect(within(a).getByText(structured.lead)).toBeInTheDocument();
    const ind = within(a).getByTestId('assistant-indicators');
    expect(within(ind).getByText('Po termínu').parentElement).toHaveTextContent('9');            // 1 + 8 overdue, counted not guessed
    expect(within(ind).getByText('Blokované').parentElement).toHaveTextContent('1');
    expect(within(a).getByTestId('assistant-scope-chip')).toHaveTextContent('Projekt Corvane');
    const first = within(within(a).getByTestId('assistant-group-overdue')).getAllByTestId('assistant-row-link')[0];
    expect(first).toHaveTextContent('Další 7');                                                  // oldest due date first
    expect(first).toHaveAttribute('href', '/projects/p1?view=board&task=x7');
    expect(within(a).getByTestId('assistant-recommendations')).toHaveTextContent('ne ověřená skutečnost');
    expect(within(a).getByTestId('assistant-sources')).toHaveTextContent(/\d+ zdrojů/);
  });
  it('long lists show five rows first and expand on request; the real total is shown', async () => {
    state.messages = turn({ structured });
    await open();
    const g = await screen.findByTestId('assistant-group-overdue');
    expect(within(g).getAllByTestId('assistant-row-task')).toHaveLength(5);
    fireEvent.click(within(g).getByRole('button', { name: /Zobrazit dalších 4/ }));
    expect(within(g).getAllByTestId('assistant-row-task')).toHaveLength(9);
    expect(within(g).getByRole('button', { name: 'Zobrazit méně' })).toBeInTheDocument();
  });
  it('a malformed structured block never breaks the answer (service drops it -> text answer)', async () => {
    state.messages = turn({ structured: null });
    await open();
    expect(await screen.findByTestId('assistant-answer')).toHaveAttribute('data-structured', 'false');
  });
  it('an AI answer keeps its labelled interpretation text, shows the briefing under it, and never a write control', async () => {
    state.messages = turn({ kind: 'ai', content: 'Fakta: Corvane [1] má úkoly po termínu.', structured });
    await open();
    const a = await screen.findByTestId('assistant-answer');
    expect(a).toHaveTextContent('Interpretace AI');
    expect(within(a).getByText(/má úkoly po termínu/)).toBeInTheDocument();
    expect(within(a).queryAllByRole('checkbox')).toHaveLength(0);
    expect(within(a).queryAllByRole('button').map((b) => b.textContent)).toEqual(expect.not.arrayContaining(['Dokončit']));
  });
  it('an empty result says so instead of showing empty lists', async () => {
    const empty = buildBriefing({ intent: 'deadlines', question: 'termíny', targets: [bundleProject({ id: 'p9', name: 'Prázdný' }, [], NOW)], allProjects: false, userId: 'u', today, now: NOW })!;
    state.messages = turn({ structured: empty });
    await open();
    expect(await screen.findByTestId('assistant-brief-empty')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('assistant-recommendations')).toBeNull());
  });
});

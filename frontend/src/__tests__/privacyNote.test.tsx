import React from 'react';
import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import PrivacyNote from '../components/ui/PrivacyNote';

// UX #23: short note visible, complete text one level down; disclosure semantics, Esc collapses without leaking to the drawer.
describe('PrivacyNote', () => {
  test('disclosure: aria-expanded/aria-controls, full text kept, Esc collapses, returns focus and is marked handled', () => {
    const outer = vi.fn();
    render(<div onKeyDown={(e) => outer(e.defaultPrevented)}><PrivacyNote testId="n" short="Krátce." full="Úplný text o sdílení." /></div>);
    const toggle = screen.getByTestId('n-toggle');
    const full = screen.getByTestId('n-full');
    expect(screen.getByTestId('n').textContent).toContain('Úplný text o sdílení.');   // nothing is dropped, only hidden
    expect(full.hidden).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe(full.id);

    fireEvent.keyDown(toggle, { key: 'Escape' });   // collapsed: Escape is not ours (the drawer may close)
    expect(outer).toHaveBeenLastCalledWith(false);

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(full.hidden).toBe(false);

    outer.mockClear();
    fireEvent.keyDown(full, { key: 'Escape' });
    expect(full.hidden).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
    expect(outer).not.toHaveBeenCalled();   // stopped here, and defaultPrevented for document listeners
  });
});

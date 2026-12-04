import { describe, test, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useScrollRestore } from '../hooks/useScrollRestore';

// RUN 15.1: list pages return to their scroll position on back/forward only, and only once their content is ready
describe('useScrollRestore', () => {
  beforeEach(() => { sessionStorage.clear(); Object.defineProperty(window, 'scrollY', { value: 0, configurable: true }); });

  test('saves the position when the page is left', () => {
    const { unmount } = renderHook(() => useScrollRestore('projects', true));
    Object.defineProperty(window, 'scrollY', { value: 512, configurable: true });
    unmount();
    expect(sessionStorage.getItem('cs:scroll:projects')).toBe('512');
  });

  test('restores after a back navigation once ready, not before', () => {
    sessionStorage.setItem('cs:scroll:projects', '512');
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    window.dispatchEvent(new PopStateEvent('popstate'));
    const { rerender } = renderHook(({ ready }) => useScrollRestore('projects', ready), { initialProps: { ready: false } });
    expect(scrollTo).not.toHaveBeenCalled();
    rerender({ ready: true });
    expect(scrollTo).toHaveBeenCalledWith({ top: 512, behavior: 'instant' });
    scrollTo.mockRestore();
  });

  test('a fresh visit through a link starts at the top', async () => {
    sessionStorage.setItem('cs:scroll:projects', '512');
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const now = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(now + 60_000); // long after the last popstate
    renderHook(() => useScrollRestore('projects', true));
    expect(scrollTo).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  test('a page left before its position came back keeps the stored position', () => {
    sessionStorage.setItem('cs:scroll:projects', '512');
    window.dispatchEvent(new PopStateEvent('popstate'));
    const { unmount } = renderHook(() => useScrollRestore('projects', false)); // rows not there yet
    unmount();
    expect(sessionStorage.getItem('cs:scroll:projects')).toBe('512');
  });
});

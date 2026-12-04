import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * RUN 15.1: back/forward returns to where the reader was on a list page. The pages load their rows on the client, so at the moment the
 * router restores the history entry the page is still short and the browser lands at the top. This keeps the window position of the
 * page in sessionStorage when the page is left and puts it back once its content is ready -- only for a back/forward navigation,
 * never for a fresh visit through a link.
 */
let lastPopState = -Infinity;
if (typeof window !== 'undefined') window.addEventListener('popstate', () => { lastPopState = performance.now(); }, { capture: true });
// React renders a navigation started in a popstate handler synchronously (so scroll can be restored), i.e. the page mounts INSIDE the
// router's popstate listener -- before a listener of ours that registered later has run. window.event tells it directly.
const inHistoryNavigation = () =>
  (typeof window !== 'undefined' && (window as Window & { event?: Event }).event?.type === 'popstate') || performance.now() - lastPopState < 1500;

const storageKey = (key: string) => `cs:scroll:${key}`;

export function useScrollRestore(key: string, ready: boolean): void {
  const fromHistory = useRef(false);
  const restored = useRef(false);

  // Runs on every SHOW of the page: a first mount, and also a page the router kept hidden (Next keeps visited pages in <Activity>,
  // so a back navigation re-shows the same instance with its refs and state). The cleanup runs on hide/unmount while the old page
  // is still in the DOM -- before the router scrolls the next page to the top.
  useLayoutEffect(() => {
    fromHistory.current = inHistoryNavigation();
    restored.current = false;
    return () => {
      // left again before its position came back (fast back-back, or React's dev double effects): keep the stored position
      if (fromHistory.current && !restored.current) return;
      try { sessionStorage.setItem(storageKey(key), String(Math.round(window.scrollY))); } catch { /* storage blocked: no restore */ }
    };
  }, [key]);

  useEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    if (!fromHistory.current) return;
    let y = 0;
    try { y = Number(sessionStorage.getItem(storageKey(key))) || 0; } catch { /* storage blocked */ }
    if (y > 0) window.scrollTo({ top: y, behavior: 'instant' as ScrollBehavior });
  }, [key, ready]);
}

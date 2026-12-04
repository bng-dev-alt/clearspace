import React, { useEffect, useState, type ComponentType } from 'react';

/**
 * RUN 15.1: a code-split component that opens at once.
 *
 * `next/dynamic` (React.lazy) suspends on the first render even when the code is already loaded, and React reveals suspended content
 * no sooner than ~300 ms later: every first open of a drawer, panel or view waited ~300 ms (measured: assistant 305 ms, project
 * dashboard 308 ms, Project Intelligence 315 ms; a second open 10-20 ms). This keeps the code split but renders the loaded component
 * directly. Its code can be fetched while the browser is idle (`usePreloadOnIdle`); if it is not here yet when it is needed, nothing
 * is rendered for the few milliseconds the chunk takes (no fallback flash), then the component. Client-only like `ssr: false`.
 */
export function preloadable<P extends object>(loader: () => Promise<{ default: ComponentType<P> }>) {
  let loaded: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  const preload = () =>
    (pending ??= loader().then((m) => (loaded = m.default), (e) => { pending = null; throw e; }));

  function Preloaded(props: P) {
    const [C, setC] = useState<ComponentType<P> | null>(() => loaded);
    useEffect(() => {
      if (C) return;
      let live = true;
      preload().then((c) => { if (live) setC(() => c); }, () => { /* chunk failed (offline): stays closed, the next open retries */ });
      return () => { live = false; };
    }, [C]);
    return C ? <C {...props} /> : null;
  }
  Preloaded.preload = preload;
  return Preloaded as ComponentType<P> & { preload: () => Promise<ComponentType<P>> };
}

/** Fetch the given components' code once the browser is idle (Safari has no requestIdleCallback: a short timeout instead). */
export function usePreloadOnIdle(...preloads: Array<() => Promise<unknown>>): void {
  useEffect(() => {
    const run = () => { for (const p of preloads) p().catch(() => { /* retried on first use */ }); };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (w.requestIdleCallback && w.cancelIdleCallback) { const id = w.requestIdleCallback(run, { timeout: 4000 }); return () => w.cancelIdleCallback!(id); }
    const t = window.setTimeout(run, 2000);
    return () => window.clearTimeout(t);
    // the loaders are module-level constants; run once per mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

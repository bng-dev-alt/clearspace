'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { supabase } from '../../lib/supabase';
import { DEMO_SESSION_KEY, isPublicPath } from '../../lib/designStyle';
import { refreshPalette } from '../../contexts/ThemeContext';
import DemoWelcome from './DemoWelcome';

/** sessionStorage only: "the welcome was shown in this visit". Nothing is ever written to the shared demo account. */
export const WELCOME_SEEN_KEY = 'clearspace-demo-welcome';

/** Marks <html data-demo> for the read-only public demo visitor, so write and AI entry points it may not use are hidden by CSS
 *  instead of failing (the database and the server refuse them anyway, migration 2600). */
export default function DemoFlag() {
  const pathname = usePathname();
  const [demo, setDemo] = useState(false);
  const [welcome, setWelcome] = useState(false);
  const shown = useRef(false);
  const closeWelcome = useCallback(() => setWelcome(false), []);

  // RUN 02: introduce the demo once per visitor session, on the first app page (not on the sign-in or public pages, not on every navigation)
  useEffect(() => {
    if (!demo || shown.current || isPublicPath(pathname) || pathname === '/portfolio') return;
    shown.current = true;
    try {
      if (sessionStorage.getItem(WELCOME_SEEN_KEY)) return;
      sessionStorage.setItem(WELCOME_SEEN_KEY, '1'); // on showing, so a quick navigation cannot bring it back
    } catch { /* storage blocked: once per page load */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time introduction after the session is known
    setWelcome(true);
  }, [demo, pathname]);

  useEffect(() => {
    // the demo visitor has its own palette choice (starts with the public one); another account signing in in this tab gets its own back
    const set = (demo: unknown) => {
      setDemo(demo === true);
      try { if (demo === true) sessionStorage.setItem(DEMO_SESSION_KEY, '1'); else sessionStorage.removeItem(DEMO_SESSION_KEY); } catch { /* storage blocked */ }
      if (demo === true) document.documentElement.dataset.demo = '1'; else delete document.documentElement.dataset.demo;
      refreshPalette();
    };
    // RUN 02 security: the metadata flag is only a fast first guess (a user can edit it). The database registry (is_demo_account,
    // migration 2600) decides as soon as it answers; a database without it (older / rolled back) keeps the metadata answer.
    let seq = 0;
    const known = new Map<string, boolean>();   // per user id for this tab: one registry question, not one per auth event
    const check = (session: { user?: { id?: string; user_metadata?: { demo?: unknown } } } | null) => {
      const mine = ++seq;
      const id = session?.user?.id;
      if (id && known.has(id)) { set(known.get(id)); return; }
      set(session?.user?.user_metadata?.demo);
      if (!session || !id) return;
      supabase.rpc('is_demo_account').then(({ data, error }) => {
        if (error || typeof data !== 'boolean') return;
        known.set(id, data);
        if (mine === seq) set(data);
      }, () => undefined);
    };
    supabase.auth.getSession().then(({ data }) => check(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => check(s));
    return () => data.subscription.unsubscribe();
  }, []);
  return demo && welcome ? <DemoWelcome onClose={closeWelcome} /> : null;
}

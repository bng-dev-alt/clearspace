'use client';
import { useEffect } from 'react';
import { supabase } from '../../lib/supabase';

/** Marks <html data-demo> for the read-only public demo visitor (user_metadata.demo), so the AI entry points
 *  (which the demo account may not use) are hidden by CSS instead of failing with "Forbidden". */
export default function DemoFlag() {
  useEffect(() => {
    const set = (demo: unknown) => { if (demo === true) document.documentElement.dataset.demo = '1'; else delete document.documentElement.dataset.demo; };
    supabase.auth.getSession().then(({ data }) => set(data.session?.user?.user_metadata?.demo));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => set(s?.user?.user_metadata?.demo));
    return () => data.subscription.unsubscribe();
  }, []);
  return null;
}

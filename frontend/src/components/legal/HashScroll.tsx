'use client';

import { useEffect } from 'react';

/** /informace renders after the sign-in check, so the browser's own jump to #section happens too early: repeat it once mounted. */
export default function HashScroll() {
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, []);
  return null;
}

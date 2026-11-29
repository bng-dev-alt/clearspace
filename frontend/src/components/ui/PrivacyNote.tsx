'use client';

import React, { useId, useRef, useState } from 'react';
import { Info } from 'lucide-react';

/**
 * UX #23: a short privacy sentence with the complete text one level down (disclosure button: aria-expanded / aria-controls,
 * Esc collapses and returns focus). The full text stays in the DOM (hidden), so nothing about sharing is lost.
 */
export default function PrivacyNote({ short, full, testId }: { short: string; full: string; testId: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <div
      className="privacy-note"
      data-testid={testId}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        e.preventDefault();   // the task drawer ignores an Escape that was already handled
        e.stopPropagation();
        setOpen(false);
        btn.current?.focus();
      }}
    >
      <p className="drive-hint privacy-note-short">
        {short}{' '}
        <button ref={btn} type="button" className="privacy-note-toggle" aria-expanded={open} aria-controls={id}
          onClick={() => setOpen((o) => !o)} data-testid={`${testId}-toggle`}>
          <Info size={13} aria-hidden="true" /> {open ? 'Skrýt podrobnosti' : 'Podrobnosti o soukromí'}
        </button>
      </p>
      <p id={id} className="drive-hint privacy-note-full" hidden={!open} data-testid={`${testId}-full`}>{full}</p>
    </div>
  );
}

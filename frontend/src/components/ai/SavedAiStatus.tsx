'use client';

import React from 'react';
import { RefreshCw } from 'lucide-react';
import type { SavedAiMeta } from '../../services/ai/savedAiOutputs';

const FMT = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Prague' });
const DAY = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'Europe/Prague' });

/**
 * FP-06.07: where a saved AI result stands -- when it was generated, whether its inputs changed since, the regenerate action, and the
 * error of a failed regeneration (the previous result stays visible). Says only what is known: "may be outdated", never a made-up diff.
 */
export default function SavedAiStatus({
  meta, generating, error, onRegenerate, actionLabel, dateSensitive = false, testId,
}: {
  meta: SavedAiMeta | null;
  generating: boolean;
  error: string | null;
  onRegenerate: () => void;
  actionLabel: string;
  /** daily brief: a result from an earlier day is called out as such */
  dateSensitive?: boolean;
  testId?: string;
}) {
  const at = meta?.generatedAt ? new Date(meta.generatedAt) : null;
  const olderDay = dateSensitive && at && DAY.format(at) !== DAY.format(new Date());
  let state: { cls: string; text: string } | null = null;
  if (meta && at) {
    if (meta.fresh === false) state = { cls: 'is-stale', text: olderDay ? `Brief je z ${DAY.format(at)} – může být zastaralý` : 'Data projektu se od té doby změnila – výsledek může být zastaralý' };
    else if (!meta.saved) state = { cls: 'is-unsaved', text: 'Výsledek se nepodařilo uložit, po zavření zmizí' };
    else state = { cls: 'is-fresh', text: 'Aktuální' };
  }
  return (
    <div className={`saved-ai-status ${state?.cls ?? ''}`} data-testid={testId ?? 'saved-ai-status'} aria-live="polite">
      <span className="saved-ai-status__meta">
        {at ? <>Vygenerováno <time dateTime={meta!.generatedAt!}>{FMT.format(at)}</time></> : 'Zatím nevygenerováno'}
        {state && <span className="saved-ai-status__state" data-state={state.cls}>{state.text}</span>}
        {generating && <span className="saved-ai-status__state" data-state="is-generating">Generuji… předchozí výsledek zůstává</span>}
      </span>
      <button type="button" className="saved-ai-status__action" onClick={onRegenerate} disabled={generating} aria-busy={generating} data-testid={`${testId ?? 'saved-ai'}-regenerate`}>
        <RefreshCw size={14} aria-hidden="true" className={generating ? 'spin' : undefined} />
        {generating ? 'Generuji…' : actionLabel}
      </button>
      {error && <p className="saved-ai-status__error" role="alert">{error}</p>}
    </div>
  );
}

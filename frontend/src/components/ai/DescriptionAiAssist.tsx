'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Wand2, Check, X, RotateCcw } from 'lucide-react';
import { supabase, hasSupabaseConfig } from '../../lib/supabase';
import { parseAiHttpError } from '../../lib/ai/clientErrors';

/**
 * V1.2 FP-14 "Upravit pomocí AI" next to a task description (new task dialog and task drawer). Only on click (never while typing),
 * only the draft (+ title as context) is sent, the result is a PREVIEW: "Použít text" puts it into the field, nothing is saved here.
 * If the draft changes while the request runs, the late result is dropped instead of replacing newer text.
 */
const MAX = 6000;
type Result = { text: string; missing: string[] };

export async function requestCleanup(text: string, title?: string): Promise<Result> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Pro úpravu pomocí AI se musíte přihlásit.');
  let res: Response;
  try {
    res = await fetch('/api/intelligence/describe', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ text, title: title?.trim() || undefined }),
    });
  } catch {
    throw new Error('Spojení se serverem selhalo. Původní text zůstává.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(parseAiHttpError(res.status, body, 'Úprava se nepodařila.').message);
  const p = body?.parsed as { text?: unknown; missing?: unknown; reason?: unknown } | undefined;
  if (!p || typeof p.text !== 'string' || !p.text) {
    throw new Error(p?.reason === 'added_facts'
      ? 'Návrh AI přidal čísla nebo data, která ve vašem textu nejsou, proto se nezobrazí. Původní text zůstává.'
      : 'AI nevrátila použitelný text. Původní text zůstává.');
  }
  return { text: p.text, missing: Array.isArray(p.missing) ? (p.missing as string[]) : [] };
}

export default function DescriptionAiAssist({ value, title, onApply, testIdPrefix = 'describe-ai' }: {
  value: string;
  title?: string;
  onApply: (text: string) => void;
  testIdPrefix?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<(Result & { source: string }) | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const latest = useRef(value);
  useEffect(() => { latest.current = value; }, [value]);
  if (!hasSupabaseConfig) return null; // demo mode has no AI

  const run = async () => {
    const source = value;
    if (!source.trim()) { setMessage('Nejdřív napište text, který má AI upravit.'); return; }
    if (source.length > MAX) { setMessage(`Text je příliš dlouhý (nejvýše ${MAX} znaků).`); return; }
    setBusy(true); setMessage(null); setPreview(null);
    try {
      const r = await requestCleanup(source, title);
      if (latest.current !== source) { setMessage('Text se mezitím změnil, proto se starší návrh nepoužije. Spusťte úpravu znovu.'); return; }
      setPreview({ ...r, source });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Úprava se nepodařila. Původní text zůstává.');
    } finally {
      setBusy(false);
    }
  };
  const apply = () => {
    if (!preview) return;
    if (latest.current !== preview.source) { setMessage('Text se mezitím změnil, návrh by přepsal novější verzi. Spusťte úpravu znovu.'); setPreview(null); return; }
    onApply(preview.text);
    setPreview(null);
    setMessage(null);
  };

  return (
    <div className="dai" data-testid={testIdPrefix}>
      <div className="dai__bar">
        <button type="button" className="cs-btn cs-btn--ghost cs-btn--sm" onClick={run} disabled={busy || !value.trim()} data-testid={`${testIdPrefix}-btn`}
          title="Opraví pravopis a zpřehlední text. Nic nepřidává a nic neukládá.">
          <Wand2 size={13} aria-hidden="true" /> {busy ? 'Upravuji…' : 'Upravit pomocí AI'}
        </button>
      </div>
      {message && <p className="dai__msg" role="status" data-testid={`${testIdPrefix}-message`}>{message}</p>}
      {preview && (
        <div className="dai__preview" role="region" aria-label="Návrh upraveného textu" data-testid={`${testIdPrefix}-preview`}>
          <span className="as-kind">Návrh AI · zkontrolujte před použitím</span>
          <p className="dai__text">{preview.text}</p>
          {preview.missing.length > 0 && (
            <p className="dai__warn" data-testid={`${testIdPrefix}-missing`}>V návrhu chybí údaje z vašeho textu: {preview.missing.join(', ')}. Zkontrolujte je.</p>
          )}
          <div className="dai__actions">
            <button type="button" className="cs-btn cs-btn--primary cs-btn--sm" onClick={apply} data-testid={`${testIdPrefix}-apply`}><Check size={13} aria-hidden="true" /> Použít text</button>
            <button type="button" className="cs-btn cs-btn--ghost cs-btn--sm" onClick={() => setPreview(null)} data-testid={`${testIdPrefix}-discard`}><X size={13} aria-hidden="true" /> Zahodit</button>
            <button type="button" className="cs-btn cs-btn--ghost cs-btn--sm" onClick={run} disabled={busy} data-testid={`${testIdPrefix}-regenerate`}><RotateCcw size={13} aria-hidden="true" /> Znovu</button>
          </div>
        </div>
      )}
    </div>
  );
}

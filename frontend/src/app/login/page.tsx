'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LogIn, Mail, Lock, Monitor, Moon, Sun } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useTheme, type ThemeChoice } from '../../contexts/ThemeContext';
import { DEMO_SESSION_KEY } from '../../lib/designStyle';
import './login.css';

// Google/GitHub tlačítka se ukážou jen když je provider v Supabase skutečně zapnutý
// (jinak končila "Unsupported provider"). Zapíná se NEXT_PUBLIC_ENABLE_OAUTH=1.
const oauthEnabled = process.env.NEXT_PUBLIC_ENABLE_OAUTH === '1';

// Vývojové přihlášení (lib/devLogin.ts): komponenta se importuje JEN ve vývojovém buildu. `process.env.NODE_ENV`
// je v produkci konstanta, takže se větev i dynamický import vyřadí a v bundlu po tlačítku nezbude ani řetězec.
const DevLoginButton =
  process.env.NODE_ENV === 'development'
    ? dynamic(() => import('../../components/auth/DevLoginButton'), { ssr: false })
    : null;

const registerEnabled = process.env.NEXT_PUBLIC_ENABLE_REGISTER === '1';
const demoEnabled = process.env.NEXT_PUBLIC_ENABLE_DEMO === '1';

/**
 * RUN 02 sign-in (MicroCRM v1.2.0 login as the quality reference, ClearSpace identity): ink identity panel with the display headline and the
 * numbered strip of the app's own work areas -- the numbers are the rail's numbers (MonographNav ORDER), so the strip is a map of what you
 * find after signing in, not decoration. Public palette Flow is applied by the theme head script (D1); Light / Dark / System stays the
 * visitor's own choice (same stored setting as in the app). Czech only (D7): no language switch that the app could not honour.
 */
const AREAS = [
  { n: '02', label: 'Projekty', note: 'Stav, zdraví a termíny' },
  { n: '03', label: 'Board', note: 'Úkoly, řešitelé, komentáře' },
  { n: '04', label: 'Kalendář', note: 'Termíny a porady' },
  { n: '05', label: 'Tým', note: 'Role a vytížení' },
];
const MODES: { value: ThemeChoice; label: string; Icon: typeof Sun }[] = [
  { value: 'light', label: 'Světlý režim', Icon: Sun },
  { value: 'dark', label: 'Tmavý režim', Icon: Moon },
  { value: 'system', label: 'Podle systému', Icon: Monitor },
];

export default function LoginPage() {
  const { login, loginWithOAuth } = useAuth();
  const { theme, setTheme } = useTheme();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);

  const openDemo = async () => {
    setDemoBusy(true); setError(null);
    try {
      const r = await fetch('/api/demo/enter', { method: 'POST' });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.access_token) throw new Error(j?.message ?? 'Demo je dočasně nedostupné.');
      const { supabase } = await import('../../lib/supabase');
      const { error: e } = await supabase.auth.setSession({ access_token: j.access_token, refresh_token: j.refresh_token });
      if (e) throw e;
      try { sessionStorage.setItem(DEMO_SESSION_KEY, '1'); } catch { /* storage blocked: DemoFlag sets the palette a moment later */ }
      router.push('/');
    } catch (err) { setError(err instanceof Error ? err.message : 'Demo je dočasně nedostupné.'); setDemoBusy(false); }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) { setError('Vyplňte prosím e-mail i heslo.'); return; }
    setIsSubmitting(true);
    setError(null);
    try {
      await login(email, password);
      router.push('/');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Přihlášení se nezdařilo. Zkontrolujte prosím e-mail a heslo.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOAuthLogin = async (provider: 'google' | 'github') => {
    setError(null);
    try { await loginWithOAuth(provider); } catch (err: unknown) { setError(err instanceof Error ? err.message : `Přihlášení přes ${provider} selhalo.`); }
  };

  // roving radio group (arrow keys move the choice, like every other radio group in the app)
  const onModeKey = (e: React.KeyboardEvent) => {
    const i = MODES.findIndex((m) => m.value === theme);
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = MODES[(i + step + MODES.length) % MODES.length];
    setTheme(next.value);
    (e.currentTarget.querySelector(`[data-mode="${next.value}"]`) as HTMLElement | null)?.focus();
  };

  return (
    <div className="lg" data-testid="login-page">
      <section className="lg-id" aria-labelledby="lg-h1">
        <header className="lg-id__top lg-in lg-in-0">
          <span className="lg-word">clearspace<span aria-hidden="true">.</span></span>
          <span className="lg-kicker">Týmový pracovní prostor</span>
        </header>
        <div className="lg-id__main">
          <h1 id="lg-h1" className="lg-h1 lg-in lg-in-1">Prostor pro<br />lepší práci.</h1>
          <p className="lg-lead lg-in lg-in-2">Projekty, úkoly, porady a týmová komunikace na jednom místě – pro tým, který chce vidět, co hoří a kdo co má na starosti.</p>
        </div>
        <ol className="lg-strip" aria-label="Části aplikace" data-testid="login-strip">
          {AREAS.map((a, i) => (
            <li key={a.n} className="lg-strip__item" style={{ '--i': i } as React.CSSProperties}>
              <span className="lg-strip__n" aria-hidden="true">{a.n}</span>
              <b className="lg-strip__label">{a.label}</b>
              <span className="lg-strip__note">{a.note}</span>
            </li>
          ))}
        </ol>
      </section>

      <div className="lg-side">
        <main className="lg-form-wrap lg-in lg-in-3">
          <form onSubmit={handleSubmit} className="lg-form" noValidate>
            <div className="lg-form__head">
              <span className="lg-eyebrow">00 · Přihlásit se</span>
              <h2 className="lg-h2">Přihlášení do ClearSpace</h2>
              <p className="lg-sub">Pokračujte ke svým projektům a týmu.</p>
            </div>

            {error && <p className="lg-error" role="alert">{error}</p>}

            <div className="lg-field">
              <label htmlFor="email" className="lg-label">E-mail</label>
              <span className="lg-input">
                <Mail size={16} aria-hidden="true" />
                <input id="email" type="email" placeholder="jmeno@firma.cz" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="cs-input" required />
              </span>
            </div>
            <div className="lg-field">
              <label htmlFor="password" className="lg-label">Heslo</label>
              <span className="lg-input">
                <Lock size={16} aria-hidden="true" />
                <input id="password" type="password" placeholder="••••••••" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="cs-input" required />
              </span>
            </div>
            <button type="submit" className="cs-btn cs-btn--primary cs-btn--lg cs-btn--block lg-submit" disabled={isSubmitting}>
              <LogIn size={16} aria-hidden="true" /> {isSubmitting ? 'Přihlašuji…' : 'Přihlásit se'}
            </button>
          </form>

          {demoEnabled && (
            <div className="lg-demo">
              <div className="lg-or" aria-hidden="true"><span>nebo</span></div>
              <button type="button" className="cs-btn cs-btn--secondary cs-btn--lg cs-btn--block" onClick={openDemo} disabled={demoBusy} data-testid="open-demo" aria-describedby="lg-demo-hint">
                {demoBusy ? 'Otevírám demo…' : 'Otevřít demo'}
              </button>
              <p id="lg-demo-hint" className="lg-hint">Bez registrace · ukázková data · jen ke čtení</p>
            </div>
          )}

          {DevLoginButton && <DevLoginButton onError={setError} />}

          {oauthEnabled && (
            <div className="lg-demo">
              <div className="lg-or" aria-hidden="true"><span>nebo</span></div>
              <div className="lg-oauth">
                <button type="button" className="cs-btn cs-btn--secondary" onClick={() => handleOAuthLogin('google')}>Google</button>
                <button type="button" className="cs-btn cs-btn--secondary" onClick={() => handleOAuthLogin('github')}>GitHub</button>
              </div>
            </div>
          )}

          {registerEnabled && <p className="lg-hint">Nemáte účet? <Link href="/register">Zaregistrujte se</Link></p>}
        </main>

        <footer className="lg-foot">
          <span>© {new Date().getFullYear()} clearspace</span>
          <Link href="/about" className="lg-foot__link">O aplikaci</Link>
          <Link href="/privacy" className="lg-foot__link" data-testid="privacy-link">Ochrana osobních údajů</Link>
          <div role="radiogroup" aria-label="Vzhled" className="lg-modes" onKeyDown={onModeKey} data-testid="login-appearance">
            {MODES.map(({ value, label, Icon }) => (
              <button key={value} type="button" role="radio" aria-checked={theme === value} tabIndex={theme === value ? 0 : -1} aria-label={label} title={label}
                className="lg-mode" data-mode={value} onClick={() => setTheme(value)}>
                <Icon size={14} aria-hidden="true" />
              </button>
            ))}
          </div>
        </footer>
      </div>
    </div>
  );
}

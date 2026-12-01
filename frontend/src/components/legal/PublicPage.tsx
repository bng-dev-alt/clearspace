import React from 'react';
import Link from 'next/link';

/** Shell of the public, statically readable pages (/about, /privacy, /portfolio): no login, no client JavaScript needed. */
export default function PublicPage({ label, title, lead, wide = false, children }: { label: string; title: string; lead?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={`app-container public-shell${wide ? ' public-shell--wide' : ''}`} style={{ backgroundColor: 'var(--bg-page)', minHeight: '100vh' }}>
      <header className="public-page-head">
        <Link href="/about" className="public-page-brand">clearspace<span>.</span></Link>
        <nav aria-label="Veřejné stránky" className="public-page-nav">
          <Link href="/about">O aplikaci</Link>
          <Link href="/portfolio">Případová studie</Link>
          <Link href="/privacy">Ochrana osobních údajů</Link>
          <Link href="/login">Přihlásit se</Link>
        </nav>
      </header>
      <InfoBody label={label} title={title} lead={lead} wide={wide}>{children}</InfoBody>
    </div>
  );
}

/** Hero + content column shared by the public pages and the in-app /informace view (FP-16, FP-17: one centred, constrained column). */
export function InfoBody({ label, title, lead, wide = false, children }: { label: string; title: string; lead?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <>
      <section className="app-hero public-page-hero">
        <div className="hero-content">
          <div className="hero-left">
            <span className="hero-team-label">{label}</span>
            <h1 className="hero-title">{title}</h1>
            {lead && <p className="hero-desc">{lead}</p>}
          </div>
          <div className="hero-right" />
        </div>
      </section>
      <main id="mg-content" className={`settings-page public-page${wide ? ' public-page-wide' : ''}`}>{children}</main>
    </>
  );
}

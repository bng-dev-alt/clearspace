'use client';

import React from 'react';
import Link from 'next/link';
import { LayoutDashboard, Sparkles, Users } from 'lucide-react';
import ModalShell from '../ui/ModalShell';
import './demo-welcome.css';

/**
 * RUN 02: the public demo's introduction (composition after MicroCRM v1.2.0 `components/demo/demo-welcome.tsx`, 869997c; ClearSpace
 * content and tokens). Shown by DemoFlag once per visitor session. Every claim must stay true for the read-only demo visitor: only
 * implemented features, no live AI. Focus, Esc, backdrop and the phone sheet come from ModalShell.
 */
const SECTIONS = [
  { Icon: LayoutDashboard, title: 'Každodenní práce', text: 'Přehled dne s úkoly po termínu a prioritami, nástěnky projektů a kalendář termínů a porad.' },
  { Icon: Sparkles, title: 'Porady a AI', text: 'U porad najdete zapsaná rozhodnutí, úkoly a rizika. Asistent z nich a z úkolů odpovídá, připraví vás na poradu a ukáže zdroje.' },
  { Icon: Users, title: 'Týmová spolupráce', text: 'Role vlastník, správce, editor a čtenář, řešitelé úkolů, komentáře se zmínkami a historie aktivity.' },
];

export default function DemoWelcome({ onClose }: { onClose: () => void }) {
  return (
    <ModalShell isOpen onClose={onClose} title="Vítejte v demu ClearSpace" className="dw" testId="demo-welcome">
      <p className="dw-lead">Týmový pracovní prostor, kde je na jednom místě vidět, co hoří, kdo to má na starosti a na čem se tým dohodl.</p>
      <p className="dw-data">Všechna data v demu jsou smyšlená. Ukázkové projekty jsou jen ke čtení.</p>
      <ul className="dw-list">
        {SECTIONS.map(({ Icon, title, text }) => (
          <li key={title}>
            <Icon size={20} strokeWidth={1.6} aria-hidden="true" />
            <h3>{title}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ul>
      <p className="dw-note">Asistent v demu nevolá živou AI. Odpovědi se počítají z ukázkových dat, ukázky interpretace AI i shrnutí porad jsou předem připravené a konverzace se neukládá.</p>
      <div className="dw-actions">
        <Link href="/informace" onClick={onClose} className="cs-btn cs-btn--secondary">O aplikaci</Link>
        <button type="button" className="cs-btn cs-btn--primary" onClick={onClose} data-autofocus>Prozkoumat demo</button>
      </div>
    </ModalShell>
  );
}

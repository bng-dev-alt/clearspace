'use client';

import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CheckCircle2, CircleDashed, Clock, Trash2, CircleAlert } from 'lucide-react';
import type { OverviewStatus, ProjectOverview } from '../../lib/workspaceOverview';

/** FP-10 list view: one row per project, deterministic numbers only (no AI). The row opens the project; delete is a separate button. */

const STATUS_ICON: Record<OverviewStatus, typeof CheckCircle2> = {
  healthy: CheckCircle2, attention: CircleAlert, risk: AlertTriangle, nodata: CircleDashed,
};

const fmtDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });
const fmtRel = (iso: string) => {
  const d = new Date(iso);
  return d.toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' }) + ' ' + d.toLocaleTimeString('cs-CZ', { hour: 'numeric', minute: '2-digit' });
};

export function StatusTag({ row }: { row: ProjectOverview }) {
  const Icon = STATUS_ICON[row.status];
  return (
    <span className={`pl-status pl-status--${row.status}`} title={row.statusReason}>
      <Icon size={13} aria-hidden="true" /> {row.statusLabel}
    </span>
  );
}

export function ProgressCell({ row }: { row: ProjectOverview }) {
  if (row.progress === null) return <span className="pl-muted">Bez úkolů</span>;
  return (
    <span className="pl-progress" title={`${row.done} z ${row.total} aktivních úkolů je ve sloupci s rolí Hotovo`}>
      <span className="pl-progress__bar" aria-hidden="true"><span style={{ width: `${row.progress}%` }} /></span>
      <span className="pl-progress__num">{row.progress} %</span>
      <span className="pl-muted pl-progress__count">{row.done}/{row.total}</span>
    </span>
  );
}

export function DeadlineCell({ row }: { row: ProjectOverview }) {
  if (!row.nextDue) return <span className="pl-muted">Žádný otevřený úkol s termínem</span>;
  return (
    <span className="pl-due">
      <span className={row.nextDue.overdue ? 'pl-due__date is-overdue' : 'pl-due__date'}>
        {row.nextDue.overdue && <AlertTriangle size={12} aria-hidden="true" />} {fmtDate(row.nextDue.date)}
      </span>
      <span className="pl-muted pl-due__label">
        nejbližší termín úkolu{row.overdue > 0 ? ` · ${row.overdue} po termínu` : ''}
      </span>
    </span>
  );
}

export default function ProjectList({
  rows, statsReady, onDelete, canDelete,
}: {
  rows: ProjectOverview[];
  /** false = numbers are still loading or failed: cells show a placeholder, never zeros. */
  statsReady: boolean;
  onDelete: (row: ProjectOverview) => void;
  canDelete: (row: ProjectOverview) => boolean;
}) {
  const router = useRouter();
  const open = (e: React.MouseEvent, id: string) => {
    // the row is a convenience target; buttons and links inside it act on their own
    if ((e.target as HTMLElement).closest('button, a')) return;
    router.push(`/projects/${id}`);
  };
  const pending = <span className="pl-muted" aria-label="Načítání">…</span>;
  return (
    <table className="pl-table" data-testid="project-list">
      <caption className="sr-only">Projekty, ke kterým máte přístup</caption>
      <thead>
        <tr>
          <th scope="col">Projekt</th>
          <th scope="col">Postup</th>
          <th scope="col">Stav</th>
          <th scope="col">Termín</th>
          <th scope="col">Poslední změna</th>
          <th scope="col"><span className="sr-only">Akce</span></th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className="pl-row" onClick={(e) => open(e, r.id)} data-testid={`project-row-${r.id}`}>
            <th scope="row" className="pl-name">
              <Link href={`/projects/${r.id}`} data-testid={`project-link-${r.id}`}>{r.name}</Link>
              {r.createdAt && <span className="pl-muted pl-created"><Clock size={11} aria-hidden="true" /> založen {fmtDate(r.createdAt)}</span>}
            </th>
            <td data-label="Postup">{statsReady ? <ProgressCell row={r} /> : pending}</td>
            <td data-label="Stav">{statsReady ? <StatusTag row={r} /> : pending}</td>
            <td data-label="Termín">{statsReady ? <DeadlineCell row={r} /> : pending}</td>
            <td data-label="Poslední změna">{statsReady ? (r.lastActivity ? <span className="pl-mono">{fmtRel(r.lastActivity)}</span> : <span className="pl-muted">–</span>) : pending}</td>
            <td className="pl-actions">
              {canDelete(r) && (
                <button type="button" className="pl-icon-btn" onClick={() => onDelete(r)} title="Odstranit projekt"
                  aria-label={`Odstranit projekt ${r.name}`} data-testid={`delete-project-btn-${r.id}`}>
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

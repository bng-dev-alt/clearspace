'use client';

import React, { useCallback, useId, useState } from 'react';
import { CalendarDays, ChevronDown, HardDrive, Mail, Paperclip } from 'lucide-react';
import TaskResourcesSection from './TaskResourcesSection';
import DriveLinksPanel from '../drive/DriveLinksPanel';
import GmailLinksPanel from '../gmail/GmailLinksPanel';
import CalendarLinksPanel from '../calendar/CalendarLinksPanel';

type Key = 'attachments' | 'drive' | 'gmail' | 'calendar';

interface Props {
  taskId: string;
  cardTitle: string;
  uploadedBy: string;
  onAddSubtaskToChecklist: (text: string) => void;
  /** Drive / Gmail / Calendar sections exist only with a backend project (as before). */
  projectId?: string;
  showGoogle: boolean;
  canEdit: boolean;
  returnTo?: string;
}

/**
 * "Připojené zdroje": the four resource sections of the task detail under one heading, each an independent disclosure.
 * The sections stay mounted while collapsed (hidden), so each reports its own count from the one request it already made when the task
 * opened — expanding or collapsing never starts a request. Empty = collapsed, with resources = expanded, until the user decides; a section
 * that had resources stays open when its last one is removed (the empty message and the add action stay where the user is looking).
 * The parent keys this component by task id, so the choices never leak into another task.
 */
export default function ConnectedResources({ taskId, cardTitle, uploadedBy, onAddSubtaskToChecklist, projectId, showGoogle, canEdit, returnTo }: Props) {
  const uid = useId();
  const [counts, setCounts] = useState<Partial<Record<Key, number>>>({});
  const [chosen, setChosen] = useState<Partial<Record<Key, boolean>>>({});
  const [hadAny, setHadAny] = useState<Partial<Record<Key, boolean>>>({});
  const report = useCallback((k: Key, n: number) => {
    setCounts((p) => (p[k] === n ? p : { ...p, [k]: n }));
    if (n > 0) setHadAny((p) => (p[k] ? p : { ...p, [k]: true }));
  }, []);
  const onAttachments = useCallback((n: number) => report('attachments', n), [report]);
  const onDrive = useCallback((n: number) => report('drive', n), [report]);
  const onGmail = useCallback((n: number) => report('gmail', n), [report]);
  const onCalendar = useCallback((n: number) => report('calendar', n), [report]);

  const sections: { key: Key; title: string; icon: React.ReactNode; node: React.ReactNode }[] = [
    { key: 'attachments', title: 'Přílohy', icon: <Paperclip size={14} aria-hidden="true" />,
      node: <TaskResourcesSection taskId={taskId} cardTitle={cardTitle} uploadedBy={uploadedBy} onAddSubtaskToChecklist={onAddSubtaskToChecklist} embedded onCount={onAttachments} /> },
    ...(showGoogle && projectId ? [
      { key: 'drive' as Key, title: 'Google Disk', icon: <HardDrive size={14} aria-hidden="true" />,
        node: <DriveLinksPanel projectId={projectId} cardId={taskId} canEdit={canEdit} returnTo={returnTo ?? `/projects/${projectId}`} embedded onCount={onDrive} /> },
      { key: 'gmail' as Key, title: 'E-maily', icon: <Mail size={14} aria-hidden="true" />,
        node: <GmailLinksPanel projectId={projectId} cardId={taskId} canEdit={canEdit} returnTo={returnTo ?? `/projects/${projectId}`} embedded onCount={onGmail} /> },
      { key: 'calendar' as Key, title: 'Události', icon: <CalendarDays size={14} aria-hidden="true" />,
        node: <CalendarLinksPanel projectId={projectId} cardId={taskId} canEdit={canEdit} returnTo={returnTo ?? `/projects/${projectId}`} embedded onCount={onCalendar} /> },
    ] : []),
  ];

  return (
    <section className="res-group" aria-labelledby={`${uid}-h`} data-testid="connected-resources">
      <h3 id={`${uid}-h`} className="drawer-section-title">Připojené zdroje</h3>
      <div className="res-list">
        {sections.map(({ key, title, icon, node }) => {
          const count = counts[key];
          const open = chosen[key] ?? (hadAny[key] ?? false);
          return (
            <div key={key} className="res-item" data-open={open ? 'true' : 'false'} data-testid={`resources-${key}`}>
              <h4 className="res-head">
                <button type="button" id={`${uid}-${key}-b`} className="res-toggle" aria-expanded={open} aria-controls={`${uid}-${key}-p`}
                  onClick={() => setChosen((p) => ({ ...p, [key]: !open }))} data-testid={`resources-toggle-${key}`}>
                  <span className="res-toggle-main">{icon}<span className="res-title">{title}</span><span className="res-count" data-testid={`resources-count-${key}`}>{count ?? '…'}</span></span>
                  <ChevronDown size={16} className="res-chevron" aria-hidden="true" />
                </button>
              </h4>
              <div id={`${uid}-${key}-p`} role="region" aria-labelledby={`${uid}-${key}-b`} className="res-body" hidden={!open}>{node}</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

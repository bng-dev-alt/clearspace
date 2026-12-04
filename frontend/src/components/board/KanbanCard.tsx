import React from 'react';
import { readableOn } from '../../lib/color';
import { Archive, Calendar, MoreHorizontal } from 'lucide-react';
import { Card } from '../../types/kanban';
import { translatePriority, getPriorityColor } from '../../utils/kanban';

interface KanbanCardProps {
  card: Card;
  columnId: string;
  isDragging: boolean;
  landed?: boolean;
  onDragStart: (e: React.DragEvent, cardId: string, columnId: string) => void;
  onDragEnd: () => void;
  onEdit: (columnId: string, card: Card) => void;
  onDelete: (columnId: string, cardId: string) => void;
}

function KanbanCard({
  card, columnId, isDragging, landed,
  onDragStart, onDragEnd, onEdit, onDelete,
}: KanbanCardProps) {
  return (
    <div
      className={`card${isDragging ? ' dragging' : ''}${landed ? ' card--landed' : ''}`}
      draggable
      onDragStart={(e) => onDragStart(e, card.id, columnId)}
      onDragEnd={onDragEnd}
      onClick={() => onEdit(columnId, card)}
      // RUN 13 (WCAG 2.1.1): the card opens from the keyboard too; only when the card itself has focus (not the archive button)
      tabIndex={0}
      aria-keyshortcuts="Enter"
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        onEdit(columnId, card);
      }}
      data-testid={`card-${card.id}`}
    >
      <button
        type="button"
        className="card-delete-btn"
        onClick={(e) => { e.stopPropagation(); onDelete(columnId, card.id); }}
        aria-label={`Archivovat kartu: ${card.title}`}
        title="Archivovat"
        data-testid={`delete-card-${card.id}`}
      >
        <Archive size={14} />
      </button>

      <div className="card-drag-handle" aria-hidden="true">
        <MoreHorizontal size={14} />
      </div>

      <h4 className="card-title">{card.title}</h4>
      {card.details && <p className="card-details">{card.details}</p>}

      {(card.tag || card.priority) && (
        <div className="card-meta-row">
          {card.tag && <span className="card-meta-tag">{card.tag}</span>}
          {card.tag && card.priority && <span className="card-meta-sep" aria-hidden="true" />}
          {card.priority && (
            <span className="card-meta-priority">
              <span
                className="priority-indicator-dot"
                style={{ backgroundColor: getPriorityColor(card.priority) }}
              />
              {translatePriority(card.priority)}
            </span>
          )}
        </div>
      )}

      <div className="card-footer-row">
        {card.dueDate && (
          <span className="card-due-date" title="Termín splnění">
            <Calendar size={10} className="calendar-icon" />
            {card.dueDate}
          </span>
        )}
        {/* Overlapping avatars of assigned members */}
        {card.assignees && card.assignees.length > 0 ? (
          <div className="card-assignee-group" style={{ display: 'flex', alignItems: 'center' }}>
            {card.assignees.slice(0, 3).map((member, index) => (
              <div
                key={member.id || index}
                className="card-assignee-avatar"
                style={{
                  backgroundColor: member.avatarColor,
                  marginLeft: index > 0 ? '-8px' : '0px',
                  zIndex: 5 - index,
                  width: '24px',
                  height: '24px',
                  borderRadius: '50%',
                  color: readableOn(member.avatarColor),
                  fontSize: '0.65rem',
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  border: '1.5px solid var(--bg-card)',
                  transition: 'transform 0.2s',
                  userSelect: 'none',
                }}
                title={member.fullName}
                data-testid={`card-avatar-${member.id}`}
              >
                {member.initials}
              </div>
            ))}
            {card.assignees.length > 3 && (
              <div
                className="card-assignee-avatar-more"
                style={{
                  backgroundColor: 'var(--border-color)',
                  marginLeft: '-8px',
                  zIndex: 1,
                  width: '24px',
                  height: '24px',
                  borderRadius: '50%',
                  color: 'var(--dark-navy)',
                  fontSize: '0.65rem',
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  border: '1.5px solid var(--bg-card)',
                  userSelect: 'none',
                }}
                title={card.assignees.slice(3).map(m => m.fullName).join(', ')}
                data-testid="card-avatar-more"
              >
                +{card.assignees.length - 3}
              </div>
            )}
          </div>
        ) : card.assignee ? (
          <div
            className="card-assignee-initials"
            style={{ backgroundColor: card.assignee.color }}
            title={card.assignee.name}
            data-testid="card-assignee-legacy"
          >
            {card.assignee.initials}
          </div>
        ) : (
          <div className="card-assignee-unassigned" title="Nepřiřazeno" aria-label="Nepřiřazeno" role="img" />
        )}
      </div>
    </div>
  );
}

export default React.memo(KanbanCard);


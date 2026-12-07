'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useConfirm } from '../../../components/ui/useConfirm';
import { plural } from '../../../lib/plural';
import { DialogFocus } from '../../../components/ui/useDialogFocus';
import { preloadable, usePreloadOnIdle } from '../../../lib/preloadable';
import { useParams, useRouter } from 'next/navigation';
import Navbar from '../../../components/layout/Navbar';
import HeroSection from '../../../components/layout/HeroSection';
import Toolbar from '../../../components/toolbar/Toolbar';
import StatsRow from '../../../components/toolbar/StatsRow';
import BoardPanel from '../../../components/board/BoardPanel';
import Column from '../../../components/board/Column';
import { ProjectCalendarView } from '../../../components/calendar/useProjectCalendarLayers';
import AddCardModal from '../../../components/AddCardModal';
import TaskDetailDrawer from '../../../components/board/TaskDetailDrawer';

// Zřídka otevírané AI modaly -- lazy load (menší initial bundle boardu)
const GenerateTasksModal = preloadable(() => import('../../../components/board/GenerateTasksModal'));
const GenerateSprintModal = preloadable(() => import('../../../components/board/GenerateSprintModal'));
const RiskAnalysisModal = preloadable(() => import('../../../components/board/RiskAnalysisModal'));
const ProjectIntelligenceDrawer = preloadable(() => import('../../../components/board/ProjectIntelligenceDrawer'));
const AiProjectManagerModal = preloadable(() => import('../../../components/board/AiProjectManagerModal'));
const AiDailyBriefModal = preloadable(() => import('../../../components/board/AiDailyBriefModal'));
const AiCapacityPlannerModal = preloadable(() => import('../../../components/board/AiCapacityPlannerModal'));
const GlobalSearchModal = preloadable(() => import('../../../components/search/GlobalSearchModal'));
const ProjectIntegrationsModal = preloadable(() => import('../../../components/hub/ProjectIntegrationsModal'));
import { hubService } from '../../../services/hubService';
const ActivityFeedDrawer = preloadable(() => import('../../../components/activity/ActivityFeedDrawer'));
const DriveLinksPanel = preloadable(() => import('../../../components/drive/DriveLinksPanel'));
const GmailLinksPanel = preloadable(() => import('../../../components/gmail/GmailLinksPanel'));
const CalendarLinksPanel = preloadable(() => import('../../../components/calendar/CalendarLinksPanel'));
import ModalShell from '../../../components/ui/ModalShell';
import { RETURN_TEXT } from '../../../components/drive/GoogleConnectionCard';
const ProjectDashboardView = preloadable(() => import('../../../components/dashboardStats/ProjectDashboardView'));
const AiVoiceCopilotBar = preloadable(() => import('../../../components/ai/AiVoiceCopilotBar'));

import { useKanbanBoard } from '../../../hooks/useKanbanBoard';
import { useDragAndDrop } from '../../../hooks/useDragAndDrop';
import { useColumnRename } from '../../../hooks/useColumnRename';
import { DEFAULT_TAGS } from '../../../constants/tags';
import { Card, Assignee, Column as ColumnType, TeamMember } from '../../../types/kanban';
import { kanbanService, Project } from '../../../services/kanbanService';
import { computeProjectIntelligence } from '../../../lib/projectIntelligence';
import ProjectMembersModal from '../../../components/board/ProjectMembersModal';
import ProjectTeamModal, { ROLE_LABEL } from '../../../components/collab/ProjectTeamModal';
import { useAuth } from '../../../hooks/useAuth';
import { hasSupabaseConfig } from '../../../lib/supabase';
import { FIELD_LABELS } from '../../../lib/collab/conflicts';
import type { Mentionable } from '../../../lib/collab/mentions';
import Link from 'next/link';
import { Plus, X, LayoutGrid, CalendarDays, LayoutDashboard, CalendarClock } from 'lucide-react';

export default function ProjectBoardPage() {
  // RUN 15.1: the views and drawers people open most are fetched while the browser is idle, so their first open is immediate
  usePreloadOnIdle(ProjectDashboardView.preload, ProjectIntelligenceDrawer.preload, ActivityFeedDrawer.preload, GlobalSearchModal.preload);
  const params = useParams();
  const router = useRouter();
  const projectId = params?.projectId as string;

  const [isHydrated, setIsHydrated] = useState(false);

  // Filtry, řazení, vyhledávání
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState('');
  const [selectedPriority, setSelectedPriority] = useState('');
  const [selectedAssignee, setSelectedAssignee] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('');
  const [selectedDueDateFilter, setSelectedDueDateFilter] = useState('');
  const [selectedHasChecklist, setSelectedHasChecklist] = useState('');
  const [selectedHasComments, setSelectedHasComments] = useState('');
  const [selectedArchivedFilter, setSelectedArchivedFilter] = useState('active');
  const [sortBy, setSortBy] = useState('');

  // Dynamický seznam štítků
  const [tags, setTags] = useState<string[]>(DEFAULT_TAGS);

  // Board hooky s kontextem projektu
  const {
    columns,
    workspaceMembers,
    teamMembers,
    error,
    syncError,
    addCard,
    editCard,
    deleteCard,
    moveCard,
    renameColumn,
    setColumnRole,
    addColumn,
    deleteColumn,
    moveColumn,
    reorderColumns,
    addChecklistItem,
    toggleChecklistItem,
    updateChecklistItemText,
    deleteChecklistItem,
    addComment,
    editComment,
    deleteComment,
    addActivity,
    totalTasks,
    inProgressCount,
    completedCount,
    blockedCount,
    getProcessedColumns,
    setProjectMembers,
    myRole,
    canEdit,
    canManage,
    roster,
    syncStatus,
    accessRevoked,
    conflict,
    resolveConflict,
    reloadBoard,
    activeUsers,
    notice,
    dismissNotice,
  } = useKanbanBoard(projectId);

  // --- Collaboration (RUN 01) ---
  const { user } = useAuth();
  const mentionables: Mentionable[] = useMemo(
    () => roster
      .filter((r) => r.member.profileId && r.member.profileId !== user?.id)
      .map((r) => ({ profileId: r.member.profileId!, name: r.member.fullName, initials: r.member.initials, color: r.member.avatarColor })),
    [roster, user?.id]
  );
  const readOnly = hasSupabaseConfig && !canEdit;
  const conflictText = conflict
    ? `Kolega mezitím změnil ${conflict.fields.map((f) => FIELD_LABELS[f]).join(', ')} úkolu „${conflict.theirs.title}“. Zobrazujeme jeho verzi; vaše změna uložena nebyla.`
    : null;
  // Viewer: board actions are no-ops (the database refuses them anyway; this just avoids dead clicks).
  const editOnly = <T extends unknown[]>(fn: (...args: T) => unknown) => (...args: T) => {
    if (!readOnly) fn(...args);
  };
  // RUN 11: the card's archive icon asks the same question as the task drawer (archive has no undo button in the UI)
  const [askArchive, archiveDialog] = useConfirm();
  const archiveCard = async (columnId: string, cardId: string) => {
    const title = columns.find((c) => c.id === columnId)?.cards.find((c) => c.id === cardId)?.title ?? 'úkol';
    if (await askArchive({ title: 'Archivovat úkol?', message: `Úkol „${title}“ zmizí z boardu a přesune se do archivu (filtr Archivované). Checklist, komentáře a přílohy zůstávají uložené.`, confirmLabel: 'Archivovat' })) deleteCard(columnId, cardId);
  };

  const {
    draggingCardId,
    draggedOverColumnId,
    landedCardId,
    handleDragStart,
    handleDragEnd,
    handleDragOverColumn,
    handleDrop,
  } = useDragAndDrop(readOnly ? () => {} : moveCard);

  const {
    editingColumnId,
    editNameText,
    setEditNameText,
    handleStartEdit,
    handleSave,
    handleKeyDown,
  } = useColumnRename(readOnly ? () => {} : renameColumn);

  // Modály
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [targetColumnId, setTargetColumnId] = useState<string | null>(null);

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [selectedCard, setSelectedCard] = useState<Card | null>(null);
  const [selectedCardColumnId, setSelectedCardColumnId] = useState<string | null>(null);

  const [project, setProject] = useState<Project | null>(null);
  const [isGenerateModalOpen, setIsGenerateModalOpen] = useState(false);
  const [isSprintPlannerOpen, setIsSprintPlannerOpen] = useState(false);
  const [isRiskAnalysisOpen, setIsRiskAnalysisOpen] = useState(false);
  const [isIntelligenceOpen, setIsIntelligenceOpen] = useState(false);
  const [isAiPmOpen, setIsAiPmOpen] = useState(false);
  const [isDailyBriefOpen, setIsDailyBriefOpen] = useState(false);
  const [isCapacityPlannerOpen, setIsCapacityPlannerOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isActivityFeedOpen, setIsActivityFeedOpen] = useState(false);
  // RUN 02: project files (Google Drive). Google's redirect back lands here with ?google=<outcome>.
  const [isFilesOpen, setIsFilesOpen] = useState(false);
  // RUN 07: project communication hub (Slack / Telegram). null = switched off on this server (no button, no tab).
  const [hubOn, setHubOn] = useState(false);
  const [isIntegrationsOpen, setIsIntegrationsOpen] = useState(false);
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    hubService.project(projectId).then((s) => { if (active) setHubOn(s !== null); }).catch(() => { if (active) setHubOn(false); });
    return () => { active = false; };
  }, [projectId]);
  const [filesNotice, setFilesNotice] = useState<string | null>(null);
  useEffect(() => {
    const outcome = new URLSearchParams(window.location.search).get('google');
    if (!outcome) return;
    window.history.replaceState(null, '', window.location.pathname);
    /* eslint-disable react-hooks/set-state-in-effect */
    setFilesNotice(RETURN_TEXT[outcome]?.text ?? null);
    setIsFilesOpen(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);
  const [isVoiceCopilotOpen, setIsVoiceCopilotOpen] = useState(false);

  // Global Keyboard shortcut listeners (Cmd+K for search, Cmd+Shift+V for Voice Copilot)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        setIsVoiceCopilotOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Ambientní zdraví projektu pro pulse chip v toolbaru a "chytré" dlaždice (deterministické).
  const intel = useMemo(() => computeProjectIntelligence(columns), [columns]);
  const intelHealth = intel.health;
  // RUN 11 (D4): one line of REAL facts under the project name (role, members, overdue from the same deterministic intelligence)
  const overdueFact = intel.insights.find((i) => i.id === 'overdue')?.fact;
  const projectFacts = [
    myRole ? `Vaše role: ${ROLE_LABEL[myRole]}` : null,
    roster.length > 0 ? `${roster.length} ${plural(roster.length, 'člen', 'členové', 'členů')}` : null,
    overdueFact ?? null,
  ];

  // Klávesová zkratka ⌘I / Ctrl+I otevře Project Intelligence.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'i' || e.key === 'I')) {
        e.preventDefault();
        setIsIntelligenceOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const [isHeroHidden, setIsHeroHidden] = useState(false);
  // Výběr členů projektu (řádek avatarů). Správa identit workspace je na /team.
  const [isProjectMembersModalOpen, setIsProjectMembersModalOpen] = useState(false);

  // Přepínač zobrazení projektu: kanban board vs kalendář vs dashboard (per-projekt)
  const [viewMode, setViewMode] = useState<'board' | 'calendar' | 'dashboard'>('board');
  const [calendarMonth, setCalendarMonth] = useState(() => new Date());

  const changeViewMode = useCallback((mode: 'board' | 'calendar' | 'dashboard') => {
    setViewMode(mode);
    if (typeof window !== 'undefined') {
      localStorage.setItem('board_view_mode', mode);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsHydrated(true);
    }, 0);
    if (typeof window !== 'undefined') {
      // Na mobilu je hero výchozí sbalené -- jinak board začíná až pod ohybem.
      // Jakmile si uživatel jednou zvolí, jeho volba má přednost na všech
      // šířkách (proto se testuje na null, ne na 'false').
      const stored = localStorage.getItem('hide_hero_section');
      const hidden =
        stored === null ? window.matchMedia('(max-width: 767px)').matches : stored === 'true';
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsHeroHidden(hidden);
    }
    return () => clearTimeout(timer);
  }, []);

  // FP-13: an explicit ?view= deep link wins (and becomes the stored choice, like a click on the tab); otherwise the stored choice;
  // with nothing stored the project opens on 03.1 Přehled.
  useEffect(() => {
    const isView = (v: string | null): v is 'board' | 'calendar' | 'dashboard' => v === 'board' || v === 'calendar' || v === 'dashboard';
    const sp = new URLSearchParams(window.location.search);
    const fromUrl = sp.get('view');
    let stored: string | null = null;
    try { stored = localStorage.getItem('board_view_mode'); } catch { /* storage blocked */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading the URL / stored preference after hydration
    setViewMode(isView(fromUrl) ? fromUrl : isView(stored) ? stored : 'dashboard');
    if (isView(fromUrl)) {
      try { localStorage.setItem('board_view_mode', fromUrl); } catch { /* storage blocked */ }
      sp.delete('view');
      window.history.replaceState(null, '', window.location.pathname + (sp.toString() ? `?${sp}` : ''));
    }
  }, [projectId]);

  // Column management states
  const [isAddColumnModalOpen, setIsAddColumnModalOpen] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [columnToDelete, setColumnToDelete] = useState<ColumnType | null>(null);
  const [transferColumnId, setTransferColumnId] = useState<string>('');

  // Column drag and drop
  const handleColumnDragStart = (e: React.DragEvent, colId: string) => {
    e.dataTransfer.setData('text/column-id', colId);
  };

  const handleColumnDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('text/column-id')) {
      e.preventDefault();
    }
  };

  const handleColumnDrop = async (e: React.DragEvent, targetColId: string) => {
    e.preventDefault();
    const sourceColId = e.dataTransfer.getData('text/column-id');
    if (!sourceColId || sourceColId === targetColId) return;

    const sourceIndex = columns.findIndex((c) => c.id === sourceColId);
    const targetIndex = columns.findIndex((c) => c.id === targetColId);
    if (sourceIndex === -1 || targetIndex === -1) return;

    const updated = [...columns];
    const [moved] = updated.splice(sourceIndex, 1);
    updated.splice(targetIndex, 0, moved);

    await reorderColumns(updated);
  };

  // Add Column Submit
  const handleAddColumnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName.trim()) return;
    await addColumn(newColName.trim());
    setNewColName('');
    setIsAddColumnModalOpen(false);
  };

  // Initiate Delete Column
  const handleInitiateDeleteColumn = (colId: string) => {
    const col = columns.find((c) => c.id === colId);
    if (!col) return;

    if (col.cards.length > 0) {
      setColumnToDelete(col);
      const otherCols = columns.filter((c) => c.id !== colId);
      if (otherCols.length > 0) {
        setTransferColumnId(otherCols[0].id);
      } else {
        setTransferColumnId('');
      }
    } else {
      deleteColumn(colId);
    }
  };

  // Confirm Delete Column
  const handleConfirmDeleteColumn = async () => {
    if (!columnToDelete) return;
    await deleteColumn(columnToDelete.id, transferColumnId || undefined);
    setColumnToDelete(null);
    setTransferColumnId('');
  };

  const handleImportGeneratedTasks = useCallback(
    (
      tasksToAdd: {
        title: string;
        details: string;
        priority: 'Low' | 'Medium' | 'High' | '';
        checklist: string[];
        columnName: string;
      }[],
      cardIdsToDelete: string[]
    ) => {
      // 1. Smazat staré úkoly při nahrazení (Replace)
      cardIdsToDelete.forEach((cardId) => {
        const col = columns.find((c) => c.cards.some((card) => card.id === cardId));
        if (col) {
          deleteCard(col.id, cardId);
        }
      });

      // 2. Vytvořit nové úkoly
      tasksToAdd.forEach((task) => {
        let col = columns.find(
          (c) => c.name.trim().toLowerCase() === task.columnName.trim().toLowerCase()
        );
        if (!col && columns.length > 0) {
          col = columns[0];
        }

        if (col) {
          const newCard = addCard(
            col.id,
            task.title,
            task.details,
            undefined, // tag
            task.priority || undefined, // priority
            undefined, // assignee
            undefined // dueDate
          );

          if (task.checklist && task.checklist.length > 0 && newCard) {
            task.checklist.forEach((itemText) => {
              addChecklistItem(col!.id, newCard.id, itemText);
            });
          }

          if (newCard) {
            addActivity(col.id, newCard.id, 'Generated by AI');
          }
        }
      });
    },
    [columns, addCard, deleteCard, addChecklistItem, addActivity]
  );



  useEffect(() => {
    async function loadProjectDetails() {
      if (!projectId) return;
      try {
        const data = await kanbanService.fetchProjectById(projectId);
        setProject(data);
        // V1.2 (FP-08): "02 Board" reopens the last project -- remember it only when it really is accessible, forget it otherwise
        if (typeof window !== 'undefined') {
          if (data) localStorage.setItem('last_opened_project_id', projectId);
          else if (localStorage.getItem('last_opened_project_id') === projectId) localStorage.removeItem('last_opened_project_id');
        }
      } catch (err) {
        console.error('Failed to load project details:', err);
      }
    }
    loadProjectDetails();
  }, [projectId]);

  const handleOpenAddModal = (columnId: string) => {
    setTargetColumnId(columnId);
    setIsModalOpen(true);
  };

  // RUN 02: the assistant's "Vytvořit úkol" opens THIS existing dialog prefilled (?newTask=&newTaskDetails=); the user confirms, the insert
  // is the normal RLS-checked one. Viewers (read-only) never get the dialog.
  const [prefill, setPrefill] = useState<{ title: string; details: string } | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined' || readOnly || !columns.length) return;
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get('newTask');
    if (!t) return;
    const details = sp.get('newTaskDetails') ?? '';
    sp.delete('newTask'); sp.delete('newTaskDetails');
    window.history.replaceState(null, '', window.location.pathname + (sp.toString() ? `?${sp}` : ''));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time deep link
    setPrefill({ title: t.slice(0, 200), details: details.slice(0, 2000) });
    setTargetColumnId(columns[0].id);
    setIsModalOpen(true);
  }, [readOnly, columns]);

  const handleOpenGeneralAddModal = useCallback(() => {
    if (readOnly) return;
    const toDoCol = columns[0]?.id || `${projectId}-column-1`;
    setTargetColumnId(toDoCol);
    setIsModalOpen(true);
  }, [columns, projectId, readOnly]);

  const handleAddCardSubmit = (
    title: string,
    details: string,
    tag?: string,
    priority?: 'Low' | 'Medium' | 'High',
    assignee?: Assignee,
    dueDate?: string,
    assignees?: TeamMember[]
  ) => {
    if (!targetColumnId) return;
    addCard(targetColumnId, title, details, tag, priority, assignee, dueDate, assignees);
    setTargetColumnId(null);
  };

  const handleOpenDrawer = (columnId: string, card: Card) => {
    setSelectedCardColumnId(columnId);
    setSelectedCard(card);
    setIsDrawerOpen(true);
  };

  const handleCloseDrawer = useCallback(() => {
    setIsDrawerOpen(false);
    setSelectedCard(null);
    setSelectedCardColumnId(null);
  }, []);

  const handleMoveCard = (cardId: string, sourceColId: string, destColId: string) => {
    moveCard(cardId, sourceColId, destColId);
    setSelectedCardColumnId(destColId);
  };

  // FP-06.06: the rail's project layer links here from other pages; ?panel=intelligence opens Project Intelligence once.
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('panel') !== 'intelligence') return;
    sp.delete('panel');
    window.history.replaceState(null, '', window.location.pathname + (sp.toString() ? `?${sp}` : ''));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsIntelligenceOpen(true);
  }, [projectId]);

  // Deep link from a notification / activity: /projects/<id>?task=<cardId> opens that task once loaded.
  const [pendingTaskId, setPendingTaskId] = useState<string | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const id = new URLSearchParams(window.location.search).get('task');
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (id) setPendingTaskId(id);
  }, [projectId]);
  useEffect(() => {
    if (!pendingTaskId) return;
    const col = columns.find((c) => c.cards.some((card) => card.id === pendingTaskId));
    const card = col?.cards.find((c) => c.id === pendingTaskId);
    if (col && card) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedCardColumnId(col.id);
      setSelectedCard(card);
      setIsDrawerOpen(true);
      setPendingTaskId(null);
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, [pendingTaskId, columns]);

  const openCardById = useCallback((cardId: string) => {
    const col = columns.find((c) => c.cards.some((card) => card.id === cardId));
    const card = col?.cards.find((c) => c.id === cardId);
    if (col && card) {
      setSelectedCardColumnId(col.id);
      setSelectedCard(card);
      setIsDrawerOpen(true);
    }
  }, [columns]);

  // The open task moved to another column (a colleague dragged it): follow it.
  useEffect(() => {
    if (!selectedCard || !selectedCardColumnId) return;
    const col = columns.find((c) => c.cards.some((card) => card.id === selectedCard.id));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (col && col.id !== selectedCardColumnId) setSelectedCardColumnId(col.id);
  }, [columns, selectedCard, selectedCardColumnId]);

  const getSelectedCardFromColumns = () => {
    if (!selectedCard || !selectedCardColumnId) return null;
    const col = columns.find((c) => c.id === selectedCardColumnId);
    return col?.cards.find((c) => c.id === selectedCard.id) || null;
  };


  const getTargetColumnName = () => {
    const col = columns.find((c) => c.id === targetColumnId);
    return col ? col.name : '';
  };

  useEffect(() => {
    const handleGlobalShortcuts = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isTyping = 
        target.tagName === 'INPUT' || 
        target.tagName === 'TEXTAREA' || 
        target.isContentEditable ||
        target.tagName === 'SELECT';

      // Ctrl/Cmd + Enter -> Blur active element to save changes
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        return;
      }

      if (isTyping) {
        if (e.key === 'Escape') {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          handleCloseDrawer();
          setIsModalOpen(false);
        }
        return;
      }

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        handleOpenGeneralAddModal();
      } else if (e.key === '/') {
        e.preventDefault();
        const searchInput = document.querySelector('[data-testid="search-input"]') as HTMLInputElement;
        if (searchInput) {
          searchInput.focus();
          searchInput.select();
        }
      } else if (e.key === 'Escape') {
        handleCloseDrawer();
        setIsModalOpen(false);
      }
    };

    window.addEventListener('keydown', handleGlobalShortcuts);
    return () => window.removeEventListener('keydown', handleGlobalShortcuts);
  }, [columns, handleCloseDrawer, handleOpenGeneralAddModal]);

  const processedColumns = getProcessedColumns(
    searchQuery,
    {
      tag: selectedTag,
      priority: selectedPriority,
      assignee: selectedAssignee,
      status: selectedStatus,
      dueDateFilter: selectedDueDateFilter,
      hasChecklist: selectedHasChecklist,
      hasComments: selectedHasComments,
      archivedFilter: selectedArchivedFilter,
    },
    sortBy
  );

  return (
    <div className={`app-container${readOnly ? ' is-readonly' : ''}`} data-hydrated={isHydrated ? 'true' : 'false'}>
      {archiveDialog}
      {/* Board akce se na mobilu objeví v hamburger menu (na desktopu zůstávají v toolbaru). */}
      <Navbar
        boardActions={{
          onOpenIntelligence: () => setIsIntelligenceOpen(true),
          onNewTask: handleOpenGeneralAddModal,
          onOpenSearch: () => setIsSearchOpen(true),
          viewMode,
          onViewModeChange: changeViewMode,
        }}
      />
      <HeroSection
        projectName={project?.name || 'Projekt'}
        facts={projectFacts}
        onClose={() => {
          setIsHeroHidden(true);
          localStorage.setItem('hide_hero_section', 'true');
        }}
        isCollapsed={isHeroHidden}
      />

      <Toolbar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        selectedTag={selectedTag}
        onSelectTag={setSelectedTag}
        selectedPriority={selectedPriority}
        onSelectPriority={setSelectedPriority}
        selectedAssignee={selectedAssignee}
        onSelectAssignee={setSelectedAssignee}
        selectedStatus={selectedStatus}
        onSelectStatus={setSelectedStatus}
        selectedDueDateFilter={selectedDueDateFilter}
        onSelectDueDateFilter={setSelectedDueDateFilter}
        selectedHasChecklist={selectedHasChecklist}
        onSelectHasChecklist={setSelectedHasChecklist}
        selectedHasComments={selectedHasComments}
        onSelectHasComments={setSelectedHasComments}
        selectedArchivedFilter={selectedArchivedFilter}
        onSelectArchivedFilter={setSelectedArchivedFilter}
        sortBy={sortBy}
        onSortChange={setSortBy}
        tags={tags}
        columns={columns}
        onAddTag={(newTag) => setTags((prev) => [...prev, newTag])}
        onDeleteTag={(tagToDelete) => {
          setTags((prev) => prev.filter((t) => t !== tagToDelete));
          if (selectedTag === tagToDelete) {
            setSelectedTag('');
          }
         }}
        onNewTask={handleOpenGeneralAddModal}
        onOpenIntelligence={() => setIsIntelligenceOpen(true)}
        intelHealth={intelHealth}
        isHeroHidden={isHeroHidden}
        onToggleHero={() => {
          const newVal = !isHeroHidden;
          setIsHeroHidden(newVal);
          localStorage.setItem('hide_hero_section', String(newVal));
        }}
        teamMembers={teamMembers}
        onManageTeam={() => setIsProjectMembersModalOpen(true)}
        onOpenActivityFeed={() => setIsActivityFeedOpen(true)}
        onOpenFiles={hasSupabaseConfig && !accessRevoked ? () => setIsFilesOpen(true) : undefined}
        onOpenIntegrations={hubOn && !accessRevoked ? () => setIsIntegrationsOpen(true) : undefined}
        activeUsers={activeUsers}
        syncStatus={syncStatus}
      />

      {accessRevoked && (
        <div className="collab-notice collab-notice--warning" role="alert" data-testid="access-revoked">
          <span>K tomuto projektu už nemáte přístup. Vlastník vás mohl z projektu odebrat.</span>
          <div className="collab-notice-actions">
            <button type="button" className="cs-btn cs-btn--secondary cs-btn--sm" onClick={() => router.push('/projects')}>Zpět na projekty</button>
          </div>
        </div>
      )}

      {!accessRevoked && readOnly && myRole && (
        <div className="collab-notice" data-testid="readonly-notice">
          <span>Máte roli <strong>{ROLE_LABEL[myRole]}</strong>: projekt můžete číst, ale ne upravovat.</span>
        </div>
      )}

      {notice && !isDrawerOpen && (
        <div className="collab-notice collab-notice--warning" role="alert" data-testid="collab-notice">
          <span>{notice}</span>
          <div className="collab-notice-actions">
            <button type="button" className="cs-btn cs-btn--secondary cs-btn--sm" onClick={dismissNotice} data-testid="collab-notice-dismiss">Rozumím</button>
          </div>
        </div>
      )}

      {conflict && !(isDrawerOpen && selectedCard?.id === conflict.cardId) && (
        <div className="collab-notice collab-notice--warning" role="alert" data-testid="conflict-notice">
          <span>{conflictText}</span>
          <div className="collab-notice-actions">
            <button type="button" className="cs-btn cs-btn--secondary cs-btn--sm" onClick={() => resolveConflict('theirs')} data-testid="conflict-keep-theirs">Ponechat jejich verzi</button>
            <button type="button" className="cs-btn cs-btn--primary cs-btn--sm" onClick={() => resolveConflict('mine')} data-testid="conflict-use-mine">Přepsat mou verzí</button>
          </div>
        </div>
      )}

      {(error || syncError) && (
        <div style={{ margin: '0 3rem 1rem 3rem', padding: '0.75rem 1.25rem', backgroundColor: 'var(--danger-soft)', color: 'var(--danger)', borderRadius: '6px', fontSize: '0.8rem', fontWeight: 600 }}>
          {error || syncError}
        </div>
      )}

      {/* FP-06.04: the dashboard has its own (configurable) metric widgets -- no duplicate summary row above it */}
      {viewMode !== 'dashboard' && <StatsRow
        totalTasks={totalTasks}
        inProgressCount={inProgressCount}
        completedCount={completedCount}
        blockedCount={blockedCount}
        onOpenIntelligence={() => setIsIntelligenceOpen(true)}
      />}

      <div className="board-view-switch-row">
        <div className="view-switch" role="group" aria-label="Přepínač zobrazení">
          {/* FP-13 (RUN 15 numbering): 03.1 Přehled · 03.2 Board · 03.3 Kalendář · 03.4 Porady (numbers come from the CSS counter) */}
          <button
            type="button"
            className={`view-switch-btn ${viewMode === 'dashboard' ? 'active' : ''}`}
            onClick={() => changeViewMode('dashboard')}
            aria-pressed={viewMode === 'dashboard'}
            data-testid="view-switch-dashboard"
          >
            <LayoutDashboard size={14} />
            Přehled
          </button>
          <button
            type="button"
            className={`view-switch-btn ${viewMode === 'board' ? 'active' : ''}`}
            onClick={() => changeViewMode('board')}
            aria-pressed={viewMode === 'board'}
            data-testid="view-switch-board"
          >
            <LayoutGrid size={14} />
            Board
          </button>
          <button
            type="button"
            className={`view-switch-btn ${viewMode === 'calendar' ? 'active' : ''}`}
            onClick={() => changeViewMode('calendar')}
            aria-pressed={viewMode === 'calendar'}
            data-testid="view-switch-calendar"
          >
            <CalendarDays size={14} />
            Kalendář
          </button>
          <Link
            href={`/projects/${projectId}/meetings`}
            className="view-switch-btn"
            data-testid="view-switch-meetings"
          >
            <CalendarClock size={14} />
            Porady
          </Link>
        </div>
      </div>

      {viewMode === 'dashboard' ? (
        <ProjectDashboardView
          projectId={projectId}
          projectName={project?.name || 'Tento projekt'}
          columns={columns}
          teamMembers={teamMembers}
          userId={user?.id ?? null}
          onOpenCard={(_col, cardId) => openCardById(cardId)}
          onOpenIntelligence={() => setIsIntelligenceOpen(true)}
        />
      ) : viewMode === 'calendar' ? (
        <ProjectCalendarView
          projectId={projectId}
          canEdit={!readOnly}
          returnTo={`/projects/${projectId}`}
          columns={processedColumns}
          month={calendarMonth}
          onPrevMonth={() => setCalendarMonth((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1))}
          onNextMonth={() => setCalendarMonth((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1))}
          onToday={() => setCalendarMonth(new Date())}
          onCardClick={handleOpenDrawer}
        />
      ) : (
      <BoardPanel
        projectName={project?.name || 'Načítání projektu...'}
        showTitle={isHeroHidden}
      >
        {processedColumns.map((col, index) => (
          <Column
            key={col.id}
            column={col}
            draggedOverColumnId={draggedOverColumnId}
            draggingCardId={draggingCardId}
            landedCardId={landedCardId}
            editingColumnId={editingColumnId}
            editNameText={editNameText}
            onEditNameTextChange={setEditNameText}
            onStartEditColumn={editOnly(handleStartEdit)}
            onSaveColumnName={handleSave}
            onKeyDownColumnName={handleKeyDown}
            onOpenAddModal={editOnly(handleOpenAddModal)}
            onOpenEditModal={handleOpenDrawer}
            onDeleteCard={editOnly(archiveCard)}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onDragOverColumn={handleDragOverColumn}
            onDrop={handleDrop}
            onDeleteColumn={editOnly(handleInitiateDeleteColumn)}
            onMoveColumn={editOnly(moveColumn)}
            onSetColumnRole={editOnly(setColumnRole)}
            isFirst={index === 0}
            isLast={index === processedColumns.length - 1}
            onColumnDragStart={handleColumnDragStart}
            onColumnDragOver={handleColumnDragOver}
            onColumnDrop={editOnly(handleColumnDrop)}
          />
        ))}

        {!readOnly && (<div
          onClick={() => setIsAddColumnModalOpen(true)}
          style={{
            minWidth: '280px',
            width: '280px',
            height: '100px',
            backgroundColor: 'var(--surface)',
            border: '2px dashed var(--border-color)',
            borderRadius: '10px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            color: 'var(--gray-text)',
            fontSize: '0.85rem',
            fontWeight: 700,
            gap: '0.5rem',
            transition: 'all 0.2s',
            flexShrink: 0,
            marginTop: '0.5rem'
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = 'var(--purple-secondary)';
            e.currentTarget.style.color = 'var(--purple-secondary)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = 'var(--border-color)';
            e.currentTarget.style.color = 'var(--gray-text)';
          }}
          data-testid="add-column-board-btn"
        >
          <Plus size={16} />
          Přidat sloupec
        </div>)}
      </BoardPanel>
      )}

      {isModalOpen && (
        <AddCardModal
          isOpen={isModalOpen}
          onClose={() => { setIsModalOpen(false); setPrefill(null); }}
          onSubmit={(...a: Parameters<typeof handleAddCardSubmit>) => { setPrefill(null); handleAddCardSubmit(...a); }}
          columnName={getTargetColumnName()}
          availableTags={tags}
          teamMembers={teamMembers}
          initialTitle={prefill?.title}
          initialDetails={prefill?.details}
        />
      )}

      {isDrawerOpen && selectedCard && selectedCardColumnId && (
        <TaskDetailDrawer
          key={selectedCard.id}
          isOpen={isDrawerOpen}
          onClose={handleCloseDrawer}
          card={getSelectedCardFromColumns()}
          columnId={selectedCardColumnId}
          columns={columns}
          availableTags={tags}
          teamMembers={teamMembers}
          onUpdateCard={editCard}
          onMoveCard={handleMoveCard}
          onDeleteCard={deleteCard}
          onAddChecklistItem={addChecklistItem}
          onToggleChecklistItem={toggleChecklistItem}
          onUpdateChecklistItemText={updateChecklistItemText}
          onDeleteChecklistItem={deleteChecklistItem}
          onAddComment={addComment}
          onAddActivity={addActivity}
          readOnly={readOnly}
          currentUserId={user?.id}
          canModerate={canManage}
          mentionables={mentionables}
          showChatConversation={hubOn}
          onEditComment={editComment}
          onDeleteComment={deleteComment}
          conflictText={conflict && conflict.cardId === selectedCard.id ? conflictText : null}
          onResolveConflict={resolveConflict}
          notice={notice}
          onDismissNotice={dismissNotice}
        />
      )}

      {isGenerateModalOpen && (
        <GenerateTasksModal
          isOpen={isGenerateModalOpen}
          onClose={() => setIsGenerateModalOpen(false)}
          projectName={project?.name || 'Můj Kanban Projekt'}
          columns={columns}
          existingTasks={columns.flatMap((c) => c.cards)}
          onImportTasks={handleImportGeneratedTasks}
        />
      )}

      {isSprintPlannerOpen && (
        <GenerateSprintModal
          isOpen={isSprintPlannerOpen}
          onClose={() => setIsSprintPlannerOpen(false)}
          projectName={project?.name || 'Můj Kanban Projekt'}
          existingTasks={columns.flatMap((c) => c.cards)}
        />
      )}

      {isAddColumnModalOpen && (
        <div className="modal-overlay" onClick={() => setIsAddColumnModalOpen(false)}>
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            data-testid="add-column-modal"
          >
            <DialogFocus />
            <div className="modal-header">
              <h2 className="modal-title">Přidat sloupec</h2>
              <button
                type="button"
                className="modal-close-btn"
                onClick={() => setIsAddColumnModalOpen(false)}
                aria-label="Zavřít okno"
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleAddColumnSubmit}>
              <div className="modal-body">
                <div className="form-group">
                  <label htmlFor="new-column-name" className="form-label">
                    Název sloupce *
                  </label>
                  <input
                    id="new-column-name"
                    type="text"
                    className="form-input"
                    placeholder="Zadejte název nového sloupce"
                    value={newColName}
                    onChange={(e) => setNewColName(e.target.value)}
                    autoFocus
                    required
                    data-testid="new-column-name-input"
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-cancel"
                  onClick={() => setIsAddColumnModalOpen(false)}
                >
                  Zrušit
                </button>
                <button type="submit" className="btn btn-submit" data-testid="new-column-submit-btn">
                  Vytvořit
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {columnToDelete && (
        <div className="modal-overlay" onClick={() => setColumnToDelete(null)}>
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            data-testid="delete-column-transfer-modal"
          >
            <DialogFocus />
            <div className="modal-header">
              <h2 className="modal-title" style={{ color: 'var(--danger)' }}>Odstranit sloupec a převést úkoly</h2>
              <button
                type="button"
                className="modal-close-btn"
                onClick={() => setColumnToDelete(null)}
                aria-label="Zavřít okno"
              >
                <X size={20} />
              </button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: '0.85rem', color: 'var(--dark-navy)', fontWeight: 600, marginBottom: '0.75rem' }}>
                Sloupec <span style={{ color: 'var(--purple-secondary)', fontWeight: 700 }}>{columnToDelete.name}</span> obsahuje <span style={{ fontWeight: 700 }}>{columnToDelete.cards.length}</span> úkolů.
              </p>
              <p style={{ fontSize: '0.75rem', color: 'var(--gray-text)', lineHeight: '1.4', marginBottom: '1.25rem' }}>
                Před odstraněním sloupce musíte jeho úkoly převést do jiného sloupce. Vyberte prosím cílový sloupec:
              </p>
              
              <div className="form-group">
                <label htmlFor="transfer-column-select" className="form-label">
                  Převést do sloupce:
                </label>
                <select
                  id="transfer-column-select"
                  className="form-input"
                  value={transferColumnId}
                  onChange={(e) => setTransferColumnId(e.target.value)}
                  data-testid="transfer-column-select"
                >
                  {columns
                    .filter((col) => col.id !== columnToDelete.id)
                    .map((col) => (
                      <option key={col.id} value={col.id}>
                        {col.name}
                      </option>
                    ))}
                </select>
              </div>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-cancel"
                onClick={() => setColumnToDelete(null)}
              >
                Zrušit
              </button>
              <button
                type="button"
                className="btn btn-submit"
                style={{ backgroundColor: 'var(--danger)' }}
                onClick={handleConfirmDeleteColumn}
                data-testid="confirm-delete-column-transfer-btn"
              >
                Převést & Smazat
              </button>
            </div>
          </div>
        </div>
      )}

      {isRiskAnalysisOpen && (
        <RiskAnalysisModal
          isOpen={isRiskAnalysisOpen}
          onClose={() => setIsRiskAnalysisOpen(false)}
          projectName={project?.name || 'Tento projekt'}
          columns={columns}
        />
      )}

      {isIntelligenceOpen && (
        <ProjectIntelligenceDrawer
          isOpen={isIntelligenceOpen}
          onClose={() => setIsIntelligenceOpen(false)}
          columns={columns}
          projectName={project?.name || 'Tento projekt'}
          onGenerateTasks={() => setIsGenerateModalOpen(true)}
          onSprintPlanning={() => setIsSprintPlannerOpen(true)}
          onRiskAnalysis={() => setIsRiskAnalysisOpen(true)}
          onOpenProjectManager={() => setIsAiPmOpen(true)}
          onOpenDailyBrief={() => setIsDailyBriefOpen(true)}
          onOpenCapacityPlanner={() => setIsCapacityPlannerOpen(true)}
          onOpenVoiceCopilot={() => setIsVoiceCopilotOpen(true)}
          projectId={projectId}
          onOpenCard={(cardId) => {
            for (const col of columns) {
              const card = col.cards.find((c) => c.id === cardId);
              if (card) {
                handleOpenDrawer(col.id, card);
                return;
              }
            }
          }}
        />
      )}

      {isAiPmOpen && (
        <AiProjectManagerModal
          isOpen={isAiPmOpen}
          onClose={() => setIsAiPmOpen(false)}
          columns={columns}
          projectId={projectId}
          projectName={project?.name || 'Tento projekt'}
          onMoveCard={moveCard}
          onUpdateCard={editCard}
          onAddCard={(colId, cardData) => addCard(colId, cardData.title, cardData.details, cardData.priority)}
        />
      )}

      {isDailyBriefOpen && (
        <AiDailyBriefModal
          isOpen={isDailyBriefOpen}
          onClose={() => setIsDailyBriefOpen(false)}
          columns={columns}
          projectName={project?.name || 'Tento projekt'}
        />
      )}

      {isCapacityPlannerOpen && (
        <AiCapacityPlannerModal
          isOpen={isCapacityPlannerOpen}
          onClose={() => setIsCapacityPlannerOpen(false)}
          columns={columns}
          members={teamMembers}
          projectId={projectId}
          projectName={project?.name || 'Tento projekt'}
          onUpdateCard={editCard}
        />
      )}

      {isProjectMembersModalOpen && hasSupabaseConfig && (
        <ProjectTeamModal
          isOpen={isProjectMembersModalOpen}
          onClose={() => setIsProjectMembersModalOpen(false)}
          projectId={projectId}
          projectOwnerId={project?.user_id}
          myRole={myRole}
          myUserId={user?.id}
          roster={roster}
          onChanged={() => void reloadBoard({ silent: true })}
          onManageWorkspace={() => router.push('/team')}
        />
      )}

      {isProjectMembersModalOpen && !hasSupabaseConfig && (
        <ProjectMembersModal
          isOpen={isProjectMembersModalOpen}
          onClose={() => setIsProjectMembersModalOpen(false)}
          workspaceMembers={workspaceMembers}
          projectMemberIds={teamMembers.map((m) => m.id)}
          onChangeMembers={setProjectMembers}
          onManageWorkspace={() => router.push('/team')}
        />
      )}

      {isIntegrationsOpen && hubOn && !accessRevoked && (
        <ProjectIntegrationsModal projectId={projectId} onClose={() => setIsIntegrationsOpen(false)} />
      )}

      {isFilesOpen && !accessRevoked && (
        <ModalShell isOpen onClose={() => { setIsFilesOpen(false); setFilesNotice(null); }} title="Soubory, e-maily a události projektu" maxWidth={720} testId="project-files-modal">
          <DriveLinksPanel
            projectId={projectId}
            canEdit={!readOnly}
            returnTo={`/projects/${projectId}`}
            notice={filesNotice}
            cardTitle={(id) => columns.flatMap((c) => c.cards).find((c) => c.id === id)?.title}
          />
          <div className="drawer-divider" />
          <GmailLinksPanel
            projectId={projectId}
            canEdit={!readOnly}
            returnTo={`/projects/${projectId}`}
            cardTitle={(id) => columns.flatMap((c) => c.cards).find((c) => c.id === id)?.title}
          />
          <CalendarLinksPanel
            projectId={projectId}
            canEdit={!readOnly}
            returnTo={`/projects/${projectId}`}
            cardTitle={(id) => columns.flatMap((c) => c.cards).find((c) => c.id === id)?.title}
          />
        </ModalShell>
      )}

      {isActivityFeedOpen && (
        <ActivityFeedDrawer
          isOpen={isActivityFeedOpen}
          onClose={() => setIsActivityFeedOpen(false)}
          projectId={projectId}
          onOpenCard={openCardById}
          existingCardIds={new Set(columns.flatMap((c) => c.cards.map((card) => card.id)))}
          showCommunication={hubOn}
          memberNames={new Map(mentionables.map((m) => [m.profileId, m.name]))}
        />
      )}

      {isSearchOpen && (
        <GlobalSearchModal
          isOpen={isSearchOpen}
          onClose={() => setIsSearchOpen(false)}
          columns={columns}
          onSelectCard={(colId, card) => handleOpenDrawer(colId, card)}
        />
      )}

      {isVoiceCopilotOpen && (
        <AiVoiceCopilotBar
          isOpen={isVoiceCopilotOpen}
          onClose={() => setIsVoiceCopilotOpen(false)}
          columns={columns}
          members={teamMembers}
          projectName={project?.name || 'Tento projekt'}
          onAddCard={(colId, cardData) => addCard(colId, cardData.title, cardData.details, cardData.priority)}
          onMoveCard={moveCard}
          onUpdateCard={editCard}
          onAddChecklistItem={addChecklistItem}
          onRenameColumn={renameColumn}
        />
      )}
    </div>
  );
}

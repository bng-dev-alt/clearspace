'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { DialogFocus } from '../ui/useDialogFocus';
import StatusMessage from '../ui/StatusMessage';
import { preloadable } from '../../lib/preloadable';
import { useRouter } from 'next/navigation';
import { Plus, Folder, ArrowRight, X, Clock, Trash2, Sparkles, List, LayoutGrid, Search } from 'lucide-react';
import Navbar from '../layout/Navbar';
import { kanbanService, Project } from '../../services/kanbanService';
import { useAuth } from '../../hooks/useAuth';
import { useScrollRestore } from '../../hooks/useScrollRestore';
import { EmptyState } from '../ui';
import type { GenerateProjectResponse } from '../board/GenerateProjectModal';
import { Card, Column } from '../../types/kanban';
import { supabase, hasSupabaseConfig } from '../../lib/supabase';
import { computeProjectOverview, filterAndSort, loadOverviewBoards, type OverviewFilter, type OverviewSort, type ProjectOverview } from '../../lib/workspaceOverview';
import { todayInTz } from '../../lib/intelligence/facts';
import ProjectList, { DeadlineCell, ProgressCell, StatusTag } from './ProjectList';

/** FP-10: the person's preferred overview (same mechanism as the board's view switch: a per-browser preference). */
const VIEW_KEY = 'projects_view_mode';
const URL_FILTER: Record<string, OverviewFilter> = { pozornost: 'attention', 'po-terminu': 'overdue' };
type ProjectsView = 'list' | 'tiles';

// AI generátor projektu -- lazy load (těžký, otevírá se zřídka)
const GenerateProjectModal = preloadable(() => import('../board/GenerateProjectModal'));
import { aiHistoryService } from '../../services/ai/aiHistoryService';

export default function ProjectDashboard() {
  const router = useRouter();
  const { user } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  useScrollRestore('projects', !isLoading);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isGenerateModalOpen, setIsGenerateModalOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [error, setError] = useState('');
  // FP-10: list (default) or tiles; search, filter and sort are shared by both views, so switching keeps them.
  const [view, setView] = useState<ProjectsView>('list');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<OverviewFilter>('all');
  const [sort, setSort] = useState<OverviewSort>('name');
  const [boards, setBoards] = useState<Map<string, Column[]> | null>(null);
  const [statsState, setStatsState] = useState<'loading' | 'ready' | 'error' | 'partial'>('loading');

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reading a stored preference after hydration
      if (localStorage.getItem(VIEW_KEY) === 'tiles') setView('tiles');
    } catch { /* storage blocked: default view */ }
    // RUN 15: links from Přehled open the list already filtered (?filtr=pozornost | po-terminu); anything else = all projects
    const f = URL_FILTER[new URLSearchParams(window.location.search).get('filtr') ?? ''];
    if (f) setFilter(f);
  }, []);
  const changeView = (v: ProjectsView) => {
    setView(v);
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* storage blocked: the choice lasts for this visit */ }
  };

  const handleGenerateProjectAccept = async (data: GenerateProjectResponse) => {
    if (!user) return;
    try {
      // 1. Capture snapshot before project creation synchronously
      const snapshot = aiHistoryService.captureSnapshot('', null, projects);

      // 2. Vytvořit projekt
      const createdProject = await kanbanService.createProject(data.name, user.id);

      // Associate the created project ID with the snapshot for future revert (deletion)
      snapshot.projectId = createdProject.id;
      snapshot.projectName = createdProject.name;

      // 3. Vložit sloupce doporučené od AI
      const savedColumns = await kanbanService.saveProjectColumns(
        createdProject.id,
        data.recommendedColumns || ['Todo', 'In Progress', 'Done']
      );

      // 4. Vytvořit úkoly z backlogu
      let totalTasksGenerated = 0;
      for (const task of data.tasks) {
        let col = savedColumns.find(
          (c) => c.name.trim().toLowerCase() === task.recommendedColumn.trim().toLowerCase()
        );
        if (!col && savedColumns.length > 0) {
          col = savedColumns[0];
        }

        if (col) {
          const cardId = `card-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
          
          let details = task.description || '';
          if (task.estimate) {
            details += `\n\n**Odhadovaný čas:** ${task.estimate}`;
          }
          if (task.acceptanceCriteria && task.acceptanceCriteria.length > 0) {
            details += `\n\n### Kritéria akceptace:\n` + task.acceptanceCriteria.map((c: string) => `- ${c}`).join('\n');
          }

          const newCard: Card = {
            id: cardId,
            title: task.title,
            details,
            priority: task.priority || undefined,
            archived: false,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            checklist: (task.checklist || []).map((text: string) => ({
              id: `chk-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              text,
              completed: false,
            })),
            comments: [],
            activities: [
              {
                id: `act-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
                text: 'Project generated by AI',
                createdAt: new Date().toISOString(),
              },
              {
                id: `act-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
                text: 'Backlog imported by AI',
                createdAt: new Date().toISOString(),
              }
            ]
          };

          await kanbanService.createCard(col.id, newCard, col.cards.length, createdProject.id);
          totalTasksGenerated++;

          if (newCard.activities) {
            await kanbanService.addActivity(cardId, newCard.activities[0]);
            await kanbanService.addActivity(cardId, newCard.activities[1]);
          }
        }
      }

      // 5. Uložit záznam do historie
      aiHistoryService.saveHistoryRecord(
        'AI Generate Project',
        createdProject.name,
        `Vygenerován celý projekt "${createdProject.name}" s ${totalTasksGenerated} úkoly`,
        totalTasksGenerated,
        snapshot
      );

      router.push(`/projects/${createdProject.id}`);
    } catch (err) {
      console.error('Failed to generate project flow:', err);
      throw new Error('Nepodařilo se dokončit vytváření a import projektu.');
    }
  };

  useEffect(() => {
    async function loadProjects() {
      if (!user) return;
      setIsLoading(true);
      try {
        const data = await kanbanService.fetchProjects(user.id);
        setProjects(data);
        setIsLoading(false);
        // Statistics of ALL accessible projects in one batch (RLS decides what exists); demo mode reads the local boards.
        try {
          if (hasSupabaseConfig) {
            const { boards: b, partial } = await loadOverviewBoards(supabase, data.map((p) => p.id));
            setBoards(b);
            setStatsState(partial ? 'partial' : 'ready');
          } else {
            const entries = await Promise.all(data.map(async (p) => [p.id, await kanbanService.fetchBoardData(p.id)] as const));
            setBoards(new Map(entries));
            setStatsState('ready');
          }
        } catch (err) {
          console.error('Failed to load project statistics:', err);
          setStatsState('error');
        }
      } catch (err) {
        console.error('Failed to load projects:', err);
      } finally {
        setIsLoading(false);
      }
    }
    loadProjects();
  }, [user]);

  const rows: ProjectOverview[] = useMemo(() => {
    const today = todayInTz(new Date());
    return projects.map((p) => computeProjectOverview(
      { id: p.id, name: p.name, createdAt: p.created_at ?? null, ownerId: p.user_id ?? null }, boards?.get(p.id) ?? [], today));
  }, [projects, boards]);
  const statsReady = statsState === 'ready' || statsState === 'partial';
  const visibleRows = useMemo(
    () => filterAndSort(rows, { query, filter: statsReady ? filter : 'all', sort: statsReady ? sort : 'name', userId: user?.id ?? null }),
    [rows, query, filter, sort, statsReady, user]
  );
  const byId = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  // RUN 03: only the owner can delete (RLS refuses everyone else), so only the owner gets the button -- not viewers or the demo visitor
  const canDelete = (r: { id: string; ownerId: string | null }) => r.id !== 'project-default' && (!r.ownerId || r.ownerId === user?.id);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newProjectName.trim();
    if (!name) {
      setError('Název projektu je povinný');
      return;
    }

    try {
      const created = await kanbanService.createProject(name, user?.id);
      setProjects((prev) => [created, ...prev]);
      setNewProjectName('');
      setIsModalOpen(false);
      setError('');
      // Automaticky přesměrovat na nově vytvořený projekt
      router.push(`/projects/${created.id}`);
    } catch (err) {
      console.error('Failed to create project:', err);
      setError('Nepodařilo se vytvořit projekt.');
    }
  };

  const handleDeleteClick = (e: React.MouseEvent, project: Project) => {
    e.stopPropagation();
    setDeleteError(null);
    setProjectToDelete(project);
  };

  const handleConfirmDelete = async () => {
    if (!projectToDelete) return;
    try {
      await kanbanService.deleteProject(projectToDelete.id);
      setProjects((prev) => prev.filter((p) => p.id !== projectToDelete.id));
      setProjectToDelete(null);
    } catch (err) {
      console.error('Failed to delete project:', err);
      setDeleteError(err instanceof Error && err.message ? `Projekt se nepodařilo odstranit. ${err.message}` : 'Projekt se nepodařilo odstranit. Zkuste to prosím znovu.');
    }
  };

  return (
    <div className="app-container" style={{ overflowY: 'auto' }}>
      <Navbar />

      {/* Hero sekce dashboardu */}
      <section className="app-hero">
        <div className="hero-content">
          <div className="hero-left">
            <span className="hero-team-label">Projekty</span>
            <h1 className="hero-title">Vaše projekty.</h1>
            <p className="hero-desc">Všechny projekty, ke kterým máte přístup.</p>
          </div>
          <div className="hero-right">
            {/* CTA buttons removed to focus on distinct premium cards below */}
          </div>
        </div>
      </section>

      {/* Mřížka projektů */}
      <main className="pl-main" style={{ padding: '0 3rem 3rem 3rem', maxWidth: '1600px', margin: '0 auto', width: '100%' }}>
        <div className="pl-toolbar" role="search" aria-label="Hledání a řazení projektů">
          <label className="pl-search">
            <Search size={14} aria-hidden="true" />
            <span className="sr-only">Hledat projekt</span>
            <input type="search" className="cs-input" placeholder="Hledat projekt" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="project-search" />
          </label>
          <label className="pl-select">
            <span>Zobrazit</span>
            <select className="cs-input" value={filter} onChange={(e) => setFilter(e.target.value as OverviewFilter)} disabled={!statsReady} data-testid="project-filter">
              <option value="all">Všechny projekty</option>
              <option value="attention">Vyžadují pozornost</option>
              <option value="overdue">S úkoly po termínu</option>
              <option value="owned">Které vlastním</option>
            </select>
          </label>
          <label className="pl-select">
            <span>Řadit</span>
            <select className="cs-input" value={sort} onChange={(e) => setSort(e.target.value as OverviewSort)} disabled={!statsReady} data-testid="project-sort">
              <option value="name">Podle názvu</option>
              <option value="created">Nejnověji založené</option>
              <option value="deadline">Nejbližší termín</option>
              <option value="progress">Podle postupu</option>
              <option value="activity">Poslední změna</option>
            </select>
          </label>
          <div className="pl-viewswitch" role="group" aria-label="Zobrazení projektů">
            <button type="button" aria-pressed={view === 'list'} onClick={() => changeView('list')} data-testid="projects-view-list">
              <List size={14} aria-hidden="true" /> Seznam
            </button>
            <button type="button" aria-pressed={view === 'tiles'} onClick={() => changeView('tiles')} data-testid="projects-view-tiles">
              <LayoutGrid size={14} aria-hidden="true" /> Dlaždice
            </button>
          </div>
          {view === 'list' && (
            <div className="pl-create">
              <button type="button" className="cs-btn cs-btn--secondary cs-btn--sm" onClick={() => setIsModalOpen(true)} data-testid="classic-new-project-cta">
                <Plus size={14} aria-hidden="true" /> Nový projekt
              </button>
              <button type="button" className="cs-btn cs-btn--ghost cs-btn--sm" onClick={() => setIsGenerateModalOpen(true)} data-testid="ai-generate-project-cta">
                <Sparkles size={14} aria-hidden="true" /> Vygenerovat s AI
              </button>
            </div>
          )}
        </div>
        {statsState === 'error' && <StatusMessage kind="error" testId="project-stats-error">Statistiky projektů se nepodařilo načíst. Seznam projektů je úplný, čísla chybí.</StatusMessage>}
        {statsState === 'partial' && <StatusMessage kind="info" testId="project-stats-partial">Projektů a úkolů je mnoho: statistiky vycházejí z prvních 5 000 úkolů a nemusí být úplné.</StatusMessage>}

        {view === 'tiles' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: '1.5rem', marginBottom: '2.5rem' }}>
          {/* Card 1: Classic Creation */}
          <div
            onClick={() => setIsModalOpen(true)}
            style={{
              padding: '2.25rem 2rem',
              cursor: 'pointer',
              backgroundColor: 'var(--surface)',
              border: '2px dashed var(--border-color)',
              borderRadius: 'var(--radius-card)',
              display: 'flex',
              alignItems: 'center',
              gap: '1.5rem',
              transition: 'var(--transition-base)',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = 'var(--blue-primary)';
              e.currentTarget.style.transform = 'translateY(-2px)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = 'var(--border-color)';
              e.currentTarget.style.transform = 'translateY(0)';
            }}
            data-testid="classic-new-project-cta"
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '48px', height: '48px', borderRadius: 'var(--radius-card)', backgroundColor: 'var(--accent-soft)', color: 'var(--accent)', flexShrink: 0 }}>
              <Plus size={24} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
              <h3 style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--dark-navy)', margin: 0 }}>Nový projekt</h3>
              <p style={{ fontSize: '0.75rem', color: 'var(--gray-text)', margin: 0 }}>Vytvořit prázdný projekt a začít od čistého boardu.</p>
            </div>
          </div>

          {/* Card 2: AI Generation */}
          <div
            onClick={() => setIsGenerateModalOpen(true)}
            style={{
              padding: '2.25rem 2rem',
              cursor: 'pointer',
              background: 'var(--accent-soft)',
              border: '1px solid var(--accent-ring)',
              borderRadius: 'var(--radius-card)',
              display: 'flex',
              alignItems: 'center',
              gap: '1.5rem',
              transition: 'var(--transition-base)',
              position: 'relative',
              overflow: 'hidden'
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = 'var(--accent)';
              e.currentTarget.style.transform = 'translateY(-2px)';
              e.currentTarget.style.boxShadow = 'var(--shadow-md)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = 'var(--accent-ring)';
              e.currentTarget.style.transform = 'translateY(0)';
              e.currentTarget.style.boxShadow = 'none';
            }}
            data-testid="ai-generate-project-cta"
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '48px', height: '48px', borderRadius: 'var(--radius-card)', backgroundColor: 'var(--surface)', color: 'var(--accent)', flexShrink: 0 }}>
              <Sparkles size={22} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
              <h3 style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--accent-text, var(--accent))', margin: 0 }}>Vygenerovat projekt s AI</h3>
              <p style={{ fontSize: '0.75rem', color: 'var(--gray-text)', margin: 0 }}>AI navrhne na míru celou architekturu sloupců i backlog.</p>
            </div>
          </div>
        </div>

        )}

        {isLoading ? (
          <div className="mg-loading" role="status" style={{ display: 'flex', justifyContent: 'center', padding: '4rem 0', color: 'var(--gray-text)', fontSize: '0.9rem', fontWeight: 600 }}>
            Načítání projektů...
          </div>
        ) : projects.length === 0 ? (
          <EmptyState
            icon={<Folder size={28} />}
            title="Žádné projekty"
            description="Zatím nemáte žádné projekty. Vytvořte nový projekt tlačítkem výše."
          />
        ) : visibleRows.length === 0 ? (
          <EmptyState icon={<Search size={28} />} title="Nic neodpovídá" description="Žádný projekt neodpovídá hledání nebo filtru." />
        ) : view === 'list' ? (
          <ProjectList rows={visibleRows} statsReady={statsReady} canDelete={canDelete}
            onDelete={(r) => { const p = byId.get(r.id); if (p) { setDeleteError(null); setProjectToDelete(p); } }} />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(320px, 100%), 1fr))', gap: '1.5rem' }}>
            {visibleRows.map((row) => { const project = byId.get(row.id)!; return (
              <div
                key={project.id}
                onClick={() => router.push(`/projects/${project.id}`)}
                className="project-card"
                data-testid={`project-card-${project.id}`}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--blue-primary)' }}>
                      <Folder size={18} />
                      <span style={{ fontSize: '0.65rem', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase' }}>PROJEKT</span>
                    </div>
                    {canDelete(row) && (
                      <button
                        type="button"
                        className="project-delete-btn"
                        onClick={(e) => handleDeleteClick(e, project)}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: 'var(--gray-text)',
                          cursor: 'pointer',
                          padding: '4px',
                          borderRadius: '4px',
                          transition: 'color 0.2s ease',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--danger)')}
                        onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--gray-text)')}
                        data-testid={`delete-project-btn-${project.id}`}
                        title="Odstranit projekt"
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                  <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--dark-navy)', letterSpacing: '-0.015em' }}>
                    {project.name}
                  </h3>
                  {statsReady && (
                    <div className="pl-tile-stats" data-testid={`project-tile-stats-${row.id}`}>
                      <StatusTag row={row} />
                      <ProgressCell row={row} />
                      <DeadlineCell row={row} />
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '1rem', borderTop: '1px solid var(--border-color)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--gray-text)', fontSize: '0.65rem', fontWeight: 500 }}>
                    <Clock size={12} />
                    <span>{project.created_at ? new Date(project.created_at).toLocaleDateString('cs-CZ') : 'Nedávno'}</span>
                  </div>
                  <div style={{ color: 'var(--purple-secondary)', display: 'flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.75rem', fontWeight: 700 }}>
                    <span>Otevřít</span>
                    <ArrowRight size={14} />
                  </div>
                </div>
              </div>
            ); })}
          </div>
        )}
      </main>

      {/* Modal pro vytvoření projektu */}
      {isModalOpen && (
        <div className="modal-overlay" onClick={() => setIsModalOpen(false)}>
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <DialogFocus />
            <div className="modal-header">
              <h2 className="modal-title">Nový projekt</h2>
              <button
                type="button"
                className="modal-close-btn"
                onClick={() => setIsModalOpen(false)}
                aria-label="Zavřít okno"
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleCreateProject}>
              <div className="modal-body">
                <div className="form-group">
                  <label htmlFor="project-name" className="form-label">
                    Název projektu *
                  </label>
                  <input
                    id="project-name"
                    type="text"
                    className="form-input"
                    placeholder="Zadejte název projektu"
                    value={newProjectName}
                    onChange={(e) => {
                      setNewProjectName(e.target.value);
                      if (error) setError('');
                    }}
                    autoFocus
                    data-testid="project-name-input"
                  />
                  {error && (
                    <p style={{ color: 'var(--danger)', fontSize: '0.75rem', marginTop: '0.25rem' }}>
                      {error}
                    </p>
                  )}
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-cancel"
                  onClick={() => setIsModalOpen(false)}
                >
                  Zrušit
                </button>
                <button type="submit" className="btn btn-submit" data-testid="project-submit-btn">
                  Vytvořit projekt
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal pro potvrzení smazání projektu */}
      {projectToDelete && (
        <div className="modal-overlay" onClick={() => setProjectToDelete(null)}>
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            data-testid="delete-project-modal"
          >
            <DialogFocus />
            <div className="modal-header">
              <h2 className="modal-title" style={{ color: 'var(--danger)' }}>Odstranit projekt</h2>
              <button
                type="button"
                className="modal-close-btn"
                onClick={() => setProjectToDelete(null)}
                aria-label="Zavřít okno"
              >
                <X size={20} />
              </button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: '0.85rem', color: 'var(--dark-navy)', fontWeight: 600, marginBottom: '0.75rem' }}>
                Opravdu chcete odstranit projekt: <span style={{ color: 'var(--purple-secondary)', fontWeight: 700 }}>{projectToDelete.name}</span>?
              </p>
              <p style={{ fontSize: '0.75rem', color: 'var(--gray-text)', lineHeight: '1.4' }}>
                Varování: Tato akce je zcela nevratná. Odstraněním projektu dojde k trvalému smazání všech jeho boardů, sloupců, karet, porad a zvukových nahrávek. Pokud se nepodaří smazat nahrávky, projekt se nesmaže. Data, která u poskytovatele strojového přepisu nešlo smazat hned, poskytovatel odstraní sám do 30 dnů.
              </p>
              {deleteError && <StatusMessage kind="error" testId="delete-project-error">{deleteError}</StatusMessage>}
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-cancel"
                onClick={() => setProjectToDelete(null)}
              >
                Zrušit
              </button>
              <button
                type="button"
                className="btn btn-delete"
                onClick={handleConfirmDelete}
                data-testid="delete-project-confirm-btn"
              >
                Odstranit projekt
              </button>
            </div>
          </div>
        </div>
      )}

      {isGenerateModalOpen && (
        <GenerateProjectModal
          isOpen={isGenerateModalOpen}
          onClose={() => setIsGenerateModalOpen(false)}
          onAccept={handleGenerateProjectAccept}
        />
      )}
    </div>
  );
}

import { supabase, hasSupabaseConfig } from '../lib/supabase';
import { Column, Card, ChecklistItem, Comment, ActivityLog, TeamMember, ColumnRole } from '../types/kanban';
import { DEFAULT_MEMBERS } from '../data/dummyData';
import { localStore, isDefaultProject } from './storage/localStore';
import { buildSeedBoard } from './storage/seedBoard';
import { persistenceStatus } from './persistence';
import { mapDbCard, mapDbComment, boardToRestorePayload } from './boardMapping';
import type { DbCard, DbComment } from './boardMapping';

// Výchozí členství nového projektu = všichni výchozí členové workspace.
const DEMO_MEMBER_IDS = DEFAULT_MEMBERS.map((m) => m.id);
/**
 * Member ids a NEW project starts with. Demo mode has the demo roster (member-1..4). With a real account those
 * ids do not exist in the user's workspace, so the board showed NO assignable members at all (verified on the
 * hosted project). Left undefined, the board derives "all workspace members" (the owner) and persists that.
 */
const defaultMemberIds = (): string[] | undefined => (hasSupabaseConfig ? undefined : DEMO_MEMBER_IDS);

export interface Project {
  id: string;
  name: string;
  created_at?: string;
  user_id?: string;
  // Release 22: členství projektu = odkazy na workspace member ids.
  memberIds?: string[];
  // Legacy (R21): plné objekty členů uložené na projektu. Ponecháno jen
  // pro zpětnou kompatibilitu a jednorázovou migraci na memberIds.
  teamMembers?: TeamMember[];
}

// --- Databázové řádky (snake_case) ---

interface DbProject {
  id: string;
  name: string;
  created_at: string | null;
  user_id: string | null;
  member_ids: string[] | null;
  team_members: TeamMember[] | null;
}

interface DbColumn {
  id: string;
  name: string;
  project_id: string;
  position: number;
  role?: ColumnRole | null;
}

// --- Mapování DB <-> aplikační model (jediné místo pravdy) ---

function mapDbProject(row: DbProject): Project {
  return {
    id: row.id,
    name: row.name,
    created_at: row.created_at ?? undefined,
    user_id: row.user_id ?? undefined,
    memberIds: row.member_ids ?? undefined,
    teamMembers: row.team_members ?? undefined,
  };
}

function projectToDbRow(project: Project) {
  return {
    id: project.id,
    name: project.name,
    user_id: project.user_id ?? null,
    created_at: project.created_at,
    member_ids: project.memberIds ?? null,
    team_members: project.teamMembers ?? null,
  };
}

function cardToDbFields(card: Card) {
  return {
    title: card.title,
    details: card.details,
    tag: card.tag || null,
    priority: card.priority || null,
    assignee_name: card.assignee?.name || null,
    assignee_initials: card.assignee?.initials || null,
    assignee_color: card.assignee?.color || null,
    assignees: card.assignees && card.assignees.length > 0 ? card.assignees : null,
    due_date: card.dueDate || null,
    archived: card.archived || false,
  };
}

/**
 * Uloží členství projektu (Release 23).
 * Kanonicky do relační tabulky project_members (diff: přidat/odebrat),
 * plus denormalizovaný mirror do projects.member_ids kvůli rychlému čtení.
 */
async function setDbProjectMembers(projectId: string, memberIds: string[]): Promise<void> {
  // 1. Denormalizovaný mirror na projektu (+ založení výchozího projektu)
  const { data, error } = await supabase
    .from('projects')
    .update({ member_ids: memberIds })
    .eq('id', projectId)
    .select('id');
  if (error) throw error;

  if ((!data || data.length === 0) && isDefaultProject(projectId)) {
    const { error: upsertError } = await supabase
      .from('projects')
      .upsert({ id: projectId, name: 'Vývoj MVP', member_ids: memberIds });
    if (upsertError) throw upsertError;
  } else if (!data || data.length === 0) {
    throw new Error(`Projekt ${projectId} nebyl v databázi nalezen.`);
  }

  // 2. Relační tabulka project_members -- diff proti aktuálnímu stavu
  const { data: existing, error: exErr } = await supabase
    .from('project_members')
    .select('member_id')
    .eq('project_id', projectId);
  if (exErr) throw exErr;

  const current = new Set((existing ?? []).map((r) => r.member_id as string));
  const next = new Set(memberIds);
  const toAdd = memberIds.filter((id) => !current.has(id));
  const toRemove = [...current].filter((id) => !next.has(id));

  if (toRemove.length > 0) {
    const { error: delErr } = await supabase
      .from('project_members')
      .delete()
      .eq('project_id', projectId)
      .in('member_id', toRemove);
    if (delErr) throw delErr;
  }
  if (toAdd.length > 0) {
    const { error: insErr } = await supabase
      .from('project_members')
      // Idempotent (ON CONFLICT DO NOTHING): two concurrent syncs of the same project (a double-run effect, two tabs) must not
      // turn an already-saved membership into a "save failed" banner. Needs only INSERT; RLS is unchanged.
      .upsert(toAdd.map((member_id) => ({ project_id: projectId, member_id })), { onConflict: 'project_id,member_id', ignoreDuplicates: true });
    if (insErr) throw insErr;
  }
}

/**
 * Synchronizuje řešitele karty do relační tabulky card_assignees (Release 23).
 * RUN 01: rozdíl (přidat/odebrat/přeřadit), ne smazat-a-vložit -- každé vložení je pro
 * databázi nové přiřazení (událost + notifikace řešiteli), takže se zapisuje jen skutečná změna.
 */
async function syncDbCardAssignees(cardId: string, assignees?: TeamMember[]): Promise<void> {
  const valid = (assignees ?? []).filter((m) => m.id && m.id !== 'member-fallback');
  const { data: existing, error: exErr } = await supabase
    .from('card_assignees')
    .select('member_id, position')
    .eq('card_id', cardId);
  if (exErr) throw exErr;
  const current = new Map((existing ?? []).map((r) => [r.member_id as string, r.position as number]));
  const next = new Map(valid.map((m, index) => [m.id, index]));

  const toRemove = [...current.keys()].filter((id) => !next.has(id));
  if (toRemove.length > 0) {
    const { error } = await supabase.from('card_assignees').delete().eq('card_id', cardId).in('member_id', toRemove);
    if (error) throw error;
  }
  const toAdd = valid.filter((m) => !current.has(m.id));
  if (toAdd.length > 0) {
    const { error } = await supabase
      .from('card_assignees')
      .insert(toAdd.map((m) => ({ card_id: cardId, member_id: m.id, position: next.get(m.id)! })));
    if (error) throw error;
  }
  for (const [memberId, position] of next) {
    if (current.has(memberId) && current.get(memberId) !== position) {
      const { error } = await supabase.from('card_assignees').update({ position }).eq('card_id', cardId).eq('member_id', memberId);
      if (error) throw error;
    }
  }
}

const CARD_SELECT = '*, task_checklists(*), task_comments(*), task_activities(*), card_assignees(position, member:workspace_members(*))';

/** Result of a version-checked card write (optimistic concurrency, RUN 01). */
export type CardWriteResult =
  | { status: 'ok'; version?: number }
  | { status: 'conflict'; current: Card | null; columnId: string | null }
  | { status: 'error'; message: string };

/** Postgres unique_violation: for seed inserts it means a concurrent run already created the same rows. */
const isDuplicateKey = (error: { code?: string } | null | undefined) => error?.code === '23505';

export const kanbanService = {
  // --- Project Operations ---
  async fetchProjects(userId?: string): Promise<Project[]> {
    if (!hasSupabaseConfig) {
      return localStore.getProjects(userId);
    }

    try {
      // Žádný ruční filtr na user_id -- RLS (is_project_member, viz
      // supabase_schema.sql sekce 16) sama vrátí sjednocení vlastních
      // i sdílených projektů, na které má uživatel pozvánkou členství.
      const { data, error } = await supabase
        .from('projects')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;

      if ((!data || data.length === 0) && userId) {
        // První přihlášení: založit výchozí projekt v Supabase
        const defaultProj: Project = {
          id: `project-default-${userId}`,
          name: 'Vývoj MVP',
          user_id: userId,
          memberIds: defaultMemberIds(),
        };

        // Idempotent: two concurrent first loads (React strict-mode double mount, two tabs) both reach this
        // point; the loser's INSERT fails with 23505 which means "somebody already created it" -- not an error.
        // (ON CONFLICT DO NOTHING / upsert is NOT usable here: PostgREST's upsert path is refused by RLS.)
        const { error: insertError } = await supabase
          .from('projects')
          .insert(projectToDbRow(defaultProj));

        if (insertError && !isDuplicateKey(insertError)) throw insertError;

        await this.seedInitialData(defaultProj.id);
        return [defaultProj];
      }

      return (data as DbProject[]).map(mapDbProject);
    } catch (error) {
      persistenceStatus.report('načtení projektů', error);
      return localStore.getProjects(userId);
    }
  },

  async createProject(name: string, userId?: string): Promise<Project> {
    const newProject: Project = {
      id: `project-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
      name,
      created_at: new Date().toISOString(),
      user_id: userId,
      memberIds: defaultMemberIds(),
    };

    if (!hasSupabaseConfig) {
      localStore.addProject(newProject);
      localStore.getBoard(newProject.id);
      return newProject;
    }

    try {
      const { error } = await supabase.from('projects').insert(projectToDbRow(newProject));
      if (error) throw error;

      // Inicializace sloupců nového projektu (bez karet)
      await this.seedInitialData(newProject.id, true);

      persistenceStatus.clear();
      return newProject;
    } catch (error) {
      persistenceStatus.report('vytvoření projektu', error);
      throw error;
    }
  },

  async saveProjectColumns(projectId: string, columnNames: string[]): Promise<Column[]> {
    const columns: Column[] = columnNames.map((name, index) => ({
      id: `${projectId}-column-${index}-${Math.random().toString(36).substring(2, 6)}`,
      name,
      cards: [],
    }));

    if (!hasSupabaseConfig) {
      localStore.saveBoard(projectId, columns);
      return columns;
    }

    try {
      const { data: oldCols } = await supabase
        .from('columns')
        .select('id')
        .eq('project_id', projectId);

      if (oldCols && oldCols.length > 0) {
        const oldColIds = oldCols.map((c) => c.id);
        await supabase.from('cards').delete().in('column_id', oldColIds);
        await supabase.from('columns').delete().in('id', oldColIds);
      }

      const colInserts = columns.map((col, index) => ({
        id: col.id,
        project_id: projectId,
        name: col.name,
        role: col.role ?? null,
        position: index,
      }));

      const { error } = await supabase.from('columns').insert(colInserts);
      if (error) throw error;

      persistenceStatus.clear();
      return columns;
    } catch (error) {
      persistenceStatus.report('uložení sloupců projektu', error);
      throw error;
    }
  },

  async fetchProjectById(projectId: string): Promise<Project | null> {
    if (!hasSupabaseConfig) {
      return localStore.findProject(projectId);
    }

    try {
      const { data, error } = await supabase
        .from('projects')
        .select('*')
        .eq('id', projectId)
        .maybeSingle();

      if (error) throw error;

      if (!data) {
        // Výchozí projekt nemusí být v DB ještě naseedovaný
        if (isDefaultProject(projectId)) {
          return {
            id: projectId,
            name: 'Vývoj MVP',
            created_at: new Date().toISOString(),
            memberIds: defaultMemberIds(),
          };
        }
        return null;
      }

      const project = mapDbProject(data as DbProject);

      // Release 23: členství preferuj z relační tabulky project_members,
      // fallback na denormalizovaný member_ids (před migrací / nový projekt).
      const { data: pmRows } = await supabase
        .from('project_members')
        .select('member_id')
        .eq('project_id', projectId);
      if (pmRows && pmRows.length > 0) {
        project.memberIds = pmRows.map((r) => r.member_id as string);
      }

      return project;
    } catch (error) {
      persistenceStatus.report('načtení projektu', error);
      return localStore.findProject(projectId);
    }
  },

  async deleteProject(projectId: string): Promise<void> {
    if (isDefaultProject(projectId)) {
      throw new Error('Výchozí projekt nelze odstranit.');
    }

    if (!hasSupabaseConfig) {
      localStore.removeProject(projectId);
      return;
    }

    try {
      // Zvuk porad musí zmizet PŘED projektem: po jeho smazání už k souborům nemá přístup nikdo. Selže-li to, projekt se nemaže.
      // (Dynamický import: meetingService importuje služby, které sem míří; vyhne se kruhové závislosti.)
      const { meetingService } = await import('./meetingService');
      await meetingService.purgeProjectAudio(projectId);

      const { error } = await supabase
        .from('projects')
        .delete()
        .eq('id', projectId);

      if (error) throw error;
      persistenceStatus.clear();
    } catch (error) {
      persistenceStatus.report('smazání projektu', error);
      throw error;
    }
  },

  // --- Board and Card Operations ---
  async fetchBoardData(projectId: string): Promise<Column[]> {
    if (!hasSupabaseConfig) {
      return localStore.getBoard(projectId);
    }

    try {
      // 1. Sloupce projektu
      const { data: dbColumns, error: colError } = await supabase
        .from('columns')
        .select('*')
        .eq('project_id', projectId)
        .order('position', { ascending: true });

      if (colError) throw colError;

      // Naseedovat výchozí sloupce, pokud žádné neexistují
      if (!dbColumns || dbColumns.length === 0) {
        return await this.seedInitialData(projectId);
      }

      // 2. Karty patřící do těchto sloupců
      const colIds = (dbColumns as DbColumn[]).map((col) => col.id);
      const { data: dbCards, error: cardError } = await supabase
        .from('cards')
        .select(CARD_SELECT)
        .in('column_id', colIds)
        .order('position', { ascending: true });

      if (cardError) throw cardError;

      // 3. Mapování na UI strukturu
      return (dbColumns as DbColumn[]).map((col) => ({
        id: col.id,
        name: col.name,
        role: col.role ?? null,
        cards: ((dbCards as DbCard[]) || [])
          .filter((card) => card.column_id === col.id)
          .map(mapDbCard),
      }));
    } catch (error) {
      persistenceStatus.report('načtení boardu', error);
      return localStore.getBoard(projectId);
    }
  },

  async seedInitialData(projectId: string, isEmpty = false): Promise<Column[]> {
    if (!hasSupabaseConfig) return localStore.getBoard(projectId);

    // NOTE: seeding NEVER deletes. It used to wipe the project's columns (and, by cascade, cards) before
    // inserting; with two concurrent first loads the second run deleted the first run's fresh board and the
    // inserts then collided (23505 / RLS 403 on the next card). Seed rows have deterministic, project-scoped
    // ids, so tolerating 23505 makes the operation idempotent and race-safe.
    // Karty seedovat jen u výchozího projektu. ID jsou vždy s prefixem
    // projektu -- columns.id a cards.id jsou globální primární klíče, holé
    // 'column-1' / 'card-1' by kolidovaly mezi uživateli (viz seedBoard.ts).
    const shouldSeedCards = !isEmpty && isDefaultProject(projectId);
    const seeded = buildSeedBoard(projectId, shouldSeedCards);

    const { error: colError } = await supabase.from('columns').insert(
      seeded.map((col, index) => ({
        id: col.id,
        project_id: projectId,
        name: col.name,
        role: col.role ?? null, // FP-01: výchozí sloupce nesou roli ze šablony
        position: index,
      }))
    );
    // 23505: a concurrent seed already inserted the same deterministic rows (all-or-nothing per statement).
    if (colError && !isDuplicateKey(colError)) throw colError;

    if (shouldSeedCards) {
      const now = new Date().toISOString();
      const cardInserts: Array<Record<string, unknown>> = [];
      seeded.forEach((col) => {
        col.cards.forEach((card, cardIndex) => {
          cardInserts.push({
            id: card.id,
            column_id: col.id,
            ...cardToDbFields(card),
            position: cardIndex,
            created_at: now,
            updated_at: now,
          });
        });
      });

      if (cardInserts.length > 0) {
        const { error: cardError } = await supabase.from('cards').insert(cardInserts);
        if (cardError && !isDuplicateKey(cardError)) throw cardError;
      }
    }

    return seeded;
  },

  /**
   * Rename. With `expectedName` the write only happens if nobody renamed the column meanwhile
   * (RUN 01B: no silent overwrite). Returns 'conflict' with the current name otherwise.
   */
  async updateColumnName(columnId: string, name: string, projectId?: string, expectedName?: string): Promise<{ status: 'ok' | 'conflict' | 'error'; current?: string }> {
    if (!hasSupabaseConfig) {
      if (projectId) {
        const board = localStore.getBoard(projectId);
        localStore.saveBoard(
          projectId,
          board.map((col) => (col.id === columnId ? { ...col, name } : col))
        );
      }
      return { status: 'ok' };
    }
    let q = supabase.from('columns').update({ name }).eq('id', columnId);
    if (expectedName !== undefined) q = q.eq('name', expectedName);
    const { data, error } = await q.select('id');
    if (error) {
      persistenceStatus.report('přejmenování sloupce', error);
      return { status: 'error' };
    }
    if (!data || data.length === 0) {
      const { data: cur } = await supabase.from('columns').select('name').eq('id', columnId).maybeSingle();
      return { status: cur ? 'conflict' : 'error', current: (cur as { name?: string } | null)?.name };
    }
    persistenceStatus.clear();
    return { status: 'ok' };
  },

  async updateColumnRole(columnId: string, role: ColumnRole | null, projectId?: string): Promise<void> {
    if (!hasSupabaseConfig) {
      if (projectId) {
        const board = localStore.getBoard(projectId);
        localStore.saveBoard(projectId, board.map((col) => (col.id === columnId ? { ...col, role } : col)));
      }
      return;
    }
    // role_source 'user' marks a person's choice (also an explicit clear): only those count as data on rollback and are never re-guessed
    const { error } = await supabase.from('columns').update({ role, role_source: 'user' }).eq('id', columnId);
    if (error) persistenceStatus.report('uložení role sloupce', error);
    else persistenceStatus.clear();
  },

  async createCard(columnId: string, card: Card, position: number, projectId?: string): Promise<boolean> {
    if (!hasSupabaseConfig) {
      if (projectId) {
        const board = localStore.getBoard(projectId);
        const cardWithMeta = {
          ...card,
          createdAt: card.createdAt || new Date().toISOString(),
          updatedAt: card.updatedAt || new Date().toISOString(),
          archived: card.archived || false,
        };
        localStore.saveBoard(
          projectId,
          board.map((col) =>
            col.id === columnId ? { ...col, cards: [...col.cards, cardWithMeta] } : col
          )
        );
      }
      return true;
    }
    const { error } = await supabase.from('cards').insert({
      id: card.id,
      column_id: columnId,
      ...cardToDbFields(card),
      position,
    });
    if (error) {
      persistenceStatus.report('vytvoření karty', error);
      return false;
    }
    try {
      await syncDbCardAssignees(card.id, card.assignees);
      persistenceStatus.clear();
    } catch (err) {
      persistenceStatus.report('uložení řešitelů karty', err);
    }
    return true;
  },

  /** One card, fully loaded (children + assignees), as the board shows it. Null = gone or no access. */
  async fetchCard(cardId: string): Promise<{ card: Card; columnId: string } | null> {
    if (!hasSupabaseConfig) return null;
    const { data, error } = await supabase.from('cards').select(CARD_SELECT).eq('id', cardId).maybeSingle();
    if (error || !data) return null;
    return { card: mapDbCard(data as DbCard), columnId: (data as DbCard).column_id };
  },

  /**
   * Saves the card's fields. With `expectedVersion` the write only happens if nobody else changed
   * the card since that version (otherwise: status 'conflict' + the current server state), so a
   * concurrent edit is never silently overwritten. Without it: last writer wins (moves, archive).
   */
  async updateCard(columnId: string, card: Card, projectId?: string, expectedVersion?: number): Promise<CardWriteResult> {
    if (!hasSupabaseConfig) {
      if (projectId) {
        const board = localStore.getBoard(projectId);
        localStore.saveBoard(
          projectId,
          board.map((col) =>
            col.id === columnId
              ? {
                  ...col,
                  cards: col.cards.map((c) =>
                    c.id === card.id ? { ...card, updatedAt: new Date().toISOString() } : c
                  ),
                }
              : col
          )
        );
      }
      return { status: 'ok' };
    }
    let query = supabase.from('cards').update(cardToDbFields(card)).eq('id', card.id);
    if (expectedVersion !== undefined) query = query.eq('version', expectedVersion);
    const { data, error } = await query.select('id, version');
    if (error) {
      persistenceStatus.report('uložení karty', error);
      return { status: 'error', message: error.message };
    }
    if (!data || data.length === 0) {
      const current = await this.fetchCard(card.id);
      if (expectedVersion !== undefined && current) {
        return { status: 'conflict', current: current.card, columnId: current.columnId };
      }
      const message = current ? 'Kartu se nepodařilo uložit.' : 'Karta už neexistuje nebo k ní nemáte přístup.';
      persistenceStatus.report('uložení karty', new Error(message));
      return { status: 'error', message };
    }
    try {
      await syncDbCardAssignees(card.id, card.assignees);
      persistenceStatus.clear();
    } catch (err) {
      persistenceStatus.report('uložení řešitelů karty', err);
      return { status: 'error', message: err instanceof Error ? err.message : 'Řešitele se nepodařilo uložit.' };
    }
    return { status: 'ok', version: (data[0] as { version?: number }).version };
  },

  async archiveCard(cardId: string, archived: boolean): Promise<void> {
    if (!hasSupabaseConfig) return;
    const { error } = await supabase
      .from('cards')
      .update({ archived, updated_at: new Date().toISOString() })
      .eq('id', cardId);
    if (error) {
      persistenceStatus.report('archivace karty', error);
    } else {
      persistenceStatus.clear();
    }
  },

  async deleteCard(cardId: string, columnId?: string, projectId?: string): Promise<void> {
    if (!hasSupabaseConfig) {
      if (projectId && columnId) {
        const board = localStore.getBoard(projectId);
        localStore.saveBoard(
          projectId,
          board.map((col) =>
            col.id === columnId ? { ...col, cards: col.cards.filter((c) => c.id !== cardId) } : col
          )
        );
      }
      return;
    }
    const { error } = await supabase.from('cards').delete().eq('id', cardId);
    if (error) {
      persistenceStatus.report('smazání karty', error);
    } else {
      persistenceStatus.clear();
    }
  },

  async moveCard(
    cardId: string,
    sourceColumnId: string,
    destinationColumnId: string,
    newPosition: number,
    projectId?: string
  ): Promise<boolean> {
    if (!hasSupabaseConfig) {
      if (projectId) {
        const board = localStore.getBoard(projectId);
        const sourceCol = board.find((col) => col.id === sourceColumnId);
        const cardToMove = sourceCol?.cards.find((c) => c.id === cardId);
        if (cardToMove) {
          localStore.saveBoard(
            projectId,
            board.map((col) => {
              if (col.id === sourceColumnId) {
                return { ...col, cards: col.cards.filter((c) => c.id !== cardId) };
              }
              if (col.id === destinationColumnId) {
                return { ...col, cards: [...col.cards, cardToMove] };
              }
              return col;
            })
          );
        }
      }
      return true;
    }
    const { data, error } = await supabase
      .from('cards')
      .update({
        column_id: destinationColumnId,
        position: newPosition,
      })
      .eq('id', cardId)
      .select('id');

    if (error || !data || data.length === 0) {
      persistenceStatus.report('přesun karty', error ?? new Error('Karta už neexistuje nebo ji nelze přesunout.'));
      return false;
    }
    persistenceStatus.clear();
    return true;
  },

  async addChecklistItem(cardId: string, item: ChecklistItem): Promise<void> {
    if (!hasSupabaseConfig) return;
    const { error } = await supabase.from('task_checklists').insert({
      id: item.id,
      card_id: cardId,
      text: item.text,
      completed: item.completed,
    });
    if (error) persistenceStatus.report('uložení položky checklistu', error);
  },

  /**
   * Field-level checklist write (RUN 01B): a toggle sends only `completed`, a rename only `text` and only if the
   * text is still what the editor started from. 'gone' = deleted meanwhile, 'conflict' = renamed meanwhile.
   */
  async updateChecklistItem(
    item: Pick<ChecklistItem, 'id'>,
    change: { completed: boolean } | { text: string; expectedText: string }
  ): Promise<{ status: 'ok' | 'conflict' | 'gone' | 'error'; current?: ChecklistItem }> {
    if (!hasSupabaseConfig) return { status: 'ok' };
    const q = 'completed' in change
      ? supabase.from('task_checklists').update({ completed: change.completed }).eq('id', item.id)
      : supabase.from('task_checklists').update({ text: change.text }).eq('id', item.id).eq('text', change.expectedText);
    const { data, error } = await q.select('id');
    if (error) {
      persistenceStatus.report('uložení položky checklistu', error);
      return { status: 'error' };
    }
    if (!data || data.length === 0) {
      const { data: cur } = await supabase.from('task_checklists').select('id, text, completed').eq('id', item.id).maybeSingle();
      return cur ? { status: 'conflict', current: cur as ChecklistItem } : { status: 'gone' };
    }
    persistenceStatus.clear();
    return { status: 'ok' };
  },

  async deleteChecklistItem(itemId: string): Promise<void> {
    if (!hasSupabaseConfig) return;
    const { error } = await supabase.from('task_checklists').delete().eq('id', itemId);
    if (error) persistenceStatus.report('smazání položky checklistu', error);
  },

  /**
   * New comment. Author, author name and time are set by the database (the client cannot claim to
   * be someone else); mentions are profile ids and are filtered to project members server-side.
   * Returns the stored comment, or null on failure (reported through persistenceStatus).
   */
  async addComment(cardId: string, comment: Comment): Promise<Comment | null> {
    if (!hasSupabaseConfig) return comment;
    const { data, error } = await supabase
      .from('task_comments')
      .insert({
        id: comment.id,
        card_id: cardId,
        author_name: comment.authorName,
        content: comment.content,
        mentions: comment.mentions ?? [],
      })
      .select('*')
      .single();
    if (error || !data) {
      persistenceStatus.report('uložení komentáře', error);
      return null;
    }
    persistenceStatus.clear();
    return mapDbComment(data as DbComment);
  },

  async editComment(commentId: string, content: string, mentions: string[]): Promise<Comment | null> {
    if (!hasSupabaseConfig) return null;
    const { data, error } = await supabase
      .from('task_comments')
      .update({ content, mentions })
      .eq('id', commentId)
      .select('*')
      .single();
    if (error || !data) {
      persistenceStatus.report('úprava komentáře', error);
      return null;
    }
    persistenceStatus.clear();
    return mapDbComment(data as DbComment);
  },

  /** Previous versions of an edited comment (newest first), readable by project members. */
  async fetchCommentRevisions(commentId: string): Promise<{ content: string; editedBy?: string; editedAt: string }[]> {
    if (!hasSupabaseConfig) return [];
    const { data } = await supabase.from('task_comment_revisions').select('content, edited_by, edited_at')
      .eq('comment_id', commentId).order('edited_at', { ascending: false });
    return (data ?? []).map((r) => ({ content: r.content, editedBy: r.edited_by ?? undefined, editedAt: r.edited_at }));
  },

  async deleteComment(commentId: string): Promise<boolean> {
    if (!hasSupabaseConfig) return true;
    const { data, error } = await supabase.from('task_comments').delete().eq('id', commentId).select('id');
    if (error || !data || data.length === 0) {
      persistenceStatus.report('smazání komentáře', error ?? new Error('Komentář nelze smazat.'));
      return false;
    }
    persistenceStatus.clear();
    return true;
  },

  /**
   * Per-task history is written by the DATABASE from the trusted operations (RUN 01B, activity_logs.card_id);
   * the old client-written text (task_activities) is legacy and read-only. Demo mode keeps it locally.
   */
  async addActivity(_cardId: string, _activity: ActivityLog): Promise<void> {
    return;
  },

  /** Trusted history of one task (newest first). */
  async fetchCardHistory(cardId: string): Promise<{ id: string; actionType: string; actorName: string; details: Record<string, unknown>; createdAt: string; source?: string }[]> {
    if (!hasSupabaseConfig) return [];
    const { data, error } = await supabase
      .from('activity_logs')
      .select('id, action_type, actor_name, details, created_at, source')
      .eq('card_id', cardId)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) return [];
    return (data ?? []).map((r) => ({ id: r.id, actionType: r.action_type, actorName: r.actor_name, details: (r.details ?? {}) as Record<string, unknown>, createdAt: r.created_at, source: r.source ?? undefined }));
  },

  async fetchRealtimeKey(projectId: string): Promise<string | null> {
    if (!hasSupabaseConfig) return null;
    const { data } = await supabase.from('projects').select('realtime_key').eq('id', projectId).maybeSingle();
    return ((data as { realtime_key?: string } | null)?.realtime_key) ?? null;
  },

  async createColumn(projectId: string, name: string, position: number): Promise<Column> {
    const newCol: Column = {
      id: `${projectId}-column-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name,
      cards: [],
    };

    if (!hasSupabaseConfig) {
      const board = localStore.getBoard(projectId);
      localStore.saveBoard(projectId, [...board, newCol]);
      return newCol;
    }

    try {
      const { error } = await supabase.from('columns').insert({
        id: newCol.id,
        project_id: projectId,
        name,
        position,
      });
      if (error) throw error;
      persistenceStatus.clear();
      return newCol;
    } catch (error) {
      persistenceStatus.report('vytvoření sloupce', error);
      throw error;
    }
  },

  async deleteColumn(projectId: string, columnId: string): Promise<void> {
    if (!hasSupabaseConfig) {
      const board = localStore.getBoard(projectId);
      localStore.saveBoard(projectId, board.filter((col) => col.id !== columnId));
      return;
    }

    try {
      await supabase.from('cards').delete().eq('column_id', columnId);
      const { error } = await supabase.from('columns').delete().eq('id', columnId);
      if (error) throw error;
      persistenceStatus.clear();
    } catch (error) {
      persistenceStatus.report('smazání sloupce', error);
      throw error;
    }
  },

  /** Atomic reorder (RPC reorder_columns): refused with 'conflict' when the set of columns changed meanwhile. */
  async reorderColumns(projectId: string, columns: Column[]): Promise<'ok' | 'conflict' | 'error'> {
    if (!hasSupabaseConfig) {
      localStore.saveBoard(projectId, columns);
      return 'ok';
    }
    const { error } = await supabase.rpc('reorder_columns', { p_project_id: projectId, p_ordered_ids: columns.map((c) => c.id) });
    if (error) {
      if (error.code === 'PT409') return 'conflict';
      persistenceStatus.report('změna pořadí sloupců', error);
      return 'error';
    }
    persistenceStatus.clear();
    return 'ok';
  },

  /**
   * Obnova stavu z AI History -- vždy v rozsahu JEDNOHO projektu (`projectId`):
   *  - `boardData` je pole: board tohoto projektu se nahradí zálohou. V Supabase
   *    to dělá RPC restore_project_board v JEDNÉ transakci (při chybě zůstane
   *    původní board), smí jen vlastník projektu a RLS platí dál.
   *  - `boardData` je null: projekt vytvořila AI, vrátit znamená smazat právě
   *    tento projekt (RLS: jen vlastník).
   * Žádné jiné projekty se nečtou, nemění ani nemažou. Seznam projektů ze
   * snapshotu se záměrně IGNORUJE -- dřív se podle něj mazaly všechny ostatní
   * projekty uživatele a přepisovaly jejich názvy/členství.
   */
  async restoreProjectSnapshot(projectId: string, boardData: Column[] | null): Promise<void> {
    if (!projectId) {
      throw new Error('Záznam neobsahuje projekt, který lze obnovit.');
    }

    if (!boardData) {
      await this.deleteProject(projectId);
      return;
    }

    if (!hasSupabaseConfig) {
      localStore.saveBoard(projectId, boardData);
      return;
    }

    const { error } = await supabase.rpc('restore_project_board_v2', {
      p_project_id: projectId,
      p_board: boardToRestorePayload(boardData),
    });
    if (error) {
      persistenceStatus.report('obnovení boardu ze zálohy', error);
      throw new Error(
        error.code === '42501'
          ? 'Board může obnovit jen vlastník projektu.'
          : 'Obnovu se nepodařilo provést. Board zůstal beze změny.'
      );
    }
    persistenceStatus.clear();
  },

  // --- Project Membership (Release 22) ---
  // Identita členů žije ve workspaceService. Projekt pouze uchovává výběr
  // (member_ids). Řešitelé karet se re-resolvují proti workspace při načtení
  // boardu v useKanbanBoard, takže se úpravy/mazání identit projeví automaticky.

  async setProjectMembers(projectId: string, memberIds: string[]): Promise<void> {
    if (!hasSupabaseConfig) {
      localStore.setProjectMembers(projectId, memberIds);
      return;
    }

    try {
      await setDbProjectMembers(projectId, memberIds);
      persistenceStatus.clear();
    } catch (error) {
      persistenceStatus.report('uložení členů projektu', error);
      throw error;
    }
  },
};

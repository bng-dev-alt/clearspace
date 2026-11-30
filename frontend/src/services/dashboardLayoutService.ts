import { supabase, hasSupabaseConfig } from '../lib/supabase';
import { REGISTRY_VERSION, defaultLayout, sanitizeLayout, type Placement } from '../lib/dashboardLayout';

/**
 * FP-06.04: the person's dashboard layout. Per user AND per project (table dashboard_layouts, RLS: own rows only, project rows only while
 * a member), plus one personal default (project_id NULL) used by every project without its own layout. Nobody else's dashboard changes.
 * Demo mode (no Supabase) keeps the same structure in localStorage. Everything read is sanitised (lib/dashboardLayout).
 */
export type LayoutSource = 'project' | 'personal-default' | 'builtin';

const lsKey = (userId: string, projectId: string | null) => `clearspace-dashboard:${userId}:${projectId ?? '*'}`;

function lsRead(userId: string, projectId: string | null): { v: number; layout: unknown } | null {
  try {
    const raw = localStorage.getItem(lsKey(userId, projectId));
    return raw ? (JSON.parse(raw) as { v: number; layout: unknown }) : null;
  } catch {
    return null;
  }
}
function lsWrite(userId: string, projectId: string | null, layout: Placement[] | null) {
  try {
    if (layout) localStorage.setItem(lsKey(userId, projectId), JSON.stringify({ v: REGISTRY_VERSION, layout }));
    else localStorage.removeItem(lsKey(userId, projectId));
  } catch { /* storage unavailable: the layout lives for this visit only */ }
}

type Row = { project_id: string | null; registry_version: number; layout: unknown };

export const dashboardLayoutService = {
  async load(userId: string, projectId: string): Promise<{ layout: Placement[]; source: LayoutSource }> {
    if (!hasSupabaseConfig) {
      const own = lsRead(userId, projectId);
      if (own) return { layout: sanitizeLayout(own.layout, own.v), source: 'project' };
      const def = lsRead(userId, null);
      if (def) return { layout: sanitizeLayout(def.layout, def.v), source: 'personal-default' };
      return { layout: defaultLayout(), source: 'builtin' };
    }
    // one round trip for both rows; the project id is never spliced into a filter string (RLS returns only the caller's own rows)
    const { data, error } = await supabase
      .from('dashboard_layouts')
      .select('project_id, registry_version, layout')
      .eq('user_id', userId);
    if (error) throw new Error('Rozložení dashboardu se nepodařilo načíst.');
    const rows = (data ?? []) as Row[];
    const own = rows.find((r) => r.project_id === projectId);
    if (own) return { layout: sanitizeLayout(own.layout, own.registry_version), source: 'project' };
    const def = rows.find((r) => r.project_id === null);
    if (def) return { layout: sanitizeLayout(def.layout, def.registry_version), source: 'personal-default' };
    return { layout: defaultLayout(), source: 'builtin' };
  },

  /** Saves the layout for this project only (or, with projectId null, as the person's default for all projects without their own). */
  async save(userId: string, projectId: string | null, layout: Placement[]): Promise<void> {
    if (!hasSupabaseConfig) return lsWrite(userId, projectId, layout);
    const { error } = await supabase
      .from('dashboard_layouts')
      .upsert({ user_id: userId, project_id: projectId, registry_version: REGISTRY_VERSION, layout, updated_at: new Date().toISOString() }, { onConflict: 'user_id,project_id' });
    if (error) throw new Error('Rozložení dashboardu se nepodařilo uložit.');
  },
};

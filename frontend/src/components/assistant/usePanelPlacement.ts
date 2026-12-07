'use client';

import { useCallback, useState } from 'react';

/**
 * Where the assistant panel sits (left / right / centred floating window) and how wide the side panel is.
 * Same three positions and the same vocabulary as the task-detail drawer ('left' | 'right' | 'focused'); the choice is remembered on this
 * device (localStorage). Until the user picks one for the assistant, the position they chose for the task detail is used.
 * The width is only a preference: CSS clamps it to the viewport, so a stored width can never push the panel off a small screen.
 */
/** RUN 02: + 'expanded' (wide centred reading mode for long answers and briefings). */
export type Placement = 'left' | 'right' | 'focused' | 'expanded';
export const PLACEMENT_KEY = 'assistant_panel_mode';
export const WIDTH_KEY = 'assistant_panel_width';
export const MIN_WIDTH = 380;
export const MAX_WIDTH = 960;
const VALID: Placement[] = ['left', 'right', 'focused', 'expanded'];

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage blocked: the choice just lasts for this session */ } };

export const clampWidth = (w: number, viewport: number) => Math.round(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, viewport - 240, w)));

export function usePanelPlacement() {
  const [placement, setPlacementState] = useState<Placement>(() => {
    const own = read(PLACEMENT_KEY) as Placement | null;
    if (own && VALID.includes(own)) return own;
    const task = read('task_detail_mode') as Placement | null;
    return task && VALID.includes(task) && task !== 'expanded' ? task : 'right';
  });
  const [width, setWidthState] = useState<number | null>(() => {
    const raw = Number(read(WIDTH_KEY));
    return Number.isFinite(raw) && raw >= MIN_WIDTH ? Math.min(raw, MAX_WIDTH) : null;
  });
  const setPlacement = useCallback((p: Placement) => { setPlacementState(p); write(PLACEMENT_KEY, p); }, []);
  /** `persist: false` while dragging (state only); the final width is stored once on release / key press. */
  const setWidth = useCallback((w: number | null, persist = true) => {
    setWidthState(w);
    if (persist) write(WIDTH_KEY, w === null ? null : String(w));
  }, []);
  return { placement, setPlacement, width, setWidth };
}

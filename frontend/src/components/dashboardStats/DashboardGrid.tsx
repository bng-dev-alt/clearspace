'use client';

import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, FoldHorizontal, UnfoldHorizontal, FoldVertical, UnfoldVertical, GripVertical, Plus, RotateCcw, Check, X, Pencil, Bookmark } from 'lucide-react';
import {
  GRID_COLUMNS, MAX_ROWS, WIDGETS, clampH, clampW, moveTo, nudge, resize, setVisible, widgetSpec,
  type Placement, type WidgetCategory, type WidgetKey,
} from '../../lib/dashboardLayout';

/**
 * FP-06.04 customizable dashboard grid (pattern: MicroCRM widget grid, adapted). 12-column CSS grid, position = order, size = span.
 * Edit mode: drag a widget onto another (mouse), resize from the corner (pointer), and the same actions with buttons/arrow keys for
 * keyboard and touch. Below 700px every widget is full width (order kept). Every change goes to `onChange`; the parent persists it.
 */
export interface DashboardGridProps {
  layout: Placement[];
  /** functional update: always applied to the latest layout (two quick actions never overwrite each other); returns the result */
  onChange: (update: (current: Placement[]) => Placement[]) => Placement[];
  render: (key: WidgetKey) => { node: React.ReactNode; subtitle?: string; bare?: boolean };
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  onReset: () => void;
  onSaveAsDefault: () => void;
  saveState: 'idle' | 'saving' | 'saved' | 'error';
  defaultNote: string | null;
}

const CATEGORIES: WidgetCategory[] = ['Úkoly', 'Stav projektu', 'Analytika', 'Plánování', 'Porady', 'Tým', 'Project Intelligence', 'Aktivita'];
const ROW_PX = 112;
const GAP_PX = 16;

export default function DashboardGrid({ layout, onChange, render, editing, onEditingChange, onReset, onSaveAsDefault, saveState, defaultNote }: DashboardGridProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [dragKey, setDragKey] = useState<WidgetKey | null>(null);
  const [overKey, setOverKey] = useState<WidgetKey | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [announce, setAnnounce] = useState('');
  const resizing = useRef<{ key: WidgetKey; x: number; y: number; w: number; h: number } | null>(null);
  const catalogId = useId();
  const visible = layout.filter((p) => p.on);

  // FINAL POLISH 1.1 (MicroCRM pattern): when the ORDER changes, every moved widget glides from its old place (FLIP, transform
  // only, measured once per change -- no per-frame layout reads). Skipped while resizing (the span change is the feedback), for
  // the widget being dragged, and under reduced motion.
  const rects = useRef(new Map<string, { x: number; y: number }>());
  const prevOrder = useRef('');
  const orderKey = visible.map((p) => p.key).join(',');
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const els = Array.from(grid.querySelectorAll<HTMLElement>('[data-widget]'));
    // grid-relative positions (not viewport): a scroll between two changes must not read as movement
    const next = new Map<string, { x: number; y: number }>();
    for (const el of els) next.set(el.dataset.widget!, { x: el.offsetLeft, y: el.offsetTop });
    const reordered = prevOrder.current !== '' && prevOrder.current !== orderKey;
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reordered && !reduce && !resizing.current && typeof Element.prototype.animate === 'function') {
      for (const el of els) {
        const k = el.dataset.widget!;
        const a = rects.current.get(k), b = next.get(k)!;
        if (!a || k === dragKey) continue;
        const dx = a.x - b.x, dy = a.y - b.y;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
        el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
      }
    }
    rects.current = next;
    prevOrder.current = orderKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-measure on every layout change, animate only a new order
  }, [layout]);

  const say = (msg: string) => setAnnounce(msg);
  const pos = (l: Placement[], key: WidgetKey) => l.filter((p) => p.on).findIndex((p) => p.key === key) + 1;

  const doNudge = (key: WidgetKey, dir: -1 | 1) => {
    const next = onChange((cur) => nudge(cur, key, dir));
    say(`${widgetSpec(key).title}: pozice ${pos(next, key)} z ${next.filter((x) => x.on).length}.`);
  };
  const doResize = (p: Placement, dw: number, dh: number) => {
    const next = onChange((cur) => {
      const c = cur.find((x) => x.key === p.key) ?? p;
      return resize(cur, p.key, clampW(p.key, c.w + dw), clampH(p.key, c.h + dh));
    });
    const r = next.find((x) => x.key === p.key)!;
    say(`${widgetSpec(p.key).title}: šířka ${r.w} z ${GRID_COLUMNS}, výška ${r.h}.`);
  };
  const toggle = (key: WidgetKey, on: boolean) => {
    onChange((cur) => setVisible(cur, key, on));
    say(`${widgetSpec(key).title} ${on ? 'přidán na konec dashboardu' : 'odebrán'}.`);
  };

  const onPointerDown = (e: React.PointerEvent, p: Placement) => {
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    resizing.current = { key: p.key, x: e.clientX, y: e.clientY, w: p.w, h: p.h };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const r = resizing.current;
    const grid = gridRef.current;
    if (!r || !grid) return;
    const unit = (grid.clientWidth - (GRID_COLUMNS - 1) * GAP_PX) / GRID_COLUMNS + GAP_PX;
    const w = clampW(r.key, r.w + Math.round((e.clientX - r.x) / unit));
    const h = clampH(r.key, r.h + Math.round((e.clientY - r.y) / (ROW_PX + GAP_PX)));
    const cur = layout.find((p) => p.key === r.key)!;
    if (w !== cur.w || h !== cur.h) onChange((l) => resize(l, r.key, w, h));
  };
  const onPointerUp = () => { resizing.current = null; };

  return (
    <div className={`dash ${editing ? 'dash--editing' : ''}`} data-testid="dashboard-grid-root">
      <div className="dash-toolbar" role="toolbar" aria-label="Úpravy dashboardu">
        {editing ? (
          <>
            <span className="dash-toolbar__hint">
              Přetáhněte widget na jiné místo nebo použijte tlačítka. Změny se ukládají automaticky
              {saveState === 'saving' && ' – ukládám…'}
              {saveState === 'saved' && ' – uloženo.'}
              {saveState === 'error' && <strong className="dash-toolbar__error"> – uložení selhalo, zkuste změnu zopakovat.</strong>}
            </span>
            <button type="button" className="cs-btn cs-btn--secondary cs-btn--sm" aria-expanded={catalogOpen} aria-controls={catalogId} onClick={() => setCatalogOpen((v) => !v)} data-testid="dash-catalog-toggle">
              <Plus size={14} aria-hidden="true" /> Přidat widget
            </button>
            <button type="button" className="cs-btn cs-btn--secondary cs-btn--sm" onClick={onReset} data-testid="dash-reset">
              <RotateCcw size={14} aria-hidden="true" /> Obnovit výchozí
            </button>
            <button type="button" className="cs-btn cs-btn--secondary cs-btn--sm" onClick={onSaveAsDefault} data-testid="dash-save-default" title="Projekty bez vlastního rozložení použijí toto">
              <Bookmark size={14} aria-hidden="true" /> Použít ve všech projektech
            </button>
            <button type="button" className="cs-btn cs-btn--primary cs-btn--sm" onClick={() => { onEditingChange(false); setCatalogOpen(false); }} data-testid="dash-edit-done">
              <Check size={14} aria-hidden="true" /> Hotovo
            </button>
          </>
        ) : (
          <>
            {defaultNote && <span className="dash-toolbar__hint">{defaultNote}</span>}
            <button type="button" className="cs-btn cs-btn--secondary cs-btn--sm" onClick={() => onEditingChange(true)} data-testid="dash-edit">
              <Pencil size={14} aria-hidden="true" /> Upravit dashboard
            </button>
          </>
        )}
      </div>

      {editing && catalogOpen && (
        <section id={catalogId} className="dash-catalog" aria-label="Katalog widgetů" data-testid="dash-catalog">
          {CATEGORIES.map((cat) => {
            const items = WIDGETS.filter((w) => w.category === cat);
            return (
              <div key={cat} className="dash-catalog__group">
                <h3 className="dash-catalog__cat">{cat}</h3>
                <ul>
                  {items.map((w) => {
                    const on = !!layout.find((p) => p.key === w.key)?.on;
                    return (
                      <li key={w.key}>
                        <span className="dash-catalog__text"><strong>{w.title}{on && <em className="dash-catalog__on"> · na dashboardu</em>}</strong><span>{w.description}</span></span>
                        <button type="button" className={`cs-btn cs-btn--sm ${on ? 'cs-btn--secondary' : 'cs-btn--primary'}`}
                          aria-label={`${on ? 'Odebrat z dashboardu' : 'Přidat na dashboard'}: ${w.title}`} onClick={() => toggle(w.key, !on)} data-on={on} data-testid={`dash-catalog-${w.key}`}>
                          {on ? 'Odebrat' : 'Přidat'}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </section>
      )}

      <p className="cs-sr-only" aria-live="polite">{announce}</p>

      {visible.length === 0 ? (
        <p className="dash-empty">Dashboard je prázdný. Přidejte widgety v režimu úprav, nebo obnovte výchozí rozložení.</p>
      ) : (
        <div ref={gridRef} className="dash-grid" data-testid="project-dashboard-grid" onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
          {visible.map((p, i) => {
            const spec = widgetSpec(p.key);
            const { node, subtitle, bare } = render(p.key);
            const titleId = `dash-w-${p.key}`;
            return (
              <section
                key={p.key}
                className={`dash-widget ${bare ? 'dash-widget--bare' : 'cs-card'} ${dragKey === p.key ? 'is-dragging' : ''} ${overKey === p.key && dragKey !== p.key ? 'is-over' : ''}`}
                style={{ '--w': p.w, '--h': p.h } as React.CSSProperties}
                data-size={p.w <= 3 ? 's' : p.w <= 6 ? 'm' : 'l'}
                data-kind={p.key.startsWith('metric-') ? 'metric' : 'panel'}
                data-widget={p.key}
                data-testid={`dash-widget-${p.key}`}
                aria-labelledby={titleId}
                draggable={editing}
                onDragStart={(e) => { if (!editing) return; setDragKey(p.key); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.key); }}
                onDragOver={(e) => { if (!editing || !dragKey) return; e.preventDefault(); setOverKey(p.key); }}
                onDragLeave={() => setOverKey((k) => (k === p.key ? null : k))}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragKey && dragKey !== p.key) { const k = dragKey; const next = onChange((cur) => moveTo(cur, k, p.key)); say(`${widgetSpec(k).title}: pozice ${pos(next, k)} z ${visible.length}.`); }
                  setDragKey(null); setOverKey(null);
                }}
                onDragEnd={() => { setDragKey(null); setOverKey(null); }}
              >
                {editing && (
                  <div className="dash-edit" data-testid={`dash-edit-${p.key}`}>
                    <button type="button" className="dash-edit__grip" aria-label={`Přesunout ${spec.title} (šipkami vlevo a vpravo)`} title="Přetáhněte, nebo použijte šipky"
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); doNudge(p.key, -1); }
                        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); doNudge(p.key, 1); }
                      }}>
                      <GripVertical size={16} aria-hidden="true" />
                    </button>
                    <span className="dash-edit__name">{spec.title}</span>
                    <span className="dash-edit__size" aria-hidden="true">{p.w}×{p.h}</span>
                    <span className="dash-edit__btns">
                      <button type="button" onClick={() => doNudge(p.key, -1)} disabled={i === 0} aria-label={`${spec.title}: posunout dřív`} title="Posunout dřív"><ChevronLeft size={14} aria-hidden="true" /></button>
                      <button type="button" onClick={() => doNudge(p.key, 1)} disabled={i === visible.length - 1} aria-label={`${spec.title}: posunout později`} title="Posunout později"><ChevronRight size={14} aria-hidden="true" /></button>
                      <button type="button" onClick={() => doResize(p, -1, 0)} disabled={p.w <= spec.minW} aria-label={`${spec.title}: užší`} title="Užší" data-testid={`dash-narrower-${p.key}`}><FoldHorizontal size={14} aria-hidden="true" /></button>
                      <button type="button" onClick={() => doResize(p, 1, 0)} disabled={p.w >= (spec.maxW ?? GRID_COLUMNS)} aria-label={`${spec.title}: širší`} title="Širší" data-testid={`dash-wider-${p.key}`}><UnfoldHorizontal size={14} aria-hidden="true" /></button>
                      <button type="button" onClick={() => doResize(p, 0, -1)} disabled={p.h <= spec.minH} aria-label={`${spec.title}: nižší`} title="Nižší"><FoldVertical size={14} aria-hidden="true" /></button>
                      <button type="button" onClick={() => doResize(p, 0, 1)} disabled={p.h >= MAX_ROWS} aria-label={`${spec.title}: vyšší`} title="Vyšší"><UnfoldVertical size={14} aria-hidden="true" /></button>
                      <button type="button" onClick={() => toggle(p.key, false)} aria-label={`Odebrat ${spec.title}`} title="Odebrat z dashboardu" data-testid={`dash-remove-${p.key}`}><X size={14} aria-hidden="true" /></button>
                    </span>
                  </div>
                )}
                {!bare && (
                  <header className="dash-widget__head">
                    <h3 id={titleId} className="dash-widget__title">{spec.title}</h3>
                    {subtitle && <span className="dash-widget__sub">{subtitle}</span>}
                  </header>
                )}
                {bare && <h3 id={titleId} className="cs-sr-only">{spec.title}</h3>}
                <div className="dash-widget__body">{node}</div>
                {editing && (
                  <span className="dash-widget__resize" aria-hidden="true" onPointerDown={(e) => onPointerDown(e, p)} title="Táhnutím změníte velikost" />
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

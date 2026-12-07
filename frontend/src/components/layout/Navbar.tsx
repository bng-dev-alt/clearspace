'use client';

import React, { useState, useRef, useEffect } from 'react';
import { DialogFocus } from '../ui/useDialogFocus';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '../../hooks/useAuth';
import NotificationBell from '../collab/NotificationBell';
import { useClickOutside } from '../../hooks/useClickOutside';
import { useTheme, ThemeChoice } from '../../contexts/ThemeContext';
import { deriveInitials } from '../../services/workspaceService';
import { LogOut, Sun, Moon, Monitor, Menu, X, Sparkles, Plus, LayoutGrid, CalendarDays, LayoutDashboard, Search, Link2, Bell, Check, Info } from 'lucide-react';
import { MONOGRAPH_ENABLED } from '../../lib/designStyle';
import { kanbanService } from '../../services/kanbanService';
import { AppearanceButton, PALETTES, PaletteSwatch } from './AppearanceMenu';
import { hasSupabaseConfig } from '../../lib/supabase';
import { preloadable, usePreloadOnIdle } from '../../lib/preloadable';

// FP-11: the assistant panel's data loads only when opened (no request before that). RUN 15.1: its CODE is fetched while the browser is
// idle and rendered without Suspense, so the first open answers at once (was ~300 ms, see lib/preloadable).
const AssistantPanel = preloadable(() => import('../assistant/AssistantPanel'));
const ASSISTANT_OPEN_KEY = 'assistant_open';
/** RUN 15: any page can open the panel with a prepared (NOT sent) question: window.dispatchEvent(new CustomEvent(ASSISTANT_OPEN_EVENT, { detail: { question } })). */
export const ASSISTANT_OPEN_EVENT = 'cs:assistant-open';
import { MonographRail, MonographBottomNav, MonographSubNav, type NavEntry, type SubNavItem } from './MonographNav';

// ThemeToggle component...

const THEME_OPTIONS: { value: ThemeChoice; Icon: typeof Sun; label: string }[] = [
  { value: 'light', Icon: Sun, label: 'Světlý režim' },
  { value: 'system', Icon: Monitor, label: 'Podle systému' },
  { value: 'dark', Icon: Moon, label: 'Tmavý režim' },
];

function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  return (
    <>
    <div className="theme-toggle" role="group" aria-label="Přepínač motivu">
      {THEME_OPTIONS.map(({ value, Icon, label }) => (
        <button
          key={value}
          type="button"
          className={`theme-toggle-btn ${theme === value ? 'active' : ''}`}
          onClick={() => setTheme(value)}
          title={label}
          aria-label={label}
          aria-pressed={theme === value}
          data-testid={`theme-${value}`}
        >
          <Icon size={14} />
        </button>
      ))}
    </div>
    </>
  );
}

/**
 * FP-06.02 profile menu: identity, real destinations only, appearance (Světlý / Tmavý / Podle systému), sign-out.
 * WAI-ARIA menu button: Enter/Space/ArrowDown open on the first item, ArrowUp on the last; arrows, Home and End move; Escape and Tab
 * close (Escape returns focus to the button); a click outside closes. Nothing here duplicates the bar.
 */
function ProfileMenu({ displayName, displayEmail, onLogout }: { displayName: string; displayEmail: string; onLogout: () => void }) {
  const { theme, setTheme, palette, setPalette } = useTheme();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusAt = useRef<'first' | 'last'>('first');
  useClickOutside(wrapRef as React.RefObject<HTMLElement | null>, () => setOpen(false));

  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []);
  useEffect(() => {
    if (!open) return;
    const list = items();
    (focusAt.current === 'last' ? list[list.length - 1] : list[0])?.focus();
  }, [open]);

  const close = (refocus: boolean) => { setOpen(false); if (refocus) btnRef.current?.focus(); };
  const onMenuKey = (e: React.KeyboardEvent) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const go = (j: number) => { e.preventDefault(); list[(j + list.length) % list.length]?.focus(); };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'Escape') { e.preventDefault(); close(true); }
    else if (e.key === 'Tab') setOpen(false);
  };
  const onBtnKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); focusAt.current = e.key === 'ArrowUp' ? 'last' : 'first'; setOpen(true); }
  };

  return (
    <div className="profile-menu" ref={wrapRef}>
      <button
        ref={btnRef}
        type="button"
        className="navbar-avatar"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="profile-menu"
        aria-label={`Účet ${displayName}`}
        onClick={() => { focusAt.current = 'first'; setOpen((v) => !v); }}
        onKeyDown={onBtnKey}
        data-testid="navbar-avatar-btn"
      >
        {deriveInitials(displayName)}
      </button>
      {open && (
        <div id="profile-menu" ref={menuRef} className="profile-menu__panel" role="menu" aria-label="Účet a nastavení" onKeyDown={onMenuKey} data-testid="navbar-dropdown">
          <div className="profile-menu__id" role="presentation">
            <strong>{displayName}</strong>
            {displayEmail && <span>{displayEmail}</span>}
          </div>
          <div className="profile-menu__group" role="group" aria-label="Nastavení">
            <Link href="/settings?sekce=google" role="menuitem" tabIndex={-1} className="profile-menu__item" onClick={() => setOpen(false)} data-testid="navbar-settings-link">
              <Link2 size={15} aria-hidden="true" /> Propojené účty
            </Link>
            <Link href="/settings?sekce=oznameni" role="menuitem" tabIndex={-1} className="profile-menu__item" onClick={() => setOpen(false)} data-testid="navbar-notify-prefs-link">
              <Bell size={15} aria-hidden="true" /> Předvolby oznámení
            </Link>
          </div>
          <div className="profile-menu__group" role="group" aria-labelledby="profile-menu-appearance">
            <span id="profile-menu-appearance" className="profile-menu__label">Vzhled</span>
            {MENU_THEME_ORDER.map((value) => { const Icon = THEME_OPTIONS.find((o) => o.value === value)!.Icon; return (
              <button key={value} type="button" role="menuitemradio" aria-checked={theme === value} tabIndex={-1}
                className="profile-menu__item" onClick={() => setTheme(value)} data-testid={`menu-theme-${value}`}>
                <Icon size={15} aria-hidden="true" /> {MENU_THEME_LABEL[value]}
                {theme === value && <Check size={14} aria-hidden="true" className="profile-menu__check" />}
              </button>
            ); })}
          </div>
          {MONOGRAPH_ENABLED && (
            <div className="profile-menu__group" role="group" aria-labelledby="profile-menu-palette">
              <span id="profile-menu-palette" className="profile-menu__label">Barevná paleta</span>
              {PALETTES.map((p) => (
                <button key={p.value} type="button" role="menuitemradio" aria-checked={palette === p.value} tabIndex={-1}
                  className="profile-menu__item" onClick={() => setPalette(p.value)} data-testid={`menu-palette-${p.value}`}>
                  <PaletteSwatch value={p.value} /> {p.label}
                  {palette === p.value && <Check size={14} aria-hidden="true" className="profile-menu__check" />}
                </button>
              ))}
            </div>
          )}
          <div className="profile-menu__group">
            <button type="button" role="menuitem" tabIndex={-1} className="profile-menu__item is-danger" onClick={() => { setOpen(false); onLogout(); }} data-testid="logout-btn">
              <LogOut size={15} aria-hidden="true" /> Odhlásit se
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const MENU_THEME_LABEL: Record<ThemeChoice, string> = { light: 'Světlý', dark: 'Tmavý', system: 'Podle systému' };
const MENU_THEME_ORDER: ThemeChoice[] = ['light', 'dark', 'system'];

function MobilePalettePicker() {
  const { palette, setPalette } = useTheme();
  return (
    <div className="palette-toggle" role="radiogroup" aria-label="Barevná paleta">
      {PALETTES.map((p) => (
        <button key={p.value} type="button" role="radio" aria-checked={palette === p.value} className={`palette-toggle__btn${palette === p.value ? ' active' : ''}`}
          onClick={() => setPalette(p.value)} data-testid={`mobile-palette-${p.value}`}>
          <PaletteSwatch value={p.value} /> {p.label.replace('Monograph ', '')}
        </button>
      ))}
    </div>
  );
}

/**
 * Kontext boardu pro mobilní menu. Volitelný -- ostatní stránky renderují
 * <Navbar /> beze změny a příslušné sekce menu se prostě nezobrazí.
 * Díky tomu nevzniká zvláštní "mobilní navbar" ani duplicitní komponenta.
 */
export interface NavbarBoardActions {
  onOpenIntelligence: () => void;
  onNewTask: () => void;
  onOpenSearch?: () => void;
  viewMode: 'board' | 'calendar' | 'dashboard';
  onViewModeChange: (mode: 'board' | 'calendar' | 'dashboard') => void;
}

interface NavbarProps {
  boardActions?: NavbarBoardActions;
}

export default function Navbar({ boardActions }: NavbarProps) {
  const pathname = usePathname() || '';
  const router = useRouter();
  const { designStyle } = useTheme();
  const isMonograph = MONOGRAPH_ENABLED && designStyle === 'monograph';
  const { profile, logout } = useAuth();
  const [lastProjectId, setLastProjectId] = useState<string | null>(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  // FP-11: the panel stays open across page changes in this tab (each page renders its own Navbar); opening never calls the model
  const [assistantOpen, setAssistantOpen] = useState(false);
  // RUN 02: minimized = hidden but still mounted (conversation, input and scroll position stay); Alt+J toggles
  const [assistantMin, setAssistantMin] = useState(false);
  const [assistantDraft, setAssistantDraft] = useState<string | undefined>(undefined);
  useEffect(() => {
    try {
      const v = sessionStorage.getItem(ASSISTANT_OPEN_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring the panel state after hydration
      if (v === '1' || v === 'min') { setAssistantOpen(true); setAssistantMin(v === 'min'); }
    } catch { /* storage blocked */ }
  }, []);
  const toggleAssistant = (open: boolean, min = false) => {
    setAssistantOpen(open);
    setAssistantMin(open && min);
    try { sessionStorage.setItem(ASSISTANT_OPEN_KEY, open ? (min ? 'min' : '1') : '0'); } catch { /* storage blocked */ }
  };
  useEffect(() => {
    if (!hasSupabaseConfig) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || e.code !== 'KeyJ') return;
      e.preventDefault();
      if (!assistantOpen) toggleAssistant(true);
      else toggleAssistant(true, !assistantMin);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  usePreloadOnIdle(hasSupabaseConfig ? AssistantPanel.preload : () => Promise.resolve());
  const menuPanelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onOpen = (e: Event) => {
      const q = (e as CustomEvent<{ question?: string }>).detail?.question;
      setAssistantDraft(typeof q === 'string' ? q.slice(0, 500) : undefined);
      setAssistantOpen(true);
      setAssistantMin(false);
      try { sessionStorage.setItem(ASSISTANT_OPEN_KEY, '1'); } catch { /* storage blocked */ }
    };
    window.addEventListener(ASSISTANT_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(ASSISTANT_OPEN_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const id = localStorage.getItem('last_opened_project_id');
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLastProjectId(id);
    }
  }, [pathname]);


  // Mobilní menu: Escape zavře, tělo se nescrolluje pod panelem, focus jde do panelu.
  useEffect(() => {
    if (!isMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    menuPanelRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [isMenuOpen]);

  // Rozpoznání aktivní sekce podle aktuální adresy
  // RUN 15: '/' = 01 Přehled (Command Center), '/projects' = 02 Projekty (the list that used to live at '/')
  const isOverviewActive = pathname === '/';
  const isProjectsActive = pathname === '/projects';
  const isBoardActive = pathname.startsWith('/projects/');

  const closeMenu = () => setIsMenuOpen(false);

  const handleLogout = async () => {
    closeMenu();
    await logout();
    router.push('/login');
  };

  // FP-08: Board = the project you are in, else the last opened one -- but only if it still exists and you can still see it
  // (RLS); a deleted or revoked project is forgotten and you land on the project overview instead.
  const handleBoardClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    closeMenu();
    const current = pathname.match(/^\/projects\/([^/]+)/)?.[1];
    // already on the project page: switch its view in place (same route, nothing to load)
    if (current && boardActions) { boardActions.onViewModeChange('board'); return; }
    let target = current ?? lastProjectId;
    if (target && !current) {
      const ok = await kanbanService.fetchProjectById(target).catch(() => null);
      if (!ok) { try { localStorage.removeItem('last_opened_project_id'); } catch { /* ignore */ } setLastProjectId(null); target = null; }
    }
    router.push(target ? `/projects/${target}?view=board` : '/projects');
  };

  const handleTeamClick = (e: React.MouseEvent) => {
    e.preventDefault();
    closeMenu();
    router.push('/team');
  };

  const displayName = profile?.display_name || profile?.email?.split('@')[0] || 'Uživatel';
  const isAdminOrOwner = (profile?.workspace_role || 'owner') === 'owner' || profile?.workspace_role === 'admin';
  const displayEmail = profile?.email || '';


  // Jediná definice navigace -- používá ji desktop lišta i mobilní menu (FP-08 čtyři sekce; RUN 15 přidává 01 Přehled).
  const navItems: NavEntry[] = [
    { key: 'overview', label: 'Přehled', href: '/', onClick: closeMenu, active: isOverviewActive, testId: 'navbar-overview-link' },
    { key: 'projects', label: 'Projekty', href: '/projects', onClick: closeMenu, active: isProjectsActive, testId: 'navbar-projects-link' },
    {
      key: 'board',
      label: 'Board',
      href: lastProjectId ? `/projects/${lastProjectId}?view=board` : '/projects',
      onClick: handleBoardClick,
      active: isBoardActive,
      testId: 'navbar-board-link',
    },
    { key: 'calendar', label: 'Kalendář', href: '/calendar', onClick: closeMenu, active: pathname === '/calendar', testId: 'navbar-calendar-link' },
    { key: 'team', label: 'Tým', href: '/team', onClick: handleTeamClick, active: pathname === '/team', testId: 'navbar-team-link' },
  ];

  const runBoardAction = (fn: () => void) => {
    closeMenu();
    fn();
  };

  // Monograph: podnabídka pro trasy, kde stránka přepínač zobrazení sama nemá (na boardu ho nese stránka a CSS ho přečísluje).
  const projectMatch = pathname.match(/^\/projects\/([^/]+)/);
  const projectId = projectMatch?.[1];
  const setStoredView = (mode: string) => () => localStorage.setItem('board_view_mode', mode);
  let subNav: { n?: string; label: string; items: SubNavItem[] } | null = null;
  if (isMonograph && projectId && !boardActions && pathname.includes('/meetings')) {
    const base = `/projects/${projectId}`;
    // FP-13: the same project tabs, in the same order, as the project page itself (03.1 Přehled · 03.2 Board · 03.3 Kalendář · 03.4 Porady; 03 = Board since RUN 15)
    subNav = {
      n: '03',
      label: 'Zobrazení projektu',
      items: [
        { label: 'Přehled', href: `${base}?view=dashboard`, active: false, onClick: setStoredView('dashboard'), testId: 'subnav-dashboard' },
        { label: 'Board', href: `${base}?view=board`, active: false, onClick: setStoredView('board'), testId: 'subnav-board' },
        { label: 'Kalendář', href: `${base}?view=calendar`, active: false, onClick: setStoredView('calendar'), testId: 'subnav-calendar' },
        { label: 'Porady', href: `${base}/meetings`, active: true, testId: 'subnav-meetings' },
      ],
    };
  } else if (isMonograph && (pathname === '/ai-control-center' || pathname === '/ai-history')) {
    subNav = {
      label: 'AI',
      items: [
        { label: 'AI Studio', href: '/ai-control-center', active: pathname === '/ai-control-center' },
        { label: 'Historie AI', href: '/ai-history', active: pathname === '/ai-history' },
      ],
    };
  }

  return (
    <>
    {isMonograph && (
      <MonographRail
        items={navItems}
        utilities={
          <>
            {hasSupabaseConfig && (
              <button type="button" className="mg-util" onClick={() => (assistantOpen && assistantMin ? toggleAssistant(true) : toggleAssistant(!assistantOpen))} aria-pressed={assistantOpen && !assistantMin}
                title="AI asistent (Alt+J)" aria-keyshortcuts="Alt+J" data-testid="util-assistant" data-minimized={assistantMin ? 'true' : undefined}>
                <Sparkles size={18} aria-hidden="true" />
                <span className="sr-only">AI asistent</span>
              </button>
            )}
            <AppearanceButton />
            <Link href="/informace" className="mg-util" title="O aplikaci" aria-current={pathname === '/informace' ? 'page' : undefined} data-testid="util-about">
              <Info size={18} aria-hidden="true" />
              <span className="sr-only">O aplikaci</span>
            </Link>
          </>
        }
      />
    )}
    <header className="app-navbar">
      <div className="navbar-left">
        <Link href="/" className="navbar-logo" style={{ textDecoration: 'none', cursor: 'pointer' }}>
          clearspace<span className="logo-dot">.</span>
        </Link>
      </div>

      {!isMonograph && (
      <nav className="navbar-center">
        {navItems.map((item) => (
          <Link
            key={item.key}
            href={item.href}
            onClick={item.onClick}
            className={`nav-link ${item.active ? 'active' : ''}`}
            style={{ textDecoration: 'none', cursor: 'pointer' }}
            data-testid={item.testId}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      )}

      {/* FP-06.02: search (where the page has it) · notifications · account. Appearance lives in the account menu, not in the bar. */}
      {boardActions?.onOpenSearch && (
        <div className="navbar-search-slot">
          <button type="button" onClick={boardActions.onOpenSearch} title="Hledat (Cmd+K)" aria-label="Hledat v projektu (Cmd+K)" className="navbar-search-btn" data-testid="open-global-search-btn">
            <Search size={14} aria-hidden="true" />
            <kbd className="navbar-search-hint" aria-hidden="true">⌘K</kbd>
          </button>
        </div>
      )}
      {/* Oznámení (RUN 01): viditelné na všech šířkách. */}
      <NotificationBell />
      <div className="navbar-right">
        <ProfileMenu displayName={displayName} displayEmail={displayEmail} onLogout={handleLogout} />
      </div>

      {/* --- Mobil: hamburger (viditelný jen pod 768px, řeší CSS) --- */}
      <button
        type="button"
        className="navbar-burger"
        onClick={() => setIsMenuOpen(true)}
        aria-label="Otevřít menu"
        aria-expanded={isMenuOpen}
        aria-controls="mobile-menu"
        data-testid="navbar-burger"
      >
        <Menu size={22} />
      </button>

      {isMenuOpen && (
        <div className="mobile-menu-overlay" onClick={closeMenu} data-testid="mobile-menu-overlay">
          <div
            id="mobile-menu"
            className="mobile-menu"
            role="dialog"
            aria-modal="true"
            aria-label="Hlavní menu"
            tabIndex={-1}
            ref={menuPanelRef}
            onClick={(e) => e.stopPropagation()}
            data-testid="mobile-menu"
          >
            <DialogFocus />
            <div className="mobile-menu-head">
              <span className="navbar-logo">clearspace<span className="logo-dot">.</span></span>
              <button
                type="button"
                className="mobile-menu-close"
                onClick={closeMenu}
                aria-label="Zavřít menu"
                data-testid="mobile-menu-close"
              >
                <X size={20} />
              </button>
            </div>

            <nav className="mobile-menu-section" aria-label="Navigace">
              <span className="mobile-menu-label">Navigace</span>
              {navItems.map((item) => (
                <Link
                  key={item.key}
                  href={item.href}
                  onClick={item.onClick}
                  className={`mobile-menu-item ${item.active ? 'active' : ''}`}
                >
                  {item.label}
                </Link>
              ))}
            </nav>

            {boardActions && (
              <>
                <div className="mobile-menu-section">
                  <span className="mobile-menu-label">Akce</span>
                  <button
                    type="button"
                    className="mobile-menu-item"
                    onClick={() => runBoardAction(boardActions.onOpenIntelligence)}
                    data-testid="mobile-menu-intelligence"
                  >
                    <Sparkles size={16} /> Project Intelligence
                  </button>
                  <button
                    type="button"
                    className="mobile-menu-item"
                    onClick={() => runBoardAction(boardActions.onNewTask)}
                    data-testid="mobile-menu-new-task"
                  >
                    <Plus size={16} /> Nový úkol
                  </button>
                  {boardActions.onOpenSearch && (
                    <button
                      type="button"
                      className="mobile-menu-item"
                      onClick={() => runBoardAction(boardActions.onOpenSearch!)}
                      data-testid="mobile-menu-search"
                    >
                      <Search size={16} /> Hledat
                    </button>
                  )}
                </div>

                <div className="mobile-menu-section">
                  <span className="mobile-menu-label">Zobrazení projektu</span>
                  {([['dashboard', 'Přehled', LayoutDashboard], ['board', 'Board', LayoutGrid], ['calendar', 'Kalendář', CalendarDays]] as const).map(([mode, label, Icon]) => (
                    <button
                      key={mode}
                      type="button"
                      className={`mobile-menu-item ${boardActions.viewMode === mode ? 'active' : ''}`}
                      onClick={() => runBoardAction(() => boardActions.onViewModeChange(mode))}
                      data-testid={`mobile-menu-${mode}`}
                    >
                      <Icon size={16} /> {label}
                    </button>
                  ))}
                </div>
              </>
            )}

            <div className="mobile-menu-section">
              <span className="mobile-menu-label">Vzhled</span>
              <ThemeToggle />
              {MONOGRAPH_ENABLED && <MobilePalettePicker />}
            </div>

            <div className="mobile-menu-section mobile-menu-profile">
              <span className="mobile-menu-label">Profil</span>
              <span className="mobile-menu-name">{displayName}</span>
              {displayEmail && <span className="mobile-menu-email">{displayEmail}</span>}
              <Link href="/settings?sekce=google" className="mobile-menu-item" onClick={closeMenu} data-testid="mobile-menu-settings">
                <Link2 size={16} /> Propojené účty
              </Link>
              <Link href="/settings?sekce=oznameni" className="mobile-menu-item" onClick={closeMenu} data-testid="mobile-menu-notify-prefs">
                <Bell size={16} /> Předvolby oznámení
              </Link>
              <Link href="/informace" className="mobile-menu-item" onClick={closeMenu} data-testid="mobile-menu-about">
                <Info size={16} /> O aplikaci
              </Link>
              <button
                type="button"
                className="mobile-menu-item is-danger"
                onClick={handleLogout}
                data-testid="mobile-menu-logout"
              >
                <LogOut size={16} /> Odhlásit se
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
    {isMonograph && (
      <>
        <MonographBottomNav items={navItems} onOpenAssistant={hasSupabaseConfig ? () => toggleAssistant(true) : undefined} />
        {assistantOpen && <AssistantPanel hidden={assistantMin} onMinimize={() => toggleAssistant(true, true)} onClose={() => { setAssistantDraft(undefined); toggleAssistant(false); }} currentProjectId={projectId ?? null} showAiTools={isAdminOrOwner} initialDraft={assistantDraft} />}
        {subNav && <MonographSubNav n={subNav.n} label={subNav.label} items={subNav.items} />}
        <span id="mg-content" tabIndex={-1} className="mg-anchor" />
      </>
    )}
    </>
  );
}

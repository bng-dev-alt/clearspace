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
import { LogOut, Sun, Moon, Monitor, Menu, X, Sparkles, Plus, LayoutGrid, CalendarDays, LayoutDashboard, Search, Link2, Bell, Check } from 'lucide-react';
import { MONOGRAPH_ENABLED, type Palette } from '../../lib/designStyle';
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

/** FINAL POLISH 1.1: the two Monograph palettes (Original = default). */
const PALETTES: { value: Palette; label: string }[] = [
  { value: 'original', label: 'Monograph Original' },
  { value: 'flow', label: 'Monograph Flow' },
];
/** A small sample of a palette (paper, surface, ink, accent mark), drawn from the palette's own tokens: data-swatch sets them. */
function PaletteSwatch({ value }: { value: Palette }) {
  return (
    <span className="palette-swatch" data-swatch={value} aria-hidden="true">
      <span /><span /><span /><span />
    </span>
  );
}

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
  const menuPanelRef = useRef<HTMLDivElement>(null);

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
  const isProjectsActive = pathname === '/' || pathname === '/projects';
  const isBoardActive = pathname.startsWith('/projects/');

  const closeMenu = () => setIsMenuOpen(false);

  const handleLogout = async () => {
    closeMenu();
    await logout();
    router.push('/login');
  };

  const handleBoardClick = (e: React.MouseEvent) => {
    e.preventDefault();
    closeMenu();
    if (lastProjectId) {
      router.push(`/projects/${lastProjectId}`);
    } else {
      router.push('/');
    }
  };

  const handleTeamClick = (e: React.MouseEvent) => {
    e.preventDefault();
    closeMenu();
    router.push('/team');
  };

  const displayName = profile?.display_name || profile?.email?.split('@')[0] || 'Uživatel';
  const displayEmail = profile?.email || '';

  const userRole = profile?.workspace_role || 'owner'; // Default owner in demo
  const isAdminOrOwner = userRole === 'owner' || userRole === 'admin';

  // Jediná definice navigace -- používá ji desktop lišta i mobilní menu.
  const navItems = [
    {
      key: 'board',
      label: 'Board',
      href: lastProjectId ? `/projects/${lastProjectId}` : '/',
      onClick: handleBoardClick,
      active: isBoardActive,
      testId: 'navbar-board-link',
    },
    { key: 'projects', label: 'Projekty', href: '/', onClick: closeMenu, active: isProjectsActive },
    ...(isAdminOrOwner
      ? [
          {
            key: 'ai-studio',
            label: 'AI Studio',
            href: '/ai-control-center',
            onClick: closeMenu,
            active: pathname === '/ai-control-center',
          },
          {
            key: 'ai-history',
            label: 'Historie AI',
            href: '/ai-history',
            onClick: closeMenu,
            active: pathname === '/ai-history',
            testId: 'navbar-history-link',
          },
        ]
      : []),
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
  let subNav: { n: string; label: string; items: SubNavItem[] } | null = null;
  if (isMonograph && projectId && !boardActions && pathname.includes('/meetings')) {
    const base = `/projects/${projectId}`;
    subNav = {
      n: '02',
      label: 'Zobrazení projektu',
      items: [
        { label: 'Board', href: base, active: false, onClick: setStoredView('board'), testId: 'subnav-board' },
        { label: 'Kalendář', href: base, active: false, onClick: setStoredView('calendar'), testId: 'subnav-calendar' },
        { label: 'Dashboard', href: base, active: false, onClick: setStoredView('dashboard'), testId: 'subnav-dashboard' },
        { label: 'Porady', href: `${base}/meetings`, active: true, testId: 'subnav-meetings' },
      ],
    };
  } else if (isMonograph && (pathname === '/ai-control-center' || pathname === '/ai-history')) {
    subNav = {
      n: '04',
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
        items={navItems as NavEntry[]}
        onOpenIntelligence={boardActions?.onOpenIntelligence}
        project={projectId ? { id: projectId, current: true, meetingsActive: pathname.includes('/meetings') } : lastProjectId ? { id: lastProjectId, current: false, meetingsActive: false } : null}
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
                  <span className="mobile-menu-label">Zobrazení</span>
                  <button
                    type="button"
                    className={`mobile-menu-item ${boardActions.viewMode === 'board' ? 'active' : ''}`}
                    onClick={() => runBoardAction(() => boardActions.onViewModeChange('board'))}
                    data-testid="mobile-menu-board"
                  >
                    <LayoutGrid size={16} /> Board
                  </button>
                  <button
                    type="button"
                    className={`mobile-menu-item ${boardActions.viewMode === 'calendar' ? 'active' : ''}`}
                    onClick={() => runBoardAction(() => boardActions.onViewModeChange('calendar'))}
                    data-testid="mobile-menu-calendar"
                  >
                    <CalendarDays size={16} /> Kalendář
                  </button>
                  <button
                    type="button"
                    className={`mobile-menu-item ${boardActions.viewMode === 'dashboard' ? 'active' : ''}`}
                    onClick={() => runBoardAction(() => boardActions.onViewModeChange('dashboard'))}
                    data-testid="mobile-menu-dashboard"
                  >
                    <LayoutDashboard size={16} /> Dashboard
                  </button>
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
        <MonographBottomNav items={navItems as NavEntry[]} onOpenIntelligence={boardActions?.onOpenIntelligence} />
        {subNav && <MonographSubNav n={subNav.n} label={subNav.label} items={subNav.items} />}
        <span id="mg-content" tabIndex={-1} className="mg-anchor" />
      </>
    )}
    </>
  );
}

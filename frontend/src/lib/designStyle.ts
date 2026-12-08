/**
 * Designový styl "Monograph": VÝCHOZÍ pro každého, kdo si výslovně nezvolil "Stávající" (Classic).
 *
 * Mechanismus: <html data-style="monograph"> vedle stávajícího data-theme (light/dark). Celé stylování žije v
 * app/monograph.css pod tímto atributem; bez něj je soubor inertní. Monograph je zapnutý v každém buildu; vypne ho jen
 * NEXT_PUBLIC_ENABLE_MONOGRAPH=0 (pak vždy Classic, bez přepínače). Dřív byl opt-in přes =1 a build bez příznaku Monograph ztratil.
 * Světlý/tmavý/systém je nezávislý (data-theme, vlastní klíč v úložišti).
 */
export type DesignStyle = 'existing' | 'monograph';

export const STYLE_STORAGE_KEY = 'clearspace-style';

/** Inlinuje se při buildu (literální přístup k process.env.NEXT_PUBLIC_*). Výchozí ZAPNUTO; jen '0' vypíná. */
export const MONOGRAPH_ENABLED = process.env.NEXT_PUBLIC_ENABLE_MONOGRAPH !== '0';

/**
 * FINAL POLISH FP-06.03 (owner decision): Monograph is the ONLY user-facing design. A stored 'existing' (Classic) from earlier versions
 * is ignored and removed (see STYLE_SCRIPT / ThemeProvider). Classic remains only as the internal build-time rollback
 * (NEXT_PUBLIC_ENABLE_MONOGRAPH=0) and as the base layer monograph.css overrides -- it can no longer be chosen or activated by a user.
 */
export function resolveDesignStyle(_stored?: string | null, enabled: boolean = MONOGRAPH_ENABLED): DesignStyle {
  return enabled ? 'monograph' : 'existing';
}

/**
 * Colour palettes shared with MicroCRM (same ids, names and tokens), independent of Light / Dark / System. 'classic' (default) = no
 * attribute; the others = <html data-palette> (monograph.css). Stored per browser. Values saved by earlier versions are read, not
 * rewritten: 'original' had Classic's tokens, 'flow' was the neutral set that Graphite is. Anything else -> 'classic'.
 */
export const PALETTE_IDS = ['petrol', 'slate', 'classic', 'graphite'] as const;
export type Palette = (typeof PALETTE_IDS)[number];
export const PALETTE_STORAGE_KEY = 'clearspace-palette';
export const resolvePalette = (stored: string | null | undefined): Palette =>
  stored === 'flow' ? 'graphite' : PALETTE_IDS.find((p) => p === stored) ?? 'classic';

/**
 * Signed-out pages always render in the neutral public palette (Graphite, MicroCRM's rule). The public demo visitor starts in Classic
 * like everyone else and may switch; the choice lives under its own key in this browser only (nothing on the shared account), so it never
 * overwrites the palette a signed-in user stored in the same browser.
 */
export const PUBLIC_PALETTE: Palette = 'graphite';
export const DEMO_PALETTE_STORAGE_KEY = 'clearspace-demo-palette';
export const PUBLIC_PATHS = ['/login', '/register', '/accept-invite', '/about', '/privacy'] as const;
/** sessionStorage marker of the demo visitor (set on demo entry, cleared when another account signs in): no palette flash in the demo. */
export const DEMO_SESSION_KEY = 'clearspace-demo';
export const isPublicPath = (path: string) => PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`));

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
 * FINAL POLISH 1.1: colour palette of Monograph, independent of Light / Dark / System. 'original' (default) = no attribute;
 * 'flow' = <html data-palette="flow"> (tokens in monograph.css, mapped from Flowcraft). Stored like the theme (localStorage, per browser,
 * survives reload, sign-out and sign-in). Anything else stored -> 'original'.
 */
export type Palette = 'original' | 'flow';
export const PALETTE_STORAGE_KEY = 'clearspace-palette';
export const resolvePalette = (stored: string | null | undefined): Palette => (stored === 'flow' ? 'flow' : 'original');

/**
 * RUN 02 (D1): ONE fixed public palette. Signed-out pages and the public demo visitor always render in Flow; the palette stored for the
 * browser (a signed-in user's own choice) is never overwritten -- it simply applies again on the first private page. Light / Dark / System
 * stays the visitor's own choice everywhere. Rule ported from MicroCRM v1.2.0 lib/palette.ts (869997c); the token set is ClearSpace's own.
 */
export const PUBLIC_PALETTE: Palette = 'flow';
export const PUBLIC_PATHS = ['/login', '/register', '/accept-invite', '/about', '/privacy'] as const;
/** sessionStorage marker of the demo visitor (set on demo entry, cleared when another account signs in): no palette flash in the demo. */
export const DEMO_SESSION_KEY = 'clearspace-demo';
export const isPublicPath = (path: string) => PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
/** The palette actually shown: the public one on public pages and for the demo, otherwise the stored preference. */
export function effectivePalette(stored: Palette, path: string, demo: boolean): Palette {
  return isPublicPath(path) || demo ? PUBLIC_PALETTE : stored;
}

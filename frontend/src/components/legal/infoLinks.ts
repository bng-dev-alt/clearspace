/**
 * V1.2 FP-16: the same About / case study / privacy content is shown on the public pages (/about, /portfolio, /privacy: no login) and inside
 * the signed-in app at /informace (three tabs). Only the links between the pages differ: a public reader stays on the public pages, a signed-in
 * person stays in the app shell.
 */
export type InfoVariant = 'public' | 'app';
export type InfoPage = 'about' | 'portfolio' | 'privacy';

export const INFO_TABS: { page: InfoPage; tab: string; label: string }[] = [
  { page: 'about', tab: 'o-aplikaci', label: 'O aplikaci' },
  { page: 'portfolio', tab: 'pripadova-studie', label: 'Případová studie' },
  { page: 'privacy', tab: 'ochrana-udaju', label: 'Ochrana osobních údajů' },
];

export function infoHref(variant: InfoVariant, page: InfoPage, hash = ''): string {
  if (variant === 'public') return `/${page}${hash}`;
  return `/informace?tab=${INFO_TABS.find((t) => t.page === page)!.tab}${hash}`;
}

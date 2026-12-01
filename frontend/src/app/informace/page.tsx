import type { Metadata } from 'next';
import Navbar from '../../components/layout/Navbar';
import { MonographSubNav } from '../../components/layout/MonographNav';
import { InfoBody } from '../../components/legal/PublicPage';
import AboutContent, { ABOUT_META } from '../../components/legal/AboutContent';
import PortfolioContent, { PORTFOLIO_META } from '../../components/legal/PortfolioContent';
import PrivacyContent, { PRIVACY_META } from '../../components/legal/PrivacyContent';
import { INFO_TABS, infoHref } from '../../components/legal/infoLinks';
import HashScroll from '../../components/legal/HashScroll';

export const metadata: Metadata = { title: 'Informace – ClearSpace' };
// privacy reads the controller contact and the feature switches from SERVER env at request time (same as /privacy)
export const dynamic = 'force-dynamic';

/**
 * V1.2 FP-16: About, the case study and the privacy policy INSIDE the signed-in app (rail, header and session stay; tabs are client-side
 * navigations). Private route: ProtectedRoute in the root layout sends signed-out visitors to /login; the public pages stay at /about,
 * /portfolio and /privacy with the same text (shared components, no copies).
 */
export default async function InformacePage({ searchParams }: { searchParams: Promise<{ [k: string]: string | string[] | undefined }> }) {
  const { tab } = await searchParams;
  const current = INFO_TABS.find((t) => t.tab === tab) ?? INFO_TABS[0];
  const meta = current.page === 'about' ? ABOUT_META : current.page === 'portfolio' ? PORTFOLIO_META : PRIVACY_META;
  return (
    <div className={`app-container info-shell${current.page === 'portfolio' ? ' info-shell--wide' : ''}`} style={{ overflowY: 'auto' }}>
      <Navbar />
      <HashScroll />
      <MonographSubNav label="Informace" items={INFO_TABS.map((t) => ({
        label: t.label, href: infoHref('app', t.page), active: t.page === current.page, testId: `info-tab-${t.tab}`,
      }))} />
      <InfoBody {...meta}>
        {current.page === 'about' ? <AboutContent variant="app" />
          : current.page === 'portfolio' ? <PortfolioContent variant="app" />
          : <PrivacyContent variant="app" />}
      </InfoBody>
    </div>
  );
}

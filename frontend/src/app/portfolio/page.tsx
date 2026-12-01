import type { Metadata } from 'next';
import PublicPage from '../../components/legal/PublicPage';
import PortfolioContent, { PORTFOLIO_META } from '../../components/legal/PortfolioContent';

export const metadata: Metadata = {
  title: 'Případová studie – ClearSpace',
  description: 'ClearSpace: řízení týmových projektů s integracemi Google, Slack, Telegram a AI zápisy z porad. Portfoliový projekt v omezeném pilotním provozu.',
};

export default function PortfolioPage() {
  return (
    <PublicPage {...PORTFOLIO_META}>
      <PortfolioContent variant="public" />
    </PublicPage>
  );
}

import type { Metadata } from 'next';
import PublicPage from '../../components/legal/PublicPage';
import PrivacyContent, { PRIVACY_META } from '../../components/legal/PrivacyContent';

export const metadata: Metadata = { title: 'Ochrana osobních údajů – ClearSpace' };
// reads the controller contact and the feature switches from SERVER env at request time
export const dynamic = 'force-dynamic';

export default function PrivacyPage() {
  return (
    <PublicPage {...PRIVACY_META}>
      <PrivacyContent variant="public" />
    </PublicPage>
  );
}

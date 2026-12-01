import type { Metadata } from 'next';
import PublicPage from '../../components/legal/PublicPage';
import AboutContent, { ABOUT_META } from '../../components/legal/AboutContent';

export const metadata: Metadata = { title: 'O aplikaci – ClearSpace' };

/** Public homepage of the app (Google OAuth consent screen "Application home page"): readable without login. */
export default function AboutPage() {
  return (
    <PublicPage {...ABOUT_META}>
      <AboutContent variant="public" />
    </PublicPage>
  );
}

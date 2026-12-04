import Link from 'next/link';
import { calendarFeatureEnabled } from '../../lib/google/config';
import { slackFeatureEnabled, telegramFeatureEnabled } from '../../lib/notify/config';
import { hubAnyEnabled } from '../../lib/hub/config';
import { infoHref, type InfoVariant } from './infoLinks';

/** Shared by the public /about page and the in-app Informace view (FP-16). Server component: the feature switches are read on the server. */
export const ABOUT_META = { label: 'O APLIKACI', title: 'ClearSpace', lead: 'Jednoduchá, rychlá a přehledná správa týmových projektů a úkolů.' };

export default function AboutContent({ variant }: { variant: InfoVariant }) {
  return (
    <>
      <section className="settings-card">
        <h2>Co ClearSpace umí</h2>
        <ul>
          <li>Přehled po přihlášení: co je po termínu, co má termín dnes a v příštích 7 dnech, co vyžaduje pozornost, které projekty potřebují zásah a co se v nich změnilo – napříč všemi vašimi projekty.</li>
          <li>Projekty a kanbanové tabule s úkoly, termíny, kontrolními seznamy a komentáři.</li>
          <li>Spolupráce v týmu: pozvánky, role (vlastník, správce, člen, čtenář) a změny v reálném čase.</li>
          <li>Přílohy k úkolům a volitelné propojení s Google Diskem.</li>
          <li>Práce s více projekty najednou: seznam projektů (nebo dlaždice) s postupem, stavem a nejbližším termínem a společný kalendář všech projektů, ke kterým máte přístup.</li>
          <li>U účtů s povolenou AI: AI asistent jen pro čtení, který odpovídá na otázky o vašich projektech s odkazy na zdroje, a úprava popisu úkolu pomocí AI s náhledem před použitím.</li>
        </ul>
      </section>
      <section className="settings-card" id="prehled" data-testid="about-overview">
        <h2>Přehled: co dnes řešit</h2>
        <p>Seznam projektů říká, na čem pracujete. Přehled, který se otevře po přihlášení, říká, co máte řešit teď: kolik úkolů je po termínu, co má termín dnes a v příštích 7 dnech, co vyžaduje pozornost, jaké porady a události projektů vás čekají, které projekty potřebují zásah a co se v projektech naposledy změnilo.</p>
        <p style={{ marginTop: '0.5rem' }}>Všechna čísla se počítají z úkolů, porad a historie změn projektů, ke kterým máte přístup, stejným výpočtem jako seznam projektů. Pořadí v bloku Vyžaduje pozornost je pevné a uvedené přímo na stránce: úkoly po termínu, blokované úkoly, termíny do dvou dnů s vysokou prioritou nebo bez řešitele a nakonec projekty v ohrožení. Volba Jen moje úkoly zúží úkoly na ty, u kterých jste uvedeni jako řešitel.</p>
        <p style={{ marginTop: '0.5rem' }}>Priority Briefing navrhuje, čím začít. Počítá se z dat aplikace podle pevných pravidel, bez AI. Otázku pro AI asistenta si z Přehledu můžete připravit, odešlete ji ale sami: samotné otevření Přehledu AI nevolá.</p>
        <p style={{ marginTop: '0.5rem' }}>Omezení: Přehled nečte váš osobní Google Kalendář, Gmail, Slack ani Telegram a ukazuje jen porady a události připojené k projektům. Dny se počítají podle pražského času. Označení „nové od poslední návštěvy“ si pamatuje jen tento prohlížeč.</p>
      </section>
      <section className="settings-card" id="google">
        <h2>Propojení s Google Diskem</h2>
        <p>Po připojení účtu Google můžete k projektům a úkolům přidávat odkazy na soubory, které sami vyberete v okně Google Disku. ClearSpace získá přístup jen k těmto vybraným souborům, nemění jejich sdílení a nic v Disku nemaže. Ostatní členové projektu uvidí název a odkaz; obsah otevřou jen ti, komu soubor zpřístupníte v Google Disku. Připojení můžete kdykoli zrušit.</p>
        <p style={{ marginTop: '0.5rem' }}>Podrobnosti o zpracování údajů: <Link href={infoHref(variant, 'privacy')}>Ochrana osobních údajů</Link>.</p>
      </section>
      {calendarFeatureEnabled() && (
        <section className="settings-card" id="calendar" data-testid="about-calendar">
          <h2>Propojení s Google Kalendářem</h2>
          <p>Po povolení jen pro čtení vidíte v kalendáři projektu své vlastní události (jen vy) a můžete k projektu nebo úkolu připojit vybrané události. Členové projektu uvidí jen název, čas, počet účastníků a organizátora. ClearSpace v kalendáři nic nevytváří ani nemění; soukromé události připojit nelze.</p>
          <p style={{ marginTop: '0.5rem' }}>Podrobnosti: <Link href={infoHref(variant, 'privacy', '#calendar')}>Ochrana osobních údajů – Google Kalendář</Link>.</p>
        </section>
      )}
      {(slackFeatureEnabled() || telegramFeatureEnabled()) && (
        <section className="settings-card" id="notifikace" data-testid="about-notify">
          <h2>Oznámení do Slacku a Telegramu</h2>
          <p>Vybraná oznámení (přiřazení úkolu, blížící se termín, zmínky a další) vám ClearSpace může posílat i do Slacku nebo Telegramu – jen vám osobně, s odkazem zpět do aplikace. Bez textu komentářů a bez příloh.</p>
          <p style={{ marginTop: '0.5rem' }}>Podrobnosti: <Link href={infoHref(variant, 'privacy', '#notifikace')}>Ochrana osobních údajů – oznámení mimo aplikaci</Link>.</p>
        </section>
      )}
      {hubAnyEnabled() && (
        <section className="settings-card" id="komunikace" data-testid="about-hub">
          <h2>Projekty propojené se Slackem a Telegramem</h2>
          <p>Projekt lze propojit s vybranými Slack kanály a Telegram skupinami: do nich chodí stručná oznámení o změnách, ze zprávy lze vytvořit úkol a odpovědi ve vlákně úkolu se propisují do komentářů. Čtení komunikace pro Project Intelligence je vypnuté, dokud ho správce projektu výslovně nezapne.</p>
          <p style={{ marginTop: '0.5rem' }}>Podrobnosti: <Link href={infoHref(variant, 'privacy', '#komunikace')}>Ochrana osobních údajů – komunikace projektu</Link>.</p>
        </section>
      )}
      <section className="settings-card" id="ai" data-testid="about-ai">
        <h2>AI asistent a úprava textu</h2>
        <p>Jsou dostupné jen účtům, kterým je AI povolená. Asistent jen čte: odpovídá z dat projektů, ke kterým máte přístup, a nic nemění. Úprava popisu úkolu vrátí návrh, který použijete, jen když chcete. Konverzace s asistentem vidíte jen vy a můžete ji kdykoli smazat.</p>
        <p style={{ marginTop: '0.5rem' }}>Podrobnosti: <Link href={infoHref(variant, 'privacy', '#ai')}>Ochrana osobních údajů – AI funkce</Link>.</p>
      </section>
      <section className="settings-card" data-testid="about-access">
        <h2>Přístup</h2>
        <p>ClearSpace je v omezeném pilotním provozu a veřejná registrace je uzavřená.{variant === 'public' ? <> Přihlášení slouží pilotním účtům: <Link href="/login">Přihlásit se</Link>.</> : ' Jste přihlášeni.'}</p>
        <p style={{ marginTop: '0.5rem' }}>Co aplikace umí, jak vznikla a co bylo ověřeno: <Link href={infoHref(variant, 'portfolio')}>Případová studie</Link>.</p>
      </section>
    </>
  );
}

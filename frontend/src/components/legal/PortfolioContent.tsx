import Link from 'next/link';
import s from '../../app/portfolio/portfolio.module.css';
import { infoHref, type InfoVariant } from './infoLinks';

// Portfolio MINI: public case study, readable without login and without client JavaScript. Every claim carries the level at which it
// was verified; sources: docs/run09, docs/run10/ACCEPTANCE.md, docs/run13, docs/v1.2 (private reports stay outside the repository).
// Shared by the public /portfolio page and the in-app Informace view (FP-16).
export const PORTFOLIO_META = { label: 'PŘÍPADOVÁ STUDIE', title: 'ClearSpace', wide: true };

const STATE_DATE = '29. 11. 2026';
const REPO = 'https://github.com/bng-dev-alt/clearspace';

type Level = 'prod' | 'pilot' | 'sim' | 'emu' | 'plan';
const LEVEL: Record<Level, string> = { prod: 'Produkce', pilot: 'Živý pilot', sim: 'Simulace', emu: 'Emulace', plan: 'Plánováno' };
const Lvl = ({ l }: { l: Level }) => <span className={s.lvl} data-level={l}>{LEVEL[l]}</span>;

const NAV = [
  ['problem', 'Problém'], ['reseni', 'Řešení'], ['postupy', 'Postupy'], ['porady', 'Porady'], ['hub', 'Komunikační hub'],
  ['integrace', 'Integrace'], ['architektura', 'Architektura'], ['bezpecnost', 'Bezpečnost'], ['testovani', 'Testování'],
  ['limity', 'Co není hotové'], ['role', 'Moje role'], ['odkazy', 'Odkazy'],
] as const;

const VALUE: { f: string; problem: string; gain: string; l: Level }[] = [
  { f: 'Nástěnka, kalendář a přehled projektu', problem: 'stav projektu je rozptýlený', gain: 'jeden pohled na úkoly, termíny a zpoždění', l: 'prod' },
  { f: 'Spolupráce v reálném čase s rolemi (vlastník, správce, člen, čtenář)', problem: 'přepisování práce a nejasná oprávnění', gain: 'změny vidí všichni hned; čtenář nic nezmění, hlídá to databáze', l: 'prod' },
  { f: 'Soubory z Disku, e-maily z Gmailu a události z Kalendáře u úkolu', problem: 'podklady hledané v pěti nástrojích', gain: 'kontext úkolu na jednom místě bez kopírování dat, s minimálními oprávněními', l: 'pilot' },
  { f: 'Porady: přepis nebo nahrávka → návrhy rozhodnutí a úkolů s citací → schválení', problem: 'úkoly z porad se ztrácejí', gain: 'méně ručního zápisu; AI navrhuje, rozhoduje člověk', l: 'pilot' },
  { f: 'Osobní oznámení do Slacku a Telegramu', problem: 'připomínky v aplikaci, kterou nikdo neotevře', gain: 'termín neuteče, i když řešitel aplikaci nemá otevřenou', l: 'pilot' },
  { f: 'Projekt propojený s kanálem Slacku nebo skupinou Telegramu', problem: 'rozhodnutí zůstávají v chatu', gain: 'úkol vznikne přímo ze zprávy, odpovědi ve vlákně se propíšou do komentářů', l: 'pilot' },
  { f: 'Project Intelligence', problem: 'dohledávání „co jsme se dohodli“', gain: 'přehled rizik z dat nástěnky a odpovědi s odkazem na konkrétní zdroj', l: 'pilot' },
  { f: 'Přílohy úkolů s kvótami', problem: 'neomezené nahrávání a náklady', gain: 'limity vynucuje databáze při každém zápisu', l: 'prod' },
  { f: 'Více projektů najednou: seznam projektů s postupem, stavem a termínem, společný kalendář (V1.2)', problem: 'stav desítek projektů se dohledává projekt po projektu', gain: 'jeden přehled a jeden kalendář přes všechny dostupné projekty, spočítané bez AI', l: 'prod' },
  { f: 'AI asistent jen pro čtení a úprava popisu úkolu (V1.2)', problem: 'otázky typu „co hoří“ vyžadují ruční procházení', gain: 'odpověď z dat projektů s odkazy na zdroje; vymyšlená čísla a zdroje server odmítne', l: 'sim' },
];

const INTEGRATIONS: { area: string; l: Level[]; what: string }[] = [
  { area: 'Google Disk', l: ['pilot'], what: 'Výběr konkrétních souborů (oprávnění drive.file), náhledy a obnova přístupu: ověřeno v produkci 29. 11. 2026 na pilotním účtu.' },
  { area: 'Gmail', l: ['pilot'], what: 'Jen čtení e-mailů, které uživatel sám vyhledá a připojí. Obsah vidí jen ten, kdo e-mail připojil, ostatní členové jen základní údaje. Ověřeno v produkci 29. 11. 2026.' },
  { area: 'Google Kalendář', l: ['pilot'], what: 'Vlastní události jen pro čtení (29. 11. 2026). Naplánování porady se skutečnou událostí a odkazem Google Meet (28. 11. 2026).' },
  { area: 'Přihlášení ke Google (OAuth)', l: ['pilot'], what: 'Aplikace je v režimu Testing: připojit lze jen předem schválené účty, Google aplikaci neověřil a připojení je nutné jednou týdně obnovit. Řešení je podmínkou finálního vydání.' },
  { area: 'Slack a Telegram: osobní oznámení', l: ['pilot'], what: 'Připomínka termínu plánovačem i zkušební zprávy doručeny 29. 11. 2026.' },
  { area: 'Komunikační hub (projekt ↔ kanál, skupina)', l: ['pilot', 'sim'], what: 'V produkci 28. 11. 2026: propojení kódem, úkol ze zprávy, vlákno ↔ komentáře, odpojení a znovupřipojení. Dnes není propojený žádný projektový kanál. Automaticky ověřeno proti simulovanému Slacku a Telegramu.' },
  { area: 'Porady: nahrání záznamu', l: ['pilot'], what: 'Nahrání zvuku porady v produkci 29. 11. 2026 (bez spuštění přepisu).' },
  { area: 'Porady: živý přepis (Soniox)', l: ['pilot', 'sim'], what: 'Ověřen v pilotním testu 28. 11. 2026 v desktopovém Chrome: čeština, angličtina i jejich mix, pauza a pokračování (4 relace, 6,4 minuty). Rozlišení mluvčích funguje s omezenou přesností. iPad jako záznamové zařízení ověřen nebyl a v pozdějších vydáních se živý přepis znovu nespouštěl; regresi hlídají automatické testy proti simulovanému poskytovateli.' },
  { area: 'AI analýza porad a Project Intelligence (Gemini)', l: ['pilot', 'sim'], what: 'V produkci 28. 11. 2026: návrhy s citacemi, schválení člověkem, odpověď s citací porady, oddělení dat mezi projekty. Limit pilotního účtu 40 000 tokenů denně.' },
  { area: 'AI asistent a úprava popisu úkolu (V1.2)', l: ['sim'], what: 'Nasazeno 1. 12. 2026 jen pro účty s povolenou AI. Odpovědi, kontrola zdrojů a odmítnutí vymyšlených údajů ověřeny automatickými testy proti simulovanému modelu; živé volání modelu v produkci zatím neproběhlo.' },
  { area: 'Spolupráce v reálném čase', l: ['prod', 'sim'], what: 'V produkci od první etapy. Víceuživatelská akceptace se třemi souběžnými relacemi na lokálním stacku v Chromiu i WebKitu.' },
  { area: 'Safari a iPad', l: ['emu'], what: 'WebKit (desktop, iPad, iPhone) v Playwrightu. Ruční akceptace na fyzickém iPadu prošla s jedním nálezem (dvojí klepnutí na záložku); oprava je nasazená, potvrzení na zařízení čeká.' },
  { area: 'Čtečka obrazovky', l: ['prod'], what: 'VoiceOver v macOS Safari, ruční kontrola: popisy ovládacích prvků, ovládání klávesnicí, otevření a zavření detailu úkolu (29. 11. 2026).' },
  { area: 'Veřejná registrace, ověřená aplikace Google', l: ['plan'], what: 'Podmíněno: rozhodnutí o publikaci aplikace Google a vyřešení evidovaných podmínek před otevřením registrace.' },
];

// Results of this release (Portfolio MINI) and of the RUN 13 acceptance; filled from executed runs only.
const TESTS: [string, string, string][] = [
  ['Jednotkové testy (Vitest)', '1 541 / 1 541', 'Portfolio MINI, 29. 11. 2026'],
  ['Databáze a oprávnění (SQL harness na dočasné databázi)', '2 855 kontrol', 'Portfolio MINI, 29. 11. 2026'],
  ['E2E napříč prohlížeči: Chromium, WebKit desktop, iPad a iPhone (emulace), vč. přístupnosti axe WCAG 2.1 A/AA', '164 / 164', 'Portfolio MINI, 29. 11. 2026'],
  ['E2E porad a integrací Google na lokálním stacku (simulovaný Google, přepis a AI)', '56 + 3 (1 záměrně přeskočený)', 'Portfolio MINI, 29. 11. 2026'],
  ['E2E komunikačního hubu a oznámení (simulovaný Slack a Telegram)', '2 / 2 scénáře', 'Portfolio MINI, 29. 11. 2026'],
  ['HTTP a WebSocket sady (kvóty, bezpečnost, regrese, realtime, hub, oznámení)', '18 + 29 + 30 + 64 + 22 + 23', 'akceptace RUN 13'],
  ['Lint, typová kontrola, build, npm audit', '0 chyb, 0 zranitelností', 'Portfolio MINI, 29. 11. 2026'],
  ['Automatické kontroly produkce po nasazení', '146 / 146', 'nasazení Portfolio MINI'],
];

const SHOT = (src: string, w: number, h: number, alt: string, caption: string, tag: string, size: 'full' | 'mid' | 'narrow' = 'full') => (
  <figure className={`${s.figure} ${size === 'full' ? '' : s[size]}`}>
    <a href={`/portfolio/${src}`} className={s.frame}>
      {/* eslint-disable-next-line @next/next/no-img-element -- pre-optimised static WebP with intrinsic size; must render without client JS */}
      <img src={`/portfolio/${src}`} width={w} height={h} alt={alt} loading="lazy" decoding="async" />
    </a>
    <figcaption><span className={s.tag}>{tag}</span> {caption}</figcaption>
  </figure>
);

export default function PortfolioContent({ variant }: { variant: InfoVariant }) {
  return (
      <div className={s.page}>
      <p className={s.lead}>Webová aplikace pro řízení týmových projektů. Spojuje úkoly s e-maily, dokumenty, kalendářem, poradami a týmovým
        chatem. Navrhl jsem ji, vedl její vývoj s AI agentem, otestoval ji a nasadil do omezeného pilotního provozu.</p>
      <p className={s.status}>Stav k {STATE_DATE} · omezený pilot · veřejná registrace uzavřena</p>

      <dl className={s.numbers}>
        <div><dt>řízených etap vývoje (RUN 00–13)</dt><dd>14</dd></div>
        <div><dt>jednotkových testů</dt><dd>1 541</dd></div>
        <div><dt>databázových kontrol oprávnění</dt><dd>2 855</dd></div>
        <div><dt>kontrol produkce po nasazení</dt><dd>146</dd></div>
      </dl>

      <nav aria-label="Obsah případové studie" className={s.toc}>
        <ol>{NAV.map(([id, label], i) => <li key={id}><a href={`#${id}`}><span>{String(i + 1).padStart(2, '0')}</span> {label}</a></li>)}</ol>
      </nav>

      <section id="problem" className={s.section} aria-labelledby="h-problem">
        <p className={s.kicker}>01 — Problém</p>
        <h2 id="h-problem">Projekt v pěti nástrojích</h2>
        <p>V menším týmu je jeden projekt rozdělený do pěti nástrojů. Úkoly jsou na tabuli, podklady v Google Disku, dohody v e-mailech, termíny
          v kalendáři a diskuse ve Slacku nebo Telegramu. Co se domluví na poradě, často nikdo nezapíše jako úkol.</p>
        <p>V praxi to znamená, že vedoucí projektu ručně přepisuje informace mezi nástroji a úkoly z porad se ztrácejí. Připomínky termínů navíc chodí
          do aplikace, kterou lidé během dne neotevřou.</p>
      </section>

      <section id="reseni" className={s.section} aria-labelledby="h-reseni">
        <p className={s.kicker}>02 — Řešení a hodnota</p>
        <h2 id="h-reseni">Jedno místo pro projekt, bez kopírování dat</h2>
        <p>ClearSpace drží projekt na jednom místě, ale data z jiných služeb nekopíruje. Úkol odkazuje na konkrétní soubor, e-mail nebo událost, které
          si uživatel sám vybral. Z porady vzniknou návrhy rozhodnutí a úkolů s citacemi z přepisu a do projektu se dostanou až po schválení člověkem.
          Připomínky chodí tam, kde lidé skutečně pracují.</p>
        <table className={s.table}>
          <caption className={s.srOnly}>Funkce, problém, přínos a stav ověření</caption>
          <thead><tr><th scope="col">Funkce</th><th scope="col">Co řeší</th><th scope="col">Přínos pro tým</th><th scope="col">Stav</th></tr></thead>
          <tbody>{VALUE.map((v) => (
            <tr key={v.f}><th scope="row" data-label="Funkce">{v.f}</th><td data-label="Co řeší">{v.problem}</td><td data-label="Přínos">{v.gain}</td><td data-label="Stav"><Lvl l={v.l} /></td></tr>
          ))}</tbody>
        </table>
        {SHOT('01-nastenka-projektu.webp', 1920, 1200, 'Kanbanová nástěnka projektu Redesign zákaznického portálu se sloupci K řešení, V průběhu, Ke kontrole a Hotovo, souhrnnými čísly a kartami s řešiteli a termíny.', 'Nástěnka projektu: úkoly podle stavu, řešitelé a termíny.', 'Syntetická data')}
      </section>

      <section id="postupy" className={s.section} aria-labelledby="h-postupy">
        <p className={s.kicker}>03 — Klíčové pracovní postupy</p>
        <h2 id="h-postupy">Tři scénáře, které aplikace řeší</h2>
        <ol className={s.steps}>
          <li><h3>Úkol s termínem, který neuteče</h3>
            <p>Vedoucí projektu založí úkol, přiřadí řešitele a termín. Řešitel dostane připomínku do Slacku nebo Telegramu s odkazem zpět do úkolu,
              i když ClearSpace ten den neotevře.</p></li>
          <li><h3>Kontext úkolu bez přepínání</h3>
            <p>V detailu úkolu jsou připojené soubory z Disku, vybrané e-maily a události z kalendáře. U každé sekce je jedna věta o tom, kdo co vidí,
              a pod tlačítkem „Podrobnosti o soukromí“ úplné vysvětlení. Ostatní členové vidí jen název a odkaz, obsah e-mailu jen ten, kdo ho připojil.</p></li>
          <li><h3>Z porady k úkolům</h3>
            <p>Z přepisu nebo nahrávky porady navrhne AI rozhodnutí a úkoly. Ke každému návrhu přidá citaci z přepisu. Člověk návrh upraví a schválí
              a teprve potom vznikne karta na nástěnce.</p></li>
        </ol>
        {SHOT('02-detail-ukolu-google.webp', 1920, 1334, 'Detail úkolu se sekcemi Google Disk, E-maily a Události, každá se štítkem Simulace; u událostí je rozbalený text o tom, co uvidí ostatní členové projektu.', 'Detail úkolu: dokumenty, e-mailová konverzace a událost u jednoho úkolu, s rozbaleným vysvětlením soukromí.', 'Syntetická data · simulovaný Google')}
        <div className={s.pair}>
          {SHOT('07-kalendar-projektu.webp', 1920, 1200, 'Měsíční kalendář projektu na prosinec 2026 s termíny úkolů a připojenou událostí Kickoff Corvane.', 'Kalendář projektu: termíny úkolů a připojené události.', 'Syntetická data · simulovaný Google')}
          {SHOT('08-mobilni-nastenka.webp', 780, 1688, 'Nástěnka projektu na šířce telefonu se souhrnnými čísly, první kartou a číslovanou spodní navigací.', 'Stejná nástěnka na telefonu.', 'Syntetická data')}
        </div>
      </section>

      <section id="porady" className={s.section} aria-labelledby="h-porady">
        <p className={s.kicker}>04 — Meeting Intelligence</p>
        <h2 id="h-porady">Porady: přepis, návrhy s citací, schválení člověkem</h2>
        <p>Poradu lze nahrát jako zvukový záznam, nebo ji přepisovat živě přímo z prohlížeče. Prohlížeč posílá zvuk poskytovateli přepisu (Soniox)
          s jednorázovým klíčem. Ten server vydá až po rezervaci minut v denním limitu. Z přepisu navrhne AI (Google Gemini) rozhodnutí, úkoly, rizika
          a otevřené otázky. Server každý návrh ověří proti přepisu a návrh bez nalezené citace zahodí. Úkol vznikne až po schválení člověkem,
          s řešitelem a termínem, které člověk potvrdí.</p>
        <p className={s.verify}><Lvl l="pilot" /> Živý přepis byl ověřen v pilotním testu 28. 11. 2026 v desktopovém Chrome (čeština, angličtina i jejich mix,
          pauza a pokračování) a AI analýza téhož dne včetně schválení úkolu a citace v Project Intelligence. Nejde o ověření pro všechny prohlížeče
          a zařízení: iPad jako záznamové zařízení ověřen nebyl a delší porady byly ověřeny jen simulací.</p>
        {SHOT('03-porada-navrhy-ukolu.webp', 1920, 1160, 'Detail porady: přepis s pojmenovanými mluvčími a výsledky analýzy; rozhodnutí a úkol mají štítek Citace nalezena, úkol je už vytvořený jako karta.', 'Výsledek analýzy porady: rozhodnutí a úkol s citací z přepisu; z úkolu už vznikla karta. Jedna položka bez důkazu byla vynechána.', 'Syntetická data · simulovaný přepis a AI')}
        {SHOT('05-project-intelligence.webp', 1240, 1800, 'Panel Project Intelligence: stav projektu Vyžaduje pozornost, jeden úkol po termínu, dva úkoly bez řešitele a doporučená akce.', 'Project Intelligence: přehled stavu projektu spočítaný z dat nástěnky.', 'Syntetická data', 'narrow')}
      </section>

      <section id="hub" className={s.section} aria-labelledby="h-hub">
        <p className={s.kicker}>05 — Komunikační hub</p>
        <h2 id="h-hub">Slack a Telegram tam, kde tým skutečně píše</h2>
        <p>Každý uživatel si může zapnout osobní oznámení do Slacku nebo Telegramu: přiřazení úkolu, blížící se termín, zmínky. Projekt lze navíc propojit
          s konkrétním kanálem nebo skupinou. Propojení se potvrzuje jednorázovým kódem a ClearSpace pracuje jen s tím, co bylo výslovně propojeno,
          nikdy s celým workspace. Ze zprávy lze založit úkol a odpovědi ve vlákně úkolu se propisují do komentářů.</p>
        <p>Odchozí zprávy jdou přes frontu v databázi s plánovačem, opakováním při chybě, ochranou proti duplicitám a omezením rychlosti. Čtení komunikace
          pro Project Intelligence je vypnuté, dokud ho správce projektu výslovně nezapne.</p>
        <p className={s.verify}><Lvl l="pilot" /> Osobní oznámení doručena v produkci 29. 11. 2026. Propojení projektu s kanálem a skupinou ověřeno
          v produkci 28. 11. 2026; dnes není propojený žádný projektový kanál.</p>
        {SHOT('04-komunikacni-hub.webp', 1520, 1076, 'Okno Integrace projektu se štítkem Simulace: propojený Slack kanál #stehovani s volbami oznámení a úkolů z chatu, tlačítka Zkušební zpráva a Odpojit.', 'Integrace projektu: propojený kanál, typy oznámení a úkoly z chatu.', 'Syntetická data · simulovaný Slack', 'mid')}
      </section>

      <section id="integrace" className={s.section} aria-labelledby="h-integrace">
        <p className={s.kicker}>06 — Integrace a stav ověření</p>
        <h2 id="h-integrace">Co bylo ověřeno a jak</h2>
        <ul className={s.legend} aria-label="Legenda úrovní ověření">
          <li><Lvl l="prod" /> skutečná akce v produkci</li>
          <li><Lvl l="pilot" /> zapnuto jen pro pilotní účet s limity, ověřeno v produkci</li>
          <li><Lvl l="sim" /> automatické testy proti simulovanému poskytovateli</li>
          <li><Lvl l="emu" /> emulovaný prohlížeč nebo zařízení, ne skutečné zařízení</li>
          <li><Lvl l="plan" /> zatím neimplementováno ani zapnuto</li>
        </ul>
        <table className={s.table}>
          <caption className={s.srOnly}>Integrace, úroveň ověření a co přesně bylo ověřeno</caption>
          <thead><tr><th scope="col">Oblast</th><th scope="col">Úroveň</th><th scope="col">Co přesně bylo ověřeno</th></tr></thead>
          <tbody>{INTEGRATIONS.map((r) => (
            <tr key={r.area}><th scope="row" data-label="Oblast">{r.area}</th><td data-label="Úroveň" className={s.lvls}>{r.l.map((l) => <Lvl key={l} l={l} />)}</td><td data-label="Ověřeno">{r.what}</td></tr>
          ))}</tbody>
        </table>
        {SHOT('06-propojene-ucty-google.webp', 1520, 1442, 'Karta Google v nastavení Propojené účty se štítkem Simulace: Disk povolen jen pro vybrané soubory, Gmail a Kalendář jen pro čtení, plánování porad nepovoleno.', 'Propojené účty: každá služba Google se povoluje zvlášť a s nejmenším potřebným oprávněním.', 'Syntetická data · simulovaný Google', 'narrow')}
      </section>

      <section id="architektura" className={s.section} aria-labelledby="h-architektura">
        <p className={s.kicker}>07 — Architektura</p>
        <h2 id="h-architektura">Oprávnění v databázi, klíče na serveru</h2>
        <ol className={s.arch} aria-label="Vrstvy aplikace">
          <li><span>Prohlížeč</span><strong>Next.js 16, React 19, TypeScript</strong><small>vzhled Monograph, světlý a tmavý režim, od telefonu po desktop</small></li>
          <li><span>Server · Vercel</span><strong>Serverové trasy a firewall</strong><small>AI brána, Google OAuth, webhooky Slacku a Telegramu, vydávání krátkodobých klíčů pro přepis</small></li>
          <li><span>Data · Supabase</span><strong>PostgreSQL s Row Level Security</strong><small>Auth, realtime na privátních kanálech, úložiště s kvótami v triggeru, plánovač pg_cron a pg_net pro frontu oznámení</small></li>
          <li><span>Externí služby</span><strong>Google, Slack, Telegram, Soniox, Gemini, Resend</strong><small>Disk, Gmail, Kalendář · oznámení a propojení projektů · přepis řeči · analýza porad · e-mailové pozvánky</small></li>
        </ol>
        <p>Oprávnění vynucuje databáze, ne jen uživatelské rozhraní. Každá tabulka má pravidla Row Level Security, takže čtenář projektu nic nezmění
          ani přímým voláním API. Klíče k placeným službám nikdy neopouštějí server. Prohlížeč dostává jen krátkodobé, jednorázové přístupy. Schéma
          databáze se mění jen dopřednými migracemi (dnes 24) se skripty pro návrat, které se automaticky ověřují.</p>
        <table className={s.table}>
          <caption className={s.srOnly}>Technologie podle vrstvy</caption>
          <tbody>
            <tr><th scope="row" data-label="Vrstva">Frontend</th><td data-label="Technologie">Next.js 16, React 19, TypeScript, CSS tokeny (Monograph), lucide-react</td></tr>
            <tr><th scope="row" data-label="Vrstva">Backend a data</th><td data-label="Technologie">Supabase: PostgreSQL, Row Level Security, Auth, Realtime, Storage, pg_cron, pg_net</td></tr>
            <tr><th scope="row" data-label="Vrstva">Hosting</th><td data-label="Technologie">Vercel: staged build, přepnutí domény, firewall</td></tr>
            <tr><th scope="row" data-label="Vrstva">Integrace</th><td data-label="Technologie">Google Drive, Gmail a Calendar API · Slack API · Telegram Bot API · Soniox · Google Gemini · Resend</td></tr>
            <tr><th scope="row" data-label="Vrstva">Testy</th><td data-label="Technologie">Vitest, Playwright (Chromium a WebKit), axe-core, SQL harness, HTTP a WebSocket sady</td></tr>
          </tbody>
        </table>
      </section>

      <section id="bezpecnost" className={s.section} aria-labelledby="h-bezpecnost">
        <p className={s.kicker}>08 — Bezpečnost a soukromí</p>
        <h2 id="h-bezpecnost">Co chrání data a rozpočet</h2>
        <dl className={s.facts}>
          <div><dt>Data a oprávnění</dt><dd>Row Level Security na každé tabulce. Realtime běží na privátních kanálech, takže odebraný člen nedostane žádná data ani s otevřeným spojením.</dd></div>
          <div><dt>Integrace</dt><dd>Google dostává jen nejmenší potřebná oprávnění. Tokeny Google, Slacku a Telegramu jsou uložené šifrovaně a jen na serveru. Obsah souborů, e-mailů a událostí se neposílá žádnému poskytovateli AI.</dd></div>
          <div><dt>Náklady a zneužití</dt><dd>AI a přepis má jen pilotní účet, ostatní účty server odmítne. Platí denní limity, minuty přepisu se rezervují před vydáním klíče a kredit poskytovatele přepisu je předplacený bez automatického dobíjení. Kvóty úložiště vynucuje databáze. Živá akceptace porad stála 0,013 USD za přepis a 0,017 USD za AI analýzu.</dd></div>
          <div><dt>Nasazení a návrat</dt><dd>Každá verze projde stagingem a automatickými kontrolami produkce. Teprve potom se přepne doména a předchozí build zůstává připravený k okamžitému návratu. Migrace se před nasazením zkoušejí na replice produkce včetně návratu zpět. Zálohy jsou šifrované a jejich obnova je ověřená.</dd></div>
          <div><dt>Audit</dt><dd>Před akceptací proběhl nezávislý bezpečnostní a architektonický audit (samostatná relace jiného AI modelu), opravy a jejich nezávislá verifikace. Podrobné nálezy nejsou veřejné.</dd></div>
        </dl>
      </section>

      <section id="testovani" className={s.section} aria-labelledby="h-testovani">
        <p className={s.kicker}>09 — Testování a ověření</p>
        <h2 id="h-testovani">Simulace se nevydává za živé ověření</h2>
        <p>Automatické testy ověřují vlastní kód aplikace a hranice oprávnění. Chování skutečných služeb ověřuje živá akceptace v produkci.</p>
        <table className={s.table}>
          <caption className={s.srOnly}>Testovací sady, výsledek a kdy byly spuštěny</caption>
          <thead><tr><th scope="col">Sada</th><th scope="col">Výsledek</th><th scope="col">Spuštěno</th></tr></thead>
          <tbody>{TESTS.map(([suite, result, when]) => (
            <tr key={suite}><th scope="row" data-label="Sada">{suite}</th><td data-label="Výsledek" className={s.num}>{result}</td><td data-label="Spuštěno">{when}</td></tr>
          ))}</tbody>
        </table>
        <p><strong>Co akceptace našla a opravila:</strong> kartu na nástěnce nešlo otevřít klávesnicí (WCAG 2.1.1). Odmítnutí kvótou se hlásilo jako
          „nemáte oprávnění“. Kontrola nasazení mohla při nestaženém bundlu projít naprázdno. Na fyzickém iPadu se záložky přepínaly až na druhé klepnutí.
          Ke každé opravě vznikl regresní test, který na původním kódu selže.</p>
      </section>

      <section id="video" className={s.section} aria-labelledby="h-video">
        <p className={s.kicker}>Ukázka</p>
        <h2 id="h-video">Průchod aplikací za necelou minutu</h2>
        <video className={s.video} controls preload="none" playsInline poster="/portfolio/walkthrough-poster.webp" width={1440} height={900} aria-describedby="video-steps">
          <source src="/portfolio/walkthrough.mp4" type="video/mp4" />
          <a href="/portfolio/walkthrough.mp4">Stáhnout video (MP4, 2 MB)</a>
        </video>
        <p className={s.note}>Záznam z testovacího prostředí se syntetickými daty. Služby Google, přepis řeči a AI jsou v záznamu simulované. Délka 0:54, bez zvuku.</p>
        <ol id="video-steps" className={s.videoSteps}>
          <li>Projekt na nástěnce: úkoly, řešitelé, termíny.</li>
          <li>Detail úkolu otevřený klávesnicí: soubory z Disku, e-mail a událost, vysvětlení soukromí.</li>
          <li>Termíny úkolů a připojená událost v kalendáři projektu.</li>
          <li>Porada: přepis s mluvčími, návrhy rozhodnutí a úkolů s citací, schválení.</li>
          <li>Schválený úkol z porady na nástěnce.</li>
          <li>Project Intelligence: stav projektu z dat nástěnky.</li>
          <li>Propojené účty: služby Google povolované jednotlivě.</li>
        </ol>
      </section>

      <section id="limity" className={s.section} aria-labelledby="h-limity">
        <p className={s.kicker}>10 — Co ještě není hotové</p>
        <h2 id="h-limity">Omezený pilot, ne veřejná služba</h2>
        <ul className={s.list}>
          <li>ClearSpace běží jako <strong>omezený pilot</strong>, ne jako veřejná služba. Registrace je uzavřená a integrace i placené služby má jen pilotní účet.</li>
          <li>Aplikace Google je v režimu Testing a Google ji neověřil. Připojení Google je nutné každý týden obnovit.</li>
          <li>Před otevřením registrace je potřeba dořešit evidované body: mazání souborů příloh spolu s projektem, živou zkoušku limitů poskytovatele přepisu a další podmínky z auditu.</li>
          <li>Neověřeno: iPad jako záznamové zařízení pro porady a potvrzení opravy záložek přímo na iPadu.</li>
          <li>Mimo rozsah: placené tarify, SLA, provoz pro neomezený počet uživatelů, další poskytovatelé (Teams, Zoom).</li>
        </ul>
      </section>

      <section id="role" className={s.section} aria-labelledby="h-role">
        <p className={s.kicker}>11 — Moje role a jak projekt vznikal</p>
        <h2 id="h-role">Produktový vlastník a technický vedoucí</h2>
        <p>Projekt jsem vedl jako produktový vlastník a technický vedoucí. Kód psal AI agent podle zadání, která jsem připravoval, kontroloval
          a akceptoval. Do vývoje jsem přinesl zkušenost z IT podpory, QA a testování a z projektového řízení (8+ let). — Michael Beneš</p>
        <p>První verze vznikla 20. 7. 2026 jako jednoduchá kanbanová tabule. Následovalo přes 50 dokumentovaných iterací prototypu, každá s vlastním
          review dokumentem. V listopadu 2026 pak přišlo 14 řízených etap (RUN 00–13): týmová spolupráce, Google Disk, Gmail a Kalendář, Slack a Telegram,
          komunikační hub, porady, sjednocení UX, bezpečnostní audit a finální akceptace. Každá etapa měla stejný rytmus: rozsah → implementace →
          testy → akceptace → nasazení přes staging → plán návratu → úklid.</p>
        <h3 className={s.h3}>Rozhodnutí, která nedělá AI</h3>
        <ul className={s.list}>
          <li>Zastavit vývoj funkcí a nejdřív opravit datový základ, který tiše ztrácel data.</li>
          <li>Gmail nasadit do produkce vypnutý, dokud není rozhodnuto o rozsahu oprávnění.</li>
          <li>Po etapě porad vyhlásit zmrazení funkcí a dál jen dokončovat a ověřovat.</li>
          <li>Po auditu vypnout veřejnou registraci; integrace a placené služby nechat jen pro pilotní účet.</li>
          <li>AI výstupy jen jako návrh: úkol vznikne až po schválení člověkem a s citací zdroje.</li>
          <li>U každého výsledku rozlišovat simulaci, emulaci a živé ověření.</li>
        </ul>
        <table className={s.table}>
          <caption className={s.srOnly}>Schopnosti a kde je projekt ukazuje</caption>
          <thead><tr><th scope="col">Schopnost</th><th scope="col">Kde ji projekt ukazuje</th></tr></thead>
          <tbody>
            <tr><th scope="row" data-label="Schopnost">Analýza procesů</th><td data-label="Kde">rozklad práce týmu do toků: úkol → podklady → porada → rozhodnutí → připomínka</td></tr>
            <tr><th scope="row" data-label="Schopnost">Návrh řešení</th><td data-label="Kde">propojení místo kopírování dat, minimální oprávnění, AI jen jako návrh</td></tr>
            <tr><th scope="row" data-label="Schopnost">Integrace</th><td data-label="Kde">Google (3 služby), Slack, Telegram, přepis řeči, AI, e-mail</td></tr>
            <tr><th scope="row" data-label="Schopnost">Automatizace</th><td data-label="Kde">fronta oznámení s plánovačem, připomínky termínů, úkoly ze zpráv a z porad</td></tr>
            <tr><th scope="row" data-label="Schopnost">Testování</th><td data-label="Kde">od jednotkových testů po živou akceptaci, regresní test ke každé opravě</td></tr>
            <tr><th scope="row" data-label="Schopnost">Bezpečné nasazení</th><td data-label="Kde">staging, automatické kontroly, návrat jedním příkazem, šifrované zálohy, audit, omezený pilot</td></tr>
          </tbody>
        </table>
      </section>

      <section id="odkazy" className={s.section} aria-labelledby="h-odkazy">
        <p className={s.kicker}>12 — Odkazy</p>
        <h2 id="h-odkazy">Zdrojový kód a dokumentace</h2>
        <ul className={s.links}>
          <li><a href={REPO}>Zdrojový kód a dokumentace na GitHubu</a> <span>README, architektura, rozhodnutí jednotlivých etap</span></li>
          <li><a href={`${REPO}/blob/main/docs/run13/README.md`}>Shrnutí finální akceptace (RUN 13)</a> <span>necitlivé výsledky a otevřené body</span></li>
          <li><Link href={infoHref(variant, 'about')}>O aplikaci</Link> <span>stručný popis ClearSpace</span></li>
          <li><Link href={infoHref(variant, 'privacy')}>Ochrana osobních údajů</Link> <span>co ClearSpace ukládá a co ne</span></li>
          {variant === 'public' && <li><Link href="/login">Přihlášení</Link> <span>jen pro pilotní účty; veřejná registrace je uzavřená</span></li>}
        </ul>
      </section>
    </div>
  );
}

# ClearSpace – architektura (stav k 1. 12. 2026, V1.2 Workspace Intelligence)

Stručný technický přehled současné V1. Rozhodnutí a jejich důvody jsou v `docs/runXX/DECISIONS.md` (a `README.md` jednotlivých etap),
historie prototypu v `NN_*_review.md`. Provozní a bezpečnostní detaily (identifikátory, nálezy auditu) jsou vědomě mimo veřejný repozitář.

## Celkový tvar
```
Prohlížeč ─ Next.js 16 (App Router, React 19, TypeScript), vzhled Monograph (světlý / tmavý / podle systému)
   │   ├─ Supabase JS: dotazy pod Row Level Security, realtime na privátních kanálech
   │   └─ živý přepis: WebSocket přímo k Soniox s jednorázovým klíčem
   ▼
Server (Vercel) ─ serverové trasy `frontend/src/app/api/*`
   │   ai/ (AI brána) · google/ drive/ gmail/ calendar/ (OAuth, Picker, náhledy) · meetings/ (porady, přepis, analýza)
   │   notify/ hub/ (Slack, Telegram: OAuth, webhooky, odesílání) · collab/ (pozvánky) · intelligence/
   ▼
Supabase ─ PostgreSQL + RLS · Auth · Realtime · Storage (kvóty v triggeru) · pg_cron + pg_net (fronta odchozích zpráv)
   │
Externí služby ─ Google (Drive, Gmail, Calendar, Meet) · Slack · Telegram · Soniox · Google Gemini · Resend
```

## Kód
| Složka (`frontend/src`) | Obsah |
|---|---|
| `app/` | stránky (projekty, globální kalendář `/calendar`, porady, tým, nastavení, AI studio, veřejné `/about`, `/privacy`, `/portfolio`) a serverové trasy `api/` |
| `components/` | UI podle oblastí (nástěnka, detail úkolu, porady, Google, hub, layout Monograph) |
| `services/` | klientská vrstva nad daty: `kanbanService`, `collaborationService`, `driveService`, `gmailService`, `calendarService`, `meetingService`, `notifyService`, `hubService`, `intelligenceService` … |
| `lib/` | serverová logika integrací (`google/`, `hub/`, `notify/`, `meetings/`, `stt/`, `ai/`, `intelligence/`, `assistant/`), souhrny přes projekty (`workspaceOverview.ts`, `globalCalendar.ts`), pilotní přepínače (`pilot.ts`), DEV login jen pro lokální vývoj |
| `frontend/supabase/` | `migrations/` (dopředné; 23 po V1.2), `rollback/` (skripty návratu), `tests/` (SQL harness a HTTP sady), `ops/` (provozní SQL) |
| `frontend/scripts/` | lokální stacky a mocky, kontroly nasazení, staged nasazení, nácvik migrací na replice produkce |

## Data a oprávnění
- **Relační model:** projekty → sloupce → karty; členové workspace a projektu (`workspace_members`, `project_members` s rolí `owner/admin/member/viewer`),
  řešitelé (`card_assignees`), komentáře, aktivita, přílohy, zdroje z Google, porady a jejich přepisy, kanály oznámení, propojení hubu.
- **Row Level Security** na každé tabulce. Čtenář je jen pro čtení na všech zápisových cestách, včetně přímého volání API. Funkce
  `SECURITY DEFINER` mají pevně nastavený `search_path`; anonymní role nemá na tabulkách žádná práva.
- **Událostní log projektu** zapisují triggery v databázi, ne klient. **Souběžné úpravy karty** hlídá číslo verze se slučováním změn.
- **Realtime** slouží jen jako signál ke změně; zdrojem pravdy zůstává databáze. Kanály jsou privátní, takže odebraný člen nedostane data ani s otevřeným spojením.
- **Role sloupců** (`todo/doing/review/done`) určují všechny souhrny (nástěnka, dashboard, Project Intelligence); názvy sloupců nikdy.
- **Osobní stav uživatele:** rozložení přehledu (`dashboard_layouts`, na osobu × projekt + osobní výchozí) a uložené výsledky AI
  (`ai_outputs`, poslední ověřený výsledek na osobu × projekt × funkci × úkol); obojí vidí jen jeho vlastník, a to jen dokud je členem projektu.
  V1.2: konverzace s asistentem (`assistant_messages`) zapisuje jen server; odpověď zmizí, jakmile osoba ztratí přístup k některému
  z projektů, ze kterých vycházela; retence 90 dní / 400 řádků.
- **Kvóty úložiště** (počet nahrání za den, 1 GiB na účet, limity zvuku porad) vynucuje trigger na `storage.objects` atomicky pro každý zápis.

## Integrace
- **Google:** OAuth s přírůstkovými oprávněními. Každá služba se povoluje zvlášť: `drive.file` (jen soubory vybrané v Pickeru; Picker dostává
  token zúžený na Disk), `gmail.readonly` (jen e-maily, které uživatel vyhledá a připojí), `calendar.events.owned.readonly` (vlastní události)
  a volitelně `calendar.events.owned` (události porad). Obnovovací tokeny jsou šifrované (AES-256-GCM) a jen na serveru. Ukládají se metadata
  a odkazy, ne obsah. Obsah e-mailů, souborů a událostí se neposílá AI. Aplikace Google je v režimu Testing (omezený pilot).
- **Slack a Telegram:** osobní oznámení a propojení projektu s kanálem nebo skupinou přes jednorázový kód. Odchozí zprávy jdou přes frontu
  (outbox) v databázi, kterou každou minutu zpracuje `pg_cron` + `pg_net`: idempotence, opakování, omezení rychlosti. Příchozí webhooky ověřují
  podpisy poskytovatelů. Tokeny botů jsou šifrované.
- **Porady:** server po rezervaci minut v denním limitu vydá jednorázový krátkodobý klíč a prohlížeč pak streamuje zvuk přímo do Soniox. Pauza
  ukončí stream a pokračování otevře nový segment. Každý segment se vyúčtuje do ledgeru. Nahrané záznamy se přepisují asynchronně.
- **AI (Google Gemini):** jen přes serverovou bránu. Ta kontroluje přihlášení, členství a pilotní allowlist, hlídá limity za minutu a denní
  rozpočet tokenů a model volí server. Výstupy analýzy porad se validují proti přepisu (citace musí existovat). Úkoly vznikají až po schválení
  člověkem. Trvalé analýzy (Daily Brief, AI Project Manager, kapacity, rizika, vylepšení úkolu) se po kontrole tvaru uloží a znovu se
  zobrazí bez volání modelu; čerstvost určuje otisk serverového kontextu. Podrobnosti: `docs/final-polish/README.md`.

## Práce s více projekty (V1.2)
- **Navigace (od RUN 15):** rejstřík 01 Přehled (`/`) · 02 Projekty (`/projects`) · 03 Board · 04 Kalendář · 05 Tým, dole nástroje
  AI asistent, Vzhled, O aplikaci; záložky projektu 03.1 Přehled · 03.2 Board · 03.3 Kalendář · 03.4 Porady.
- **Přehled / Command Center (RUN 15):** jen čtení v prohlížeči nad stejnými dotazy pod RLS jako seznam projektů a globální kalendář
- **Motion a líně načítané plochy (RUN 15.1):** jedna sada motion tokenů (`globals.css`) a pravidel (`monograph.css`), popis v `docs/MOTION.md`; panely, drawery a pohledy rozdělené do vlastních chunků používají `lib/preloadable.tsx` (kód se stáhne v nečinnosti, první otevření bez Suspense); seznamy obnovují pozici scrollu při Zpět (`hooks/useScrollRestore.ts`).
  (sloupce + odlehčené karty, porady + připojené události) a jeden dotaz na `activity_logs`; výpočty v `lib/overview.ts` (čisté funkce),
  Priority Briefing = existující deterministický `buildBriefing`. Bez volání modelu, bez Googlu, bez nové trasy a migrace. `docs/run15/README.md`.
- **Souhrny přes projekty** (`lib/workspaceOverview.ts`): dva dotazy pod RLS pro všechny dostupné projekty (sloupce, odlehčené karty podle
  `cards.project_id`); postup, stav a termíny podle stejných pravidel jako nástěnka (role sloupců, bez archivovaných). Používá je seznam
  projektů v prohlížeči i asistent na serveru, vždy s identitou volajícího.
- **Globální kalendář:** jen čtení nad existujícími zdroji (termíny úkolů, porady, připojené události, na vyžádání vlastní Google události
  volajícího přes serverovou trasu), jen viditelné období, deduplikace porada ↔ připojená událost a vlastní ↔ připojená událost.
- **AI asistent** (`/api/intelligence/assistant`): deterministická vrstva (fakta, odpovědi s odkazy) + volitelná interpretace modelem bez
  nástrojů nad omezenými fakty; odkazy a čísla v textu modelu ověřuje server, jinak platí deterministická odpověď. Stejná brána, allowlist,
  ledger a limity jako ostatní AI. Podrobnosti: `docs/v1.2/README.md`. RUN 02 (větev): katalog intentů CZ/EN, kontext konverzace, briefing porady,
  vyhledávání přes RLS čtení, JSON kontrakt modelu s validací citací po řádcích, veřejné demo bez AI a bez ukládání:
  `docs/run02-unification/README.md`.
- **Úprava popisu úkolu** (`/api/intelligence/describe`): jen text konceptu, náhled, nic se neukládá; výsledek s novými čísly nebo daty se odmítne.

## Bezpečnost a provoz
- Placené služby (AI, přepis) a integrace jsou za **pilotními allowlisty, které při chybě nastavení odmítnou přístup** (fail closed). Veřejná registrace je vypnutá.
- Firewall na Vercelu, hlídač klientského bundlu (žádná tajemství ani serverové klíče v JS), úzká CSP (`frame-ancestors 'none'`).
- **Nasazení:** čistý `git archive` → staged nasazení bez domény → `scripts/check-deployment.sh` (kontroly zvenku) → promote → stejné kontroly
  po nasazení. Návrat = promote předchozího buildu.
- **Migrace:** jen dopředné, každá zapíše svůj marker. Před nasazením se zkoušejí na replice produkčního DDL (aplikace → ověření → návrat →
  opětovná aplikace) po šifrované záloze s ověřenou obnovou.
- Nezávislý bezpečnostní a architektonický audit (RUN 12) s nezávislou verifikací oprav. Necitlivé shrnutí je v `docs/run12/README.md`.

## Testování
| Úroveň | Nástroj | Co ověřuje |
|---|---|---|
| Jednotkové | Vitest + Testing Library | služby, mapování, validace AI výstupů, UI komponenty, veřejné stránky |
| Databáze | `frontend/supabase/tests/run.sh` (dočasný Postgres v Dockeru) | RLS, triggery, migrace a jejich návrat, souběh, role hostované databáze |
| HTTP / WebSocket | `frontend/supabase/tests/*_http.mjs` | bezpečnostní regrese, kvóty, realtime izolace, hub a oznámení proti mockům |
| E2E | Playwright (Chromium, WebKit desktop / iPad / iPhone) | hlavní toky v demo režimu, na lokálním stacku s mocky Google / Soniox / Gemini a s mockem Slacku a Telegramu; axe WCAG 2.1 A/AA, reflow, klávesnice |
| Produkce | `check-deployment.sh`, ruční akceptace | veřejné rozhraní nasazení; chování skutečných poskytovatelů |
Simulace a emulace se nevydávají za živé ověření; úrovně ověření jsou uvedené v `docs/run13/README.md` a na `/portfolio`.

## Známá omezení
- Smazání projektu zatím neodstraní soubory příloh z úložiště (TD-4, podmínka před otevřením registrace).
- Další evidované položky: `docs/TECH_DEBT.md`.

## Historie
Prototyp (červenec 2026) začal jako kanban s demo režimem v `localStorage`. Release 21 (Data Foundation) zavedl jednotnou datovou vrstvu
bez tichého přepadávání do prohlížeče a Release 23 relační model identit. Popis té doby je v `21`–`29_*_review.md` a [STORY.md](STORY.md).
Demo režim zůstal jen jako lokální pomůcka pro práci na rozhraní a pro část E2E testů.

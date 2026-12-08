# ClearSpace V1 – roadmapa (stav k 2026-12-07: V1.3 v produkci, FEATURE FREEZE)

## V1.3 Login & Assistant Unification (2026-12-07, parita s MicroCRM, RUN 01–03)
**V produkci**, tag `v1.3-assistant-unification-complete`: jednotný login, kontextový asistent, ochrana veřejného dema v databázi i na serveru,
Soniox EU. Záznam a otevřené body: `docs/run03-release/README.md`. Další: RUN 04 (stránky O aplikaci, prezentace produktu) jen na pokyn vlastníka.

| RUN | Téma | Stav | Odkaz |
|---|---|---|---|
| RC1–RC5 | Intelligence, Monograph, odolnost AI, chyby příloh | **v produkci** (dnes součást buildu RUN 01) | `docs/intelligence/RELEASE_DECISION.md` |
| 00 | Demo data (dataset CSD-CORVANE, česky) | **hotovo v produkci**; kód seederu je na větvi `seed/run00-demo-data`, zatím mimo `main` | `docs/collaboration/RUN00_SEED_INTEGRATION.md` |
| 01 | Týmová spolupráce a realtime (role, přítomnost, živé úpravy, komentáře s @zmínkami, notifikace, pozvánky) | **PASS v rozsahu ověřených funkcí**, v produkci | `docs/collaboration/COLLABORATION.md`, `PRODUCTION_ROLLOUT.md` §11 |
| 01B | Zabezpečení a spolehlivost, pozvánky e-mailem | **hotovo, v produkci** | tamtéž |
| 01C | Produkční připravenost (Resend, nodemailer, rollout, DMARC, Monograph build) | **hotovo, v produkci** | `PRODUCTION_ROLLOUT.md` |
| **02** | **Google Drive Integration** (připojení účtu Google, Picker + `drive.file`, soubory u projektů a úkolů, realtime, aktivita, šifrované tokeny) | **dokončeno lokálně, tag `run02-complete`** (nepushnuto, nenasazeno): RUN 02B živě ověřeno proti skutečnému Googlu (dev projekt, režim Testing) včetně náhledu nativního Dokumentu, obnovy po přejmenování a **prokázané revokace u Googlu**; NOT VERIFIED: druhý Google účet, 7denní expirace refresh tokenu, odmítnutý souhlas naživo | `docs/run02/GOOGLE_DRIVE.md` §13–14, `docs/run02/PRODUCTION_ROLLOUT.md` |
| **02C** | **Production Rollout** Google Drive | **HOTOVO 2026-11-25, tag `run02c-complete`**: produkce `https://clearspace.luffast.com` (308 ze `clearspace-ai.vercel.app`), migrace 1200, Google projekt `clearspace-prod` v režimu **Testing = omezený pilot** (jen test users), živá akceptace vlastníka PASS; Monograph výchozí vzhled. Otevřené: výměna Picker API klíče (připraveno), veřejné publikování / ověření značky (samostatné rozhodnutí); NOT VERIFIED: druhý Google účet, 7denní expirace | `docs/run02/PRODUCTION_ACCEPTANCE.md` |
| **03** | **Gmail Integration** (inkrementální `gmail.readonly` vedle Disku, vlastní výběr e-mailů/konverzací, připojení k projektům a úkolům, soukromé zdroje + sdílená metadata, náhled jen pro vlastníka, realtime, aktivita bez předmětu, přepínač funkce) | **HOTOVO, tag `run03-complete`; v `main` a v produkci s Gmailem VYPNUTÝM (RUN 03C)**: mock tag `run03-mock-complete`; RUN 03B živá akceptace proti skutečnému Googlu (dev projekt, Testing) **PASS 20/20** vč. kritické brány zúžení Picker tokenu. Produkční Gmail **vypnutý** (rozhodnutí vlastníka; restricted scope) | `docs/run03/GMAIL.md`, `ARCHITECTURE_DECISION.md`, `LIVE_ACCEPTANCE.md` §E |
| 03B | Upstream merge `run02c-complete` + Gmail live acceptance (dev projekt, Testing) | **HOTOVO 2026-11-25** (PASS 20/20; NOT VERIFIED: druhý Google účet, Workspace blokace, 7denní expirace, odškrtnutí checkboxu) | `docs/run03/LIVE_ACCEPTANCE.md` §E |
| **03C** | Konsolidace do `main` + produkční nasazení s Gmailem vypnutým (migrace 1300 před kódem) | **HOTOVO 2026-11-25, tag `run03c-complete`**: `dpl_3wGY3njT…` z `e9aefbc`, produkční brány 110/110 + hosted 17/17, Gmail containment ověřen | `docs/run03/PRODUCTION_ACCEPTANCE.md` |
| později | **Veřejná syntetická ukázka Gmailu** pro návštěvníky portfolia (bez připojení vlastní schránky; syntetická schránka na serveru, jasně označená) | návrh, neimplementováno | `docs/run03/HANDOFF_NEXT_RUNS.md` |
| **04** | **Google Calendar** (inkrementální `calendar.events.owned.readonly` – sensitive; osobní vrstva v kalendáři projektu jen pro uživatele, připojení vlastních událostí k projektům a úkolům se sdílenými metadaty a soukromým zdrojem, soukromé události nelze připojit, realtime, aktivita bez názvu, přepínač) | **HOTOVO 2026-11-26, tag `run04-complete`; v `main` a v produkci s Kalendářem VYPNUTÝM** (`dpl_FeGsSgZx…`, migrace 1400): mock + DB + E2E PASS, **živá akceptace proti skutečnému Googlu PASS** (E1–E10 kromě NOT VERIFIED v LIVE_ACCEPTANCE §D), produkční brány 122/122 + hosted 18/18 | `docs/run04/CALENDAR.md`, `LIVE_ACCEPTANCE.md`, `PRODUCTION_ACCEPTANCE.md` |
| později | Produkční Kalendář (pilot v Testing / ověření – sensitive, bez CASA); Meeting Intelligence „porada z události“; Project Intelligence nad událostmi | rozhodnutí vlastníka / návrh | `docs/run04/HANDOFF_NEXT_RUNS.md`, `MEETING_INTELLIGENCE_COMPAT.md` |
| **05** | **Slack & Telegram** (oznámení mimo aplikaci: připojení/odpojení, šifrované údaje, přiřazení, připomínka termínu 09:00 Europe/Prague den předem, zmínky/komentáře/dokončení/změna termínu/členství, odkazy do ClearSpace, předvolby typů a projektů, režim bez názvů; outbox s idempotencí, retry, rate limitem; plánovač `pg_cron` + `pg_net` v DB) | **HOTOVO lokálně + v `main` a v produkci s oběma přepínači VYPNUTÝMI** (`dpl_Gp6omv6…`, migrace 1500, tag `run05-complete`): mock + DB + E2E + regrese PASS, produkční brány 147/147 + hosted 19/19; **živá akceptace BLOCKED** (čeká na owner block – dev Slack app + bot) | `docs/run05/NOTIFICATIONS.md`, `LIVE_ACCEPTANCE.md`, `PRODUCTION_ACCEPTANCE.md` |
| později | Živá akceptace Slack/Telegram (owner block) → rozhodnutí o zapnutí (pilot / veřejně); obousměrné zprávy, digesty, kanály – LATER | vlastník | `docs/run05/HANDOFF_NEXT_RUNS.md` |
| 06 | Google demo + pilot (Gmail/Kalendář pro prezentujícího + demo účet) | **v produkci** (pilot) | `docs/run06/` |
| **07** | **Project Communication Hub** (projekt ↔ vybrané Slack kanály a Telegram skupiny: propojení kódem + potvrzení, oznámení se souhrny, úkol ze zprávy, synchronizace vlákna ↔ komentáře, identita, záložka Komunikace, PI opt-in se zdrojem `comm:`, demo simulace) | **merge-ready lokálně, tag `run07-mock-complete`** (nepushnuto, nenasazeno, produkce beze změny); mock/DB/HTTP/E2E + zkouška na replice produkce PASS; **živá akceptace BLOCKED** (owner block: staging s veřejným HTTPS, Slack app, bot) | `docs/run07/HANDOFF.md`, `ACCEPTANCE.md`, `PRODUCTION_ROLLOUT.md` |
| **07B** | Hardening hubu (odolný inbox, souběh, identita zahajovaná v ClearSpace, volitelný PI bot pro Telegram, permalinky, „Ověřit znovu“, 13 nálezů bezpečnostní revize) + konsolidace | **v `main`** (tag `run07b-hardening-complete`), **produkce beze změny** (migrace 1600 + 1700 nacvičené na produkčním DDL); kompletní regrese PASS; **živá akceptace BLOCKED** (owner block: boti, Slack app, pojmenovaný tunel) | `docs/run07b/README.md`, `OWNER_BLOCK.md` |
| 08 / 08B | Živá akceptace hubu (dev, tunel) + plán pilotu | **hotovo** (lokálně, skuteční poskytovatelé) | `docs/run08/RUN08B.md` |
| **09** | **Communication Hub – produkční release, etapa 1** (Slack + Telegram, osobní oznámení, pilot jen prezentační účet) | **HOTOVO 2026-11-28, tag `run09-complete`**: etapa 1 v produkci (`dpl_EfUg58JQ…`, pilot = prezentační účet), živá akceptace PASS; etapa 2 Gemini test PASS (6 req, ≤ 0,05 USD) a od 28. 11. **trvale aktivní** pro prezentační účet (40k tokenů/den, 2/min); 14 Gmail vláken obnoveno; credential cleanup; ADR rozdělení účtů | `docs/run09/README.md`, `ACCOUNTS_ADR.md` |
| **10** | **Meeting Intelligence** (plánované/ad-hoc porady, pozvaní, Google Kalendář + Meet, živý přepis prohlížeč ⇄ Soniox s rezervací a dočasným klíčem, PI zdroj porad) | **v produkci s vypnutými přepínači** (`dpl_FZMYZjkv…`, migrace 1800); mock + DB + E2E + regrese PASS; **živá akceptace BLOCKED** (jediný owner block: Soniox/Gemini placený test, OAuth scope, relace s druhým účastníkem) | `docs/run10/README.md`, `OWNER_BLOCK.md` |
| run10-live | RUN 10 živá akceptace + hardening (mikrofon, zrušení, stavy, kontrast) | hotovo 2026-11-28, zbývá Gemini část po obnově denního limitu | `docs/run10/ACCEPTANCE.md` |
| freeze | **Feature freeze V1** | platí od RUN 10 (výjimky vlastníka: #15, #16 v RUN 11, Final Product Polish, Final Polish 1.1); **od 2026-11-30 definitivní**: design a funkce schválené vlastníkem, žádné další funkce (viz oddíl Feature freeze níže) | `docs/run10/README.md` §Handoff, `docs/final-polish/` |
| **11** | **Global UX/UI polish** – sdílené primitivy (potvrzení, kopírování, stavová hlášení, focus dialogů), pravdivé stavy (bez falešných přepínačů a hodnot), Propojené účty, porady v Classic, #15/#16, přístupnost, responzivita | viz `docs/run11/README.md` (stav nasazení a verdikt) | `docs/run11/` |
| **12A / 12B / 12C** | Final Security & Architecture Audit (Fable) + konsolidované opravy | **12B v produkci 2026-11-28** (`dpl_FsT79nhE…`, kód `09fca2b`, migrace 1900, registrace dočasně vypnutá); **12C nezávislá verifikace hotová 2026-11-29**; **RUN 12 FINAL 2026-11-29**: migrace 2000 + 2100 (atomická kvóta úložiště) v produkci, TD-3 opraven, aplikace beze změny; registrace dál vypnutá; push a tagy čekají na závěrečné schválení vlastníka | `docs/run12/README.md` |
| **13** | **Final Acceptance & Release Readiness** (víceuživatelská akceptace, Safari/WebKit, přístupnost, UX #23, kvóty) | **v produkci 2026-11-29** (`dpl_4Z3KnsjE…`, kód `0f5a105`, bez migrací), tag `run13-complete`; ruční akceptace hotová včetně VoiceOver, čeká fyzické potvrzení opravy záložek na iPadu, mikrofon na iPadu neověřen; podmínky před finálním vydáním v `docs/run13/README.md` | `docs/run13/README.md` |
| **Portfolio MINI** | Veřejná případová studie `/portfolio` (úrovně ověření, 8 snímků a video ze syntetického stacku), README, ARCHITECTURE, STORY, `/about` bez výzvy k registraci | **hotovo 2026-11-29** (bez migrací, bez změny konfigurace) | `docs/portfolio/README.md` |
| **Final Polish 1.1** | Volitelná paleta Monograph Flow (z tokenů Flowcraftu), klidnější pohyb, větší nadpisy widgetů dashboardu | viz `docs/final-polish/POLISH_1.1.md` | `docs/final-polish/POLISH_1.1.md` |
| **Final Product Polish** | Role sloupců v souhrnech (FP-01), perex veřejných stránek (FP-02), gitleaks (FP-04), bez emoji (FP-06.01), hlavička s menu účtu (FP-06.02), jen Monograph (FP-06.03), Dashboard 2.0 (FP-06.04), Integration Center (FP-06.05), projektová vrstva navigace (FP-06.06), ukládání výstupů AI (FP-06.07); FP-03 odloženo, FP-05 uzavřeno bez změny | viz `docs/final-polish/README.md` (stav nasazení v soukromém reportu) | `docs/final-polish/README.md` |
| **V1.2** | **Workspace Intelligence** – výslovně schválené ohraničené rozšíření po freeze: zjednodušený rejstřík (4 sekce + nástroje), seznam / dlaždice projektů, globální kalendář, globální AI asistent BASIC (jen čtení), úprava popisu úkolu pomocí AI, záložky projektu Přehled · Board · Kalendář · Porady; migrace 2400 | **v produkci 2026-12-01** (`dpl_oQYJ6Fon…`, kód `cf66e2a`, migrace 2400 po šifrované záloze a zkoušce na replice); černá skříňka 152/152; AI asistent a úprava popisu jen pro stávající AI pilotní účty, živé volání modelu v produkci neověřeno (bez placených volání); tag `v1.2-workspace-intelligence-complete`; **uzávěrka 1. 12. 2026** (FP-15 Vzhled, FP-16 Informace v aplikaci, FP-17 zarovnání, AI v zásadách ochrany údajů): `dpl_9SAQ3yT6…`, kód `4b0b2f1`, bez migrace, kontroly 152/152, tag `v1.2-closure-complete` | `docs/v1.2/README.md` |
| **15** | **Global Overview & Command Center** – výchozí stránka `/` Přehled (KPI, Priority Briefing bez AI, Vyžaduje pozornost, Dnes a nadcházející, Stav projektů, Poslední aktivita), seznam projektů na `/projects`, rejstřík 01–05; bez migrace, bez nové trasy | **v produkci 2026-12-04** spolu s RUN 15.1 (`dpl_3v9Jkg96…`, kód `7906e12`, tag `run15-1-complete`), kontroly 152/152 staged i na doméně, bez migrace | `docs/run15/README.md`, `docs/run15/RELEASE.md` |
| **15.1** | **Global Motion Polish & Final Release** – nezávislé sloupce Přehledu, motion systém v2 pro celou aplikaci (jedna sada tokenů a pravidel), okamžité první otevření rozdělených panelů (−300 ms), obnova scrollu při Zpět; bez migrace | **v produkci 2026-12-04** (viz RUN 15) | `docs/MOTION.md`, `docs/run15/README.md` §RUN 15.1 |
| **Parity 01 / 02** | **ClearSpace × MicroCRM: analýza (01) a Login & Assistant Unification (02)** – veřejná paleta Flow, login s pásem 02–05, asistent: 26 intentů CZ/EN, kontext konverzace, briefing porady, závazky/rozhodnutí/rizika, vyhledávání (RLS), dokumenty (metadata), koncepty zpráv, citace po řádcích, demo bez AI a bez ukládání, Soniox EU připraven, migrace 2500 (posun dat dema) | **RUN 02 hotový lokálně 2026-12-07** na větvi `run02/login-assistant-unification` (nemergeováno, nenasazeno, migrace neaplikována); **RUN 03** = reálná evaluace, WebKit, replika + migrace, Soniox EU, vydání | `docs/CLEARSPACE_MICROCRM_PARITY_AUDIT.md`, `docs/run02-unification/README.md` |
| později (LATER, V1.2) | Assistant: rozpoznání otázek i v angličtině nad rámec klíčových slov, ukládání zvoleného rozsahu, export odpovědi; kalendář: denní pohled s časovou osou, výběr více projektů najednou, iCal export; seznam projektů: počet členů a explicitní termín projektu (dnes neexistuje v datovém modelu) | jen záznam, neimplementováno | `docs/v1.2/README.md` |
| později (LATER, Final Polish 1.1) | **Stránka Tým:** soudržnější zarovnání a rozvržení na desktopu, lepší začlenění formuláře pro pozvání člena, další kontaktní údaje člena, detail člena inspirovaný MicroCRM | jen záznam, neimplementováno (rozhodnutí vlastníka) | `docs/final-polish/POLISH_1.1.md` |
| další | **Product Training Hub BASIC** → **Final Release** (portfoliové vydání; omezený pilot, ne veřejný SaaS) | další velká fáze; zatím nezahájena | soukromý handoff RUN 13 |
| později (LATER z RUN 07) | Plnohodnotní klienti chatu, kontakty, soukromé konverzace, celoworkspace indexace, historický import, hovory, zrcadlení souborů, autonomní AI odpovědi, další poskytovatelé (Teams, Discord, e-mail), volitelný ingest bot pro Telegram, přehled kanálů pro výběr (`channels:read`) | návrh | `docs/run07/DECISIONS.md` |

**Hotfix 7. 12. 2026 – vzhled ve veřejném demu:** návštěvník dema začíná ve Flow a může přepnout paletu i režim; volba zůstává jen
v jeho prohlížeči (`docs/run03-release/README.md` §10, produkce `dpl_2h8hYTUo…` = `327b22b`).

**8. 12. 2026 – palety sjednocené s MicroCRM:** Petrol, Slate Blue, Classic (výchozí), Graphite (veřejné stránky); dřívější Original / Flow se
mapují na Classic / Graphite (§11, produkce `dpl_8FxHjTPH…` = `9ff9007`).

## V1.2 a obnovený feature freeze (2026-12-01)
* Vlastník po freeze schválil jedno ohraničené rozšíření **V1.2 Workspace Intelligence** (`docs/v1.2/README.md`). Po jeho dokončení platí
  feature freeze znovu se stejnými pravidly jako níže; release gates se nemění (Google OAuth Testing, TD-4, živé limity Soniox, fyzický iPad).
* Další velká fáze zůstává **Product Training Hub BASIC** (nezahájena).

## Feature freeze V1 (2026-11-30)
* **Stav:** produkce `https://clearspace.luffast.com` = commit `d2e0d2d` (tagy `final-product-polish-complete`, `final-polish-1.1-complete`).
  Vlastník schválil design i funkce aplikace. Do aplikace se nepřidávají žádné další funkce; povolené jsou jen opravy chyb a provozní údržba.
* **Není to veřejné vydání.** Aplikace běží jako omezený pilot. Otevřené podmínky (release gates):
  1. **Google OAuth v režimu Testing** (MUST před Final Release; týdenní obnova připojení, rozhodnutí o ověření aplikace u Googlu),
  2. **TD-4** – soubory příloh zůstávají v úložišti po smazání projektu (MUST před otevřením registrace),
  3. **živé ověření limitů Soniox** (limit útraty a souběhu v konzoli Soniox, MUST před registrací),
  4. **fyzická akceptace na iPadu** (záložky, mikrofon a živý přepis).
* **Odložený backlog (LATER, mimo freeze):** stránka Tým (kompozice, začlenění pozvánky, další kontaktní údaje člena, detail člena podle MicroCRM);
  widgety dashboardu z RUN Final Polish (události Kalendáře, stav hubu, dokumenty, milníky); kontakt na `/portfolio` (FP-03, čeká na údaje);
  dluh TD-7 až TD-10 v `docs/TECH_DEBT.md`; LATER z RUN 03–07 výše.
* **Další fáze:** Product Training Hub BASIC (zatím nezahájena). Podklady: `README.md`, `ARCHITECTURE.md`, `docs/final-polish/`, `docs/training/`.

## Kandidáti po RUN 02 (z known limitations a provozních poznatků; bez závazku)
* Webhooky Resend (stav *Delivered/Bounced* v `invitation_deliveries`) – dnes je znám jen „server převzal“.
* E-mailové pozvánky na úrovni workspace (Tým) – dnes kopírování odkazu.
* Zpřísnění DMARC `p=none` → `quarantine` po několika týdnech provozu; přísnější CSP s noncí (dnes úzká CSP, viz `next.config.ts`).
* Automatizace nasazení: skript pro staged build, který porovná `build.env` s předchozí produkcí (příčina chybějícího Monographu 2026-11-25).
* Začlenění RUN 00 seederu do `main` (rozhodnutí o UUID účtu v manifestu, viz plán).

## Technický dluh
* Viz `docs/TECH_DEBT.md` (TD-1, TD-2: dva známé E2E testy, které padají i na `run01-complete`).

## Poznámky z RUN 04
* Kalendář produkčně jen po rozhodnutí vlastníka (`docs/run04/PRODUCTION_ROLLOUT.md` §0); scope je sensitive → pilot v Testing bez ověření, veřejně ověření bez CASA.
* Picker token zůstává zúžený na Drive i s povoleným Gmailem a Kalendářem (živě ověřeno).
* Testovací události ve skutečném kalendáři vlastníka byly po akceptaci smazány; dev grant ClearSpace Dev revokován (revoke-check).

## Poznámky z RUN 03
* Gmail produkčně jen po rozhodnutí vlastníka (A nepublikovat / B Testing / C interní Workspace / D ověření + CASA): `docs/run03/PRODUCTION_ROLLOUT.md` §0.
* Drive Picker teď vždy dostává na Drive zúžený token – **živě ověřeno v 03B** (Google tokeninfo bez Gmailu, Gmail API 403).
* Project Intelligence: kontrakt `src/lib/resources/contract.ts` připraven, AI zpracování obsahu e-mailů vědomě neaktivní (souhlas + Limited Use).

## Poznámky z RUN 02
* Před nasazením RUN 02: Google Cloud (dev + prod projekt), rozhodnutí Testing vs. ověření značky (vlastní doména), migrace 1200 (`apply-drive-hosted.sh`).
* Napojení obsahu Drive do Project Intelligence je připravené rozhraním (`getTextContent`), ale vědomě neaktivované (placené AI volání + rozhodnutí o soukromí).
* Dva E2E testy z dřívějška padají i na `run01-complete` (AI brána owner-only 403 vs. očekávaných 400; test „neuložené karty“) – kandidát na úklid testů.

## RUN 06 (2026-11-26, větev `feature/google-demo-pilot`, nenasazeno)
* Google demo účet naplněn datasetem CS-GDEMO (Gmail / Disk / Kalendář), seeder s vlastním OAuth klientem a ochranou identity.
* Pilotní režim `=pilot` pro Gmail a Kalendář; živá akceptace s demo účtem PASS; produkční pilot = návrh k rozhodnutí (`docs/run06/`).

## Poznámky z RUN 05
* Slack/Telegram produkčně jen po živé akceptaci a rozhodnutí vlastníka (`docs/run05/PRODUCTION_ROLLOUT.md` §0–1); plánovač se zapíná ops skriptem, ne migrací.
* In-app notifikace beze změny (parita 1400 = 1500 ověřena v harness i na replice produkčního DDL).

## Školení
* Závěrečné produktové školení: `docs/training/` (modul 3 Komunikační hub hotový – Slack aplikace, HQ, Relay, Cortex, párování, demo scénáře).

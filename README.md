# ClearSpace

Webová aplikace pro řízení týmových projektů. Spojuje úkoly s podklady z Google Disku, Gmailu a Kalendáře, s poradami (přepis a AI návrhy
úkolů se schválením člověkem) a s oznámeními do Slacku a Telegramu. Portfoliový projekt v **omezeném pilotním provozu**: veřejná registrace
je uzavřená a integrace i placené služby má jen pilotní účet.

> **English summary.** ClearSpace is a team project-management web app (Next.js 16 + Supabase) with Google Drive/Gmail/Calendar context on
> tasks, meeting transcription with AI-proposed, human-approved tasks, and Slack/Telegram notifications. It runs as a limited pilot, not as
> a public SaaS. The case study (Czech) states for every claim whether it was verified in production, in the pilot, by simulation or by emulation.

**Případová studie:** <https://clearspace.luffast.com/portfolio> · **Architektura:** [ARCHITECTURE.md](ARCHITECTURE.md) ·
**Jak projekt vznikal:** [STORY.md](STORY.md) · **Výsledky finální akceptace:** [docs/run13/README.md](docs/run13/README.md) ·
**Roadmapa:** [docs/ROADMAP.md](docs/ROADMAP.md) · **Technický dluh:** [docs/TECH_DEBT.md](docs/TECH_DEBT.md)

## Co je implementováno
- **Přehled (RUN 15):** výchozí stránka po přihlášení – co je po termínu, dnes a v příštích 7 dnech, co vyžaduje pozornost, porady
  a události projektů, stav nejdůležitějších projektů a poslední změny napříč projekty; Priority Briefing spočítaný z dat bez AI.
- **Projekty:** nástěnka (kanban), kalendář a přehled projektu, detail úkolu s kontrolním seznamem, komentáři se @zmínkami, přílohami a historií.
- **Spolupráce:** role vlastník, správce, člen a čtenář vynucované v databázi; pozvánky e-mailem; změny, přítomnost a komentáře v reálném čase.
- **Google:** k projektu nebo úkolu lze připojit vybrané soubory z Disku (`drive.file`), vybrané e-maily (`gmail.readonly`) a události
  z Kalendáře (jen čtení). Každá služba se povoluje zvlášť, data se nekopírují a tokeny jsou šifrované na serveru.
- **Porady (Meeting Intelligence):** naplánování porady s událostí a odkazem Google Meet, nahrání záznamu nebo živý přepis z prohlížeče (Soniox),
  AI analýza (Google Gemini) s citacemi z přepisu, schválení návrhů člověkem a vytvoření úkolů.
- **Oznámení a komunikační hub:** osobní oznámení do Slacku a Telegramu (přiřazení, termíny, zmínky); projekt propojený s kanálem nebo skupinou
  (úkol ze zprávy, vlákno ↔ komentáře). Odchozí zprávy jdou přes frontu v databázi s plánovačem, opakováním a ochranou proti duplicitám.
- **Project Intelligence:** přehled stavu projektu spočítaný z dat nástěnky a dotazy nad projektem s odkazy na zdroje.
- **Přehled projektu:** přizpůsobitelný přehled (widgety, rozložení na osobu a projekt), uložené výsledky AI bez opakovaného placeného volání.
- **Práce s více projekty (V1.2):** seznam projektů s postupem, stavem a nejbližším termínem (i dlaždice), globální kalendář všech dostupných
  projektů, AI asistent jen pro čtení (odpovědi z dat projektů s odkazy na zdroje) a úprava popisu úkolu pomocí AI s náhledem.
- **Vzhled:** design Monograph v paletě Original nebo Flow, světlý, tmavý nebo podle systému (v menu účtu a v nástroji Vzhled), od telefonu po desktop.

## Stav ověření (zkráceně)
| Oblast | Stav |
|---|---|
| Nástěnka, spolupráce, přílohy, kvóty úložiště | v produkci |
| Google Disk, Gmail, Kalendář | živý pilot (aplikace Google v režimu Testing: jen schválené účty, týdenní obnova připojení, neověřeno Googlem) |
| Slack a Telegram: osobní oznámení, propojení projektu | živý pilot, doručení ověřeno v produkci 28.–29. 11. 2026 |
| Živý přepis porad | ověřen v pilotním testu 28. 11. 2026 v desktopovém Chrome; iPad jako záznamové zařízení neověřen |
| AI analýza porad a Project Intelligence | živý pilot (limit 40 000 tokenů denně), ověřeno 28. 11. 2026 |
| V1.2: AI asistent, úprava popisu pomocí AI | stejná pilotní cesta a limity; ověřeno lokálně proti falešnému modelu, živě v produkci zatím neověřeno (bez placených volání) |
| Safari a iPad | emulace WebKitu v Playwrightu + ruční akceptace na iPadu |
| Veřejná registrace | vypnutá; před otevřením zbývají evidované podmínky (např. TD-4 v [docs/TECH_DEBT.md](docs/TECH_DEBT.md)) |

Podrobná matice s daty je v případové studii a v [docs/run13/README.md](docs/run13/README.md). Výsledky simulací se nevydávají za živé ověření.

## Technologie
| Vrstva | Volba |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, TypeScript, CSS tokeny (Monograph), lucide-react |
| Data | Supabase: PostgreSQL s Row Level Security, Auth, Realtime (privátní kanály), Storage, pg_cron + pg_net |
| Hosting | Vercel (staged build, promote, firewall) |
| Integrace | Google Drive, Gmail a Calendar API · Slack API · Telegram Bot API · Soniox (přepis) · Google Gemini (AI) · Resend (e-mail) |
| Testy | Vitest, Playwright (Chromium + WebKit), axe-core, SQL harness, HTTP a WebSocket sady |

## Testování
Výsledky z 29. 11. 2026 (Portfolio MINI) jsou v [docs/portfolio/README.md](docs/portfolio/README.md), výsledky finální akceptace
v [docs/run13/README.md](docs/run13/README.md). Sady se liší rozsahem a prostředím, proto se nesčítají do jednoho čísla:
- `npm run test`: jednotkové testy (Vitest),
- `frontend/supabase/tests/run.sh`: databáze a oprávnění na dočasné databázi v Dockeru (nikdy se nepřipojuje k hostovanému projektu),
- `frontend/scripts/run11-e2e.sh demo|meetings|hub`: E2E v Playwrightu (demo režim, lokální stack s mocky Google/Soniox/Gemini, hub s mockem Slacku a Telegramu),
- `frontend/scripts/check-deployment.sh`: kontroly nasazení zvenku (veřejné stránky, hlavičky, bundle bez tajemství, vypnuté funkce).

## Lokální vývoj
Postup je v [docs/LOCAL_DEV.md](docs/LOCAL_DEV.md). Lokální stacky (`frontend/scripts/*-stack.sh`) běží jen na `127.0.0.1` se syntetickými účty
a mocky placených služeb. Bez proměnných prostředí se aplikace spustí v demo režimu (data v prohlížeči). Ten slouží jen pro práci na rozhraní:
integrace, AI ani přepis v něm nefungují.

## Jak projekt vznikal
Vývoj jsem vedl jako produktový vlastník a technický vedoucí. Kód psal AI agent podle zadání, která jsem připravoval, kontroloval a akceptoval.
Prototyp (červenec 2026) má review ke každé iteraci (`NN_*_review.md`). Řízené etapy RUN 00–13 (listopad 2026) mají necitlivá shrnutí
a rozhodnutí v `docs/runXX/`. Podrobné bezpečnostní a akceptační reporty jsou vědomě mimo veřejný repozitář.

## Stav repozitáře
`main` odpovídá produkci (<https://clearspace.luffast.com>, kód `4b0b2f1`, 1. 12. 2026). Po feature freeze V1 (30. 11. 2026) vlastník schválil jedno ohraničené rozšíření
**V1.2 Workspace Intelligence** ([docs/v1.2/README.md](docs/v1.2/README.md)); poté platí freeze znovu: přidávají se jen opravy. Aplikace je omezený pilot, ne veřejně otevřená služba; čtyři otevřené podmínky
před finálním vydáním jsou v [docs/ROADMAP.md](docs/ROADMAP.md) (oddíl Feature freeze). Další fáze je Product Training Hub BASIC, potom
finální portfoliové vydání. Osobní portfoliový projekt bez licence k dalšímu šíření.

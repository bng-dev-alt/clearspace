# Portfolio MINI – veřejná případová studie (2026-11-29)

Prezentační vrstva ClearSpace pro HR, hiring manažery, technické posuzovatele a potenciální klienty. **Nejde o novou produktovou funkci:**
žádná migrace, žádná změna konfigurace, přepínačů, allowlistů ani přihlašování. Necitlivé shrnutí; plán a soukromý report jsou mimo repozitář.

## Co vzniklo
| Výstup | Kde |
|---|---|
| Veřejná stránka případové studie (bez přihlášení, bez klientského JS, Monograph i Classic, světlý i tmavý režim) | `/portfolio` → `frontend/src/app/portfolio/` |
| 8 snímků obrazovky (WebP) a video 0:54 bez zvuku s plakátem | `frontend/public/portfolio/` |
| Reprodukovatelné pořízení snímků a videa (syntetický stack, mock Google, fake Soniox a Gemini, simulovaný Slack/Telegram) | `frontend/scripts/portfolio-capture.mjs`, `frontend/scripts/portfolio-video.mjs` |
| Kontrola publikace (tvary tajemství, e-maily mimo testovací domény, soukromé řetězce předané v prostředí) | `frontend/scripts/publication-check.sh` |
| `/about`: místo „založit účet“ přístup pro pilotní účty a odkaz na studii; odkaz „Případová studie“ v hlavičce veřejných stránek | `frontend/src/app/about/page.tsx`, `frontend/src/components/legal/PublicPage.tsx` |
| Přepsaný README, aktualizovaná ARCHITECTURE, STORY doplněná o etapu RUN 00–13 | kořen repozitáře |
| Nové kontroly nasazení: `/portfolio` server-rendered s úrovněmi ověření, žádný odkaz na `/register`, video `video/mp4` | `frontend/scripts/check-deployment.sh` |

## Pravdivost
Každé tvrzení o funkci nebo integraci má úroveň **Produkce · Živý pilot · Simulace · Emulace · Plánováno** a datum ze zdrojů
(`docs/run09`, `docs/run10/ACCEPTANCE.md`, `docs/run13/README.md`). Snímky a video pocházejí jen ze syntetických dat na lokálním stacku a jsou
tak i popsané (simulovaný Google, Slack, přepis a AI). Živý přepis je uveden s rozsahem pilotního testu (28. 11. 2026, desktopový Chrome).
Google OAuth Testing a TD-4 zůstávají otevřené release gates.

## Ověření (29. 11. 2026, Next.js 16.4.6 podle lockfile)
| Sada | Výsledek |
|---|---|
| Jednotkové testy (`npm run test`) | 1 541 / 1 541 (109 souborů) |
| Databáze a oprávnění (`supabase/tests/run.sh`) | 2 855 SQL asercí, 0 selhání |
| E2E demo (Chromium + WebKit desktop / iPad / iPhone, vč. axe WCAG 2.1 A/AA na `/portfolio` a `/about`, odkazů, médií a reduced motion) | 164 / 164 |
| E2E porady a integrace Google na lokálním stacku (mock Google, fake Soniox a Gemini) + živý přepis proti fake Soniox | 56 passed, 1 záměrný skip (TD-1) + 3 / 3 |
| E2E hub a oznámení (mock Slack a Telegram) | 2 / 2 |
| Lint / typecheck / build / bundle guard / `npm audit` | 0 chyb (11 varování jako dosud) / OK / OK / OK / 0 |

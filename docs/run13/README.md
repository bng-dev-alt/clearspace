# RUN 13 – Final Acceptance & Release Readiness (stav 2026-11-29)

Produktová akceptace ClearSpace V1 před portfoliovým vydáním. Podrobný report, důkazy a provozní detaily jsou vědomě **mimo veřejný
repozitář** (stejně jako v RUN 12); tento dokument je jen necitlivé shrnutí. Bez nových funkcí, bez redesignu, bez migrací databáze.

## Změny v kódu (release candidate `run13/acceptance`)
| Oblast | Změna |
|---|---|
| UX #23 | krátké poznámky o soukromí u Google Disku, Gmailu a Kalendáře; úplný text pod tlačítkem „Podrobnosti o soukromí“ (`aria-expanded`), Esc ho skryje a detail úkolu zůstane otevřený |
| Přístupnost | karta na nástěnce jde otevřít klávesnicí (Enter / mezerník), fokus se po zavření vrací na kartu (WCAG 2.1.1) |
| iPad | záložky (Board / Kalendář / Dashboard, lišta, boční pruh) už nevyžadují dvojí klepnutí: hover styly jsou jen pod `@media (hover: hover)` (příčina silná hypotéza; ověřuje vlastník na iPadu) |
| Kvóty | odmítnutí nahrání kvótou úložiště hlásí skutečný důvod místo „nemáte oprávnění“; u porad bez rady „zkuste znovu“ |
| Testy | Playwright WebKit (desktop Safari, iPad, iPhone) vedle Chromia (`E2E_WEBKIT=1`), `e2e/a11y.spec.ts` (axe WCAG 2.1 A/AA, reflow, klávesnice) |
| Provoz | `check-deployment.sh` selže, když se bundle nestáhne (dříve mohly negativní kontroly bundlu projít naprázdno) |

## Testy release candidate
Unit 1 528/1 528 · databázová sada 2 855 asercí · HTTP sady (kvóta, bezpečnost, regrese, realtime, hub, oznámení) bez selhání ·
E2E stack porad + živý přepis (lokální falešný Soniox) · owner-access + meeting-flow 13/13 a regresní sady vlastníka 33/33 na izolovaném stacku ·
cross-browser 157/157 (Chromium, WebKit desktop / iPad / iPhone – **emulace enginu, ne skutečné zařízení**) · axe 0 nálezů · lint 0 chyb ·
typecheck · build · `npm audit` 0. Nové závislosti: jen `axe-core` (devDependency).

## Nasazení a ruční akceptace (2026-11-29)
Release candidate `c6b6b6d` a následná oprava `0f5a105` jsou v produkci (`dpl_4Z3KnsjEACvuUvub5bfFYKURFxz1`, staged → 143/143 → promote → 143/143).
Předchozí produkce (`09fca2b`, `dpl_FsT79nhE…`) zůstává rollback cílem; databáze se nezměnila.

| Oblast | Výsledek | Úroveň ověření |
|---|---|---|
| Soniox limity | organizace 15 USD, upozornění 5 USD, projekt 10 USD, souběh 2, Autopay vypnutý | konzole (vynucení živě nezkoušeno) |
| Upload přílohy a zvuku v produkci | OK, objekty vznikly | produkce + databáze |
| UX #23 v produkci | OK (rozbalení, Esc, detail zůstane otevřený) | produkce |
| Slack a Telegram: připomínka termínu i zkušební zpráva | doručeno | produkce, potvrzeno vlastníkem |
| Google Disk, Gmail, Kalendář: připojení položek, náhledy, obnova tokenu | OK | produkce + databáze |
| iPad (Safari) | základní akceptace OK; nalezen problém s dvojím klepnutím na záložku Board → opraveno (`0f5a105`) | fyzické zařízení (fyzické potvrzení opravy čeká) |
| VoiceOver (macOS Safari) | OK: hlasové popisy ovládacích prvků, navigace klávesnicí, otevření a zavření detailu úkolu | ruční, potvrzeno vlastníkem |
| Mikrofon na iPadu, živý přepis Soniox | **neověřeno** (přepis vědomě nespuštěn) | – |

**Nové nálezy:** dvojí klepnutí na záložky (opraveno), soubory příloh po smazání projektu zůstávají v úložišti (TD-4, neopraveno; testovací osiřelý soubor z akceptace odstraněn).
Podrobně `docs/TECH_DEBT.md`.

**MUST-HAVE:** před Final Release Google OAuth v režimu Testing (refresh tokeny vyprší po 7 dnech); před veřejnou registrací TD-4.
Čeká: fyzické potvrzení opravy záložek na iPadu; mikrofon na iPadu a živý přepis neověřeny. Omezený pilot ≠ veřejný SaaS provoz.

## Provoz beze změny
Registrace zůstává vypnutá, pilotní seznamy a firewall beze změny; jde o omezený pilot, ne o veřejný SaaS provoz.
Rollback nasazení = promote předchozího produkčního nasazení (`dpl_2zsLJekc…` = `c6b6b6d`, dále `dpl_FsT79nhE…` = `09fca2b`); databázi vracet netřeba.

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

## Co automatika neověřuje
Skutečný iPad (Safari), čtečka obrazovky VoiceOver, nahrání souboru a zvuku v produkci, živé doručení do Slacku a obnova tokenů Google
po RUN 12. Tyto body ověřuje vlastník prezentujícím účtem; výsledek se doplní sem po uzavření.

## Provoz beze změny
Registrace zůstává vypnutá, pilotní seznamy a firewall beze změny; jde o omezený pilot, ne o veřejný SaaS provoz.
Rollback nasazení = promote předchozího produkčního nasazení (`dpl_FsT79nhE…`, commit `09fca2b`); databázi vracet netřeba.

# RUN 12 – Final Security & Architecture Audit (stav po RUN 12 FINAL, 2026-11-29)

**RUN 12A** (nezávislý audit, model Fable) a **RUN 12B** (konsolidované opravy) jsou hotové; **RUN 12C** (nezávislá závěrečná verifikace)
čeká. RUN 12B nevyhlašuje dokončení celého RUN 12 a nezahajuje RUN 13. Podrobný bezpečnostní report, reprodukce a provozní detaily jsou
vědomě **mimo veřejný repozitář** (rozhodnutí vlastníka D1); tento dokument je jen necitlivé shrnutí.

## Co RUN 12B změnil
| Oblast | Změna |
|---|---|
| Databáze | jedna dopředná migrace `20261203001900_run12b_security` (bez změny dat): konzistence projektové příslušnosti sloupců, AI záznam spotřeby a ukládání výstupů AI jen přes server, přesnější účtování živého přepisu, omezení zneužití (události aktivity, řešitelé, nahrávání zvuku, pozvánky), propojování Slack kanálů jen ověřenou identitou, identita chatu se nepřepisuje |
| Aplikace | serverové tajemství pro AI záznam (`AI_SERVER_SECRET`, jinak `STT_SERVER_SECRET` téhož serveru), pilotní seznamy hubu a oznámení **fail closed**, pilot platí i pro příchozí provoz hubu, lokální `AI_ALLOW_ALL_AUTHENTICATED` jen mimo produkční build, přísnější kontrola tokenů Google, oprava zkratky prázdného projektu v denním briefu (`r6-quality:102`), česká hláška při vypnuté registraci |
| Závislosti | Next.js a `eslint-config-next` 16.2.10 → **16.4.6**, tranzitivní opravy v rámci semver; `npm audit` **0** |
| Provoz | `collab-stack.sh` / `hub-stack.sh` aplikují jen chybějící migrace; všech 14 rollbacků + nový rollback 1900 běží v jedné transakci se zastavením při chybě a pojistkami dat a pořadí; hlídač klientského bundlu v CI; produkční skripty `apply-run12b-hosted.sh` + `rehearse-run12b-prod.sh` |
| Konfigurace | veřejná **registrace dočasně vypnutá** v Supabase Auth (do schválení RUN 12C); přihlášení existujících účtů beze změny |

## Nasazení
| | |
|---|---|
| Kód | větev `security/run12b`, commit `09fca2b` (z `main` `c65ab4d`) |
| Migrace | 1900 v produkci po šifrované záloze s ověřenou obnovou a zkoušce na replice produkčního DDL (aplikace → ověření → rollback → opětovná aplikace) |
| Produkce | `dpl_FsT79nhEumo7AkNqUHz9vshzqNTD` na `clearspace.luffast.com`; staged i produkční black-box kontroly 142/142; Vercel firewall beze změny |
| Rollback | kód: `vercel promote dpl_8Ye3m66H66vSnLPaAE6KKyMtYmWS` **jen spolu** s `supabase/rollback/20261203001900_run12b_security.down.sql` (aplikace RUN 12B volá serverové signatury). Preferovaný postup při chybě = dopředná oprava |
| Náklady | 0 placených volání (Gemini / Soniox / Google / Slack / Telegram jen lokální mocky) |

## Testy (podrobně v soukromém reportu)
Unit 1 527/1 527 · databázová sada 2 821 asercí (čerstvá instalace, opakovaná aplikace, upgrade, rollbacky, souběh, hostovaná role) ·
bezpečnostní HTTP regrese 27/27 (na neopraveném stavu 17 selhání = reprodukce) · HTTP regrese 30/30 · E2E: stack porad 53 + živý přepis 3,
owner-access + meeting-flow 13, regresní sady vlastníka 33, demo 27 + 19, hub + oznámení 2 · lint 0 chyb · typecheck · build · bundle guard.
Známé selhání: TD-2 (`task-resources:140`, test, bez dopadu na produkt).

## Pro RUN 12C
Nezávislá verifikace oprav a neověřených oblastí (předáno vlastníkovi a RUN 12C mimo repozitář), rozhodnutí o opětovném zapnutí registrace.

## RUN 12C – nezávislá závěrečná verifikace (2026-11-29, model Fable)
Nezávislé ověření oprav RUN 12B nad finálním kódem a read-only nad produkcí. Podrobný report (důkazní matice, nové nálezy, zbytková rizika,
seznam operací ke schválení) je **mimo veřejný repozitář** (`RUN12C_FINAL_VERIFICATION.md`); zde jen necitlivé shrnutí.

| Oblast | Výsledek |
|---|---|
| Produkce | doména → `dpl_FsT79nhEumo7AkNqUHz9vshzqNTD` (commit `09fca2b`), Next.js 16.4.6 v bundlu; katalog databáze (funkce, politiky, triggery, granty, sloupce, omezení, indexy) **shodný** s finálním řetězem migrací do 1900; integrita dat bez nálezu; registrace vypnutá; firewall aktivní; black-box 142/142 |
| Opravy RUN 12B | nezávisle ověřeny vlastními negativními sondami přes veřejné rozhraní (mimo testy RUN 12B) |
| Malé opravy RUN 12C (větev `security/run12c`; migrace 2000 nasazena v RUN 12 FINAL) | migrace `20261204002000_run12c_live_ledger` (zpřesnění účtování živého přepisu, aditivní, s rollbackem) · rollbacky 0500–0700 odmítnou běh mimo pořadí na jakékoli sadě markerů · test TD-2 (jen test) |
| Testy | unit 1 527/1 527 · databázová sada 2 829 asercí · bezpečnostní HTTP regrese 29/29 · HTTP regrese 30/30 · nezávislá kontrola všech 16 rollbacků 48/48 · E2E: stack porad 54 + živý přepis 3 (1 přeskočen záměrně: TD-1 v tomto harnessu), task-resources 7/7 po opravě TD-2, owner-access + meeting-flow 13, regrese vlastníka 33, demo 27 + 19, hub + oznámení 2, HTTP sada oznámení 23 skupin · lint 0 chyb · typecheck · build · bundle guard · `npm audit` 0 · 0 placených volání |
| Známý testový dluh | TD-3: `supabase/tests/hub_http.mjs` je od RUN 12B zastaralá (propojení Slack kanálu vyžaduje ověřenou identitu) – viz `docs/TECH_DEBT.md` |

Pořadí publikace: větev `security/run12c` se do veřejného repozitáře posílá **až po nasazení migrace 2000** (rozhodnutí vlastníka).

## RUN 12 FINAL – oprava, nasazení a uzavření (2026-11-29)
| Oblast | Výsledek |
|---|---|
| Kvóta úložiště | nová dopředná migrace `20261205002100_run12_storage_quota`: limity nahrávání (zvuk porad 4 na poradu a 20 za 24 h, přílohy úkolů 100 za 24 h, celkem **1 GiB na účet** v obou bucketech) vynucuje databáze **pro každý zápis** triggerem na `storage.objects` se serializací na účet a poradu. Dřívější limity v RLS politikách nebyly atomické, protože Storage API kontroluje politiky jen zkušebním vložením před nahráním. Smazání souboru uvolní místo; odmítnuté nahrání nezanechá soubor. Rollback skript je součástí. |
| TD-3 | `supabase/tests/hub_http.mjs` aktualizována: vydavatelé kódů nejdřív propojí vlastní Slack identitu; původní aserce zachovány, přidány kontroly D3 (neověřený uživatel odmítnut, cizí identita kód zneplatní). **22/22 skupin** + varianta s vypnutými přepínači. |
| Nasazení | migrace **2000 + 2100 v produkci** v jedné transakci po šifrované záloze s ověřenou obnovou a zkoušce na replice produkce (replika = produkce; aplikace → sonda kvóty → oba rollbacky zpět na přesný stav 1900 → opětovná aplikace); skript `frontend/scripts/apply-run12-final-hosted.sh`. Aplikace beze změny (`dpl_FsT79nhE…`, `09fca2b`); data i uložené bajty beze změny; firewall aktivní; registrace **zůstává vypnutá**. |
| Testy | unit 1 527/1 527 · databázová sada **2 855 asercí** · bezpečnostní HTTP regrese 29/29 · HTTP regrese 30/30 · souběžná kvóta úložiště 18/18 (bez migrace 2100: 7 selhání = reprodukce) · sada hubu 22/22 + OFF · všech 17 rollbacků 51/51 · E2E porad 56 + živý přepis 3 (1 přeskočen záměrně: TD-1) · lint 0 chyb · typecheck · build · bundle guard · `npm audit` 0 · produkční black-box 142/142 · 0 placených volání |

Zbývající rizika pro omezený pilot (sdílené serverové tajemství AI/STT, neověřená role uživatele ve Slacku, limity Soniox, konzervativní
účtování AI rezervací) jsou popsána v soukromém závěrečném reportu a čekají na schválení vlastníkem; nejde o schválení veřejného komerčního provozu.
Další krok: RUN 13 (produktová akceptace, Safari/iPad, čtečka obrazovky, víceuživatelská akceptace, UX backlog #23).

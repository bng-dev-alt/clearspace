# ClearSpace V1 – technický dluh (známé, vědomě neřešené)

Stav k 2026-11-25 (ověřeno znovu v RUN 02C na kandidátovi `release/run02-google-drive`: TD-1 a TD-2 padají stejně, žádné nové selhání). Položky níže **nevznikly v RUN 02** (ověřeno: padají beze změny i na tagu `run01-complete`); jsou jen evidované,
aby je další RUN nepovažoval za regresi a aby se nepřehlédly. Opravovat je samostatným malým úkolem (test, ne produktový kód).

| # | Test | Příznak (přesně) | Příčina | Dopad | Návrh opravy |
|---|---|---|---|---|---|
| TD-1 | `e2e/supabase-runtime.spec.ts:113` „AI gateway at runtime…“ | řádek 132: očekáváno `400`, přijato `403` (špatné tělo požadavku `{card: {}}` od přihlášeného uživatele) | AI brána je od RUN 01 **owner-only** a kontrolu vlastníka dělá **před** validací těla; běžný testovací uživatel proto dostane 403 dřív, než se tělo vůbec zkontroluje | žádný produktový; test je zastaralý vůči záměrnému pořadí kontrol | přepsat očekávání na 403 pro ne-vlastníka a validaci těla ověřit uživatelem v `AI_OWNER_USER_IDS` (nebo samostatným jednotkovým testem trasy) |
| TD-2 | `e2e/task-resources.spec.ts:140` „a card that is NOT saved on the server yet…“ | `locator.click` na „Neuložená karta“ vyprší (30 s): element se opakovaně „detached from the DOM“, text `a.pdf: Úkol ještě není uložený na serveru` se nikdy nevyhodnotí | test blokuje `POST /rest/v1/cards` (`route.abort()`); karta je jen optimistická a UI ji po selhání znovu vykreslí/odstraní dřív, než ji test stihne otevřít (závod mezi optimistickým zobrazením a rollbackem) | žádný produktový; scénář „neuložená karta + příloha“ nemá spolehlivý E2E | otevřít kartu bez čekání na stabilitu (`click({force:true})`/`dispatchEvent`) nebo test přepsat na komponentní (jednotkový) s ručně vytvořenou lokální kartou |

Ověřeno i v RUN 03 a RUN 03B (2026-11-25, stack `cs-gmail-sb`, po merge `run02c-complete`): TD-1 a TD-2 padají stejně, ostatní E2E RUN 01 procházejí.

## Další známá omezení (z RUN 02/02B; ne chyby)
* Skript E2E s **DEV auto-loginem**: `collaboration-01b` (čistý kontext hosta) musí běžet s `DEV_AUTO_LOGIN=0` (zdokumentováno v `docs/LOCAL_DEV.md`).
* `npm run lint`: 3 starší varování (beze změny proti RUN 01).

## RUN 03 (Gmail) – vědomá omezení (ne chyby; detail `docs/run03/GMAIL.md` §6)
* Počet příloh e-mailu se doplní až prvním náhledem vlastníka (vyhledávání/připojení čte jen `format=metadata`).
* Stejný e-mail připojený dvěma lidmi = dva odkazy (deduplikace přes Message-ID: LATER).
* „Otevřít v Gmailu“ používá nedokumentovanou URL `/mail/u/0/#all/<threadId>` (účet 0 prohlížeče).
* Bývalý Čtenář nemůže své e-mailové odkazy v daném projektu smazat sám (viewer guard); purge je nahlásí jako přeskočené.
* Rotace `GOOGLE_SERVER_SECRET` mění HMAC klíč odkazů (nové připojení téhož e-mailu se nepozná jako duplicita).
* Mock `__control/fail` s `count: 0` nastaví 1 (testy používají přesné počty).

## RUN 03C (produkce s Gmailem vypnutým) – stav
* Produkce běží kód RUN 03 + migraci 1300; **Gmail vypnutý** (`GMAIL_INTEGRATION_ENABLED=0`). Rollback kódu = promote `dpl_26oNU69r…` (funguje s 1300).
* `monograph-prodcheck.mjs` předpokládá přihlášenou stránku (demo auth): na produkci odhlášeně kontroluje jen `data-style`/fonty/motiv; přepínač stylu a rail
  v navbaru se na produkci tímto skriptem neověří (doplnit variantu s jednorázovým účtem, až to bude potřeba).
* `hosted-verify.sh` vyžaduje `frontend/.env.local` s hostovanou URL a veřejným anon klíčem (v RUN 03C vytvořen dočasně jen s těmito 2 hodnotami a smazán).
* Vercel Hobby: runtime logy jen ~1 h (`--since 1h` už mimo retenci) – kontrola logů je možná jen hned po nasazení.

## RUN 03B (živá akceptace Gmailu) – zjištění
* Výměna kódu za token nemá automatické opakování (záměrně: kód je jednorázový a mohl být u Google už uplatněn). RUN 03C: timeout má vlastní výsledek `unavailable` a srozumitelnou hlášku „Google neodpověděl včas … Nic se neuložilo … zkuste to znovu“; diagnostika `complete_failed.reason`.
* ~~Gmail trasy bez Google konfigurace vrací 503 s textem o „Google Disku“~~ – opraveno v RUN 03C (Gmail trasy: vlastní texty, přepínač se kontroluje první; výpadek token endpointu je hlášen jako „Google“, ne „Google Disk“).
* ~~U e-mailu ve stavu „smazáno“ zůstává tlačítko náhledu~~ – opraveno v RUN 03C (náhled se nenabízí, obnovení zůstává).
* **Dev OAuth klient „ClearSpace Dev Web“ (projekt `clearspace-dev`) má 2 aktivní client secrets**, oba vytvořené 25. 11. 2026 (RUN 02B).
  Lokální Keychain (`ClearSpace V1 - Google dev (live)`) používá jeden z nich; druhý je pravděpodobně pozůstatek rotace. **Nic se nerevokuje bez
  výslovného souhlasu vlastníka.** Postup úklidu: v konzoli porovnat poslední 4 znaky secretu s Keychainem (`security find-generic-password … -w | tail -c 5`
  v terminálu vlastníka), nepoužívaný secret „Disable“, ověřit `gmail-live.sh verify`, teprve potom „Delete“. Produkční klient (`clearspace-prod`) se netýká.
* Živě NEOVĚŘENO: odškrtnutí checkboxu Gmailu (Google pro jediný scope checkbox neukázal), druhý Google účet, Workspace blokace, 7denní expirace Testing.
* E2E se samotnou `DEV_AUTO_LOGIN=1` aplikací: `supabase-runtime:49` a `collaboration-01b` padají (host je automaticky přihlášen) – spouštět s `DEV_AUTO_LOGIN=0` (zdokumentováno od RUN 02).

## Známá omezení z RUN 02C (vědomě, bez akce)
* `integration_audit` nemá retenci (záznamy jen událost + čas, mažou se s účtem); zásady to tak uvádějí.
* Hromadné odvolání všech Google grantů neexistuje jako skript (tokeny jsou šifrované klíčem, který je jen ve Vercelu): postup = smazat/vypnout OAuth
  klienta v Google Cloud (PRODUCTION_ACCEPTANCE.md §11).
* Úplná sada Playwright testů potřebuje dva běhy: stack režim (`drive-stack.sh app`) a demo režim (build bez Supabase env); jeden běh proti stacku
  hlásí falešná selhání demo testů (`kanban`, `reflow`, `feature-updates`, `ios-zoom`).
* **Vercel Hobby plán drží runtime logy jen ~1 hodinu** (`vercel logs --since 12h` → „does not retain runtime logs for the requested time range“):
  kontrola citlivých dat v produkčních logách je možná jen krátce po akci. Pro audit delší historie by byl potřeba Log Drain nebo vyšší plán.
* Zamítnutý souhlas (`access_denied`) se neaudituje do `integration_audit` (jen `scope_denied`); stačí pro pilot, případně doplnit událost `denied`.
* Výměna produkčního Picker API klíče čeká na vlastníka (`set-google-keys.sh rotate-picker`, PRODUCTION_ACCEPTANCE.md §11a).

## RUN 04 (Google Calendar) – vědomá omezení a zjištění
* TD-1 a TD-2 padají stejně (E2E RUN 01: 10 passed + 2 failed); nic nového.
* **Klasika: navbar přetéká vodorovně při šířce 1024 px** (`navbar-right` končí na ~1136 px; Monograph ne). Zjištěno při živé kontrole kalendáře,
  není z RUN 04 (týká se všech stránek s navbarem). Návrh: zúžit/zalomit `navbar-right` pod 1140 px.
* Kalendář: na plném dni „+N další“ bez rozbalení na desktopu (původní chování kalendáře úkolů); vlastní událost, která je i připojená, se zobrazí
  dvakrát (vrstva + událost projektu).
* Sdílená metadata událostí obnovuje jen vlastník odkazu (žádný sync); stejná událost od dvou lidí = dva odkazy (dedup přes iCalUID LATER).
* `/about` sekce Kalendář se renderuje při buildu (změna přepínače = redeploy).
* Živě NEOVĚŘENO: odškrtnutí Calendar na granulární obrazovce (Google ho pro jeden scope neukáže), `confidential` (UI ho nenabízí), podzimní DST,
  410 Gone, druhý Google účet, 7denní expirace, revokace z myaccount (viz `docs/run04/LIVE_ACCEPTANCE.md` §D).
* `monograph-prodcheck.mjs`: přepínač/rail v navbaru se na produkci odhlášeně neověří (beze změny z RUN 03C).

## RUN 05 (Slack & Telegram) – vědomá omezení a zjištění
* TD-1 a TD-2 padají stejně (E2E RUN 01: 10 passed + 2 failed + 1 skipped); v prvním běhu jednorázově selhal `collaboration.spec.ts:62` na studeném `next dev`
  (čekání na `accept-invite-preview`), samostatně i v opakovaném běhu celé sady PASS – kandidát na delší timeout/warm-up v testu.
* **Živá akceptace Slack/Telegram BLOCKED** (owner block) – mock není důkaz živé integrace; produkce zůstává vypnutá.
* **Incident: smazaný `V1/frontend/.env.local` vlastníka** (brána 12 RUN 05) – obnoví vlastník; hostované ověření jen z dočasného exportu.
* `next.config.ts` bezpečnostní hlavičky přepisují `Referrer-Policy: no-referrer` callbacků (Google od RUN 02, Slack RUN 05) na `strict-origin-when-cross-origin`:
  kód z OAuth neodchází mimo origin; čistší by bylo vynechat callbacky z globální hlavičky.
* Odpověď dávky se zapisuje až dalším tickem (≤ 1 min); ztracená odpověď ⇒ `ambiguous` po 5 min (at-most-once, zpráva mohla dorazit).
* Připomínka termínu: jedna pevná hodina 09:00 a jedno pásmo (Europe/Prague) pro všechny; nastavitelnost = LATER.
* Supabase Free plán (pravděpodobně – plán organizace přes API neověřen) pozastaví projekt po týdnu nečinnosti: plánovač pak neběží (po probuzení dožene dle M4).
* Produkční DB nemá marker `20261118000800_stt_stabilization_repair` (zjištěno v auditu RUN 05, mimo rozsah) – ověřit v samostatném úkolu.
* `monograph-prodcheck.mjs`: přepínač/rail v navbaru se na odhlášené produkci neověří (beze změny).

## RUN 06 (Google demo + pilot)
**OAuth**
* `clearspace-prod` je v režimu **Testing**: refresh tokeny Gmailu/Kalendáře vyprší 7 dní po souhlasu → prezentující se musí týdně znovu připojit. Publikace = varování „neověřená aplikace“ a strop 100 uživatelů; veřejné použití `gmail.readonly` (restricted) vyžaduje ověření aplikace + CASA. Rozhodnutí vlastníka.
* Pilotní seznamy (`GOOGLE_PILOT_USER_IDS`, `GOOGLE_PILOT_ACCOUNTS`) jsou proměnné prostředí → přidání / odebrání osoby vyžaduje redeploy; správa pilotu v aplikaci (admin UI / tabulka) není.
* Odebrání jedné služby (Gmail / Kalendář) v ClearSpace nezruší scope u Googlu – Google ruší jen celý grant (Odpojit účet). Beze změny od RUN 03/04.
* Seeder: `gmail.modify` / `calendar.events.owned` jen v dev projektu; filtry Gmailu nejdou nastavit bez `gmail.settings.basic` → v RUN 06 ručně ve webovém UI.
**UX**
* Výběr událostí z Kalendáře neumí období v minulosti (pole „Od“) – nedávné události nelze připojit.
* Odebrání odkazu (Disk/Gmail/Kalendář) používá nativní `confirm()`; vlastní potvrzovací dialog by byl konzistentní s UI a testovatelný.
* Google slučuje souhlasy po projektu: seeder (`clearspace-dev`) se musí odvolat dřív, než demo účet připojí ClearSpace (postup v `docs/run06/GOOGLE_DEMO_SEEDER.md`).
* Google Picker v úzkém panelu (< 500 px) se vykresluje mimo viditelnou plochu / se zpožděním; výběr spolehlivě jen dvojklikem. Ověřit na mobilních šířkách.
* Výběr e-mailů: pole „Hledat“ a „Předmět“ jsou v úzkém rozložení snadno zaměnitelná; Enter v poli spouští hledání, tlačítko je pod formulářem.
* Lokální testy na přetíženém stroji: GoTrue vrací 504/401 (`gdemo_live_accept.mjs` opakuje jen tento případ); starší HTTP sady opakování nemají.
* Seeder neopakuje odpověď 5xx Googlu sám – stačí znovu spustit (idempotentní).

## RUN 07 (Project Communication Hub) – vědomá omezení
* **Živě neověřeno** (mock ≠ poskytovatel): celé A1–A25 živě BLOCKED; zvlášť `getChatMember` pro bota bez admin práv, `views.open` v 3 s na Vercelu (cold start),
  Slack Events retry chování, Telegram `migrate_to_chat_id`.
* Příchozí události jsou **at-most-once** (D20): když zpracování po zápisu do `hub_inbox` selže, Slack/Telegram ho nezopakuje – uživatel akci zopakuje.
* Telegram: synchronizují se jen **odpovědi na potvrzovací zprávu bota**; odpověď na synchronizovaný komentář bota se do úkolu nepropíše. Telegram botům
  neoznamuje mazání zpráv (záznam zůstane do odpojení / retence). Odkaz na zprávu jen u superskupin.
* Slack: příchozí odpovědi ve vlákně se ukládají bez permalinku (jen zdrojová zpráva úkolu má permalink – šetří API volání); autor bez propojené
  identity se zobrazí jako „Člen kanálu (Slack)“ (bez `users:read`). Typ kanálu (veřejný/soukromý) se nezjišťuje.
* Kanál, ze kterého byl bot odebrán, se po znovupřidání sám neobnoví (Slack bez `channels:read` nedostane událost) – odpojit a propojit znovu.
* Checkboxy schopností v modalu jsou řízené serverem (stav se změní až po uložení, žádný optimistický update).
* `/integrations/link` odstraní kód z adresy hned po načtení: nepřihlášený uživatel si po přihlášení musí vyžádat nový odkaz.
* Odpojení používá nativní `confirm()` (dva dotazy: odpojit, smazat historii) – stejné jako RUN 06, vlastní dialog = LATER.
* Plánovač hubu = druhý cron job (D15); každý běh max 20 položek (souhrny se proto mohou rozdělit do dvou zpráv).
* `hub-stack.sh up` na běžícím stacku aplikuje jen migraci 1600 (opakované aplikování starší 1300 naráží na pozdější testovací data – `external_resource_links_provider_check`).
* Vitest v sandboxu: testy s lokálními sockety (SMTP, STT) padají na zákazu bindování portů; mimo sandbox 1423/1423.

## RUN 07B – stav omezení RUN 07 a nová
* **Vyřešeno**: at-most-once příchozí zpracování (→ odolný inbox, D23); chybějící permalinky synchronizovaných odpovědí (Slack); obnova po odebrání
  bota / reinstalaci (→ „Ověřit znovu“); `/integrations/link` + chat-iniciovaná identita (→ odstraněno, D22); 13 nálezů revize (`docs/run07b/FINDINGS.md`).
* **Trvá**: Telegram neoznamuje botům mazání zpráv; Slack zpráva v soukromém kanálu bez `groups:read` nezjistí typ kanálu; checkboxy modalu bez
  optimistického update; odpojení přes nativní `confirm()`; souhrny po max. 20 položkách na běh.
* **Nové**: odpověď do chatu přerušená pádem se neopakuje (`reply_ambiguous`, záměrně); Telegram `/task` – pokud proces spadne mezi odesláním
  potvrzení a připojením vlákna, úkol vznikne bez propojeného vlákna (odpovědi se nepropíší; další `/task` řekne „Úkol už existuje“).
* **Prostředí**: spouštěcí smyčka `collab-stack.sh up` znovu aplikuje všechny migrace; na stacku s pozdějšími testovacími daty se zastaví na 1300
  a starší definice funkcí (1200) přepíšou novější → Gmail/Kalendář aktivita jako „Disk“. Náprava: znovu aplikovat 1400+; trvalé řešení =
  přeskakovat migrace se zapsaným markerem (rozhodnutí pro všechny RUN skripty).
* **Cloudflare quick tunel** může vrátit 429 (bez účtu) → pro živé testy pojmenovaný tunel vlastníka.
* TD-2 (`task-resources.spec.ts:140`) padá dál beze změny (i na `origin/main`).

## RUN 09 (produkční rollout hubu, etapa 1) – omezení a zjištění
* **Hosted Slack app settings UI** (nová `app.slack.com/app-settings`) ve vestavěném prohlížeči neukazuje tajemství („none“) – ověření tajemství
  jen nepřímo (podpis, getMe). Validátor teď odmítne zdvojené vložení (Slack secret = přesně 32 hex).
* **Osobní oznámení z vlastních akcí** se neposílají (záměr); živě ověřena jen připomínka termínu + zkušební zprávy. Přiřazení/komentář od
  jiného člověka v produkci neověřeno (pilot má jediný účet) – RUN 08 ověřil lokálně se skutečnými poskytovateli.
* **Odvolání tokenu Slacku** odebere bota z kanálů; po nové instalaci je nutný `/invite` (UX backlog #8).
* **Turbopack odmítá symlinkované `node_modules`** (build i dev) – worktree potřebuje APFS klon (`cp -cR`).
* **Hosted logy Vercelu**: `vercel logs` CLI 66.x v tomto prostředí nevrátil řádky; zdraví se ověřuje přes `cron.job_run_details` a `net._http_response`.
* **Etapa 2** neověřena živě s AI (čeká na schválení placeného testu, `docs/run09/STAGE2_GEMINI_PROPOSAL.md`).
* **Stage 2 (2026-11-28)**: Gemini test PASS (6 požadavků, ≤ 0,048 USD). Mezistav „PI bot nakonfigurován, `HUB_INTELLIGENCE_ENABLED=0`“: `check-deployment.sh`
  čeká u `/api/hub/telegram/pi-webhook` 503, route vrací 401 (podpis se ověřuje dřív než přepínač; handler pak nic neuloží) – rozšířit kontrolu o tento stav.
* **Vercel CLI 66** v neinteraktivním režimu odmítá `env rm` bez potvrzení – `hub-prod.sh` potřebuje příkaz `pull-env stage2` (mazání přes REST API dle id).
* **Neověřeno živě**: osobní oznámení od jiného člověka (přiřazení, komentář, zmínka, změna termínu, dokončení cizího úkolu) – pilot má 1 účet; živě jen
  připomínka termínu + zkušební zprávy (RUN 08 ověřil vše lokálně se skutečnými poskytovateli). Další mezery: 90denní retence (jen kód + harness),
  `google_pilot_http` lokálně (Google pilot ověřen živě), druhý reálný Slack/Telegram účet, odvolání produkčního tokenu (vědomě nedestruktivně).
* Cortex zůstal členem testovací skupiny bez webhooku → Telegram drží jeho updaty až 24 h (ClearSpace je nečte); před trvalou aktivací etapy 2 jen `setWebhook`.
* **Etapa 2 trvale aktivní (2026-11-28)**: limity jsou per-UTC-den v `ai_reserve`; žádný alert na blížící se strop (jen 429 uživateli) – zvážit
  přehled spotřeby. `check-deployment.sh` neověřuje hodnoty `AI_DEMO_*` (jen chování) – ověřováno ručně bezplatnými sondami (deterministická funkce, předimenzovaná rezervace).

## RUN 10 (Meeting Intelligence) – omezení a zjištění
* **TD-3** `e2e/meetings.spec.ts:152` „approval …“: test čeká 1 záznam aktivity po vytvoření úkolu, aplikace od RUN 01 (migrace 1000, 2026-11-24) zapisuje
  `card_created` + `card_assigned`. Test byl naposledy upraven 2026-11-23 → zastaralé očekávání, ne regrese RUN 10. Oprava: očekávat oba záznamy.
* `meetings.spec` / `meeting-flow.spec` vyžadují `GEMINI_MODEL=fake-gemini` v prostředí aplikace (jinak jiný název modelu v ledgeru) – zapsat do skriptu stacku.
* Zkouška na replice: katalog řetězce migrací (repo) se od produkce liší v 11 řádcích katalogu (hostované role/volby, např. `pg_attver`); replika B proto
  používá vlastní DDL produkce. Rozdíl stojí za samostatný audit při finálním bezpečnostním auditu.
* Mluvčí se mezi segmenty živého přepisu neslučují (Soniox čísluje mluvčí jen v rámci streamu) – po pauze/výpadku vznikne „Mluvčí 2.1“; jména přiřazuje člověk.
* Výpadek sítě: mezera v přepisu (sekundy) – protokol Soniox `reconnect` s bufferem je LATER.
* Hodinová porada na skutečném zařízení, Safari/iPad a Windows systémový zvuk: neověřeno (jen dokumentace prohlížečů).
* Pozvánka do Slacku/Telegramu jen kopírováním (přímé odeslání do cíle hubu = nový typ zprávy, LATER).
* Preview nástroj desktopové aplikace nemohl spouštět skripty z externího svazku (`Operation not permitted`) – lokální servery RUN 10 běžely přes Bash na pozadí.

## RUN 10 – živá akceptace a hardening (2026-11-28)
* **Zdroj zvuku se neukládá** k segmentu ani k přepisu (mix mikrofon + karta = jedna stopa). Důkaz „vzdálený účastník jen ze zvuku karty“
  proto nejde zpětně doložit. Případně uložit `source` + špičkové úrovně obou vstupů do `meeting_live_segments` (nová migrace).
* **Zrušení přepisu** ponechá `live_state='stopped'` (RPC `stt_live_discard` z migrace 1800) – UI to bez uložených částí bere jako
  „lze spustit znovu“. Čistší je stav `idle` v RPC (nová migrace), až bude důvod.
* Lokální stack: opakované `up` nad starými daty může selhat na CHECK z novější migrace (`external_resource_links_provider_check`);
  řešení = čistý stack (migrace + seed) přes `<stack>.sh reset`.
* **Vyřešeno (RUN 10 final):** preventivní pojistka – `collab-stack.sh sb|reset` (a průchozí `drive-stack.sh` / `meetings-stack.sh`)
  PŘED spuštěním ověří, že loopback proxy stacku odpovídá (`/_ping`), a vynutí `DOCKER_HOST` na ni; jinak nic nespustí. Následná kontrola
  LAN už maže jen kontejnery bez dat (`supabase stop` bez `--no-backup`). Zbývá: přímé volání `supabase` v adresáři stacku technicky
  zabránit nejde bez změny globální konfigurace – pravidlo v `frontend/AGENTS.md`. Test `scripts/stack-guard.test.sh`.
* Demo tier: `AI_DEMO_STT_DAILY_AUDIO_MIN_*` platí pro async i živý přepis; async přepis není vázaný na `MEETING_PILOT_USER_IDS`
  (dnes OK, demo tier = jen prezentační účet). Pokud se demo tier rozšíří, svázat i async přepis s pilotním seznamem.
* Denní limit tokenů demo tieru (40 000) se počítá z rezervací (`greatest(reserved, total)`); analýza porady rezervuje ≥ 8 192 výstupních
  tokenů – po ranní práci s chatem může analýza ten den selhat. Zvážit menší `maxOutputTokens` pro krátké přepisy.

## RUN 10 – zbývající dluh po uzavření (2026-11-28)
* Gemini náklady se v ledgeru neukládají v USD (`cost_usd` prázdné u `chat` / `meeting-analyze`) – počítáno z tokenů a ceníku ručně.
* Soniox Console (skutečně fakturované minuty) neověřeno; ledger má `billing_state=estimated`. Doporučeno nastavit měsíční limit projektu (R32).
* Zrušení přepisu a ukazatele úrovně ověřeny jen MOCK + nasazením; první živé použití potvrdit při příští prezentaci (spotřebuje minuty).
* `apply_intelligence_item` u úkolu vrací pro „Petr“ (ne-člen) jen upozornění – správně; přiřazení ne-členů je mimo rozsah V1.

## RUN 11 (Global UX/UI polish, 2026-11-28) – vyřešeno, změněno a zbývající
**Vyřešeno**
* **TD-3** – test opraven, ne aplikace: dva záznamy (`card_created` + `card_assigned` z triggeru `collab_assignee_events`) jsou legitimní;
  `e2e/meetings.spec.ts` je ověřuje přesně podle typu včetně detailů přiřazení. Notifikace přiřazení je end-to-end v `notify.spec` (zvonek + Telegram).
* Nativní `confirm()` / `alert()` (14 + 11 míst) → `useConfirm` / `StatusMessage`; dialogy mají správu focusu (`useDialogFocus`, `DialogFocus`).
* Classic navbar přetékal při 1024 px (od RUN 04) i 768 px → vzhled/motiv pod 1280 px v menu avataru.
* `GEMINI_MODEL=fake-gemini` je výchozí v `meetings-stack.sh app` (RUN 10 dluh).
* Falešné prvky odstraněny: přepínač AI modelu (jen localStorage), rozpočet 300 CZK v AI Studiu (jen localStorage), natvrdo „Aktivní model“,
  „Fullscreen (připravuje se)“ ×2, neaktivní „Nastavení (připravujeme)“, šablonové hero se špatným číslem „THIS WEEK“.

**Změněno vědomě (k revizi v RUN 12)**
* `POST /api/intelligence/access` vrací navíc `ai` = limity a model **jen volajícího** (`lib/ai/status.ts`, stejná politika jako vynucení):
  pevná sada klíčů, žádná ID/seznamy; unit test `ownerAccess` hlídá tvar a že neprozradí ID vlastníka. `e2e/owner-access.spec.ts` upraven
  (`toMatchObject`), v RUN 11 nespuštěn (běží jen přes `owner-e2e.sh` na samostatném s1 stacku).
* Nastavení zjišťuje stav instalace Slacku přes `hubService.project()` prvního spravovaného projektu (max. 5 dotazů) – bez nové migrace.

**Zbývá**
* TD-1, TD-2 beze změny (TD-2 `task-resources:140` padá i ve výchozí regresi RUN 11).
* `e2e/r6-quality.spec.ts:102` padá **už ve výchozí regresi** RUN 11 (před změnami) – `daily-brief` prázdného projektu nevrací `deterministic`;
  souvisí s režimem AI (allow-all vs. vlastník), mimo rozsah UX; k prověření v RUN 12.
* #8 ověření členství bota v kanálu přímo při potvrzení = serverová změna (Slack API v potvrzovací cestě) → LATER; UI teď vede ke zkušební zprávě.
* #13 (AI preferuje názvy místo ID) – změna promptu bez možnosti ověřit bez placeného volání → LATER.
* Lokální stack: opakované `meetings-stack.sh up` nad starými daty znovu aplikuje migrace a rozbije oprávnění (pozvaní u porady → 42501).
  RUN 11 proto použil nový čistý stack `MEETINGS_STACK_NAME=cs-run11-sb` (skript nově parametr přijímá); starý `cs-run10-sb` zůstal zastavený s daty.
* Playwright v repu čeká Chromium 1228, nainstalovaný je 1234 – `scripts/run11-e2e.sh` nastavuje `PW_CHROMIUM_PATH` (nic se nestahuje).
* Lokální stack hubu (`cs-notify-sb`) obsahuje skutečné popisky identit vlastníka z RUN 08 → snímky z něj se necommitují.

## RUN 12B (bezpečnostní opravy, 2026-11-28) – vyřešeno, změněno, zbývá
**Vyřešeno**
* `e2e/r6-quality.spec.ts:102` – skutečná příčina: systémová událost `project_created` (od migrace 1000) rušila zkratku „prázdný projekt“ u denního
  briefu → zbytečné placené volání. Události struktury projektu (vytvoření, sloupce, členství) už prázdný projekt neruší (`lib/ai/features.ts`).
  Test `r6-quality:195` (sériový za 102, dřív se nespouštěl) následuje RUN 11: tlačítko mazání u serverového záznamu neexistuje.
* Lokální stack: `collab-stack.sh up` a `hub-stack.sh up` aplikují **jen chybějící migrace** (marker v `clearspace_migrations`); restart
  existujícího stacku už neobnovuje starší definice funkcí (ověřeno otiskem funkcí a politik). Nové lokální spuštění = beze změny.
* Rollbacky: `\set ON_ERROR_STOP on` + jedna transakce + kontrola „je aplikováno“ / pořadí; pojistky dat pro 1200 (audit integrací),
  1600 (audit hubu, vazby komentářů) a 1800 (účastníci, odkazy, segmenty, plánovací údaje).
* Next.js 16.4.6; `npm audit` 0. Hlídač klientského bundlu běží v CI.
* Limity AI jsou **klouzavých 24 h** (oprava textu RUN 09 „per UTC den“).

**Změněno vědomě**
* Pilotní seznamy `HUB_PILOT_USER_IDS` / `NOTIFY_PILOT_USER_IDS`: prázdné nebo neplatné = **nikdo** (dřív všichni). Lokální stacky hubu a
  oznámení nastavují `*` (platí jen pro vývojový server, nikdy v produkčním buildu ani na Vercelu).
* AI záznam spotřeby a ukládání výstupů AI jen se serverovým tajemstvím: `AI_SERVER_SECRET` (hash v `server_trust` 'ai'), jinak
  `STT_SERVER_SECRET` téhož nasazení. Bez tajemství je AI zavřená (503). SQL testy používají `test.ai_secret()` (`supabase/tests/01_helpers.sql`).
* Propojení Slack kanálu vyžaduje propojenou Slack identitu správce, který kód vytvořil; E2E hubu proto propojuje identitu jako první krok.
* Veřejná registrace je dočasně **vypnutá** (Supabase Auth): pozvaný člověk BEZ účtu se do jejího opětovného zapnutí nezaregistruje
  (aplikace to řekne česky); pozvánky pro existující účty fungují.
* Nové pravidlo `eslint-config-next` 16.4 hlásí 1 varování v `ProjectIntelligenceDrawer.tsx` (`window.location.assign`) – starší kód, beze změny.

**Zbývá**
* TD-1, TD-2 beze změny (TD-2 padá stejně – závod optimistické karty v testu, bez dopadu na produkt).
* Další bezpečnostní a provozní zbytková rizika jsou evidována v soukromém reportu RUN 12B (mimo veřejný repozitář) a předána RUN 12C.

## RUN 12C (nezávislá verifikace, 2026-11-29)
**Vyřešeno**
* **TD-2** (`e2e/task-resources.spec.ts`, „a card that is NOT saved…“): potvrzeno jako čistě testový dluh. Přerušené vytvoření karty aplikace
  správně vrátí zpět a ohlásí chybu, takže test neměl co otevřít; test teď požadavek **podrží** (karta je „ještě neuložená“), ověří hlášku
  u nahrání souboru a nakonec i vrácení karty. Sériový test za ním (mazání přílohy) se díky tomu znovu spouští – sada 7/7.
* Rollbacky 0500–0700: kontrola pořadí znala jen markery 0500–0800; na historii bez markeru 0800 (hostovaný projekt) se 0700/0600
  neodmítly kvůli pořadí. Doplněna obecná pojistka „je aplikována novější migrace“ (nelze ji obejít přepínačem `force_rollback`) + test ve scénáři F.

**Nové / zbývá**
* **TD-3** `supabase/tests/hub_http.mjs` (adversariální HTTP sada hubu A1–A27) je od RUN 12B **zastaralá**: scénář propojuje Slack kanály
  jedním neověřeným Slack účtem, což aplikace nově správně odmítá. Sada se zastaví po 4 skupinách. Oprava = přepsat scénář tak, aby každý
  vydavatel kódu měl vlastní propojenou Slack identitu (jako `e2e/hub.spec.ts`), beze změny produktu. Do té doby hub kryjí
  `e2e/hub.spec.ts`, `supabase/tests/collab/96_communication_hub.sql` a unit testy.
* TD-1 beze změny (v harnessu s falešným modelem se záměrně přeskakuje; 401/403 kryje `owner-access.spec.ts`).
* `supabase/tests/run12b_http.mjs` a `http_regression.mjs` neběží v CI (potřebují lokální stack) – spouštět ručně před nasazením.
* Komentář v `src/lib/notify/config.ts` („unset = everyone“) je zastaralý; kód je od RUN 12B fail closed.
* Další bezpečnostní a provozní zbytková rizika: soukromý report RUN 12C (mimo veřejný repozitář).

## RUN 12 FINAL (oprava, nasazení, uzavření, 2026-11-29)
**Vyřešeno**
* **TD-3** `supabase/tests/hub_http.mjs`: vydavatelé kódů (vlastník, správce, cizí vlastník) nejdřív propojí vlastní Slack identitu a kanály
  propojují z ní; původní aserce beze změny, nové kontroly D3. Dva kódy vydává správce, aby vlastník nepřekročil limit 10 kódů / 10 min.
  Výsledek 22/22 skupin + OFF (simulovaní poskytovatelé).
* Limity nahrávání (zvuk porad, přílohy úkolů) jsou atomické a platí pro každý zápis (migrace 2100, trigger na `storage.objects`);
  doplněn limit 1 GiB na účet a 100 příloh / 24 h. Testy: `supabase/tests/storage_quota_http.mjs` (souběh přes skutečné Storage API),
  `88_storage_quota.test.sql`. Náhrada `storage.objects` v DB harnessu má sloupec `owner_id` jako skutečné Storage.

**Zbývá (LATER)**
* ~~Hláška při odmítnutí kvótou je v UI obecná~~ **vyřešeno v RUN 13**: akceptace A2 potvrdila, že přílohy hlásily nepravdivé „nemáte
  oprávnění“ (Storage vrací 403 s textem triggeru). `classifyUploadError` rozpozná tři důvody kvóty (`quota_storage|quota_daily|quota_meeting`)
  a ukáže vlastní český text; porady místo „zkuste znovu“ uvedou důvod. Test: `resourceFiles.test.ts` (skutečný tvar odpovědi Storage).
* Limity kvóty jsou konstanty v `public.storage_quota_limits()`; tabulka podle tarifu až s více tarify.
* Počítání bajtů zahrnuje i případné archivované verze objektů (verzování bucketů je vypnuté; konzervativní).
* `storage_quota_http.mjs`, `run12b_http.mjs`, `http_regression.mjs` a `hub_http.mjs` neběží v CI (potřebují lokální stack) – spouštět ručně před nasazením.
* Komentář v `src/lib/notify/config.ts` („unset = everyone“) je dál zastaralý; kód je od RUN 12B fail closed.

## RUN 13 – nové nálezy z ruční akceptace (2026-11-29)
* **Opraveno (RUN 13): dvojí klepnutí na záložky na iPadu.** Po prvním klepnutí na „Board“ se záložka jen označila a obsah se nezměnil. Příčina (silná
  hypotéza, WebKit): `:hover` pravidlo spolu s `transition` na záložkách (`.view-switch-btn`, `.nav-link`, `.mg-tab`, `.mg-subnav a`) – iPadOS Safari bere
  první klepnutí jako „hover“ a kliknutí spolkne. Oprava: hover styly jen v `@media (hover: hover)`. Hlídají ji `src/__tests__/touchHover.test.ts` (statická
  kontrola příčiny) a `e2e/touch-tabs.spec.ts` (iPad emulace: hover nemění vzhled, přepnutí na každé první klepnutí). Chování na skutečném iPadu potvrdí vlastník.
* **TD-4 (nový, neopraveno): soubory příloh úkolů zůstanou v úložišti po smazání projektu.** `kanbanService.deleteProject` maže před projektem zvuk porad
  (`purgeProjectAudio`), ale ne soubory z bucketu `task-resources`. Ověřeno v produkci: po smazání projektu „RUN13 Test – smazat“ zmizely karty, záznamy příloh
  i zvuk, objekt přílohy (70 B) v úložišti zůstal bez záznamu v databázi (tento testovací objekt byl poté ručně odstraněn; chyba v kódu trvá). Dopad: osiřelé soubory se započítávají do kvóty účtu (1 GiB) a přežijí smazání projektu.
  Neověřeno: zda totéž dělá smazání samotné karty. Pro omezený pilot nízké riziko; **před otevřením registrace MUST-HAVE** (soukromí a kvóta). Návrh: před
  smazáním projektu odstranit soubory jeho příloh (`task_resources.storage_path`), jako to už dělá zvuk porad; E2E na lokálním stacku.
* **TD-5 (riziko, neověřeno): stejný vzor `transition: all` + `:hover` mají i jiná ovládací prvky** (např. tlačítka, karty). Oprava RUN 13 se týká jen záložek, které
  vlastník hlásil. Pokud se dvojí klepnutí objeví jinde, stejný postup (hover jen pod `@media (hover: hover)`).
* **Pozorování (LATER): klepnutí na „Board“ v bočním pruhu / dolní liště** na stránce projektu v zobrazení Kalendář nebo Dashboard přepne pouze trasu (stejná adresa),
  ne zobrazení zpět na Board; k tomu slouží přepínač zobrazení v projektu.

## Portfolio MINI – nálezy (2026-11-29; vyřešeno ve Final Product Polish 2026-11-30)
* **TD-6 – VYŘEŠENO (Final Polish FP-01): souhrn „V průběhu“ na nástěnce počítal sloupec podle názvu**, ne podle role sloupce (`src/hooks/useKanbanBoard.ts:694`: `c.name === 'V průběhu' ||
  c.id.endsWith('column-3')`). Projekt se sloupcem pojmenovaným jinak (např. „Probíhá“) ukáže „V průběhu 0“, i když má role `doing` karty. Dopad jen na
  zobrazení souhrnu; data správně. Návrh: brát `columns.role` (už existuje, migrace s rolí sloupců), název jen jako záložní pravidlo; jednotkový test.
* **Pozorování – VYŘEŠENO (FP-02): perex v hero (`.hero-desc`) byl skrytý pro výšku okna ≤ 900 px** (`globals.css`, úprava hero pro notebooky). Týká se i veřejných stránek
  (`/about`, `/privacy`), kde perex na noteboocích chybí. `/portfolio` má úvod ve vlastním obsahu. Návrh: pravidlo omezit na stránky projektu.

## Final Product Polish – nový a zbývající dluh (2026-11-30)
* **TD-7: Classic zůstává interně** jako základní vrstva stylů, kterou `monograph.css` přepisuje, a jako build `NEXT_PUBLIC_ENABLE_MONOGRAPH=0`
  (vnitřní návrat). Uživatel ho vybrat nemůže. Odstranění kódu Classic = samostatný úklid (LATER).
* **TD-8: obnova boardu ze zálohy (`restore_project_board`) a uložení celého boardu neobnovují `role_source`**; obnovené sloupce mají roli jen,
  pokud ji nesla záloha nebo board. Dopad: souhrn podle role u sloupců bez role (vlastní názvy). Návrh: nést `role` v záloze boardu.
* **TD-9: analýza podkladu (Resource AI) nečte obsah souboru** – nyní to poctivě říká (dřív posílala vymyšlený popis obsahu). Skutečné
  čtení obsahu = nová funkce (soukromí, náklady), LATER.
* **TD-10: uložené výsledky AI odebraného člena** zůstávají v `ai_outputs`, dokud nezanikne projekt nebo účet (RLS je skryje hned). Návrh:
  trigger na `project_members` pro úklid, pokud to bude potřeba pro retenci.
* **Dashboard – LATER widgety:** události z Google Kalendáře (osobní data), stav komunikačního hubu, připojené dokumenty, milníky (bez datového
  modelu). Přetažení widgetu myší nefunguje na dotykových zařízeních (HTML5 DnD); tam slouží tlačítka v režimu úprav.


## V1.2 Workspace Intelligence – vědomá omezení (ne chyby; detail `docs/v1.2/README.md`)
* **Asistent – rozpoznání otázky** je deterministické podle klíčových slov (česky, částečně anglicky). Otázka mimo podporované kategorie
  dostane bez AI poctivou odpověď „neumím spolehlivě“; s AI ji model interpretuje nad stejnými omezenými fakty.
* **Kontrola výstupu modelu** (čísla musí být ve faktech / návrhu / otázce, odkazy musí existovat) je heuristika: odmítne vymyšlená čísla
  a zdroje, ale nepozná vymyšlené tvrzení beze čísla (např. „tým je motivovaný“). Proto odpovědi AI nesou štítek interpretace a odkazy.
* **Názvy projektů** v otázce: shoda celého názvu nebo výrazného slova (≥ 4 znaky, běžné české koncovky). Při dvou kandidátech se asistent
  zeptá; projekt pojmenovaný jen obecným slovem („Vývoj“, „Web“) se nerozpozná – zvolí se v nabídce Projekt.
* **Skrytá odpověď po ztrátě přístupu** zůstává v databázi do retence (90 dní) nebo do smazání historie uživatelem; zobrazit ji nelze.
* **Seznam projektů / asistent** čtou nejvýše 5 000 karet najednou (upozornění „neúplné statistiky“); pro pilot dostačující.
* **Globální kalendář:** týdenní pohled bez časové osy (položky po dnech), filtr jen jednoho projektu, vlastní Google události nejvýše 250
  za období (upozornění), denní pohled = seznam. Úkoly s neplatným datem v `due_date` (TEXT) se nezobrazují (stejně jako jinde).
* **Úprava popisu:** kontrola zachování faktů hlídá čísla a data, ne jména a podmínky (ty hlídá jen instrukce modelu a náhled člověka).
* **Informace (FP-16):** `/informace` is rendered after the client-side sign-in check (like every app page), so it needs JavaScript; the public
  `/about`, `/portfolio`, `/privacy` stay server-rendered and readable without JavaScript. In `next dev` the framework's dev badge covers the
  bottom-left rail utility (development only; production builds have no badge).

## Demo refresh (2026-12-01)
* **Description cleanup number guard (FP-14):** `describeCleanup.ts` compares numbers literally (`\d+(?:[.,:]\d+)*`), so a correct proposal that
  rewrites `12.12.2026` as `12. 12. 2026` is rejected as "added numbers" (seen live in production; safe failure, original text kept).
  Fix idea: normalise dates (d.m.yyyy with/without spaces) before the comparison; keep the strict rule for all other numbers.
* **Assistant intent:** "porady tento týden" matches the `last_meeting` rule before `week`; the answer is the last meeting, not this week's list.
* **Assistant facts:** task descriptions/comments are not part of the model facts (by design, privacy §3e) — "why is X blocked" cannot be answered.
* **Meetings page without access:** `/projects/<foreign id>/meetings` renders an empty list with "Nová porada" instead of a no-access notice
  (RLS returns nothing and an insert would be refused; UX only).
* **Starter project:** an account with no projects gets "Vývoj MVP" automatically on the next load — moving all projects away from an
  account (as in the demo refresh) creates one; order such operations seed-first.

## Demo refresh closure (2026-12-02)
* **UNRESOLVED – intermittent WebKit palette-focus test:** `e2e/header-nav.spec.ts` (≈ lines 168–181, the "Hledat karty…" focus outline assertion
  `rgb(42, 79, 196)`) failed intermittently in WebKit; 2 of 3 isolated reruns passed. The cause was NOT verified (candidates only: focus-ring
  transition timing, or the assertion reading `outline-color` mid-transition). No product defect was demonstrated and no test was changed or
  skipped to hide it. Next step if it recurs: capture a trace on the failing run and read computed style after `transitionend`.
* **Cross-project assistant, one task missing (limitation, cause unverified):** for "Na co se mám dnes soustředit napříč projekty?" the answer
  cited 8 tasks that all matched the database, but omitted `dmo-p02-t12` (due 5. 12.) that falls inside the same date window. Likely a cap on how
  many tasks the facts layer includes per answer; not confirmed from code. Nothing is invented — the answer is incomplete, not wrong. The
  paid-call ledger for this acceptance: 4 of 5 approved calls used.
* **Google demo content (private, outside the repo):** seeded by `DEMO_REFRESH/google/seeder/seed.mjs` (patched copy; Gmail scopes narrowed to
  `gmail.insert` + `gmail.readonly`, Calendar inserts paced with back-off because of Google's per-user write quota). Older RUN 06 Corvane
  content in the same demo account was deliberately left in place.

# RUN 13 – rozhodnutí

| # | Rozhodnutí | Důvod | Zamítnuté alternativy |
|---|---|---|---|
| D-01 | Žádné migrace ani nové funkce; jen opravy nalezené akceptací (#23, klávesnice, hlášky kvót) | feature freeze V1 (RUN 10); rollback nasazení zůstává čistě kódový | rozšiřovat funkce před portfoliovým vydáním |
| D-02 | Poznámka o soukromí = krátká věta + rozbalovací tlačítko (`aria-expanded`/`aria-controls`), Esc skryje jen text | čitelnost detailu úkolu bez ztráty informace; Esc nesmí zavřít celý dialog | tooltip (nedostupný na dotyku a čtečce), trvalé dlouhé texty |
| D-03 | Karta nástěnky je fokusovatelná (`tabIndex=0`), Enter / mezerník otevře detail, drag & drop beze změny | WCAG 2.1.1; nejmenší zásah do existující komponenty | samostatné tlačítko „Otevřít“ v každé kartě (vizuální změna) |
| D-04 | Odmítnutí kvótou se rozpozná podle textu triggeru migrace 2100 před obecným 403 → „oprávnění“ | Storage vrací pro trigger i pro RLS stejný stav 403; text triggeru je jediné rozlišení | nový chybový kód v DB (migrace – mimo rozsah) |
| D-05 | WebKit projekty jen s `E2E_WEBKIT=1`; iPhone jen pro specy nezávislé na šířce; meeting-live jen Chromium | prvky skryté pod 768 px jsou záměr návrhu; falešné mikrofonní zařízení existuje jen v Chromiu | vynutit všechny specy na všech enginech (falešná selhání) |
| D-06 | Emulace WebKitu se **nevydává** za test skutečného Safari / iPadu ani čtečky; ty ověřuje vlastník | pravdivost akceptace | označit emulaci jako PASS zařízení |
| D-07 | (návrh ke schválení vlastníkem) Ruční akceptace vlastníka běží **po** nasazení release candidate na produkci (s okamžitým rollbackem), ne zvlášť na produkci a zvlášť na RC | jedna sada ručních kroků místo dvou; ověřuje se přesně to, co je nasazené; RC nemá migraci, rollback = promote | ruční testy dvakrát (stará produkce + lokální RC) |
| D-08 | Náklady na přepis (Soniox) kryje předplacený kredit bez automatického dobíjení a měsíční limit útraty organizace | podle dokumentace poskytovatele se po vyčerpání kreditu požadavky odmítnou – tvrdý strop nezávislý na aplikaci | spoléhat jen na limity v aplikaci |
| D-09 | Dvojí klepnutí na iPadu řešit hover styly jen pro `@media (hover: hover)` u záložek, ne globálně | cílená oprava hlášeného problému bez změny vzhledu; globální změna by zasáhla desítky prvků | globální `transition` off na dotyku, přepis na `pointerup` |
| D-10 | Osiřelé soubory příloh po smazání projektu (TD-4) v RUN 13 neopravovat, zapsat jako MUST-HAVE před veřejnou registrací | mimo rozsah schválené opravy, nízké riziko v pilotu s jedním účtem, oprava vyžaduje E2E na stacku | opravit teď (rozšíření release) |

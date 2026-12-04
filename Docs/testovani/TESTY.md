# Testovací plán a strategie – Kulturní radar

> **Pracovní verze.** Dokument je zpětně sestavený podle aktuálního stavu
> repozitáře a reálného způsobu, jakým projekt vyvíjím a testuji. Cílem není
> formálně „odškrtnout normu“, ale mít na jednom místě přehled o tom, co
> testuji, proč právě takhle a kde jsou vědomé mezery. Datum poslední revize
> je v historii dokumentu na konci.

## 0. O dokumentu

- **Typ:** Test plan ve smyslu ISO/IEC/IEEE 29119-3; testovací strategie je
  jeho jádrem (sekce 4), ne samostatný dokument.
- **Vznik:** přepracováno **zpětně** v září 2026 z původní strategie
  (2. 8. 2026, v2.9) na základě stávající sady, `Docs/CHANGELOG.md`,
  `Docs/BACKLOG.md` a git historie (186 commitů od 1. 8. 2026). Testy
  vznikaly průběžně s vývojem; původní strategie popisovala 18 unit,
  6 API a 7 E2E testů a samotest s watchdogem jako návrh.
- **Role dokumentů:** tento plán říká, **co a proč** se testuje. **Jak** se
  testy píšou a běží, popisuje [ARCHITEKTURA-TESTU.md](ARCHITEKTURA-TESTU.md).
  Počty testů jsou jen v [README](../../README.md) (tabulka „Testy v číslech“)
  a jinde se neopakují.
- **Související dokumenty:** `Docs/testovani/POKRYTI.md` (matice pokrytí),
  `Docs/aplikace/ARCHITEKTURA-APLIKACE.md`, `Docs/aplikace/PROVOZ.md`, `Docs/audity/AUDIT-SELEKTORU.md`,
  `Docs/testovani/ARCHITEKTURA-TESTU.md`, `Docs/audity/AUDIT-SOULADU-TESTU.md`.

Původní strategie z 2. 8. už přestala odpovídat tomu, kam se projekt za
dva měsíce posunul. Testovací sada narostla z 31 testů na stovky (aktuální
počty jsou v README), přibyl frontend na vlastní doméně, profily uživatelů
i mapa. Dokument proto dávám
dohromady hlavně zpětně podle toho, co skutečně funguje. Chci, aby mi dával
smysl i za půl roku a aby se v něm případně zorientoval někdo další, kdo by
projekt převzal.

## 1. Kontext a předmět testování

Kulturní radar je rodinná aplikace, která automaticky hledá kulturní akce
v okolí Brna a dalších měst ČR (Claude s web searchem), ukládá je do
Google Sheetu a posílá přehledy a notifikace. Uživatelé: 4 rodinné
profily a 1 vyhrazený testovací profil `rf-test`. Veřejně dostupná na
`kulturniradar.cz`.

**Testované položky:**

| Položka | Popis | Nasazení |
|---|---|---|
| `apps-script/kulturni_radar.gs` | Jediný backend (187 funkcí k 28. 10. 2026): data v Google Sheetu, triggery, AI volání, notifikace, JSON API | `clasp deploy` → Apps Script `/exec` |
| `apps-script/Index.html` | Frontend v jednom souboru, od backendu v3.68 jen statický web (`/exec` vrací jen API) | `git push` → Cloudflare Pages `kulturniradar.cz` |
| `cloudflare-worker/email-webhook.js` | Přeposílání mailů z `info@` a webhook do appky | `wrangler deploy` |

**Externí závislosti:** Anthropic API s web search, Open-Meteo / met.no
(počasí), Nominatim (geokódování), ntfy (notifikace), Google Sheet.

Pro uživatele je nejdůležitější, aby dostali správné akce ve správný čas
a se správnými údaji – hlavně datum, místo a odkaz. Stejně důležité je, aby
se neztrácelo to, co si už označili. Vizuální detaily, počasí nebo mapa jsou
užitečné, ale případná chyba v nich má menší dopad než chyba v datech.

### 1.1 Platforma a dvě prostředí

Backend běží v **Google Apps Script**, JavaScriptové platformě Googlu
určené původně k automatizaci Google Workspace (Sheets, Gmail, Kalendář).
Kód běží na serverech Googlu a má k dispozici hotové služby
(`SpreadsheetApp`, `MailApp`, `UrlFetchApp`, `PropertiesService`)
a časové i událostní triggery. Skript jde publikovat i jako webovou
aplikaci: funkce `doGet`/`doPost` odpovídají na požadavky na adresu
`/exec` a vracejí HTML stránku nebo JSON.

Projekt začal 1. 8. 2026 (v2.8) jako čistá automatizace nad Google
Sheetem – kontroly, přehledy a notifikace. Apps Script byl proto
přirozená volba: běží přímo u dat, bez vlastního serveru a hostingu.
Webová appka (v3.3) a JSON API přibyly později. Od v3.15 (8. 8.) běží
stejný `Index.html` navíc jako statický web na `kulturniradar.cz`
(Cloudflare Pages) a s backendem komunikuje přes `fetch()` na `/exec`.
Důvodů bylo několik: chtěl jsem mít appku na vlastní doméně i jako
vzdělávací projekt, mít možnost ji později dostat na další platformy
(plán byl přes doménu a sdílení k Android aplikaci) a snadno ji ukázat
přátelům, kteří ji mohou vyzkoušet. A v neposlední řadě vlastní adresa
vypadá líp než dlouhá adresa `script.google.com/macros/s/…/exec`.

Do 3. 12. 2026 běžela appka v obou prostředích a ta se pro testy podstatně
lišila. Od backendu v3.68 (4. 12. 2026, #99) vrací `/exec` bez parametru
`api` jen text s odkazem na kulturniradar.cz a appka běží jen na statickém
webu; popis níže zůstává jako historie. Apps Script z bezpečnostních
důvodů nikdy nevrátí stránku přímo, ale vloží ji do sandboxu na jiné
doméně, ve dvou vnořených iframech:

```
stránka script.google.com        ← hlavní dokument (Google)
 └─ iframe id=sandboxFrame        ← sandbox (googleusercontent.com)
     └─ iframe id=userHtmlFrame   ← teprve tady je Index.html
```

Na statickém webu je `Index.html` přímo hlavním dokumentem. Most mezi
oběma režimy v kódu appky byla funkce `gsr()`: uvnitř Apps Scriptu volala
`google.script.run`, mimo něj stejné volání převedla na `fetch()` (od
Index.html v3.70 zbyla jen cesta přes `fetch()`)
(podrobněji `Docs/aplikace/ARCHITEKTURA-APLIKACE.md`).

Co z toho plyne pro testování:

| Vlastnost platformy | Dopad na testy | Kde v plánu |
|---|---|---|
| Appka v Apps Scriptu žila o dva iframy hlouběji (do 3. 12. 2026) | Selektory měly předponu `${FRAME}` (proměnná prostředí `RF_FRAME`), jedna sada tak běžela proti oběma prostředím. Od v3.68 iframe varianta není, předpona zmizela | 4.4, 4.9 |
| Sandbox mění chování appky, nejen umístění v DOM | Chyby se mohou projevit jen v jednom prostředí, např. odhlášení 7. 8. vedlo v iframu k prázdné stránce | R5 |
| Dva nezávislé nasazovací kanály; `clasp push` jen nahraje kód, novou verzi nasazení vytvoří až `clasp deploy -i` | Testy „Nasazená verze odpovídá repu“ a „Nasazená verze frontendu odpovídá repu“ porovnávají verzi backendu a frontendu s repem | R2 |
| Každý požadavek spouští skript na straně Googlu (běžně 1,4–2,9 s), pod opakovanou zátěží zpomaluje | Plná RF sada neběží opakovaně ani při každém push; bez automatického výkonnostního testu s pevným prahem | 4.7, 4.8, 8 |
| Služby Googlu nejsou mimo Apps Script dostupné | Unit testy načítají `.gs` do Node `vm` sandboxu se stuby služeb | 4.2 |
| Časový limit jednoho běhu skriptu | Zpracování sledovaných měst je rozdělené do dávek s orchestrátorem, ověřeným unit testem | `POKRYTI.md`, oblast 16 |

## 2. Rozsah

**V rozsahu:** deterministická logika backendu a frontendu, API kontrakt,
chování UI v prohlížeči, správnost nasazení, provozní invarianty (samotest,
watchdog, datová hygiena).

**Mimo rozsah:** viz sekce 8.

## 3. Rizika

Seřazeno podle dopadu na uživatele. R9 až R11 přibyly 28. 10. 2026 po analýze
defektů ([DEFEKTY.md](../kvalita/DEFEKTY.md)), proto jsou na konci.

| # | Riziko | Dopad | Doložený incident | Hlavní pokrytí |
|---|---|---|---|---|
| R1 | Špatná data akcí (datum, duplicity, tiché sloučení dvou akcí) | Vysoký – uživatel přijde o akci nebo dostane nesmysl | Sériová čísla místo dat (v3.2–3.3), duplicita „Light Up Tugendhat“ (31. 8.), tichý fuzzy přepis (v3.41–3.42) | Node unit (parsování, deduplikace), API regex dat, samotest (`auditDat_`) |
| R2 | Produkce běží na jiné verzi než repo | Vysoký – opravy „jsou nasazené“, ale neběží | `clasp deploy` bez `-i` (8. 8.) | API „Nasazená verze odpovídá repu“ (backend), „Nasazená verze frontendu odpovídá repu“ |
| R3 | Ztráta nebo poškození uživatelských označení ★/✓/🏛 | Střední | Zaseknutá hvězda u `rf-test` (21. 8.) | RF zápisové testy s ověřením reloadem |
| R4 | Nedoručené notifikace | Střední – systém „neumí selhat potichu“ jen pokud kanál funguje | – | Node unit (sestavení zpráv), API živost ntfy, watchdog |
| R5 | Rozbití jednoho ze dvou prostředí (iframe vs. statický web; od v3.68 jen statický web) | Nízký | Odhlášení v sandboxovaném iframu → prázdná stránka (7. 8.) | Node testy `sestavFetchPozadavek_` a `doGet` bez `api` (žádná HTML stránka) |
| R6 | Zbytečně utracený API kredit | Střední – přímé náklady | – | Testy záměrně nespouštějí placené akce; zamítnutí neplatného tokenu |
| R7 | Zneužití kontaktního formuláře nebo webhooku | Nízký až střední | – | RF cooldown formuláře, API neplatný token, testy workeru |
| R8 | Rozbité rozvržení na mobilu nebo desktopu | Nízký | Redesign v3.39–3.45 | RF responzivní pásma, mobilní viewport; zbytek ručně |
| R9 | Načtení akcí pro zvolené město | Vysoký – hlavní funkce ukáže prázdný seznam nebo akce jiného města | Dvojité kódování města s diakritikou (#31, 80 dní), závod pozdních odpovědí při přepínání měst (#26) | Node testy `sestavFetchPozadavek_` a stráže pozdní odpovědi, RF „Přepnutí na město s diakritikou“ a „Opakované přepnutí profilu“ |
| R10 | Únik tajných hodnot z testovací infrastruktury | Vysoký – PIN a ntfy téma veřejně dostupné v reportech | PIN a ntfy téma v artefaktech CI veřejného repa (#33) | `Fill Secret`, kontrola úniku v `rf-tests.yml` a `publikovat-report.yml` (od v3.69 i tvar relace), Secret scanning |
| R11 | Tiché selhání automatizace | Vysoký – testy běží, ale nikdo se o selhání nedozví | Týdenní běh deset týdnů červený bez upozornění (PRIBEHY-CHYB.md, příběh 2) | Notifikace ntfy při selhání plánovaného běhu, veřejný report, pojistka souladu testů |

Největší důraz dávám na data a na správné nasazení. U obou už se v projektu
reálně ukázalo, že chyba může znamenat špatný výsledek pro uživatele, i když
samotná aplikace na první pohled „funguje“. Vizuální stránku proto testuji
méně důkladně – problém v layoutu je nepříjemný, ale většinou uživatele
nepřipraví o samotnou informaci.

## 4. Testovací strategie

### 4.1 Princip

Systém má čistou hranici mezi deterministickou logikou (parsování,
deduplikace, formátování) a nedeterministickým okolím (obsah od LLM,
počasí, doručení notifikací). Strategie ji kopíruje: deterministické věci
se testují co nejníž a co nejrychleji, nedeterministické okolí se hlídá
invarianty chování, ne konkrétním obsahem.

**Výchozí pravidlo pro chyby:** nový bug = nejdřív fixture a červený test, pak
oprava. Tam, kde test ověřuje ochranný mechanismus, se jeho účinnost
ověřuje i mutací: např. test orchestrátoru `zpracovatSledovanaMesta`
(21. 8.) – ochrana dočasně vyřazena, potvrzeno, že test spadne, pak
vráceno.

U backendové logiky se snažím pravidlo „nejdřív červený test, potom oprava“
dodržovat prakticky vždy, protože z reálných dat jde většinou snadno udělat
fixture a chybu spolehlivě reprodukovat. U UI to není vždy tak čisté. Tam
někdy vznikne regresní test až společně s opravou nebo krátce po ní, protože
reprodukce v prohlížeči je výrazně dražší a často závisí na více věcech
najednou.

### 4.2 Úrovně testů (pyramida)

| Úroveň | Nástroj | Kde / kdy běží |
|---|---|---|
| Unit – backend | Node `node:test`, `tests/harness.js` (vm sandbox, stuby Google API) | CI při každém push/PR |
| Unit – frontend | Node, `tests/frontend-harness.js` (čisté funkce z `Index.html`, bez DOM) | CI při každém push/PR |
| Unit – worker | Node, `cloudflare-worker/email-webhook.test.mjs` | CI při změně `cloudflare-worker/**` |
| API kontrakt | RF + RequestsLibrary, `api.robot` | CI neděle 20:20 UTC + ručně |
| E2E UI | RF + Browser Library (Chromium), `frontend.robot` | CI neděle 20:20 UTC + ručně |
| Provozní kontroly v produkci | Apps Script `runSelfTest`, `watchdogDailyCheck`, `auditDat_` | triggery v produkci |
| Ruční | reálný telefon, spot-check obsahu LLM, vizuální kontrola | občas |

Počty testů na jednotlivých úrovních jsou v [README](../../README.md), tabulka
„Testy v číslech“ (jediný zdroj). Jednotkové testy backendu a frontendu
prochází společně za zhruba 1 s, testy workeru běží v samostatné sadě.

**Klíčové technické prvky:**

- Backend harness: služby, které unit test nemá potřebovat (`UrlFetchApp`,
  `ScriptApp`, `LockService`), vyhazují výjimku – únik do sítě shodí test
  nahlas, ne potichu.
- Dělba mezi vrstvami: logika se vytahuje do čistých funkcí testovaných
  v Node, RF ověřuje jen tenký DOM wrapper. Příklad: `sestavPopupDataMapy_`
  (5 Node testů) vs. `sestavPopupMapy_` (2 RF testy), v3.56.
- Frontend RF míří na statický web (výchozí kulturniradar.cz, případně náhled
  větve Cloudflare Pages). Druhý cíl, Apps Script přes frame-piercing prefix,
  zanikl s backendem v3.68 (#99).

Pyramida má pořád široký základ: jednotkových testů je řádově víc než testů
v Robot Frameworku (přesné počty jsou v README). E2E testů je ale i tak
relativně hodně, protože část chování
frontendu se projeví až v DOMu, v práci s Leafletem, kalendářem, sticky
layoutem nebo při komunikaci s reálným API.

Pravidlo, které používám dnes, je jednoduché: pokud jde logiku vytáhnout do
čisté funkce, testuju ji v Node a v RF už jen ověřím, že je správně napojená.
RF používám hlavně tam, kde chyba vzniká až složením více částí systému. Tenhle
přístup se v projektu spíš postupně ustálil, než že by byl takhle jasně daný
od prvního dne.

### 4.3 Průřezové typy testů

Tagy v RF sadě (zavedeno 29. 8. 2026 podle skutečného chování testů):
`smoke`, `regrese`, `zapis`, `krehky`, `api`, `ui`, `mapa`, `kalendar`,
`filtr`, `notifikace`, `kontakt`.

- **Smoke:** rychlá kontrola „appka žije“ po nasazení (`--include smoke`).
- **Regrese:** testy navázané na konkrétní zdokumentovaný bug (verze a datum
  v `[Documentation]`).
- **Ověření nasazení:** „Nasazená verze odpovídá repu“ (API).
- **Nefunkční:** responzivita (pásma 900 a 1360 px, mobilní viewport přes
  `New Context` v mobilním režimu prohlížeče, `isMobile` a dotyk), vodorovný
  přesah na mobilu (#96), JS chyby v konzoli, sticky prvky.
- **Monitoring:** živost ntfy kanálu (API test), samotest a watchdog
  v produkci.
- **Mimo hlavní sadu:** `api-tests/` (SoapUI a Bruno se stejnými 8
  scénáři, JMeter pro zátěž nad `meta` a `events`). Cvičný projekt pro
  srovnání nástrojů, není součástí verzování appky ani CI.

Kontrolu živosti ntfy beru spíš jako monitoring než klasický test. Neověřuje
konkrétní kus kódu, ale to, že se do kanálu v posledních 48 hodinách opravdu
něco doručilo. V testovací sadě ji nechávám hlavně proto, že nedělní CI běh je
pravidelná kontrola „zvenku“ a není závislá jen na tom, jestli se správně
spustil samotný Apps Script. Pokud by projekt rostl, přesunul bych to do
samostatného monitoringu.

### 4.4 Testovací prostředí

- **Jediné prostředí je produkce** (Apps Script `/exec`, `kulturniradar.cz`).
- Závislosti: `tests/robot/requirements.txt` (pinované verze: RF 7.5,
  RequestsLibrary 0.9.7, Browser 20.6.0), `rfbrowser init chromium`, Node 22.
- Konfigurace přes proměnné prostředí: `RADAR_URL`, `RADAR_SITE_URL`,
  `RF_TEST_USER_ID`, `RF_TEST_PIN`, `NTFY_TOPIC`.

**Tajné hodnoty** (PIN testovacího profilu, tokeny, ntfy téma) nejsou
v repu nikdy: lokálně jsou v proměnných prostředí, v CI v GitHub Secrets.
Repo je od 8. 10. 2026 veřejné. Před zveřejněním jsem zapnul GitHub
Secret scanning, který prošel celou historii bez nálezu, a push
protection, která zablokuje push obsahující rozpoznaný tajný klíč.
Dependabot alerts pro závislosti (`requirements.txt`, `package.json` workeru) jsou
od 30. 10. 2026 zapnuté (krok „Zapnout Dependabot alerts“ je hotový). Po prvním
vyhodnocení: 16 otevřených alertů ve 4 balíčcích: `undici` 11, `sharp` 2 a `postal-mime` 1 (všechny v `cloudflare-worker/package-lock.json`) a `qs` 2 (`tests/mutace/package-lock.json`). Triáž 16. 11. 2026 (#70, mezitím 17 alertů): opraveno `postal-mime`, `wrangler` (tranzitivní `undici` a `sharp`) a `qs`; otevřený zůstal 1 alert `minimatch` (jen vývojový nástroj, viz BACKLOG). Automatické security updates (pull requesty s opravami) jsou
záměrně vypnuté.

Samotné repo ale tajné hodnoty nezaručí: 28. 10. 2026 se ukázalo, že PIN
a ntfy téma unikly do reportů v artefaktech CI veřejného repa (#33). Od té doby
se PIN zadává přes `Fill Secret`, CI před nahráním reportů hledá tajné hodnoty
a při nálezu report nenahraje a uniklé hodnoty byly vyměněny. Od backendu
v3.69 (#99) hledá i relaci po přihlášení PINem podle tvaru (ID, platnost,
podpis), RF testy relaci vidí jen v bloku Log Level NONE a vracejí z něj jen
příznaky; příběh je
v [PRIBEHY-CHYB.md](../kvalita/PRIBEHY-CHYB.md) (příběh 3), mechanika v
[ARCHITEKTURA-TESTU.md](ARCHITEKTURA-TESTU.md), kapitola B3.

Samostatné testovací prostředí by tady znamenalo druhý Google Sheet, druhé
nasazení Apps Scriptu, další Cloudflare Pages prostředí a zároveň řešit, jak
udržovat testovací data. U rodinné aplikace s několika uživateli mi ten
poměr přínos/cena zatím nevychází.

Riziko testování proti produkci proto omezuju jinak: mám vyhrazený testovací
profil, zápisové testy jsou oddělené tagem `zapis`, po testu vracím původní
stav a automatizované testy nespouštějí placené operace. U klientského projektu
bych to takhle nedělal – tam bych chtěl samostatné testovací prostředí s
řízenými daty a proti produkci bych nechal jen nezapisující smoke testy.

### 4.5 Testovací data

- Vyhrazený testovací profil „RF Test“ (`RF_TEST_USER_ID`), nikdy reálný
  rodinný profil.
- Zápisové testy ★/✓/🏛 mají `[Teardown]` s bezpečnou výchozí hodnotou
  `${puvodni}` nastavenou ještě před rizikovým krokem, ale teardown vlastní
  selhání polyká. Notifikační test vrací stav plným cyklem jen v těle testu
  a `[Teardown]` nemá. Stav se tedy vrací **jen na úspěšné cestě**, po pádu
  může u `rf-test` zůstat změna (doloženo po bězích #6 až #14, #17 a #22).
  Plán oprav: [AUDIT-SOULADU-TESTU.md](../audity/AUDIT-SOULADU-TESTU.md), řádky 6 a 7,
  dávky 5 a 6.
- Kontaktní formulář: jediný test, který posílá reálný e-mail, spojený
  s ověřením cooldownu.
- Bez `RF_TEST_USER_ID`/`RF_TEST_PIN` se frontend suita hlasitě přeskočí
  (`Skip If` v Suite Setup).

Round-trip testy označení ★ a ✓ mají teardown s bezpečnou výchozí hodnotou
nastavenou ještě před rizikovým krokem od začátku (3. 8., v3.9); test 🏛
převzal stejný vzor. Při sérii desítek RF běhů 21. 8. se ale ukázalo, že to samo
nestačí. Zápisové testy začaly padat na timeout při ukládání a pod zátěží
Apps Scriptu selhal i úklid v teardownu. Po běhu zůstala u `rf-test` 21. 8. dvakrát
viset hvězda (a později znovu po bězích #6 až #14 a po #17), kterou jsem musel ručně uklidit a ověřit přímo ze serveru.

Pro mě z toho plyne hlavně to, že timeout u zápisového testu není jen „spadl
test“. Může po něm zůstat změněný stav v produkčních datech, i když je teardown
napsaný správně. Proto po nestandardním běhu kontroluju i skutečný stav dat,
ne jen výsledek reportu.

### 4.6 Testovací orákulum

Produkční data se mění denně, testy proto ověřují **strukturu a
invarianty**, ne konkrétní hodnoty: schéma odpovědi (`lat`/`lng`), regex
českého data (`DATUM_RE` sdílený v `resources.robot`), „změna a návrat“
(kalendář), ověření zápisu reloadem, invarianty denní kontroly
(0 ≤ nalezeno ≤ 15, přírůstek řádků = Nové).

Test závislý na datech se má při chybějících datech hlasitě přeskočit
(`Skip If`, např. počasí, ikona první karty), ne projít naprázdno. Starší testy
místo toho jen zalogují `Log … level=WARN` a projdou bez jediné aserce. Jejich
seznam a sjednocení na `Skip` jsou v
[AUDIT-SOULADU-TESTU.md](../audity/AUDIT-SOULADU-TESTU.md) (řádek 1, dávky 2 a 3).

### 4.7 Spouštění a CI

Přehled workflow, sad, spouštěčů a artefaktů je v
[ARCHITEKTURA-TESTU.md](ARCHITEKTURA-TESTU.md), kapitoly C1 a C5. Tady jen
zdůvodnění. Lokální podmnožiny jdou přes tagy (`--include smoke` po nasazení,
`--exclude zapis` pro opakované běhy).

**Proč ne při každém pushi.** Robot Framework nespouštím při každém pushi.
Běží proti produkci, část testů zapisuje a při opakovaných bězích se už
ukázalo, že Apps Script začne pod zátěží zpomalovat. Navíc push do repozitáře
automaticky neznamená, že je stejná verze opravdu nasazená do obou částí
aplikace. Po nasazení proto spouštím ručně smoke testy a celý RF běh nechávám
pravidelně jednou týdně. Unit testy naproti tomu běží při každém pushi a PR,
protože jsou rychlé, izolované a bez vedlejších efektů.

**Poučení z provozu:** 8.–9. 8. 2026 se `frontend.robot` v CI celý
přeskakoval (chyběly secrety `RF_TEST_USER_ID`/`RF_TEST_PIN`) a běh přesto
skončil zeleně. Odhaleno z logu GitHub Actions a porovnáním git historie
workflow s historií zavedení profilů; opraveno 9. 8. Druhé poučení je z října
2026: týdenní běh byl deset týdnů červený bez upozornění (PRIBEHY-CHYB.md,
příběh 2), proto plánovaný běh dnes hlásí selhání notifikací.

### 4.8 Nestabilita (flaky testy)

Tag `krehky` se testu dává až po prokázání vnější příčiny, kterou nejde
rozumně odstranit (typicky zátěž platformy nebo externí zdroj). Je-li příčina
v aplikaci nebo v testu, opravuje se ona, ne tag. Pravidla, postup a seznam
označených testů jsou v [ARCHITEKTURA-TESTU.md](ARCHITEKTURA-TESTU.md),
kapitola C3 (od 30. 11. 2026 tag nenese žádný test, revize podle dat z běhů
je dávka 10 v [AUDIT-SOULADU-TESTU.md](../audity/AUDIT-SOULADU-TESTU.md)). Obecný diagnostický postup
je ve skillu `kulturni-radar-workflow`.

Dva doložené případy:

- **Mapa a kalendář (#14–19, 21. 8.):** původní hypotéza „artefakt
  testování přes syrový `/exec`“ byla **vyvrácena** – stejné testy padaly
  i proti `kulturniradar.cz`. Skutečná příčina byl race condition
  v aplikaci, tedy reálný bug, ne flake.
- **Zápisové testy (21. 8.):** pokaždé jiná skladba selhání (45/4, 44/5)
  → kumulativní zátěž Apps Scriptu, potvrzeno izolovanou reprodukcí 5/5.

### 4.9 Volba nástrojů

S Robot Frameworkem jsem pracoval už v předchozí práci, tehdy se
SeleniumLibrary. Na projektech kolem sebe teď ale vídám čím dál častěji RF
s Browser Library a v požadavcích na klientské projekty, do kterých jsem
se mohl přihlásit, se objevovala častěji než Selenium. Do té doby jsem
v ní nepracoval, takže Kulturní radar byl i příležitost naučit se ji na
reálném projektu.

Zpětně se ukázalo, že volba sedí i technicky. Nejvíc se to projevilo na
třech věcech, které tenhle projekt konkrétně potřebuje:

- **Frame-piercing.** Apps Script varianta appky běžela do 3. 12. 2026 ve
  dvou vnořených iframech. Browser Library je prošla jedním prefixem
  `id=sandboxFrame >>> id=userHtmlFrame >>>` a stejné testy tak běžely proti
  oběma prostředím (od backendu v3.68 už jen statický web). Se SeleniumLibrary bych musel před akcemi přepínat
  kontext přes `Select Frame` a zase zpátky.
- **Čekání.** Appka načítá data asynchronně a mapa čeká na Leaflet z CDN.
  Browser Library na prvky čeká sama, explicitní čekání řeším jen tam, kde
  jde o stav aplikace (např. ověření zápisu reloadem).
- **Kontexty a strict mode.** Mobilní viewport testuju přes `New Context`
  bez spouštění nového prohlížeče. Strict mode mi odhalil nejednoznačný
  selektor u chipu „Vše“, který by Selenium potichu vzalo za první
  nalezený prvek.

| Možnost | Výhody | Nevýhody pro tento projekt |
|---|---|---|
| **RF + Browser Library** (zvoleno) | Výhody výše; pod sebou Playwright | Závislost na Node.js procesu, menší komunita než u Selenia |
| RF + SeleniumLibrary | Nejrozšířenější, širší podpora prohlížečů a gridů, běžné u starších klientských projektů | Explicitní čekání téměř všude, přepínání iframů, bez strict mode |
| Čistý Playwright (TS nebo Python) | Nativní test runner s paralelizací, codegen, trace viewer, velká komunita | Druhý jazyk a ekosystém vedle RF pro API, ztráta jednotného reportu a sdílených proměnných v `resources.robot` |

Proti čistému Playwrightu rozhodlo hlavně to, že API i UI testy běží
v jednom nástroji, sdílejí proměnné a mají společný report. Playwright
navíc v Browser Library stejně je, takže technicky o jeho výhody
(auto-waiting, kontexty, tracing) nepřicházím.

Pro jednotkové testy je použitý vestavěný `node:test` bez dalších
závislostí. Backend v Apps Scriptu se do Node načítá přes `vm` sandbox,
takže žádný další testovací framework není potřeba.

Kdyby RF sada výrazně rostla, nejdřív bych řešil paralelní běh (pabot),
ne změnu nástroje.

## 5. Kritéria

Za hotovou změnu považuju stav, kdy jsou Node testy zelené v CI, nová logika
má odpovídající test a oprava konkrétního bugu má regresní test. Po nasazení
musí projít `--include smoke`; u změn UI spouštím i odpovídající RF tagy.

Selhání toleruju jen tehdy, když mám doložené, že je příčina mimo změnu
samotnou – například krátkodobá zátěž Apps Scriptu nebo výpadek třetí strany –
a izolovaný rerun projde. Padající Node test, smoke nebo regresní test beru jako
blokující problém.

## 6. Architektura testů a údržba

Struktura a odpovědnosti testovacího kódu (`resources.robot`, klíčová slova,
stabilní selektory, pravidla pro tým a plán rozdělení `frontend.robot`) jsou
v [ARCHITEKTURA-TESTU.md](ARCHITEKTURA-TESTU.md), kapitoly B1 a B4. Katalog
stabilních `data-*` atributů v appce je v
[AUDIT-SELEKTORU.md](../audity/AUDIT-SELEKTORU.md).

## 7. Role a způsob práce

Projekt vyvíjí a testuje jedna osoba s AI asistencí (Claude v chatu,
Claude Code v repu). Pracovní postupy jsou zdokumentované ve skillu
`kulturni-radar-workflow`.

Rozhodnutí o tom, co má smysl testovat, co už je zbytečně drahé a jaký
kompromis je ještě přijatelný, dělám já. AI používám hlavně jako pomoc při
psaní kódu a testů, při diagnostice a při dokumentaci. Její výstup ale neberu
jako důkaz – ověřuju ho proti běžící aplikaci, logům z CI nebo přímo proti
datům.

V projektu se už několikrát ukázalo, proč je to potřeba, například:

- **Plán na „Oblíbené“ (8. 8.):** Claude navrhl postavit funkci Oblíbené
  od nuly – nový list `OBLÍBENÉ`, novou API funkci, odhad 1,5–2 hodiny.
  Vycházel přitom ze zastaralých poznámek. Zeptal jsem se, jestli by to
  nešlo vyřešit stejně jako Navštívené. Ověření přímo v kódu ukázalo, že
  funkce už existuje od začátku srpna (list `OZNAČENÍ`, `apiToggle`,
  RF testy procházely). Místo dvouhodinové práce na duplicitní funkci
  stačila oprava poznámek. Poučení: návrh AI ověřit proti skutečnému kódu
  dřív, než se začne stavět.
- **Pády testů mapy a kalendáře (21. 8.):** Claude označil pět padajících
  testů za známý testovací dluh s vysvětlením, že jde o artefakt
  testování přes syrový `/exec`. Nechtěl jsem je tak nechat a zeptal se,
  jestli je nejde dořešit. Běh proti `kulturniradar.cz` hypotézu vyvrátil,
  stejné testy padaly i tam. Skutečná příčina byl race condition
  v `inicializovatMapu_()` (čekání na načtení Leafletu z CDN), tedy reálný
  bug v aplikaci. Opraven ve v3.55, spolu se dvěma chybami v testech
  samotných.

## 8. Co se netestuje a proč

| Oblast | Důvod |
|---|---|
| Kvalita a úplnost obsahu od LLM | Nedeterministické, bez věrohodného orákula; ruční spot-check |
| Skutečné spuštění kontroly s platným tokenem | API kredit a cooldown; testuje se jen zamítnutí |
| Klik na „Najít akce pro mě“ | Placené AI hledání; ověřuje se jen UI dialogu |
| Klik na Sdílet | Web Share / clipboard v headless prohlížeči nedeterministické |
| Pixelové zarovnání redesignu | Nejkřehčí typ testu, vizuální kontrola je spolehlivější a levnější (odloženo 18. 8.) |
| Automatizovaný výkonnostní test | Baseline 1,4–2,9 s daná platformou Apps Script, pevný práh by byl zdrojem falešných poplachů (uzavřeno 19. 8.) |
| Jiné prohlížeče než Chromium | Automatizace je zatím postavená na Chromium; browser matrix má vzhledem k velikosti projektu nižší prioritu |
| Přístupnost | Zatím není systematicky pokrytá; případné budoucí rozšíření je axe-core přes Browser Library |
| Bezpečnost nad rámec validací a tokenů | Projekt nemá platby; automatizované pokrytí se zatím soustředí na tokeny, validace a cooldowny, hlubší security testování není součástí této sady |
| Mobil na reálném zařízení | Emulace viewportu v RF; skutečné zařízení ručně |

## 9. Dokumentace podle 29119-3 a čím je nahrazena

| Dokument | Stav |
|---|---|
| Test Policy, Organizational Test Practices | Nepoužito – organizační úroveň |
| Test Plan (vč. strategie) | Tento dokument |
| Test Model / Case / Procedure Specification | `[Documentation]` v RF testech, přehled přes `python -m robot.testdoc`; traceabilita v `POKRYTI.md` |
| Test Data / Environment Requirements | Sekce 4.4 a 4.5 |
| Readiness reports, Status report | Nepoužito – sólo projekt bez předávek |
| Execution log, Actual results | Generováno: `output.xml`, `log.html`, CI artefakty |
| Incident report | GitHub Issues (label `bug`), `CHANGELOG.md` |
| Completion report | Volitelně pro audit testovacího dluhu (17.–21. 8. 2026) |

## 10. Známé mezery a další kroky

Jen strategické mezery, seřazené podle poměru přínos / cena. Technické mezery
testovacího kódu jsou v [ARCHITEKTURA-TESTU.md](ARCHITEKTURA-TESTU.md) (Známé
mezery), plán oprav stávajících testů v
[AUDIT-SOULADU-TESTU.md](../audity/AUDIT-SOULADU-TESTU.md) a akční položky v
[BACKLOG.md](../BACKLOG.md).

1. Browser matrix (Chromium, Firefox, WebKit) v `rf-tests.yml`.
2. Spouštění RF v Dockeru pro shodné prostředí lokálně i v CI.
3. ~~Dependabot alerts~~ zapnuto 30. 10. 2026, triáž hotová 16. 11. 2026 (#70): otevřený zůstal
   1 alert `minimatch` ve vývojovém nástroji s důvodem; security updates jsou vypnuté, viz BACKLOG, sekce „Nápady
   k budoucímu zvážení“.
4. Základní kontrola přístupnosti (axe-core přes Browser Library), nízká
   priorita.
5. Lokalizační testy (řazení, časová zóna, formáty dat, kódování): viz
   [ARCHITEKTURA-TESTU.md](ARCHITEKTURA-TESTU.md), kapitola A4, a BACKLOG.

## Historie dokumentu

| Datum | Změna |
|---|---|
| 2. 8. 2026 | Původní strategie (4 vrstvy, v2.9) |
| 30. 9. 2026 | Přepracováno na test plan dle 29119-3, zpětná rekonstrukce |
| 7. 10. 2026 | Doplněna sekce 1.1 Platforma a dvě prostředí, 4.9 Volba nástrojů, upřesněn rozsah testů s WARN (4.6) |
| 8. 10. 2026 | Doplněny tajné hodnoty a zabezpečení veřejného repa (4.4) |
| 28. 10. 2026 | Opraven počet testů s WARN (9 testů, 11 výskytů) a odkaz na audit souladu testů |
| 28. 10. 2026 | Konsolidace s ARCHITEKTURA-TESTU.md: role dokumentů, rizika R9 až R11, počty testů odkazem na README, aktualizované verze knihoven a tajné hodnoty (4.4), zkrácené kapitoly 4.6 až 4.8, 6 a 10 |

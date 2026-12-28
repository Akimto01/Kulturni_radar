---
name: kulturni-radar-workflow
description: Nasazení, balení, ladění testů (Node i Robot Framework) a údržba dokumentace (CHANGELOG.md/BACKLOG.md) pro projekt Kulturní radar Vojty Čermáka (Apps Script + Google Sheets + GitHub, repo Akimto01/Kulturni_radar). VŽDY použij tento skill, když uživatel žádá o zabalení/nasazení změny v Kulturním radaru, když posílá výstup z Robot Framework testů (obzvlášť pokud něco spadlo), když se má bumpnout verze, nebo když se upravuje Docs/CHANGELOG.md či Docs/BACKLOG.md pro tento projekt. Spouštěj i implicitně při jakékoli práci na souborech kulturni_radar.gs / Index.html / tests/*, i bez výslovné zmínky slova "skill". Spouštěj i na samostatné klíčové slovo "Start" nebo "End" na začátku zprávy, i bez dalšího kontextu (bez zmínky nasazení/testů) — jde o explicitní hranice pracovní session, viz sekce 4.
---

# Kulturní radar — vývojový workflow

Shrnuje mechanické, snadno zapomenutelné kroky vytěžené z reálné práce na
projektu (marat­on session 2.–4. 8. 2026). Doplňuje paměť Claude (ta má
"co a proč", tenhle skill má "přesně jak, krok za krokem, a na co si dát
pozor").

## 1. Balení a nasazení změny

### Pravidlo verzování (nikdy nevynechat)
Každá změna kódu = bump verze na **dvou místech** v `kulturni_radar.gs`:
```
 * Verze: 3.15 (4. 8. 2026) – krátký popis změny        ← řádek 4 (komentář)
const VERZE = '3.15';       ← const o pár řádků níž
```
`Index.html` má **vlastní nezávislé číslo verze**, jen jako komentář na
řádku 2 (žádný `const`, nikam se nehlásí přes API):
```
<!-- Kulturní radar Index.html v3.10 – krátký popis změny -->
```
Backendová `VERZE` a číslo verze `Index.html` se vyvíjejí **nezávisle** —
je normální mít např. backend 3.15 a frontend pořád 3.6, pokud se dnes měnil
jen `.gs`. Do CHANGELOGu vždy jasně napsat, které číslo patří ke kterému
souboru.

### Kontrolní seznam před balením
1. Provést změnu(y) v pracovní kopii.
   - Novou funkci vkládat PŘED dokumentační komentář sousední funkce, ne mezi komentář a funkci, ke které patří (jinak komentář visí nad cizí funkcí; stalo se 26. 10. u cellText_ a 27. 10. u sestavHlaskuPrazdnehoStavu_).
2. Bump verze (viz výše) — vždy, i u jednořádkové opravy.
3. Syntaktická kontrola (bez Apps Scriptu, jen Node):
   ```bash
   node -e "new Function(require('fs').readFileSync('kulturni_radar.gs','utf8')); console.log('OK')"
   ```
   U `Index.html` totéž nad extrahovaným `<script>` blokem:
   ```python
   import re
   html = open('Index.html', encoding='utf-8').read()
   js = re.search(r'<script>([\s\S]*)</script>', html).group(1)
   open('/tmp/app.js','w',encoding='utf-8').write(js)
   ```
   ```bash
   node --check /tmp/app.js
   ```
4. Spustit **celou** testovací sadu — **pozor na přesný příkaz**:
   ```bash
   node --test tests/unit.test.js tests/frontend.test.js
   ```
   `node --test tests/` (jen adresář) na novějším Node **selže** ("Cannot
   find module") — vždy vyjmenovat konkrétní soubory.
5. Zabalit **jen soubory, které se skutečně změnily** (ne celý repo
   pokaždé) do zipu se strukturou repa:
   ```
   apps-script/kulturni_radar.gs
   apps-script/Index.html
   tests/unit.test.js
   tests/frontend.test.js
   tests/harness.js
   tests/frontend-harness.js
   tests/robot/resources.robot
   tests/robot/api.robot
   tests/robot/api-klicova-slova.robot
   tests/robot/frontend.robot
   .github/workflows/*.yml
   ```
6. `present_files` s krátkým shrnutím, co se změnilo a kolik testů prošlo.

### Nasazovací kroky (dělá je uživatel v Apps Script editoru)
1. Rozbalit zip do lokálního repa. V `git diff` zkontrolovat, že
   dokumentační komentář sousední funkce zůstal u své funkce (3. 11. 2026
   se v zipu pro v3.52 nová konstanta vložila mezi komentář a `runSelfTest`).
2. `node --test tests/unit.test.js tests/frontend.test.js` — potvrdit
   stejný počet testů jako v balíčku.
3. Obsah `kulturni_radar.gs` → vložit do souboru **`Kulturní radar.gs`**
   v editoru (pozor: jiné jméno souboru v editoru než v repu — s
   diakritikou a mezerou). Ruční postup v editoru je jen záloha za clasp
   (sekce 6) a týká se jen `kulturni_radar.gs`. `Index.html` se do editoru
   nevkládá: od backendu v3.68 běží jen na Cloudflare Pages a nasazuje ho
   push do main (sekce 5, „Pravidlo pro krok 7“).
4. **Spravovat implementace → Upravit aktivní implementaci → Nová verze.**
   Do pole **Popis** vyplnit aktuální `VERZE` (např. „v3.15") — jinak se
   Apps Scriptovo vlastní číslo implementace (`Verze N`, autoinkrement bez
   vztahu k naší `VERZE`) nedá zpětně spárovat s naší verzí. **Tohle
   pravidlo se snadno zapomíná — vždy připomenout.**
5. Ověřit: otevřít `<URL>/exec?api=meta` (ne uloženou "echo" URL ze
   staré karty prohlížeče — ta má krátkou životnost, viz sekce 2) a
   zkontrolovat `"verze"` v odpovědi.
6. RF sada (viz sekce 2 pro `$URL` a diagnostiku pádů).

## 2. Diagnostika pádů Robot Framework

Tři vzorce pokrývají prakticky všechny pády, na které jsme za celou
session narazili. Než cokoli opravovat v kódu, nejdřív rozpoznat vzorec.

### Vzorec A — `$URL` je prázdná
```
MissingSchema: Invalid URL '': No scheme supplied.
```
`$URL` v PowerShellu žije **jen v rámci jednoho okna/session**. Nové okno
terminálu, restart VS Code, nebo dost dlouhá pauza = proměnná je pryč.
**Oprava:** nastavit znovu oba řádky ve stejném okně, kde se pak spouští
testy:
```powershell
$URL = "https://script.google.com/macros/s/AKfycb.../exec"
robot --variable BASE_URL:$URL --variable NTFY_TOPIC:<topic> --outputdir vysledky tests/robot/
```
Rychlá pojistka před spuštěním: `echo $URL` musí vypsat celou adresu.

`--variable BASE_URL` je potřeba jen při testování jiné než produkční
implementace. Výchozí hodnota v resources.robot (`%{RADAR_URL=…}`) už na
produkci ukazuje; prázdné `$URL` ji naopak přepíše na prázdný řetězec
(26. 10. 2026: 3 API testy FAIL). Bezpečnější je parametr vynechat.

### Vzorec B — `HTTPError: 404` na `script.googleusercontent.com/macros/echo?...`
Google Apps Script interně přesměrovává `/exec` na dočasnou "echo" URL
s `user_content_key`. Při souběhu víc požadavků (celá RF sada běží rychle
za sebou) občas jedna z nich vyprší nebo zkolabuje — **to není náš kód**.
**Ověření:** spustit JEN ten jeden padlý test samostatně, s odstupem:
```powershell
robot --variable BASE_URL:$URL --test "Přesný název testu" tests/robot/api.robot
```
Pokud podruhé projde → potvrzený přechodný zákmit, nic se neopravuje.
Stalo se to za session minimálně 4× a pokaždé se to takhle potvrdilo.

### Vzorec C — frontend suite: `Parent suite setup failed: TimeoutError... header h1`
Toto je **následek**, ne příčina. Frontend RF suite naviguje na
`BASE_URL` v Suite Setup; pokud je neplatná (vzorec A) nebo backend
zrovna nedostupný (vzorec B), hlavička se nikdy nenačte a **celá**
frontend sada spadne najednou. Řešit kořenovou příčinu (A nebo B), ne
tenhle symptom.

### Tagy testů (`[Tags]`, zavedeno 29. 8. 2026)

Všech 61 testů v `frontend.robot`/`api.robot` má nativní RF `[Tags]` –
jde spustit jen podmnožinu přes `--include`/`--exclude`, místo vždy celé
sady. Kategorie (viz `git log` k zavedení pro plné zdůvodnění u
každého testu):

| Tag | Význam |
|---|---|
| `smoke` | pár nejrychlejších/nejdůležitějších testů – rychlá kontrola „appka žije“ po nasazení |
| `zapis` | skutečně zapisuje do produkčních dat (notifikace, ★/✓/🏛 toggle, kontaktní formulář) |
| `krehky` | náchylné na vnější nestabilitu; pravidlo (tag jen po prokázané vnější příčině) a seznam testů jsou v `Docs/testovani/ARCHITEKTURA-TESTU.md`, kapitola C3 (od 30. 11. 2026 ho nenese žádný test, revize podle dat z běhů v dávce 10 issue #34) |
| `mapa` | vše kolem Leaflet mapy a pinů (frontend i `lat`/`lng` schema v API) |
| `kalendar` | vše kolem kalendářního widgetu |
| `filtr` | čistě klientské chip/kategorie filtry, bez zápisu |
| `notifikace` | dialog osobního nastavení notifikací |
| `kontakt` | kontaktní formulář |
| `regrese` | regresní pojistka na konkrétní zdokumentovaný historický bug |
| `ui` | ostatní bezpečné, nezapisující UI kontroly |
| `api` | všechny testy v `api.robot` (kontraktové, ne E2E) |
| `verze` | porovnává verzi v repu s nasazenou produkcí (backend i frontend); po bumpu před nasazením padá z principu, proto ho pilot Claude Code vynechává (`--exclude verze`, od 19. 11. 2026) |

```powershell
# Rychlá sanity kontrola po nasazení (pár vteřin, ne celá sada)
robot --variable BASE_URL:$URL --include smoke tests/robot/

# Celá sada KROMĚ zápisových testů – bezpečné spustit i automaticky/opakovaně
robot --variable BASE_URL:$URL --exclude zapis tests/robot/

# Jen mapa a kalendář (po zásahu do těchhle částí Index.html)
robot --variable BASE_URL:$URL --include mapa --include kalendar tests/robot/
```
Víc tagů v jednom `--include` jde spojit i inline: `--include mapaORkalendar`.

### Plánovaný běh CI: čas a notifikace

Cron v GitHub Actions je v UTC a nepřechází na letní čas: po změně času
(březen, říjen) zkontrolovat souběh s triggery Apps Scriptu (neděle 20:00
místního času `zpracovatSledovanaMesta`). Plánovat mimo celou hodinu: fronta
GitHubu je na začátku hodiny nejvytíženější a běhy se zdržují o hodiny
(dnes `20 20 * * 0`, tedy 21:20 SEČ / 22:20 SELČ). GitHub neposílá e-maily
o selhání plánovaných běhů (ověřeno v Gmailu), proto notifikace přes ntfy.

**Zpoždění plánovaných běhů je 3–10 h.** Doloženo 30. 10.–9. 11. 2026:
`kontrola-projektu.yml` s cronem 6:40 UTC běžela mezi 13:00 a 16:50 UTC
(pondělní souhrn přišel 2. 11. v 17:32 a 9. 11. v 17:49 SEČ), `rf-tests.yml`
s cronem 20:20 UTC startoval 1. 11. ve 23:40 a 8. 11. ve 23:46 UTC.
Důsledek: ověřovačky navázané na plánovaný běh termínovat na následující
den, pondělní souhrn čekat až odpoledne.

Publikaci reportu na Pages spouští poslední krok `rf-tests.yml` (`gh workflow run publikovat-report.yml`),
`workflow_run` se po plánovaných bězích 1. a 8. 11. 2026 nespustil (#36); report starého běhu jde zveřejnit
ručně přes `-f run_id=<id>`, dokud artefakt neexpiruje (30 dní).

### Drobnosti, na které jsme narazili jen jednou, ale stojí za zapsání
- `Wait For Elements State` (knihovna Browser) **nepodporuje** pojmenovaný
  argument `msg=` (na rozdíl od `Should Be Equal` a podobných) —
  `Keyword 'Browser.Wait For Elements State' got unexpected named argument 'msg'`.
- Selektor `.chip >> text=Vše` může kolidovat, pokud vzniknou dva prvky se
  stejným textem v různých sekcích (kategorie vs. typy míst) — vždy
  zúžit na kontejner (`#kat-chips .chip`), ne spoléhat na obecný `.chip`.
- Testy, které **zapisují** do produkčních dat (např. toggle ★/✓), nikdy
  neklikat naslepo v automatickém RF běhu bez teardownu, co vrátí původní
  stav — viz vzor v `tests/robot/frontend.robot` (`Ověřit plný cyklus
  označení… s reloadem`).
- Gotcha: VS Code Problems panel hlásí "robotframework not installed"
  u .robot souborů — lokální Python prostředí (ne to, co appka/CI
  používá) nemá nainstalovaný balíček robotframework, takže Language
  Server nemůže poskytovat zvýrazňování/kontrolu syntaxe. NETÝKÁ SE
  appky ani CI (RF testy tam běží správně) — je to čistě editor
  pohodlí. Oprava: nainstalovat robotframework do Python prostředí, co
  VS Code používá (cesta se liší podle instalace, viz chybová hláška
  v Problems panelu pro přesnou cestu k python.exe), pak Reload Window
  ve VS Code.

- Od v3.45 se profil zamkne po 5 chybných PINech v řadě (15 min). Opakované spouštění samotného testu špatného PINu bez úspěšného přihlášení mezi tím zamkne rf-test - odemknout menu Sheetu 'Odemknout všechny profily (limit PINu)' nebo počkat. Zamčený rf-test navíc vyřadí celou frontend sadu, protože Suite Setup (keyword "Otevřít radar") se přihlašuje rf-test (běh 26. 10. 2026: 3/11). Pokud se odemčení neprojeví, spusť menu znovu: u nové funkce první spuštění z menu pravděpodobně spotřebuje jen autorizaci (známé chování Apps Scriptu, 26. 10. 2026 nepotvrzeno přímo).
- Od Index.html v3.60 se testovací profily (rf-…) na přihlašovací obrazovce zobrazí jen s localStorage příznakem kr_testovaci_profily=1, který nastavuje Suite Setup (keyword Povolit testovací profily). Nový test s vlastním New Context, který se má přihlašovat, musí ten keyword zavolat také.
- RF testy jedou s profilem Brno (bez diakritiky), proto chyba s dvojitým kódováním profilu (v3.65) unikala testům od 2. 8. 2026. U změn kolem profilů a URL ověřovat i město s diakritikou (RF test „Přepnutí na město s diakritikou“). Živé kontroly ostatních měst dělat přes appku, ne přímým voláním API – přímé API chybu ve frontendu nevidí.

- Úklid výsledků: `rm -rf` s proměnnou vždy jako `"${S:?}/${a:?}"`, jinak
  bezpečnostní kontrola Claude Code příkaz zablokuje (a prázdná proměnná by
  smazala víc, než má).

- Opravné skripty a úpravy souborů se zpětnými lomítky (regulární výrazy, `\n` v řetězcích) psát nástrojem
  Write nebo Edit, ne přes shell nebo heredoc: shell zpětná lomítka mění (30. 10. 2026 se rozbil regex i testovací
  text, oprava přes shell opakovaně selhala).
- Lokální lint: virtuální prostředí a `pip install -r .github/requirements-lint.txt -c tests/robot/requirements.txt`,
  pak `python -m robocop` a `python -m ruff` (nebo `python .github/scripts/kontrola-lintu.py` z tohoto prostředí).
  Výstup na Windows číst ze souboru nebo přes `--reports json_report`: rich při přesměrování do roury (`| head`)
  padá na `OSError`.
- **RF proměnné s JavaScriptem** (13. 11. 2026): `separator=SPACE` jako první hodnotu RF nebere jako značku
  a nechá ho v textu (JavaScript pak začínal `separator=SPACE (mapa) => …` a `Evaluate JavaScript` padal na syntaxi).
  Hodnoty víceřádkové proměnné RF spojí mezerou sám, značka není potřeba. Uvnitř JS žádné komentáře `//`.
  Dry run JavaScript nespouští: proměnnou ověřit přes `robot.running.TestSuiteBuilder` (hodnoty spojit mezerou)
  a `node -e "new Function('return ' + kod)"`, pak mapové testy proti produkci.
- **Lokální RF běhy:** pro každý běh nový `--outputdir`. Lokální běh (Windows) umí viset na Suite Teardown
  (`Close Browser`); po zastavení zůstane `output.xml` smíchaný se staršími daty a plete rozbor pádu
  (13. 11. 2026 třikrát). V CI se to neděje. Od 16. 11. 2026 lokální frontend běhy na Windows spolehlivě nedobíhají:
  frontend ověřovat rovnou v CI (`gh workflow run rf-tests.yml --ref main`), lokálně jen API smoke
  (`robot --include smoke --outputdir <nový adresář> tests/robot/api.robot`).
- **Lokální API smoke potřebuje limit aspoň 280 s** (28. 12. 2026): test „Events vrací akce s validními českými datumy“
  volá API postupně pro všechny profily (31 profilů, 136 s; celý smoke 2 min 26 s). S `timeout 100` skončí uprostřed
  s exit 124 a vypadá jako uváznutí.
- **`[Documentation]` nesmí začínat křížkem** (28. 12. 2026, #101): `[Documentation]    #101: …` bere RF jako komentář
  a dokumentace zůstane prázdná. Psát „Defekt #101: …“. Dry run to nehlásí, lint ano (COM02, LEN12).
- **Apps Script dávkuje zápisy do Sheets, Script Properties ne.** Při tvrdém ukončení limitem 6 min se nezapsané změny
  v Sheets ztratí, proto před rizikovou fází `SpreadsheetApp.flush()`. Stav běhu, který má přežít ukončení, ukládat do
  Script Properties (vzor `BEH_<klíč>_FAZE`, backend v3.71, #100).
- **Testy mapy** nesmí počítat se stavem mapy z předchozího testu: po `flyTo` může být pin `nth=0` mimo viditelnou
  část a klik zachytí hlavička. Klikat přes klíčové slovo „Kliknout na pin ve viditelné části mapy“. Na konec pohybu
  mapy čekat přes klid podpisu (transform panelu a pozice pinů), ne přes třídu `leaflet-zoom-anim`, kterou `flyTo`
  nedrží (#77).
- **Bubblewrap (Android TWA, #80):** na Windows si stáhne 32bitové JDK, na kterém Gradle padá na nedostatek paměti.
  `jdkPath` v konfiguraci Bubblewrapu proto ukazuje na 64bitový Temurin 17 přes junction s cestou bez mezer
  (Bubblewrap cestu neuvozuje, `C:\Program Files\…` rozbije). `minSdkVersion` 24 vyžaduje `androidbrowserhelper`.
  Při chybě podepisování se v chybovém výstupu může objevit heslo keystoru: výstup buildu nikam nekopírovat
  (do chatu, issue ani commitu). Podrobnosti v `Docs/aplikace/PROVOZ.md`, sekce Android (TWA).

## 3. Sync CHANGELOG.md ↔ BACKLOG.md

Po **každém** zápisu do `Docs/CHANGELOG.md` zkontrolovat, jestli
odpovídající položka nezůstala viset v `Docs/BACKLOG.md`, a smazat ji
odtud. Tohle se v session opakovaně zapomínalo (Claude Code to muselo
2× samo upozornit) — je to nejsnáz uklouznuvší krok z celého workflow.

Postup:
1. Po přidání záznamu do CHANGELOGu vypsat klíčová slova/název funkce.
2. Projít `BACKLOG.md` a najít položku se stejným tématem.
3. Smazat ji. Pokud tím zůstane sekce/nadpis prázdný, smazat i nadpis
   (ne nechávat prázdné hlavičky sekcí v souboru).
4. Commit hláška typu: `BACKLOG.md — odstraněna dokončená položka X`.

### Testovací dluh — kde hledat, než se řekne "netestováno"
Než se něco označí jako netestované, ověřit v `tests/unit.test.js` — za
session se ukázalo, že několik funkcí (`parseEvents_`, `najdiDuplicity_`,
`jeVycpavka_`, `callAnthropic_`) vypadalo netestovaně, ale ve skutečnosti
testy měly, jen chyběly v BACKLOG.md poznámce.

### Udržovat aktuální "Doporučené pořadí"
Při každé větší změně BACKLOG.md (přidání/dokončení položky, změna
odhadu) zkontrolovat, jestli sekce „Doporučené pořadí" na začátku
souboru pořád odpovídá realitě — závislosti mezi položkami se mohou
změnit (např. dokončení jedné položky odemkne jinou). Aktualizovat
pořadí při změně, ne nechávat zastaralé.

### Dokumenty psané v hlavním chatu: ověření před commitem

Dokumenty psané v hlavním chatu (příběhy chyb, architektura, defekty) nechat
před commitem ověřit Claude Code proti gitu, CHANGELOGu a souborům: 28. 10.
2026 to třikrát po sobě našlo nepřesnosti (data, nedoložená tvrzení). Výstup
ověření: nesrovnalosti vypsat, neopravovat sám.

### Role dokumentů (od 28. 10. 2026)

`Docs/testovani/TESTY.md` = co a proč se testuje, `Docs/testovani/ARCHITEKTURA-TESTU.md`
= jak jsou testy postavené, README = jediný zdroj počtů testů. Každý fakt má
jedno místo, ostatní dokumenty na něj odkazují. Mapa dokumentace je v
`Docs/README.md`.

Soupis nástrojů a technologií je v README (sekce „Nástroje a technologie“):
**nový nástroj nebo závislost = řádek v README ve stejném commitu**, hlídá
`.github/scripts/kontrola-nastroju.py` (job `rf-dryrun`, identifikátor v prvním
sloupci v zpětných apostrofech; `--test` ověří i negativní zkoušky).

Odkazy v dokumentaci hlídá `.github/scripts/kontrola-dokumentace.py` (job `rf-dryrun`):
relativní odkazy a kotvy v README, AGENTS.md, CLAUDE.md a `Docs/**` musí vést na existující
cíl, každý `.md` v `Docs/` musí být v `Docs/README.md`, tabulka „Podle rolí“ musí mít všech
11 rolí a „plánováno #N“ musí ukazovat na otevřené issue (po zavření issue je to varování:
přepsat stav na „máme“). **Nový dokument v `Docs/` = řádek v rozcestníku ve stejném commitu.**
Archiv a CHANGELOG se jako zdroje odkazů nekontrolují (historické cesty).

### Přeškrtnutí v BACKLOGu u PR a řádků s více issues (od 19. 11. 2026)

- **PR se squash merge:** položku v BACKLOGu přeškrtnout commitem na větvi PR ještě
  před merge, ať je přeškrtnutí v `main` dřív, než se issue zavře (jinak kontrola
  boardu hlásí „přeškrtnutá, ale otevřené“ nebo naopak). Pak merge, CI na `main`,
  komentář a `gh issue close`, teprve potom kontroly (PR #83 a #84).
- **Řádek s víc issues** (`→ issue #41 (R2), #42 (R5)`): kontrola bere přeškrtnutí
  podle začátku řádku. Když je hotové jen jedno issue, přeškrtnout jen jeho část
  uvnitř řádku (`~~kontrola verze frontendu~~ **HOTOVO …**`) a šipku nechat; celý
  řádek přeškrtnout až se zavřením posledního issue.
- **Nápad, který přežije uzavřené issue** (pilot #82, noční cron zůstává nápadem):
  šipku `→ issue #N` na zavřené issue odstranit a napsat odkaz textem
  („Pilot: #82 (uzavřen)“), řádek nechat nepřeškrtnutý.

## 4. Konec pracovní session

Na konci každé pracovní session (rozloučení, „jdu spát", „končím na dnešek",
„díky za dnešek" apod.) **automaticky nabídnout stručné shrnutí v bodech**,
co se ten den udělalo — bez čekání, až o to Vojta výslovně požádá. Tohle je
obecná preference uložená i v paměti Claude (napříč projekty), tady je jen
zapsaná pro viditelnost v repu.

Součástí tohoto shrnutí je i stručný výpis dalších plánovaných aktivit
z BACKLOG.md (co ještě čeká), každá s hrubým časovým odhadem (např.
„1–2 h", „2–3 h") — ať je hned vidět, co by se dalo stihnout v rámci
zbývajícího času případně pokračující session, bez nutnosti znovu
procházet celý BACKLOG.md ručně.

Kromě shrnutí co se udělalo, na konci session (i) zkontrolovat, jestli
se v jejím průběhu objevil nový poznatek/vzorec/gotcha hodný zapsání
do SKILL.md (nová automatizace, nový diagnostický postup, zastaralá
informace v existující sekci), a (ii) pokud ano, navrhnout konkrétní
úpravu ke schválení, ne ji jen zmínit mimochodem.

### Kontroly projektu na konci session (od 29. 10. 2026)

- Při „End“ (i při rozloučení) spustit oba kontrolní skripty (jen čtou, exit 1 při chybě):
  `GH_TOKEN=$(gh auth token --user Akimto01) python .github/scripts/kontrola-defektu.py` (defekty: pole boardu, formulář, stavy, uzavírací komentář, DEFEKTY.md)
  a `GH_TOKEN=$(gh auth token --user Akimto01) python .github/scripts/kontrola-boardu.py` (všechna issues: Status, milník, štítek, Odhad, checklisty, BACKLOG.md).
  Nálezy (chyby i varování) uvést ve shrnutí; neopravovat automaticky, navrhnout opravu.
  **Ve Windows PowerShellu** (tam Vojta pracuje) bash syntaxe `GH_TOKEN=$(...)` nefunguje. Token nastavit jednou pro celé okno
  a skripty pak spouštět bez prefixu:
  ```powershell
  $env:GH_TOKEN = gh auth token --user Akimto01
  python .github/scripts/kontrola-defektu.py
  python .github/scripts/kontrola-boardu.py
  python .github/scripts/navrh-session.py --cas "60"
  Remove-Item Env:GH_TOKEN   # úklid na konci
  ```
  Nejdřív zavřít hotová issues (viz „Pořadí při zavírání issue“ níže): pravidlo „zavřít hned po pushi a CI, kontroly
  až potom“ platí i pro ruční běh `kontrola-projektu.yml`, jinak se falešný nález zapíše do #52 a odejde v notifikaci.
- Při „End“ navíc spustit `python .github/scripts/kontrola-dokumentace-kodu.py --od <datum nebo commit před začátkem session>`
  (varování „kód změněn, dokument ne“ podle mapy `.github/scripts/mapa-kod-dokumentace.json`; jen čte git, vždy exit 0)
  a varování ukázat ve shrnutí. Vědomé rozhodnutí bez dokumentace = značka `[bez-dokumentace]` ve zprávě commitu.
  **Čistý refaktor bez změny chování** (přejmenování proměnných, úprava stylu podle lintu) má značku `[bez-dokumentace]`
  ve zprávě commitu vždy. Příklad: `ff7545b` (úklid ruffu, `sestav-notifikaci.py` změněn bez DEFEKTY.md) vznikl před
  pravidlem a značku nemá; varování se ukázalo jen při úzkém rozsahu (`--od 1907e9a`), v týdenním okně ho překryly jiné
  změny DEFEKTY.md (mapování je na úrovni dokumentů, viz BACKLOG, Větší témata), takže v pondělním souhrnu #52 nebude.
  Nový dokument nebo nová závislost kód -> dokument = řádek v mapě; exit 2 znamená rozbitou mapu (neexistující dokument nebo funkce).
  V pondělí běh totéž za 7 dní zapíše do plného přehledu #52 (sekce „Dokumentace k revizi“).
- Defekt se zakládá vždy formulářem `defekt.yml` a po založení se vyplní všechna pole boardu (Závažnost, Priorita, Jak nalezeno, Stav defektu, milník).
- Při zavírání defektu uzavírací komentář podle šablony v `Docs/kvalita/DEFEKTY.md` (Kořenová příčina, Oprava, Regresní test, Analýza úniku),
  pak Stav defektu Uzavřený. U S1 a S2 před zavřením přidat řádek do `Docs/kvalita/HISTORIE-INCIDENTU.md`
  (datum, co se stalo, dopad, doba, odkaz na issue v posledním sloupci), jinak `kontrola-defektu.py` hlásí nález (pravidlo f).
- **Pořadí při zavírání issue:** BACKLOG se přeškrtává v commitu dřív, než je issue zavřené, a kontrola boardu
  to do zavření hlásí jako chybu („přeškrtnutá, ale otevřené“). Proto issue zavřít hned po pushi a CI (odškrtnout
  checklist, komentář, `gh issue close`); `kontrola-boardu.py`, `kontrola-defektu.py` i ruční běh `kontrola-projektu.yml`
  spouštět až po zavření, jinak se falešný nález zapíše do #52 a odejde v notifikaci (stalo se u #57 a #63).
  V zadání zavření vždy uvést i odškrtnutí všech bodů checklistu v těle issue, jinak `kontrola-boardu.py` hlásí chybu
  (13. 11. 2026 u #76).
- **Před zavřením issue najít v BACKLOGu všechny řádky s „→ issue #N“** (`grep -n "issue #N\b" Docs/BACKLOG.md`),
  ne jen ten, který se zrovna upravuje: jedno issue může mít víc řádků a každý se přeškrtává zvlášť, jinak kontrola
  boardu po zavření hlásí nesoulad.
- **Čekání na CI:** `gh run list --commit $(git rev-parse HEAD)` s plným SHA; zkrácený hash nic nenajde (filtr API porovnává celý SHA), 16. 11. 2026 tři čekací smyčky doběhly naprázdno.
- **WIP limit:** nejvýš 3 issues najednou In Progress (konstanta `WIP_LIMIT` v `kontrola-boardu.py`); víc je varování.
- **Odhad u Todo:** issue ve stavu Todo nebo In Progress musí mít vyplněný Odhad (h), bez něj kontrola hlásí chybu. Todo jen pro vybrané na nejbližší práci
  (Doporučené pořadí, fáze 1 a 2), ostatní Backlog.
- **Ranní kontrola běží sama:** workflow `kontrola-projektu.yml` (denně 6:40 UTC, ve skutečnosti odpoledne, viz zpoždění v sekci 2, v pondělí týdenní souhrn) pošle notifikaci ntfy jen při nálezu (v pondělí vždy).
  Token `BOARD_READ_TOKEN` je classic jen se scope `read:project` (fine-grained token uživatelský projekt číst neumí), platí do 27. 1. 2027,
  obnova je issue „Obnovit BOARD_READ_TOKEN“ (Termín 20. 1. 2027); při vypršení workflow selže a upozorní. Ruční spuštění skriptů zůstává (viz výše).

### Aktualizace skillu v claude.ai (od 19. 11. 2026)

Claude Code čte skill z repa (`.claude/skills/kulturni-radar-workflow/`), hlavní
chat ze skillu nahraného v claude.ai, a ten se z GitHubu sám neaktualizuje. Po
změně SKILL.md: `Compress-Archive -Path .claude\skills\kulturni-radar-workflow
-DestinationPath $HOME\Downloads\kulturni-radar-workflow.zip -Force`, pak
v Customize → Skills otevřít skill a v menu „…“ zvolit **Replace** (není
potřeba mazat a nahrávat znovu). Změna platí od dalšího chatu.

### Explicitní hranice session (Start/End)
Kromě automatického rozpoznání farewell frází platí i explicitní
anglická klíčová slova, protože v jedné dlouhé konverzaci může dojít
k příchodu a odchodu od práce vícekrát:

- **"Start"** (samostatně, na začátku zprávy) - explicitní hranice:
  od této chvíle se počítá nová session pro účely závěrečného
  shrnutí. Vše řečené/udělané před touto hranicí (i v témže dni) se
  do příštího shrnutí nezahrnuje. Pokud "Start" zazní znovu bez
  předchozího "End", jen se hranice posune dopředu - předchozí
  neuzavřený úsek zůstává nezahrnutý do budoucích shrnutí.
- **"End"** - explicitní vyžádání závěrečného shrnutí + výčtu
  plánovaných bodů s časovými odhady (stejné chování jako farewell
  fráze), zároveň uzavírá aktuální okno session.

Doplňkově, kvůli prevenci zapomnění:
- Když zpráva obsahuje pozdrav nebo náznak začátku (např. "dobré ráno",
  "ahoj", "jsem zpět" apod.) BEZ explicitního slova "Start", zeptej se,
  jestli tímhle začíná nová session ("Chceš tímto začít novou session?
  Napiš 'Start' pro potvrzení."), a čekej na potvrzení slovem "Start"
  před tím, než to tak započítáš. Bez potvrzení "Start" se žádná
  hranice nenastavuje.
- Když zpráva obsahuje náznak konce (např. "půjdu spát", "budu
  končit", "zatím díky" apod.) BEZ explicitního slova "End", zeptej
  se, jestli tímhle session končí ("Ukončujeme tím aktuální session?
  Napiš 'End' pro potvrzení a shrnutí."), a čekej na potvrzení slovem
  "End" před tím, než uděláš závěrečné shrnutí/retrospektivu. Bez
  potvrzení "End" se shrnutí negeneruje automaticky.

### Start: návrh session z boardu (od 29. 10. 2026)

- Ranní kontrola (workflow `kontrola-projektu.yml`) už mohla poslat notifikaci; při „Start“ na ni navázat (zeptat se, co přišlo) a návrh práce znovu spustit s aktuálním časem:
  při „Start“, ideálně s časem (např. „Start, mám 60 minut“ nebo „Start, mám cca 3 h“), spustit
  `GH_TOKEN=$(gh auth token --user Akimto01) python .github/scripts/navrh-session.py --cas "<čas>"` a oba kontrolní skripty
  (`kontrola-defektu.py`, `kontrola-boardu.py`); v PowerShellu přes `$env:GH_TOKEN`, viz „Kontroly projektu na konci session“. Výstup předat do hlavního chatu, kde Claude z kandidátů sestaví plán
  s ohledem na dočasná omezení, která skript nezná (např. „do neděle neměnit RF testy“). Po potvrzení přesunout vybrané
  na boardu do In Progress (WIP limit 3).
- Bez uvedeného času se Claude na čas zeptá. Skript přijímá např. `60`, `90 min`, `1,5h`, `2:30`, `cca 3h`; `--test` ověří převod času.
- Skript jen čte. Kandidáti: Termín dnes nebo po termínu, defekty P1 a P2, In Progress, defekty P3 po polovině lhůty, Todo podle
  Doporučeného pořadí, nejbližší fáze Backlogu; položky bez Odhadu nabídne zvlášť.
- **Defekt s Termínem v budoucnu skript nenavrhne** (5. 12. 2026, #99): u defektu je Termín lhůta opravy, ale
  `navrh-session.py` ho bere jako „nenavrhovat dřív“ a defekt skončí v seznamu „Naplánováno na později“. Při Startu
  proto projít i tento seznam a defekty P1 a P2 z něj zařadit do plánu. Oprava skriptu je v BACKLOGu.

### Týdenní revize boardu (pondělí, ~15 min)

- V pondělí po nedělních bězích (sledovaná města 20:00, týdenní RF 21:20): spustit oba kontrolní skripty a projít lhůty defektů
  (varování „defekt po lhůtě“), posun mezi Backlog a Todo (Todo jen pro nejbližší práci) a zavřít hotové (uzavírací komentář podle šablony).

## Referenční vzorce pro psaní nových testů (harness)

Backend (`tests/harness.js`, `nactiRadar(volby)`):
- `volby.properties` — Script Properties (`ANTHROPIC_API_KEY` apod.)
- `volby.urlFetch` — stub pro `UrlFetchApp.fetch`, viz `frontaFetchu(fronta, volane)`
  v `tests/unit.test.js` (fronta odpovědí `{code, body}` nebo řetězec
  `'throw'` pro síťovou chybu)
- Cross-realm past: objekty vzniklé uvnitř `vm` sandboxu mají jiný
  `Object.prototype` než testovací soubor. `assert.deepEqual`/`assert/strict`
  na takových objektech **padá** i při stejném obsahu
  (`Values have same structure but are not reference-equal`). Řešení:
  porovnávat jednotlivé vlastnosti (`assert.equal(obj.pole, hodnota)`),
  ne celý objekt/pole najednou. U polí/objektů, kde je porovnání nutné
  celé, použít helper `shodneNapricRealmy(skutecne, ocekavane)` (JSON.stringify
  porovnání) — viz `tests/frontend.test.js`, sekce v3.15.

Frontend (`tests/frontend-harness.js`, `nactiFrontendFunkce(['fn1','fn2'])`):
- Vytáhne pojmenované funkce přímo z `<script>` bloku `Index.html` a
  spustí je izolovaně (počítá `{ }`, ne pevný regex — funguje i na
  funkce s vnořenými bloky). Bez DOM, bez `init()`.
- Nutné doplnit do sandboxu globály, které kód používá a `vm` je sám
  nemá (`URLSearchParams` byl jeden takový případ).
- Nová čistá funkce v `Index.html` → přidat její jméno do seznamu v
  `tests/frontend.test.js` a napsat testy stejným stylem jako u
  `gcalUrl_`/`mapsUrl_`/`sestavTextSdileni_`.

### Pravidla pro nové a upravované testy (od 28. 10. 2026)

- Nové a upravované testy se řídí `Docs/testovani/ARCHITEKTURA-TESTU.md`, hlavně B5
  (pravidla test designu). Audit stávajících testů a plán jejich oprav je
  v `Docs/audity/AUDIT-SOULADU-TESTU.md`.
- **Před commitem testu dvě otázky:** zvolil jsem aspoň dvě třídy vstupů
  (s diakritikou i bez, prázdné město, jiný profil než výchozí)? Splní toto
  čekání i starý stav stránky?
- **Lint (od 30. 10. 2026):** `python .github/scripts/kontrola-lintu.py` (Robocop nad `tests/robot/`, ruff nad `.github/scripts/`, počty podle
  pravidla v `.github/scripts/baseline-lint.json`) selže jen při nárůstu nálezů; nástroje jsou v `.github/requirements-lint.txt`, ne v
  `tests/robot/requirements.txt` (ten instaluje týdenní běh). Nový nález opravit, pokles zapsat přes `--zapsat-baseline`. Pravidlo
  odporující konvenci projektu se vypíná v `.github/robocop.toml` nebo `.github/ruff.toml` se zdůvodněním, ne v baseline.
- Pojistka v CI (`python .github/scripts/kontrola-architektury-testu.py`, job
  `rf-dryrun`) nesmí hlásit růst porušení. Při opravě porušení spustit skript
  s `--zapsat-baseline` a commitnout sníženou baseline.
- **Změna kritické funkce backendu = počkat na mutační CI** (`mutacni-testy.yml`, kritická sada, práh 95 %): běží při změně `kulturni_radar.gs`, `tests/unit.test.js`, `tests/harness.js` a `tests/mutace/**`. Při pádu pod práh doplnit testy (přežilé mutanty v reportu artefaktu `mutacni-report-kriticka-sada`, triáž v `Docs/testovani/MUTACE-TRIAZ.md`), práh nesnižovat. Týdenní běh celého backendu (sobota 3:40 UTC) jen měří, bez prahu. Přežilé mutanty po běhu v CI hledat v artefaktu `mutacni-report-kriticka-sada` (`mutation.json`, `mutation.html`). Lokální ověření, že nový test zabíjí mutant: `NODE_OPTIONS=--test-name-pattern=<regex bez mezer> node tests/mutace/spustit.js --rozsah A-B` (vzor s mezerami se rozpadne na víc vzorů a spustí se i cizí testy; místo mezer `.`), výsledek v `tests/mutace/reports/mutation.json`. Samotný odebraný test skóre nemusí snížit, drží ho souhrn testů.
- **Nové testy = aktualizovat počty v README (tabulka Testy v číslech) ve stejném commitu; každý commit musí projít CI, ne jen poslední v dávce (29. 10. 2026 byla CI třikrát červená kvůli počtům v README).**
- **Nová pojistka nebo změněná fixture může testům „ukrást“ cíl** (19. 11. 2026,
  v3.62): pojistka série `jeAkceVSerii_` zastavila dvojici z negativních testů
  v3.57 dřív, než kód došel ke kontrole „jen vícedenní“, kterou ty testy hlídaly.
  Testy dál procházely, ale nic netestovaly a Stryker ukázal 3 nové přeživší.
  Při přepisu nebo doplnění pojistky pustit ruční mutace i na kontroly, které
  hlídaly staré testy, nebo lokálně `tests/mutace/spustit.js --rozsah` na dotčenou
  funkci.
- **Odstranění závislosti = projít i kód, který krmila** (19. 11. 2026): po
  odstranění Open-Meteo zůstala ve v3.60 nepoužitá větev `openMeteoKody`
  v `logKontrolaPocasi_` a ve v3.64 funkce `weatherText_` a větev Open-Meteo ve
  `vyhodnotPocasiUdalosti_`. Nestačí smazat volání: projít funkce a parametry,
  které závislost jako jediná plnila (grep na název zdroje i na jeho datové
  tvary), a smazat je ve stejné verzi. Pokles pokrytí po smazání pokrytého kódu
  je aritmetický (pravidlo u Měření pokrytí).
- **Mutační ověření:** pomocný skript musí po neaplikované mutaci (zarážka nenalezena)
  skončit chybou a testy nepouštět. Jinak neaplikovaná mutace vypadá jako nezachycená,
  nebo naopak jako chycená. Ověřit, že se zdroj opravdu změnil (`git diff --stat` nebo
  počet nahrazení), než se testy spustí. Zjištěno 29. 10. 2026 v #35 dávce 2.
- **Escapování ověřovat podle znaků v souboru, ne podle výpisu** (19. 11. 2026, #41):
  Python `repr`, JSON i některé diffy zobrazují zpětné lomítko zdvojeně. V RF je
  `Index\\.html` (dvě lomítka v souboru) správně, RF z nich udělá regex `Index\.html`;
  čtyři lomítka by vzor rozbila. Počet ověřit `s.count(chr(92))` nad úsekem souboru
  a hlavně spuštěním testu (pozitivně i negativně), než se „oprava“ escapování udělá.
- **Výrazy v IF a Should Be True** (20. 11. 2026, PR #88): s řetězcovou proměnnou psát jako
  `$promenna`, ne `${promenna}`: RF dosadí holý text a Python ho bere jako jméno
  (`IF    ${ikona} is not None` → `NameError: name 'hvezda' is not defined`). Dry run
  výrazy nevyhodnocuje, chybu odhalí až živý běh.

### Tajné hodnoty v RF reportech (incident #33, 28. 10. 2026)

GitHub maskuje secrets jen v konzoli, ne v souborech z testů (`output.xml`,
`log.html`). Pravidla:
- PIN a hesla přes `Fill Secret` (`$promenna`), ne jako text.
- Volání s tajnou hodnotou (URL, odpověď) obalit `Set Log Level NONE`
  s TRY/FINALLY, který úroveň vždy vrátí.
- Uvnitř nepoužívat `FOR` (iterační proměnné se zapisují i při NONE).
- Aserce až po obnovení logování a bez hodnot ve zprávě (chybové zprávy se
  zapisují vždy).
- V `[Documentation]` tajné proměnné escapovat (`\${VAR}`).
- `playwright-log.txt` do reportů nepatří (zapisuje i hodnoty z DOM).
- Hledání úniku vždy počítáním výskytů (`grep -c`, `-l`), nikdy vypsáním
  hodnoty.
- Kontrola úniku v CI je od 20. 11. 2026 jeden skript `.github/scripts/kontrola-uniku.sh`
  (#46) pro `rf-tests.yml` i `publikovat-report.yml`; nové pravidlo psát jen tam a doplnit
  negativní zkoušku do jeho `--test`.
- **Návratová hodnota z bloku s `Log Level NONE`** (19. 11. 2026, PR #83): přiřazení
  `${j}=    Klíčové slovo` zapíše RF do reportu až při obnovené úrovni logování,
  i když klíčové slovo uvnitř běželo při NONE. Z bloku proto vracet jen zúžená
  data (vybrané klíče, příznaky), nikdy celou odpověď API: odpověď loginu nese
  i ntfy téma profilu a kontrola úniku v CI ho našla (`radar-` + 32 hex). Zúžení
  dělat v pomocném klíčovém slově volaném uvnitř bloku NONE.

### Měření pokrytí kódu (od 28. 10. 2026)

`node --test --experimental-test-coverage tests/unit.test.js tests/frontend.test.js`
(CI od 3. 11. 2026 hlídá práh řádků backendu přes `kontrola-pokryti.py` a `baseline-pokryti.json`, #38; po zlepšení baseline zvýšit). Funguje jen proto, že `tests/harness.js` předává
`vm.runInContext` jako `filename` URL souboru (`pathToFileURL`); holé jméno se
v reportu neukáže. Aktuální hodnoty v README (Testy v číslech) a
ARCHITEKTURA-TESTU.md, D3. Matice pokrytí podle názvů testů nadhodnocuje,
tvrzení o pokrytí opírat o měření.

**Snížení baseline** je povolené jen tehdy, když pokles je čistě aritmetický:
smazaný kód byl pokrytý testy, takže klesl podíl pokrytých řádků, i když
žádný zbývající kód nepřišel o test. Zdůvodnění patří do CHANGELOGu k dané
verzi (precedens backend v3.60, 92,38 → 92,34 %, odstraněné funkce
Open-Meteo). Pokles z jiného důvodu se řeší doplněním testů, ne baseline.

Frontend (`Index.html`) se měří skriptem `node tests/pokryti-frontendu.js`
ze syrových dat V8 (`NODE_V8_COVERAGE`), protože tabulka
`--experimental-test-coverage` pro `Index.html` nesedí: harness vytváří
zvláštní skript pro každou vykrojenou funkci a node je nesloučí (ukázalo se
94 %, 2 % i 6 % podle varianty). Funkce se spouští s předponou ze mezer
stejné délky jako text před ní v souboru (offsety V8 pak sedí na řádky),
`filename` zůstává `Index.html#název`, ne `file://` URL. Aktuální hodnoty
v README (Testy v číslech) a ARCHITEKTURA-TESTU.md, D3; zbytek skriptu
pokrývají jen E2E. Metoda je přibližná: řádek se bere jako
pokrytý, pokud jeho první znak kódu má počet spuštění větší než 0. CI krok
„Pokrytí frontendu“ jen vypisuje, bez prahu (issue #39).

## 5. Release šablona — balíček + Claude Code prompt v jednom kroku

Vytěženo ze session 8. 8. 2026, kde se tenhle cyklus opakoval ~15×
(anonymní režim → migrace na Cloudflare Pages → zapamatování chipů →
sdílení, 4 iterace formátu podle živého testování). Cíl: pokaždé stejný,
předvídatelný tvar, ať se nemusí vymýšlet znovu.

### Kdy použít
Pokaždé, když Claude (v tomhle chatu, ne Claude Code) dokončí a otestuje
změnu v `apps-script/kulturni_radar.gs` a/nebo `apps-script/Index.html`
(příp. testovací soubory), kterou má Vojta dostat do repa a nasadit.

### Krok A — balíček (dělá Claude v chatu)
1. Bump verze (viz sekce 1 výše — vždy).
2. Syntaktická kontrola + `node --test tests/unit.test.js tests/frontend.test.js`
   — zapsat si přesný počet testů (staré → nové).
3. Zip **jen skutečně změněných souborů**, zachovat strukturu repa
   (`apps-script/...`, `tests/...`). Žádné soubory navíc "pro jistotu".
4. `present_files` s jednořádkovým shrnutím (co se změnilo, kolik testů).

### Varianta A2 – patch místo zipu (od 18. 11. 2026, preferovaná)
Chat si repo naklonuje (`git clone` z GitHubu jde), změnu udělá přímo
v pracovní kopii a výsledek předá jako `vX.YY.patch` (`git diff` proti
aktuálnímu `main`). V odpovědi vždy uvést **základní commit** (krátký
SHA), proti kterému patch vznikl. Claude Code pak místo rozbalení zipu:
1. `git pull`, ověří, že `HEAD` odpovídá základnímu commitu (jiný HEAD
   nevadí, `--3way` ho sloučí, ale stojí za zmínku ve shrnutí).
2. `git apply --3way ~/Downloads/vX.YY.patch` a `git status --short`.
3. U přesunu nebo přeodsazení kódu (vyčlenění funkce) kontrolovat tělo
   přes `git diff --cached -w`: bez bílých znaků musí zbýt jen obal.
Proč: zip přepisuje celé soubory, takže souběžný commit (třeba úprava
BACKLOGu z Claude Code mezi dvěma balíčky) by se tiše ztratil; patch se
s ním sloučí nebo konflikt ohlásí. Ověřeno na šesti releasech v3.56–v3.61
(18. 11. 2026), všechny se aplikovaly čistě. V patchi chybí jen soubory,
které chat nevidí (board, issues); ty jdou dál krokem v promptu.

### Krok B — Claude Code prompt (dělá Claude v chatu, hned pod balíčkem)
Pevná šablona, měnit jen vyplněné části v `[hranatých závorkách]`:

```
Postupuj podle skillu kulturni-radar-workflow.

Kontext: [1-3 věty CO a PROČ se změnilo]. Přiložený zip obsahuje
[seznam souborů].

Udělej prosím:

1. Rozbal zip ~/Downloads/<název>.zip do repa (přepíše [N] soubor/y).
2. `git status` – potvrď, že se změnily jen tyhle [N]. V `git diff`
   zkontroluj, že dokumentační komentáře sousedních funkcí zůstaly
   u svých funkcí.
3. `node --test tests/unit.test.js tests/frontend.test.js` — očekávám
   [staré]/[staré] → [nové]/[nové] ([+X] nových testů pro [co]).
4. Ukaž mi diff [souborů] před commitem.
5. Aktualizuj Docs/CHANGELOG.md [a Docs/BACKLOG.md, pokud se tím něco
   z BACKLOGu dokončuje — viz sekce 3].
6. Commit s hláškou "[commit hláška v ~7 slovech, česky bez diakritiky]",
   `git show --stat` zvlášť (před pushem), `git push`, počkej na CI s plným
   SHA: Node testy a při změně backendu i Mutační testy (Stryker).
7. Teprve když je CI celé zelené: [je-li apps-script/kulturni_radar.gs
   mezi soubory:] nasaď backend přes clasp (`clasp push -f` a `clasp deploy
   -i <ID produkční implementace> --description "[vXX]"`, viz sekce 6) a ověř
   `?api=meta`. [je-li apps-script/Index.html mezi soubory:] frontend nasadil
   už push do main (Cloudflare Pages), počkej, až kulturniradar.cz obsahuje
   komentář s novou verzí Index.html. Pak `robot --include smoke --outputdir
   vysledky tests/robot/` (bez --variable BASE_URL, výchozí hodnota
   v resources.robot je produkce).
8. Krátké shrnutí a finální commit hash.

Před commitem mi ukaž diff, ať vidím přesně, co jde do gitu.
```

**Pořadí commit → zelené CI → nasazení (od 19. 11. 2026):** v3.62 šla do
produkce dřív, než doběhl Stryker, a kritická sada pak spadla pod práh
(94,16 %). Chování bylo ověřené Node testy, ale nasazovat se má až po celém
zeleném CI. Při pádu CI po nasazení se nevrací verze, ale doplní testy
v nové verzi (v3.63).

### Pravidlo pro krok 7 (dva nasazovací kanály)
Od 8. 8. 2026 nasazuje Apps Script Claude Code přes clasp (sekce 6); ruční
„Nová verze“ v editoru je jen záloha, kdyby clasp nefungoval.

**Apps Script** (`/exec`, nasazuje clasp) a **Cloudflare Pages**
(`kulturniradar.cz`, nasazuje `git push` do main) jsou **dva nezávislé
nasazovací kanály**, každý pro jeden soubor:

- **Backend** (`kulturni_radar.gs`) jde jen přes clasp.
- **Index.html** jde od backendu v3.68 (4. 12. 2026, #99) **jen přes Cloudflare
  Pages**. `/exec` bez parametru `api` vrací jen text s odkazem na
  kulturniradar.cz, žádné HTML, takže Index.html v Apps Scriptu nikdo nevidí.
  `clasp push` ho sice nahraje (leží v `apps-script/`), ale na tom nezáleží.
- **Změna obou:** když nový frontend potřebuje nový backend, nejdřív clasp
  a hned potom push do main, jinak je pořadí jedno.

Prompt na to musí vždy upozornit (krok 7 výše), jinak hrozí přesně to, co
se stalo 8. 8. 2026: commit a push proběhly, appka na `kulturniradar.cz` se
aktualizovala automaticky, zatímco Apps Script `/exec` zůstal na staré
verzi, protože se na druhý kanál zapomnělo.

**Cloudflare (od 16. 11. 2026):** build příkaz Pages a Email Routing žijí jen
v dashboardu (popis v `Docs/aplikace/PROVOZ.md`). Změny v dashboardu dělá Vojta
nebo hlavní chat přes prohlížeč, ne Claude Code. Worker nasazuje Vojta:
`npx wrangler login --browser=false`, odkaz otevřít v Chrome, pak `npx wrangler deploy`.

### Bezpečnostní oprava ve veřejném repu (od 5. 12. 2026, vzor #99)
Repo je veřejné: pushnutý commit s opravou ukazuje, co bylo zranitelné, dřív
než je opravená produkce. Proto:

1. **Commity jen lokálně** na větvi (např. `fix/99-relace`). Záloha mimo repo:
   `git bundle create "$HOME/Documents/<název>.bundle" main..<větev>` a
   `git bundle verify`; bundle nikam nenahrávat, po každém commitu obnovit.
2. **Před pushem `clasp deployments`:** kromě produkční implementace a `@HEAD`
   nesmí běžet žádná jiná implementace se starým kódem, jinak zůstane
   zranitelná adresa i po opravě. Mazání implementací jen po schválení Vojtou.
3. **Push až těsně před nasazením a bez přestávky**, v tomto pořadí:
   - ověřit, že větev stojí na aktuálním `origin/main` (jinak rebase a znovu
     Node testy), `git show --stat` všech commitů;
   - push **větve** (ne main);
   - zelené CI pro plný SHA: Node testy a Mutační testy (Stryker). Při pádu
     nenasazovat a zastavit;
   - `clasp push -f`, `clasp deploy -i <ID> --description "vXX"`, ověřit `?api=meta`;
   - hned `git checkout main && git merge --ff-only <větev> && git push`
     (Cloudflare Pages nasadí frontend) a počkat na novou verzi na kulturniradar.cz;
   - ověřit opravu na produkci (bez vypisování tajných hodnot), pak RF na main
     (`gh workflow run rf-tests.yml --ref main`), kontrola úniku musí být čistá;
   - smazat větev (vzdálenou i lokální) a bundle.
4. **Ve veřejných textech jen dopad, bez postupu zneužití:** issue, board,
   CHANGELOG, zprávy commitů a HISTORIE-INCIDENTU neuvádějí akce, parametry
   ani adresy, kterými šlo chybu zneužít. Technický popis patří do neveřejného
   soupisu mimo repo (u #99 lokální návrh, do repa ani do issue nešel).
   Totéž platí pro názvy testů v uzavíracím komentáři: popsat obsahem.

### Změna sestavy triggerů: setupTriggers ručně (od 18. 11. 2026)
`clasp push` ani `clasp deploy` triggery nezakládají ani nemění. Když release
mění `setupTriggers` (nový trigger, jiný čas, jiná obslužná funkce):
1. Prompt pro Claude Code to musí výslovně říct a na konci Vojtovi připomenout.
2. Vojta v editoru Apps Scriptu spustí `setupTriggers` (rozbalovací seznam
   funkcí, Spustit). Protokol ukáže řádek „Triggery vytvořeny: …“.
3. Ověřit počet ve **Spouštěčích** (ikona budíku) proti testu
   `#35 setupTriggers: přesný rozvrh všech N triggerů` (od v3.59 jich je 12).
4. Potvrdit komentářem v issue (čas spuštění, počet, nové triggery).
Bez kroku 2 nový trigger neexistuje: od v3.59 by se počasí nepřepočítávalo
vůbec a nedělní samotest by ho hlásil jako chybějící (`POTREBNE_TRIGGERY`).
Triggery běží na verzi „Head“, tedy na kódu z posledního `clasp push`.
Release, který triggery nemění, `setupTriggers` nespouští.

### Ověření po clasp deploy
Produkční implementaci poznáš podle shody ID (`AKfycb…`) s URL
v `tests/robot/resources.robot` (výchozí hodnota `BASE_URL`), ne jen
podle toho, že řádek v `clasp deployments` nemá `@HEAD`. Po
`clasp deploy -i <ID> --description "vXX"` ověřit:
```bash
curl -sL "<URL>?api=meta"
```
a v odpovědi přečíst pole `verze`; musí odpovídat nové `VERZE`
v `kulturni_radar.gs`.

### Změny Index.html: nasazení a pořadí ověření
Index.html běží od backendu v3.68 jen na Cloudflare Pages (nasazuje `git
push` do main). RF frontend testy jdou proti kulturniradar.cz, takže u
změny frontendu musí commit + push proběhnout PŘED živými RF testy. Po
pushi počkat, až https://kulturniradar.cz obsahuje komentář s novou verzí
(`curl -sL https://kulturniradar.cz | grep -q "Index.html vX.YY"`,
typicky do 1 min), teprve pak RF.
Po merge do main rozhoduje verze na kulturniradar.cz, ne check „Cloudflare Pages“: po
`--ff-only` má main stejné SHA jako větev, takže zelený check může patřit ještě náhledu
větve (28. 12. 2026, v3.72: check zelený, doména vracela v3.71 ještě po 100 s). Vlastní
doména se navíc může přepnout až chvíli po `kulturni-radar-294.pages.dev`.

### Časté doladění po living testu
Session 8. 8. ukázala vzorec: první verze funkce → živý test → menší
úprava (barva, časování, formát textu) → nová verze o +0,01–0,1 výš,
znovu celý cyklus A+B. To je v pořádku a čekané, ne known-issue — raději
rychlé malé iterace s ověřením v produkci než snaha odhadnout formát
napoprvé dokonale.

## 6. Automatizace nasazení do Apps Script (clasp) — aktivně používáno od 8. 8. 2026

Zavedeno 8. 8. 2026 jako náhrada za ruční nasazení (krok 7 v sekci 5) —
dřív jediný neautomatizovaný krok release cyklu. **Ověřeno v praxi
8.–18. 8. 2026, opakovaně, bez incidentu** — jen 18. 8. samotného sedm
nasazení za sebou (v3.39 → v3.45), vždy stejný vzorec: `clasp push -f`
→ `clasp deploy -i <ID> --description "vX"` → ověření `?api=meta`.

### Aktuální stav
Clasp běží na Vojtově stroji přes Claude Code (ne v tomhle hlavním
chatu — tohle prostředí má síťový přístup omezený na povolený seznam
domén, `script.google.com`/`accounts.google.com` v něm nejsou, takže
`clasp login`/`push`/`deploy` odsud spustit nejde). Na Vojtově stroji:
- `clasp` nainstalovaný (`npm install -g @google/clasp`) a přihlášený
  (`clasp login`, token v `~/.clasprc.json` — v `.gitignore`, nikdy
  necommitovat).
- OAuth souhlas obsahuje přesně tři potřebné scopy (`script.projects`,
  `script.deployments`, `script.webapp.deploy` — viz sekce níže), bez
  širšího přístupu k Disku.
- `.clasp.json` napojený na existující Apps Script projekt "Kulturní
  radar" (`scriptId`), `apps-script/appsscript.json` existuje lokálně
  i v repu (commitnuto).

### Zjištění
- `clasp` (`google/clasp` na GitHubu) je oficiální CLI od Googlu pro
  Apps Script — `clasp push` nahraje soubory, `clasp deploy` vytvoří
  novou verzi s popisem. Přesně nahrazuje dnešní ruční kopírování do
  editoru + "Nová verze".
- **Podporuje přímé napojení na Claude Code** jako MCP server/plugin
  (`google/clasp` repo, sekce o Claude Code CLI) — Claude Code by tak
  mohl volat `clasp push`/`clasp deploy` přímo jako nástroj, ne přes
  obcházení přes bash.
- Běžný vzorec i pro GitHub Actions (auto-deploy při `git push`, stejně
  jako dnes funguje Cloudflare Pages) — `.clasprc.json` s OAuth tokenem
  jako GitHub Secret, `clasp push -f` (force, jinak čeká na interaktivní
  potvrzení a v CI zůstane viset).

### OAuth scopy — co push/deploy potřebují a co ne
Ověřeno 8. 8. 2026 při prvním napojení: `clasp list-scripts` selhává na
"Insufficient Permission" s výchozím grantem z `clasp login` — potřebuje
širokoúhlé prohledávání celého Disku (`drive.readonly`/`drive`), které
grant neobsahuje (jen `drive.metadata.readonly` a `drive.file`). To je
v pořádku a nevadí — `list-scripts` je jen doplňková kontrola, kterou
nepotřebujeme, protože `scriptId` máme napevno v `.clasp.json`.

`clasp push` a `clasp deploy` naproti tomu nejedou přes Drive API vůbec,
ale přímo přes Apps Script API (`script.projects`, `script.deployments`,
`script.webapp.deploy`) — ty výchozí grant obsahuje. Push/deploy do už
napojeného projektu tedy funguje bez nutnosti šířeho OAuth souhlasu
nebo opakovaného loginu.

### Které konkrétní scopy zaškrtnout při clasp login
Ověřeno 8. 8. 2026: výchozí `clasp login` grant obsahuje jen identity
scopy (email/profile/openid) — BEZ přístupu k Apps Script API. Při
OAuth souhlasu v prohlížeči je nutné ručně zaškrtnout přesně tyto tři
položky (ne "Vybrat vše" — zbytečně široký přístup k Disku a Cloud
nastavením):
- "Vytvoření a aktualizace projektu v jazyce Google Apps Script"
  (`script.projects` — pro `push`)
- "Vytvoření a aktualizace nasazení jazyka Google Apps Script"
  (`script.deployments` — pro `deploy`)
- "Publikování aplikace jako webové aplikace nebo služby…"
  (`script.webapp.deploy` — nutné, protože appka běží jako webová
  aplikace)
Ověření scopů jde udělat přes Google `tokeninfo` endpoint na
`~/.clasprc.json` access_token, ne jen spolehnutím na to, že přihlášení
"prošlo".

### appsscript.json manifest musí existovat lokálně
`clasp push` selže na "Project contents must include a manifest file
named appsscript", i když manifest dávno existuje na serveru — clasp
vyžaduje i lokální kopii v `apps-script/`. NEPOUŽÍVAT `clasp pull` na
opravu (přepsalo by `kulturni_radar.gs`/`Index.html` starší verzí ze
serveru). Bezpečný postup: stáhnout JEN manifest přes Apps Script API
(`script.projects.getContent`, stejné scriptId) a uložit jako
`apps-script/appsscript.json`, bez zásahu do ostatních souborů. Po
prvním stažení commitnout do repa, ať je pro příští push už připravený.

### clasp deploy vyžaduje -i, jinak vznikne nová implementace
Ověřeno 8. 8. 2026 při prvním ostrém použití: `clasp deploy` spuštěný
BEZ parametru `-i <deploymentId>` nevytvoří "Novou verzi" na existující
aktivní implementaci (jak dělá ruční postup "Spravovat implementace →
Upravit aktivní implementaci → Nová verze"), ale založí ÚPLNĚ NOVOU
implementaci s novou, dosud nikde nepoužitou `/exec` URL. Produkce
(URL používaná v `tests/robot/resources.robot` i appkou na
kulturniradar.cz) zůstane běžet na starém kódu, dokud se to nezjistí
a neopraví.

Správný příkaz pro aktualizaci existující produkční implementace:

```
clasp deploy -i <ID_PRODUKČNÍ_IMPLEMENTACE> --description "vXX"
```

ID produkční implementace lze zjistit z `clasp deployments` (řádek bez
`@HEAD`, s aktuálním popisem předchozí verze) nebo přímo z produkční
`/exec` URL, kterou používá `tests/robot/resources.robot`.

Pokud omylem vznikne nová implementace bez `-i` (jak se stalo při prvním
použití), lze ji bezpečně smazat přes `clasp deployments` + ruční
identifikaci ID — nová implementace není nikde odkazovaná, takže její
smazání nic nerozbije.

### PYTHONIOENCODING a RF na pozadí
Ověřeno 8. 8. 2026: systémová proměnná `PYTHONIOENCODING=utf-8:surrogateescape`
shazuje Robot Framework, když běží s přesměrovaným výstupem (na pozadí/
přes skript), ne v interaktivním terminálu — známý RF bug, nesouvisí
s appkou. Obchvat: před spuštěním RF sady takhle nastavit
`$env:PYTHONIOENCODING = "utf-8"` jen pro daný běh.

### Přenos textových souborů s diakritikou do Claude Code
Ověřeno 8. 8. 2026 (SKILL.md samotný): vkládání textového souboru s
českou diakritikou jako přílohy přímo do promptu (ať už přes kopírování
textu, nebo drag&drop souboru) opakovaně způsobovalo nevratný mojibake
(ztracený C1 control byte) — ověřeno byte-přesně identickým výsledkem
bez ohledu na zdroj/formát přílohy. Spolehlivé řešení: uložit soubor
ručně přímo na disk do repa (mimo chat, mimo přílohy) a požádat Claude
Code, ať ho přečte přímo ze souborového systému (svým file/read
nástrojem), ne z přílohy zprávy.

### Rollback produkční implementace
- `clasp deploy -i <ID> -V <číslo verze>` nasadí existující verzi projektu a vrátí jen webovou aplikaci (např. `clasp deploy -i <ID> -V 103 -d "rollback na v3.46"`).
- Triggery (denní kontrola, samotest, sledovaná města) a menu Sheetu běží na aktuálním kódu projektu, takže úplný návrat vyžaduje `git revert` + `clasp push -f` + deploy.
- Číslo za @ v `clasp deployments` je číslo verze projektu, ne implementace. ID implementace je řetězec začínající `AKfycb`.

## 7. Diagnostika přes claude-in-chrome (živé ověření na produkci)

Vytěženo ze session 18. 8. 2026 (redesign v3.39–v3.45), kde Claude
v hlavním chatu (ne Claude Code) opakovaně použil claude-in-chrome MCP
tool k živému ověřování přímo na `kulturniradar.cz` — kontrola nasazené
verze, zjišťování z-index/stacking-context řetězce, přesné pixelové
měření zarovnání prvků, ověření sticky chování po scrollu.

**Dělá tohle Claude v hlavním chatu** (má přístup k claude-in-chrome),
**ne Claude Code** — ten pracuje jen v terminálu/editoru na Vojtově
stroji a žádný prohlížeč k dispozici nemá.

### Kdy použít
- Ověření, že nasazený deploy skutečně odpovídá poslednímu commitu
  (ne uložená stará verze v cache prohlížeče).
- Podezření na z-index/stacking-context kolizi (proč se prvek
  s vyšším z-index přesto schovává pod jiným).
- Přesné pixelové zarovnání dvou prvků layoutu (dřív, než se to
  potvrdí/vyvrátí ručně přepočtem CSS).

### Snippety pro opakované použití

```javascript
// Ověření nasazené verze (z HTML komentáře na začátku Index.html)
const it = document.createNodeIterator(document, NodeFilter.SHOW_COMMENT);
let n, first = null;
while ((n = it.nextNode())) { if (!first) first = n.textContent; }
first;

// Zjištění z-index/stacking-context řetězce (transform/filter na
// ancestor elementech může "polapit" position:fixed potomky)
function stackingInfo(el) {
  const chain = [];
  let node = el;
  while (node && node !== document.documentElement) {
    const cs = getComputedStyle(node);
    chain.push({ tag: node.tagName, id: node.id, position: cs.position,
      zIndex: cs.zIndex, transform: cs.transform, overflow: cs.overflow });
    node = node.parentElement;
  }
  return chain;
}

// Přesné pixelové zarovnání dvou prvků (right/left okraje)
document.getElementById('A').getBoundingClientRect().right ===
document.getElementById('B').getBoundingClientRect().right;

// Fault injection: zpozdit odpověď pro vybraný profil (jen v této záložce)
const puvodniFetch = window.fetch;
window.fetch = async (url, ...rest) => {
  if (/profil=%C4%8Cesk%C3%A1/.test(String(url))) await new Promise(r => setTimeout(r, 4000));
  return puvodniFetch(url, ...rest);
};
// ... přepnout profil, počkat, změřit ...
window.fetch = puvodniFetch;   // vždy vrátit
```

### Gotcha: resize_window nespolehlivě simuluje mobilní viewport
Ověřeno 18. 8. 2026: nastavení užšího viewportu přes claude-in-chrome
`resize_window` (zkoušeno 375×812) neovlivnilo skutečné
`window.innerWidth` stránky, které zůstalo přes 900px — mobilní CSS
breakpointy se tak nikdy nespustily. `resize_window` v tomhle vzdáleném
browser prostředí tedy nespolehlivě zužuje skutečný viewport. Mobilní
vizuální ověření (sbalitelná mapa/kalendář apod.) dělat na reálném
zařízení (Vojtův Android telefon), nebo přes Vojtův vlastní Chrome
DevTools (Ctrl+Shift+M) — ne přes claude-in-chrome `resize_window`.
RF testy tohle omezení nemají (vlastní `New Context` s `viewport`
parametrem, viz sekce M/N testů v `tests/robot/frontend.robot`) a
fungují spolehlivě.

### Čtení Google Sheetu (jen čtení)
- Celý list jako tabulka: navigovat na
  `https://docs.google.com/spreadsheets/d/<ID>/gviz/tq?tqx=out:html&sheet=<LIST>&tq=<dotaz>`
  a číst DOM (`tqx=out:csv` a `out:json` se stáhnou jako soubor a JS na
  nich nejde spustit). Pozor: typ sloupce určuje většina hodnot v celém
  listu, buňky s menšinovým typem (číslo mezi daty, text mezi čísly) se
  v exportu zobrazí PRÁZDNĚ, i s filtrem `where`.
- Skutečná hodnota jedné buňky: navigovat na
  `…/edit?gid=<gid>#gid=<gid>&range=B36` a přečíst řádek vzorců (zoom).
  gid listu se zjistí kliknutím na záložku (URL se změní). NIKDY nepsat
  do Sheetu přes pole názvu buňky ani klávesnicí – snadno se přepíše
  buňka v aktuálním listu (typicky KRITÉRIA, kde B2 řídí automatiku).
- Rozbor dat z tabulky (od 13. 11. 2026): Vojta stáhne list jako CSV (Soubor → Stáhnout → .csv) a rozbor dělá
  hlavní chat. Do veřejných issues jen počty a závěry, nikdy obsah e-mailů ani adresy.
- Ověření změny v AI hledání bez čekání na trigger (od 16. 11. 2026): Vojta spustí funkci (např. `updateMista`) ručně
  v editoru Apps Scriptu a pošle protokol spuštění a export dotčeného listu jako CSV.

### Sondy po přepnutí profilu
Po přepnutí profilu v dropdownu nikdy nečekat na „nějakou“ kartu – podmínku splní ještě karty předchozího profilu a sonda změří starý stav (27. 10. 2026: všechna města hlásila 17 karet Brna). Buď přejít přes město „nikdy neprohledáno“ (0 karet, pak čekat na nové karty), nebo počkat pevnou dobu (~8 s) a ověřit obsah (např. název první karty). Stejná past jako u RF testu „Opakované přepnutí profilu“ (opraveno v Index.html v3.62).

## 8. Flaky testy — obecný princip a náš případ (21. 8. 2026)

### Co je flaky test
Test, který na STEJNÉM kódu a STEJNÉM vstupu jednou projde a podruhé
selže, aniž by se testovaný kód mezitím jakkoli změnil. Liší se od
běžného pádu právě tímhle — deterministický bug spadne pokaždé stejně,
flaky test je nespolehlivý sám o sobě, nezávisle na tom, jestli je kód
v pořádku.

### Hlavní kategorie příčin
- **Časování/race conditions** — test nečeká na správný signál dokončení
  (viz i vlastní historie tohohle projektu: race condition v
  `inicializovatMapu_()`, self-cancel bug v `zvyraznitAkci_`).
- **Sdílený/měnící se stav** — víc testů čte/zapisuje stejná data
  (produkční Sheet, sdílený testovací účet), pořadí běhu ovlivňuje
  výsledek.
- **Vnější závislosti pod zátěží** — síť, backend API (typicky Apps
  Script), třetí strana — reagují pomaleji nebo nespolehlivě při
  vysokém zatížení, ne kvůli chybě v testovaném kódu.
- **Pořadí testů/vedlejší efekty** — test A nechá stav, který ovlivní
  test B, aniž by to bylo zjevné z kódu testu B samotného.
- **Konkurence/paralelismus** — souběžné operace, které se dřív
  nekřížily, začnou kolidovat.

### Proč jsou zákeřné
Podkopávají důvěru v celou testovací sadu ("zase to spadlo, asi nic") —
riziko, že se přehlédne SKUTEČNÁ regrese schovaná mezi šumem. Navíc se
špatně reprodukují na požádání: přesně to, co je dělá neškodnými pro
kód, je dělá těžko prokazatelnými.

### Jak se s nimi správně zachází
- **Nikdy automaticky nepředpokládat "je to jen flake"** — nejdřív
  diagnostikovat (izolovaný rerun, trasování, u zápisových testů i
  přímé ověření dat), teprve pak uzavřít jako flake nebo jako reálný bug.
- **Ověřit dopad na DATA, ne jen na testovací výstup** — hlavně u
  zápisových testů: selhání uprostřed zápisu může nechat sdílený účet
  v nekonzistentním stavu, i když samotný test "jen" timeoutnul.
- **Hledat vzorec napříč víc pokusy** — mění se pokaždé JINÁ sada
  selhávajících testů (ukazuje na vnější zátěž/timing), nebo padá
  VŽDY ten samý test na tom samém místě (ukazuje spíš na reálný bug)?
- **Než se pád připíše časování (pevný Sleep, pomalý backend), ověřit
  v kódu, jestli je akce synchronní.** 26. 10. 2026 se pád chip testů
  nejdřív chybně vysvětlil krátkým Sleep 300ms, přitom chipy překreslují
  synchronně bez síťového požadavku.
- **Izolovaný PASS nestačí: spustit i pár s PŘEDCHOZÍM testem v souboru**
  (`robot --test "Předchozí*" --test "Padající*"`). Izolovaný běh skrývá
  souhru testů (26. 10. 2026: klik na den nechal myš nad buňkou, hover
  test pak nevyvolal mouseenter, deterministický pád jen v plném běhu).
- **Podezření na závod o pořadí odpovědí ověřit fault injection přes
  claude-in-chrome:** obalit window.fetch a vybraný požadavek uměle
  zpozdit (snippet v sekci 7). 26. 10. 2026 tak potvrzena chyba appky
  opravená v Index.html v3.61.

### Náš konkrétní případ (21. 8. 2026)
- **Kontext**: desítky živých RF běhů proti produkci během jedné dlouhé
  session (audit testovacího dluhu, kroky 1–5).
- **Pozorování**: 3–4 plné běhy sady (50 testů) v řadě, pokaždé jiný
  počet a skladba selhání (45/4, 45/4 s jinou 4. položkou, 44/5).
- **Konzistentně postižené**: `★ Oblíbené`, `✓ Navštívené`, `Označení ★`
  — vždy timeout na ULOŽENÍ. Jediný společný znak: jsou to jediné
  zápisové testy v celé sadě.
- **Diagnóza**: kumulativní zátěž Apps Script platformy po desítkách
  živých běhů za sebou — NE regrese v kódu.
- **Ověření**: cílená izolovaná reprodukce přesně postižené pětice
  testů proběhla čistě, 5/5.
- **Write-safety důsledek**: po každém běhu s tímhle problémem bylo
  nutné ověřit skutečný stav dat (ne předpokládat "nic se nestalo") —
  nalezen `rf-test` se zaseknutou hvězdou 2×, oba případy ručně
  uklizeny a ověřeny ze serveru (reload+login).
- **Poučení pro budoucnost**: při rozsáhlém RF testování v jedné
  session počítat s tímhle typem nestability u zápisových testů,
  nepanikařit, diagnostikovat izolovanou reprodukci PŘED závěrem
  "regrese".

## 9. GitHub Issues + Projects (v2) — doplněk k BACKLOG.md

Zavedeno 31. 8. 2026 jako portfolio-ready ukázka Kanban workflow
(pohovory) + osobní přehlednost pro aktuálně řešené úkoly. Board:
`gh project view 1 --owner Akimto01 --web` (title „Kulturní radar -
práce", 4 sloupce Backlog/Todo/In Progress/Done). Labely: `feature`, `bug`,
`docs`, `testing`, `research` (+ výchozí GitHub labely, nepoužívané
pro tenhle projekt) a `prehled` (jen issue #52 „Vývoj: stav projektu
(automaticky)“, zavřené a zamčené, tělo přepisuje workflow; `kontrola-boardu.py`
a `navrh-session.py` ho ignorují, není úkol). Automatická kontrola
(`kontrola-projektu.yml`) běží denně 6:40 UTC (7:40 SEČ, 8:40 SELČ), v pondělí
s týdenním souhrnem a přepsáním #52, jinak notifikace jen při nálezu.
Vývojové zprávy z Actions jdou do secretu `NTFY_TOPIC_DEV` (fallback `NTFY_TOPIC`);
`NTFY_TOPIC` je kanál appky a RF test jeho živosti (popis v `PROVOZ.md`).

**BACKLOG.md zůstává hlavní znalostní bází, Kanban je jen doplněk pro
aktuálně rozpracované/vybrané úkoly:**
- Položky z Doporučeného pořadí mají issue ve stavu Backlog; Todo jen
  pro vybrané na nejbližší práci; nápady mimo Doporučené pořadí
  zůstávají jen v BACKLOGu (od 28. 10. 2026, nahrazuje dřívější
  „issue až při výběru“).
- Zůstává JEN v BACKLOG.md, nikdy nezakládat issue: výzkumné poznámky,
  odložené/watch-only položky (sekce „Sledovat, bez akce"),
  dlouhodobé nápady (sekce „Větší témata" / „Dlouhodobá vize"),
  blokované položky (čekají na cizí krok, např. „ÚKOL PRO VOJTU").
- BACKLOG.md záznam se PŘESTO **pořád** označuje `~~přeškrtnuto~~` +
  HOTOVO/VYŘEŠENO/UZAVŘENO jako doteď, i když má i GitHub issue —
  BACKLOG.md je historický/znalostní záznam s kontextem a odůvodněním,
  Kanban je jen stavový nástroj pro „co se řeší teď". Jedno
  nenahrazuje druhé.
- Když položka dostane issue, přidat do BACKLOG.md poznámku
  `→ issue #N` u příslušné položky, ať je vidět provázání oběma
  směry.
- Commit obsahující `Closes #N` (nebo `Fixes #N`/`Resolves #N`)
  automaticky uzavře odpovídající issue při mergi/pushi do výchozí
  větve.
- **Automatizace „issue closed → přesun do Done" je aktivní bez
  ručního nastavení** — nový GitHub Projects (v2) board má ve
  výchozím stavu zapnutý workflow „Item closed" (ověřeno přes
  `gh api graphql`, `enabled: true` hned po `gh project create`), který
  při zavření issue sám nastaví Status na Done. Podobně „Item added to
  project" sám nastaví nově přidané položky na Todo. Pro položku z Doporučeného pořadí proto po `gh project item-add` nastavit Status Backlog: `gh project item-edit --project-id <ID> --id <item> --field-id <Status> --single-select-option-id c22bd2c7` (sloupec Backlog přibyl 28. 10. 2026). Ruční
  nastavování přes web UI (Project → Settings → Workflows) potřeba
  jen pokud by se v budoucnu chovaly jinak, než se očekává — zatím
  ověřeno funkční přímo přes `gh` CLI, žádný krok navíc.
- Defekty se zakládají formulářem `.github/ISSUE_TEMPLATE/defekt.yml`
  (stupnice a cyklus v `Docs/kvalita/DEFEKTY.md`). Při zavření defektu
  nastavit ručně pole Stav defektu na Uzavřený: vestavěná automatika
  mění jen Status. Defekt se uzavírá až po ověření v produkci.
- **Bezpečnostní nálezy (Dependabot a podobně) ve veřejných issues a komentářích** jen jako balíčky, počty a rozhodnutí
  (opraveno, odloženo s důvodem, zamítnuto), bez závažnosti a verzí oprav, dokud nejsou opravené: repo je veřejné, alerty
  vidí jen správce a zveřejněná závažnost neopravené zranitelnosti ukazuje okno k zneužití (vzor: issue #70).
- **Stav Dependabotu (ověřeno 13. 11. 2026 přes `gh api`):** alerts zapnuté (`vulnerability-alerts` vrací 204), automatické security updates vypnuté (`automated-security-fixes`: `enabled: false`).
- **Alerty se po pushi opravy zavírají se zpožděním (minuty):** nejdřív ověřit graf závislostí
  (`gh api repos/Akimto01/Kulturni_radar/dependency-graph/sbom`), že obsahuje novou verzi, pak stav alertů (16. 11. 2026).
- **Konvence pro `navrh-session.py` (psát záměrně):**
  - **Závislost:** „až po #N“ (i „(až po #N)“, „až po dokončení [#N]“) v řádku BACKLOG.md nebo v těle issue znamená, že issue čeká na #N;
    dokud je #N otevřené, návrh session issue nenavrhne a vypíše ho v seznamu „Blokováno“. Pro čekání na termín závislost nepoužívat.
    „Až po #N“ blokuje **celé** issue, i když se týká jen jednoho bodu checklistu; psát jen při skutečné blokaci, jinak
    „po dokončení #N“ bez slova „až“ (16. 11. 2026 u #80).
  - **Termín:** Termín po dnešku (typicky ověřovačka čekající na běh) znamená „nenavrhovat dřív“, issue skončí v seznamu „Naplánováno na později“.
    Stav defektu „Ověřuje se“ bez Termínu se také nenavrhuje (seznam „Čeká na data“), proto u něj vždy nastavit Termín ověření.
  - **Checklist:** u velkého issue psát odhad do textu položky, např. `- [ ] **1. Úklid** (1,5 až 2 h): …` nebo `(45 min)`; návrh pak nabídne
    první neodškrtnutou položku s horní mezí odhadu místo celého issue. Bez odhadu v položce se nabídne celé issue podle Odhadu (h) na boardu.

Od 27. 10. 2026: milníky = cíle z BACKLOG.md (Cíl 1–4), pole Odhad (h) a Termín. Zpětné uzavřené issues pro dokončenou práci jsou povolené jako dokumentace průběhu (schváleno 27. 10. 2026, poprvé pro v3.43–v3.65); nové nápady mimo Doporučené pořadí zůstávají jen v BACKLOGu (viz pravidlo výše).

Na Vojtově stroji je aktivní účet gh pracovní cermakvoj-tesena (v repu jen READ, bez scope project). Pro práci s issues a boardem používat u každého příkazu GH_TOKEN=$(gh auth token --user Akimto01), globální účet nepřepínat. **Platí i po kompakci kontextu:** shrnutí konverzace pravidlo snadno vypustí a příkaz `gh` pak běží pod pracovním účtem (chybí oprávnění k zápisu a ke scope project). Prefix proto psát u každého `gh` i `git push` znovu, ne spoléhat na dřívější příkaz.

Nastavení pohledů boardu (claude-in-chrome): po kliknutí na „Save view“ GitHub otevře potvrzovací dialog „Save display options … make it the default for everyone“, který se musí potvrdit tlačítkem „Save“ – Escape ho zruší a změna se tiše neuloží (27. 10. 2026 dvakrát). Změny pohledu (visibleFields, groupedBy, sumFields) jdou předvyplnit parametry v URL pohledu, pak stačí uložit. Uložení vždy ověřit znovunačtením čisté URL bez parametrů. V GitHub UI hledat prvky přes find, ne souřadnicemi – okno mění velikost a klik mine.

- **Pilot Claude Code: `--max-turns` se kontroluje až po doběhnutí** (19. 11. 2026, běh 3 #34):
  akce `anthropics/claude-code-action` po překročení limitu označí běh jako failure, i když
  Claude práci dokončil; další kroky se přeskočí a PR nevznikne (57 kroků při limitu 40,
  ~1,14 USD; tehdy se zahodil i artefakt, od běhu 6 vzniká vždy, viz záchrana níže). Limit proto nastavit s rezervou (dnes 80),
  skutečnou brzdou je `timeout-minutes` jobu. Úkoly pro pilot nesou štítek `claude-ready`
  (výběr a výjimky v `Docs/aplikace/PROVOZ.md`, sekce Pilot).
- **Pilot nezapisuje CHANGELOG** (20. 11. 2026, běh 5 #34): záznam navrhne ve shrnutí pod
  nadpisem „Návrh záznamu do CHANGELOGu“. Při review PR z pilotu ho vložit do
  `Docs/CHANGELOG.md` na větvi PR před merge (zápis na začátek souboru z pilotu kolidoval
  s commity na main a patch nešel aplikovat).
- **Záchrana práce z pilotu** (20. 11. 2026, běhy 5 a 6 #34): artefakt `claude-vystup`
  (`zmeny.patch`, `shrnuti.md`) vzniká i u neúspěšného běhu (pád Clauda, testů nebo
  kontrol); PR z takového běhu nevznikne. Postup: stáhnout artefakt do scratchpadu,
  `git checkout -b claude/issue-N-<běh> origin/main`, `git apply --index zmeny.patch`
  (nesedí-li, poslat chybu), u neúspěšného běhu nejdřív opravit příčinu pádu, pak
  commit, push větve a `gh pr create --draft`.
- **AI revize v PR z pilotu** (od 29. 11. 2026, #92): tělo PR má sekci „AI revize (poradní)“
  od OpenAI a Gemini (`.github/scripts/ai-revize.py`, job `revize`). Při review projít nejdřív
  nálezy 2/2, pak 1/2; revize nic neblokuje a nenahrazuje review ani živý běh RF. Nenulový
  počet bezpečnostních nálezů: detail jen lokálně přes `--lokalne` (postup v PROVOZ.md, sekce
  Pilot), do issue ani PR ho nepsat. Prompt pro recenzenty je v `.github/scripts/ai-revize-prompt.md`;
  typický šum v nálezech řešit doplněním sekce „Co nehlásit“, ne filtrováním ve skriptu.
- **Job `revize` se při pádu jobu `claude` nespustí** (29. 11. 2026, #92): má `needs: claude`,
  takže u neúspěšného běhu (pád Clauda, testů nebo kontrol) AI revize nevznikne a zachráněná
  práce z artefaktu ji nemá. Při ruční záchraně počítat s review bez ní.
- **RF proti náhledu větve Cloudflare před merge změn `Index.html`** (29. 11. 2026, PR #93):
  Cloudflare Pages staví náhled každé pushnuté větve. Upravené frontend testy pustit proti němu
  (`RADAR_SITE_URL=https://<větev>.kulturni-radar-294.pages.dev`, lomítka ve jméně větve
  nahrazena pomlčkou), backend zůstává produkční. Po pushi nejdřív počkat na check
  „Cloudflare Pages“ a ověřit, že náhled obsahuje novou funkci (`curl -s <náhled> | grep -c
  <nová funkce>`): běh spuštěný dřív jede proti starému náhledu (PR #93: SKIP podkategorie,
  protože `data-podkat` ještě chyběl). Plný `rf-tests.yml` až po nasazení na produkci.
- **504 u `gh pr merge`** (29. 11. 2026, PR #90): merge mohl na GitHubu proběhnout i přes
  chybu. Nejdřív ověřit `gh pr view N --json state,mergeCommit`; při `MERGED` jen ručně smazat
  vzdálenou větev (`git push origin --delete <větev>`), merge naslepo neopakovat.
- **Dočasná větev pro zkoušku** (např. vynucené selhání) spouští všechna CI, takže mail o pádu
  Node testů nebo RF na ní je očekávaný; větev po zkoušce smazat lokálně i na GitHubu
  (19. 11. 2026, docasne/obnova-34).

# Provozní příručka (runbook)

## Script Properties (Apps Script → Nastavení projektu)

| Vlastnost           | Povinná | Význam |
|---------------------|---------|--------|
| `ANTHROPIC_API_KEY` | ano     | klíč k Anthropic API (`sk-ant-…`) |
| `NTFY_TOPIC`        | ne      | název kanálu ntfy (funguje jako heslo — kdo ho zná, čte i píše) |
| `NOTIFY_EMAIL`      | ne      | adresa pro e-mailové notifikace |

Bez `NTFY_TOPIC`/`NOTIFY_EMAIL` běhy jen zapisují do tabulky.

### Dvě témata ntfy (od 29. 10. 2026)

Název tématu funguje jako heslo, proto jsou témata jen v Script Properties a v GitHub Secrets, nikdy v repu ani v logu.

| Název | Kde | K čemu |
|-------|-----|--------|
| `NTFY_TOPIC` | Script Property appky a GitHub Secret | kanál appky (přehledy akcí, osobní notifikace); RF test „Notifikační kanál ntfy je živý“ čte tento kanál a čeká v něm zprávy appky |
| `NTFY_TOPIC_DEV` | jen GitHub Secret | jen vývojové zprávy z GitHub Actions (`kontrola-projektu.yml`, upozornění na selhání v `rf-tests.yml` a `mutacni-testy.yml`); dokud neexistuje, workflow použijí `NTFY_TOPIC` |

## Triggery (vytváří `setupTriggers()` — spustit po každé změně jejich sestavy)

| Funkce | Kdy | Co dělá | Jak poznat selhání |
|---|---|---|---|
| `onEditInstallable` | při úpravě tabulky | reaguje jen na zaškrtnutí KRITÉRIA!B11, pak spustí mimořádnou kontrolu | notifikace „Mimořádná kontrola selhala“; checkbox B11 zůstane zaškrtnutý |
| `dailyCheck` | denně ~8:00 (okno 8–9) | označí proběhlé akce, zpracuje frontu EMAIL_TIPY, provede denní kontrolu a doplní chybějící souřadnice (od v3.70 až po záznamu a notifikaci a jen do 270 s od startu, #100) | notifikace „Denní kontrola selhala“; chybí-li dnešní záznam v KONTROLÁCH, ohlásí to `watchdogDailyCheck` ve 20:00; od v3.70 poznámka v KONTROLÁCH uvádí časy fází a „Zkráceno časovým rozpočtem“ a tvrdé ukončení limitem 6 min ohlásí další běh („běh ukončen limitem“, notifikace „Běh nedoběhl: denní kontrola“, značka `BEH_DENNI_KONTROLA`), od v3.71 i s poslední fází a časem jejího začátku (`BEH_DENNI_KONTROLA_FAZE`) |
| `sendUserNotifications` | denně ~9:00 (po `dailyCheck`) | pošle uživatelům osobní přehled akcí podle jejich nastavení notifikací (ntfy, e-mail) a zapíše čas posledního odeslání | při chybě pošle notifikaci „Notifikace uživatelům selhaly“ a výjimku propustí (od v3.52, #48), takže ji ukáže i Spuštění v Apps Scriptu; u uživatelů, kterým se neposlalo, log „Notifikace <jméno>: přeskočeno – <důvod>“; suchý běh z menu |
| `weeklyDigest` | pondělí ~7:00 | přehled akcí na 7 dní | notifikace „Týdenní přehled selhal“ |
| `weekendDigest` | čtvrtek ~16:00 | tipy na pátek až neděli, volitelně i na adresu `NOTIFY_EMAIL_VIKEND` | notifikace „Víkendové tipy selhaly“ |
| `updateMista` | 1. den v měsíci ~6:00 | obnova stálých míst a otevíracích dob přes Anthropic API, zapíše řádek „aktualizace stálých míst“ do KONTROL | notifikace „Aktualizace stálých míst selhala“; úspěch hlásí „Stálá místa aktualizována“ |
| `runSelfTest` | neděle ~18:00 | samotest: listy, KRITÉRIA, Script Properties, přítomnost všech triggerů ze `setupTriggers` (konstanta `POTREBNE_TRIGGERY`: `onEditInstallable`, `dailyCheck`, `sendUserNotifications`, `weeklyDigest`, `weekendDigest`, `updateMista`, `runSelfTest`, `watchdogDailyCheck`, `zpracovatSledovanaMesta`, od v3.59 i `prepocitatPocasi`; od v3.52, #48), PŘEHLED, počasí, audit dat, OZNAČENÍ a týdenní report kvality hledání | výsledek vždy přijde jako notifikace „Samotest: OK“ nebo „Samotest: N problémů“; nepřijde-li, samotest neproběhl. Přítomnost triggerů `sendUserNotifications` a `zpracovatSledovanaMesta` nekontroluje |
| `watchdogDailyCheck` | denně ~20:00 | ohlásí, pokud v KONTROLÁCH chybí dnešní záznam denní kontroly | notifikace „Watchdog: denní kontrola dnes neproběhla“; sám při chybě jen zapíše do logu („Watchdog selhal“), bez notifikace |
| `zpracovatSledovanaMesta` | neděle ~20:00 a čtvrtek ~10:00 | tiché doplnění dat sledovaných měst (nejstarší kontrola první, rozpočet 330 s podle délky města od v3.51, město už dnes zpracované se přeskočí); bez notifikace. Počasí od v3.59 nepočítá (#81) | jen v logu: „Sledované město „X“ selhalo“ a „hotovo, zpracováno N z M měst“; stav v KONTROLÁCH (typ „sledované město“, při zastavení rozpočtem „sledovaná města přerušena“); od v3.61 tvrdé ukončení limitem 6 min ohlásí až další běh řádkem „běh ukončen limitem“ a notifikací „Běh nedoběhl: sledovaná města“ (značka `BEH_SLEDOVANA_MESTA` ve Script Properties) |
| `prepocitatPocasi` | neděle ~22:00 a čtvrtek ~11:00 (od v3.59, #81) | přepočet POČASÍ u budoucích akcí, i těch, které sledovaná města právě přidala; sdílí zámek se sledovanými městy (čeká až 30 s); od v3.70 napřed dohledá chybějící souřadnice (nejvýš 30 míst, další místo jen do 120 s) | řádek „aktualizace počasí“ v KONTROLÁCH; při obsazeném zámku jen log „prepocitatPocasi: jiný běh právě probíhá“, počasí přepočítá příští trigger; od v3.61 tvrdé ukončení ohlásí další běh („běh ukončen limitem“, notifikace „Běh nedoběhl: přepočet počasí“, značka `BEH_POCASI`) |
| RF testy v GitHub Actions (`rf-tests.yml`) | neděle 20:20 UTC (cron `20 20 * * 0`), tedy 21:20 SEČ, v létě 22:20 SELČ | API a frontend testy proti produkci | červený běh a při plánovaném běhu notifikace ntfy; GitHub e-maily o selhání plánovaných běhů neposílá |
| Kontrola projektu (`kontrola-projektu.yml`) | denně 6:40 UTC (cron `40 6 * * *`), tedy 7:40 SEČ, 8:40 SELČ; v pondělí týdenní souhrn | čte board, defekty a návrh práce, v pondělí přepíše přehled v issue #52 | notifikace ntfy jen při nálezu (v pondělí vždy); při selhání samotné kontroly (typicky vypršelý `BOARD_READ_TOKEN`) upozornění ntfy |
| Mutační testy (`mutacni-testy.yml`) | sobota 3:40 UTC (cron `40 3 * * 6`), tedy 4:40 SEČ, 5:40 SELČ; kritická sada navíc při změně backendu nebo jeho testů | celý backend bez prahu (~41 min); kritická sada s prahem 95 % | červený běh a u plánovaného běhu notifikace ntfy |

**Čas v GitHub Actions je v UTC a nepřechází na letní čas.** Triggery Apps Scriptu běží v místním čase projektu, takže po změně času (březen, říjen) se jejich souběh s RF během posune o hodinu. Kontrolovat zejména nedělní `zpracovatSledovanaMesta` (okno 20–21 místního času): RF běh má startovat až po něm.

Pozn.: Google denní/týdenní triggery rozprostírá do ±hodinového okna — čas
v notifikaci je směrodatný.

## Menu tabulky „Kulturní radar“

Horní lišta (za Nápovědou); položky se objeví pár vteřin po otevření tabulky.
Spustit kontrolu teď · Označit proběhlé akce · Odstranit duplicity ·
Test notifikací · Týdenní přehled teď · Víkendové tipy teď ·
Aktualizovat stálá místa.

## Notifikační kanály

- **ntfy:** publikace e-mailem na `ntfy-<topic>@ntfy.sh` (SMTP brána).
  HTTP API z Apps Scriptu **nefunguje** — sdílené IP Googlu mají trvale
  vyčerpanou kvótu (429); neřešit tokenem (bezplatný účet limity nepřenáší).
  Těla > ~3,5 kB se pro ntfy automaticky zkracují (plná verze v e-mailu).
- **E-mail:** MailApp z účtu vlastníka skriptu; předmět `[Kulturní radar] …`.
- Selhání běhu se hlásí oběma kanály (`… selhala` + text chyby).

### E-mailové adresy (Cloudflare Email Routing)

Konfigurace žije **jen v dashboardu Cloudflare** (doména kulturniradar.cz → Email Routing), v repu žádná není.

- **`info@kulturniradar.cz`** → Worker `kulturni-radar-email-webhook` (`cloudflare-worker/`):
  přeposlání na osobní Gmail a zároveň zápis do fronty `EMAIL_TIPY`.
- **`podpora@kulturniradar.cz`** → přímé přeposlání na osobní Gmail, bez Workeru (založeno
  16. 11. 2026). Je to veřejný e-mail profilu vývojáře v Google Play; do `EMAIL_TIPY` nechodí.

## Časté situace

| Příznak | Příčina / řešení |
|---|---|
| Položka menu „chybí“ | menu se načítá líně a staví při otevření dokumentu → F5 tabulky, počkat pár vteřin |
| Spuštění z editoru „nic nedělá“ | druhý klik na Spustit zabíjí první běh; čekání na zámek končí tichým návratem → spouštět JEDNOU, ideálně z menu tabulky |
| Checkbox B11 zůstal zaškrtnutý | poslední běh selhal (schválně se nevypíná) → odškrtnout, příčinu ukáže notifikace/Spuštění |
| Zpráva v ntfy jako `attachment.txt` | jen u verzí < 2.6; od 2.6 se dlouhá těla zkracují |
| Denní kontrola „pozdě“ (8:39) | normální — Google okno 8–9 h |
| `#VALUE!` v PŘEHLEDU | viz CHANGELOG „Oprava mimo skript“; vzorce v E4:E7 už jsou opravené |
| Nový profil města | přidat řádek v LOKALITY + zdroje v ZDROJE, přepnout KRITÉRIA!B2, spustit kontrolu a „Aktualizovat stálá místa“ |

## Aliasy velkých akcí (list ALIASY, od v3.66)

Velkou akci na více místech posílá AI pod různými názvy a s různými daty („Vánoce Brno – trhy na Zelném trhu…“, „Brněnské Vánoce (nám. Svobody…)“) a fuzzy shoda je záměrně nespojí. Když se v AKCE objeví takové duplicity, přidej do listu ALIASY řádek: **A Klíčová slova** (slova, která musí být v názvu všechna; `*` na konci znamená „začíná na“, např. `vánoce brn*`), **B Jednotný název** (např. `Vánoce v Brně`), **C Profil** (prázdné = všechny profily), **D Poznámka**. Porovnává se jen hlavní část názvu bez závorek a bez textu za pomlčkou, takže „LUCIE – koncert (Vánoce Brno)“ alias nedostane. Od dalšího běhu se varianty párují k jednomu řádku (termín řádku zůstává, nepřepisuje se), stávající duplicity se smažou ručně jednou. Pozor na příliš obecná slova: `vánoc*` by chytilo i „Vánoční koncert“. List s hlavičkou `Klíčová slova | Jednotný název | Profil | Poznámka` se zakládá ručně; když chybí, aliasy se nepoužijí.

## Přidání nového sledovaného/domácího města
Kromě přidání řádku do LOKALITY a (u sledovaných měst) do listu SLEDOVANÁ MĚSTA
zkontroluj list AKCE, sloupec Y (Profil lokality) – mělo by na něm NEBÝT
pravidlo ověření dat. Objevilo se tam kdysi samo-odkazující pravidlo
(„Hodnota obsahuje jednu z rozsahu Y2:Y1986" – tedy porovnávalo nový zápis
proti tomu, co už ve sloupci JE, ne proti seznamu měst v LOKALITY). To
znamenalo, že úplně NOVÉ jméno města (nikdy dřív do Y nezapsané) appka
nemohla zapsat – narazila na chybu ověření dat (5. 8. 2026, poprvé u Třince).
Oprava: Data → Ověření dat na libovolné buňce sloupce Y → Odstranit vše.
Appka do tohoto sloupce zapisuje výhradně sama a sama si hlídá platnost
jmen měst (podle LOKALITY) – ruční ověřovací pravidlo na Y je tedy zbytečné
a případná budoucí obnova by měla znovu skončit jeho odstraněním, ne opravou rozsahu.

## Cloudflare Pages (kulturniradar.cz)

Frontend na `kulturniradar.cz` nasazuje Cloudflare Pages po každém `git push`.
Konfigurace žije **jen v dashboardu Cloudflare** (projekt Pages → Settings → Builds),
v repu žádná není (`_redirects`, `_headers` ani `wrangler.toml` pro Pages). Stav k 30. 11. 2026:

- **Build command:**
  `mkdir -p dist && cp apps-script/Index.html dist/index.html && cp apps-script/robots.txt dist/robots.txt && cp apps-script/sitemap.xml dist/sitemap.xml && cp apps-script/favicon.svg dist/favicon.svg && cp -r apps-script/pwa/. dist/`
- **Build output directory:** `dist`

Do 30. 11. 2026 končil příkaz `cp apps-script/pwa/* dist/`: hvězdička nezahrne skryté adresáře
ani podsložky, takže `.well-known/assetlinks.json` (Android TWA, #80) by se na web nedostal.
`cp -r apps-script/pwa/. dist/` zkopíruje celý obsah včetně skrytých adresářů.

Na web se tedy dostanou jen vyjmenované soubory a obsah `apps-script/pwa/`; ostatní soubory
z `apps-script/` (kód backendu, `appsscript.json`) se záměrně nezveřejňují a jejich cesty
vrátí stránku appky (SPA fallback). **Nový statický soubor pro web** patří do
`apps-script/pwa/` (zkopíruje se sám), jinak je nutné ho přidat do build příkazu v dashboardu.
Po pushi ověřit `curl -sI https://kulturniradar.cz/<soubor>`: správný content-type, ne `text/html`.
Soubory v `apps-script/pwa/` clasp do Apps Scriptu nenahrává (nejsou to typy, které Apps Script zná).

## Android (TWA)

Balíček `cz.kulturniradar.app` je Trusted Web Activity: otevře `kulturniradar.cz` na celou
obrazovku bez lišty prohlížeče (issue #80). Generuje ho Bubblewrap 1.28.0 z
`android/twa-manifest.json`. V repu je jen tento manifest a `android/.gitignore`, Gradle
projekt a buildy se generují znovu.

**Sestavení** (ve složce `android/`):

1. `bubblewrap update --skipVersionUpgrade`: z `twa-manifest.json` vygeneruje Gradle
   projekt. Přepínač nechá verzi beze změny; bez něj Bubblewrap zvedne `appVersionCode`,
   což je potřeba u každé nové verze nahrané do Google Play.
2. `bubblewrap build`: vznikne `app-release-signed.apk` (instalace přímo na telefon) a
   `app-release-bundle.aab` (Google Play). Build se ptá na hesla ke klíči.

**Podpisový (upload) klíč:** `%USERPROFILE%\.kulturni-radar\upload.keystore`, alias `upload`
(cesta je v `signingKey` v `twa-manifest.json`), mimo repo. Hesla jsou ve správci hesel, nikdy
v repu ani v chatu. Klíč byl vytvořen `keytool`em, `bubblewrap build` ho sám nevytvoří.
SHA-256 otisk certifikátu upload klíče:
`7E:48:A6:0C:86:BB:4B:20:EF:87:0A:D3:F9:14:5F:DB:9D:02:E7:EF:FE:53:7D:D5:15:A4:50:69:0F:0F:DC:C9`
(ověření bez hesla: `keytool -printcert -jarfile app-release-signed.apk`).

**Digital Asset Links:** `apps-script/pwa/.well-known/assetlinks.json` (relace
`delegate_permission/common.handle_all_urls`, balíček `cz.kulturniradar.app`). Na web ho dostane
build příkaz Pages (`cp -r apps-script/pwa/. dist/`, viz výše). Pole `sha256_cert_fingerprints`
obsahuje dva otisky (od 2. 12. 2026):

- **klíč pro nahrávání** (upload klíč z lokálního keystoru výše): podepisuje ručně instalované
  APK (`app-release-signed.apk`),
- **podpisový klíč aplikace od Googlu** (Play App Signing): Google Play jím znovu podepisuje
  každou instalaci z obchodu. Otisk je v Play Console → Integrita aplikace → Podepisování
  aplikací (úryvek JSON Digital Asset Links):
  `2A:26:C9:CC:97:C9:EB:EA:66:B8:77:67:A4:5A:4F:E5:16:D8:2E:96:63:D7:8A:DE:E2:44:F9:C7:E4:4E:B1:B2`.

Když otisk podpisu nesedí s `assetlinks.json`, appka se otevře s lištou adresy (Custom Tab)
místo celé obrazovky: bez Googlova otisku se to stane každé instalaci z Google Play, bez
otisku upload klíče ručně instalovanému APK. Ověření po nasazení:
`curl -sI https://kulturniradar.cz/.well-known/assetlinks.json` (content-type `application/json`,
ne `text/html` ze SPA fallbacku) a
`https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://kulturniradar.cz&relation=delegate_permission/common.handle_all_urls`.

**Úskalí (30. 11. 2026):**

- Bubblewrap na Windows stahuje 32bitový JDK a Gradle na něm padá na nedostatek paměti
  (`hs_err_pid*.log`). Proto `jdkPath` v `%USERPROFILE%\.bubblewrap\config.json` ukazuje na
  junction `jdk17-x64` na 64bitový Temurin 17: cesta musí být bez mezer, Bubblewrap ji
  necituje.
- `minSdkVersion` 24 kvůli `androidbrowserhelper` 2.8.0.
- `enableNotifications` je `false`, appka web push nepoužívá (notifikace jdou přes ntfy).
- Při chybě podepisování Bubblewrap vypíše celý příkaz včetně hesel: výstup buildu nikam
  nekopírovat ani nevkládat do issue nebo chatu.

## Pilot Claude Code GitHub Action

Workflow `.github/workflows/claude-pilot.yml` (od 18. 11. 2026, issue #82). Spouští se jen ručně: Actions, „Claude pilot (implementace issue)“, Run workflow, číslo issue. Ruční spuštění vyžaduje právo zápisu do repa a workflow navíc odmítne issue, které nezaložil správce repa; komentáře issue nečte. Nic nenasazuje (žádný clasp), merge a nasazení zůstávají ručně.

Dva joby kvůli tokenům. Akce si bere GitHub token ze vstupu `github_token` nebo z `github.token` a ten má Claude k dispozici; skutečnou ochranou jsou proto oprávnění jobu, ne prompt. Job **claude** má jen `contents: read` a `issues: read` a nemá `id-token: write`, takže si akce nevymění token aplikace Claude: Claude upraví soubory, spustí Node testy, workflow testy spustí znovu a změny uloží jako artefakt (diff a shrnutí). Job **pr** jako jediný smí zapisovat a nespouští žádný kód z repa: aplikuje diff, založí větev `claude/issue-N-<běh>`, commit a **draft PR** a do issue napíše odkaz (když Claude nic nezměnil, napíše jen jeho shrnutí). Od běhu 5 (20. 11. 2026, #34) job **pr** aplikuje diff na aktuální `main`, ne na startovní commit běhu: větev ze starého commitu, za kterým se mezitím na `main` změnilo workflow, GitHub odmítne (token nemá právo `workflows`); nesedí-li diff na nový `main`, PR nevznikne a práce zůstane v artefaktu. Od běhu 5 pilot `Docs/CHANGELOG.md` neupravuje: navržený záznam napíše do shrnutí pod nadpis „Návrh záznamu do CHANGELOGu“ a do CHANGELOGu ho vloží review na větvi PR před merge (zápis na začátek souboru koliduje s každým commitem na `main`). Od běhu 6 vzniká artefakt `claude-vystup` i při pádu Clauda nebo kontrol, aby šla práce zachránit ručně (PR z neúspěšného běhu nevznikne, job pr běží jen po úspěchu jobu claude), a prompt zakazuje měnit baseline pojistek kromě snížení metriky, kterou úkol přímo řeší. Limity: 30 min na job s Claudem, `--max-turns 80` (od běhu 3 dřív 40: akce limit kontroluje až po doběhnutí, běh 3 skončil po 57 krocích jako failure a hotová práce se zahodila; skutečnou brzdou je `timeout-minutes` jobu), úzké `--allowedTools`, jeden běh najednou. Od úpravy po 1. běhu (#82) job **claude** po Claudovi spustí stejné kontroly jako `node-tests.yml` (dry run RF, architektura testů, počty, dokumentace, lint s baseline); spadne-li některá, PR nevznikne. Po bězích 9 a 13 (#34, pád v CI na DEPR05) spouští Claude před shrnutím i `kontrola-lintu.py` (nesmí přibýt nález v žádném pravidle), proto se Python s nástroji lintu instaluje už před krokem Claude Code. Nové soubory v repu se vypíší do shrnutí v PR a prompt Claudovi ukládá výstupy nástrojů jen do `RUNNER_TEMP`. Od běhu 2 (#82) job spouští i API smoke proti produkci (`--include smoke --exclude verze`, jen čtecí GET), takže výsledek RF testů doloží workflow, ne shrnutí.

**Poradní AI revize (od 29. 11. 2026, #92):** mezi joby **claude** a **pr** běží job **revize**. Má jen `contents: read` a jako jediný klíče k cizím API (`OPENAI_API_KEY`, `GEMINI_API_KEY`, jen v kroku revize), patch neaplikuje ani nespouští. Nad artefaktem pustí `kontrola-uniku.sh` a při nálezu revizi neodešle; jinak `.github/scripts/ai-revize.py` pošle zadání, shrnutí a diff oběma modelům (modely z proměnných `OPENAI_MODEL` a `GEMINI_MODEL`, bez klíče nebo proměnné se model přeskočí) a souhrn `revize.md` se připojí do těla draft PR (artefakt `ai-revize` s `revize.json`). Při přetížení API (HTTP 429, 500, 502, 503, 504) skript volání dvakrát zopakuje po 15 a 45 s (od 29. 11. 2026, Gemini na bezplatné úrovni vrátil 503); stav v souhrnu pak nese počet pokusů. Job má `continue-on-error`, takže výpadek API nezastaví PR; job **pr** běží po úspěchu jobu claude bez ohledu na revizi a ruční zrušení běhu PR nevytvoří (`!cancelled()`). Bezpečnostní nálezy jsou v PR, JSON i logu jen jako počet, detail jen lokálně přes `--lokalne`. Jednorázové nastavení AI revize (dělá Vojta, klíče nikdy do chatu ani do repa): (1) **OpenAI:** na platform.openai.com (API má samostatné účtování, předplatné ChatGPT se na něj nevztahuje) dobít malý kredit, v Limits nastavit **měsíční limit útraty** (např. 5 USD; běh revize stojí řádově centy) a vytvořit API klíč; (2) **Gemini:** na aistudio.google.com vytvořit API klíč. Bezplatná úroveň Gemini API smí data použít k tréninku: **vědomé rozhodnutí 28. 11. 2026**, u veřejného repa přijatelné (posílá se jen diff, zadání a shrnutí, které jsou veřejné stejně); (3) v Settings → Secrets and variables → Actions secrets `OPENAI_API_KEY` a `GEMINI_API_KEY` a v záložce Variables `OPENAI_MODEL` a `GEMINI_MODEL` s přesným ID modelu z konzole dané firmy (středně drahý model, ne vlajková loď; výměna modelu = jen změna proměnné). Bez klíče nebo proměnné se model přeskočí a PR vznikne dál.

**Jak číst revizi v PR:** nahoře verdikty obou modelů, pak tabulka seřazená podle shody (2/2 = oba modely našly totéž, silnější signál) a závažnosti; „nejistý“ = model sám uvedl nízkou jistotu. Revize je poradní, rozhoduje review. Je-li v souhrnu nenulový počet bezpečnostních nálezů, detail se nepublikuje: stáhnout artefakt `claude-vystup` a pustit lokálně `OPENAI_API_KEY=… GEMINI_API_KEY=… OPENAI_MODEL=… GEMINI_MODEL=… python .github/scripts/ai-revize.py --artefakt <složka> --vystup <dočasná složka> --lokalne` (nový běh modelů, detail jen na obrazovce). Artefakt `ai-revize` (`revize.json`) slouží k pozdějšímu vyhodnocení, který model nachází skutečné chyby a který šum.

Jednorázové nastavení (dělá Vojta): (1) secret `CLAUDE_CODE_OAUTH_TOKEN` v Settings → Secrets and variables → Actions, vygenerovaný příkazem `claude setup-token` (čerpá z předplatného, ne z API klíče appky, který je ve Script Properties s měsíčním limitem); místo něj jde použít samostatný API klíč jako `ANTHROPIC_API_KEY` a ve workflow vstup `anthropic_api_key`; (2) v Settings → Actions → General → Workflow permissions povolit „Allow GitHub Actions to create and approve pull requests“, jinak job pr selže. Aplikace Claude pro GitHub potřeba není. PR založený tokenem workflow nespouští CI automaticky (pravidlo GitHubu), CI na PR jde pustit ručně.

**Výběr úkolů (rozhodnutí 19. 11. 2026, #82):** úkoly vhodné pro pilot nesou štítek `claude-ready`. Pilot se dál spouští ručně (Run workflow, číslo issue), klidně několik úkolů za večer; review a ověření dělá Vojta s Claude Code. Štítek nedávat na úkoly, které mění `.github/workflows/` (token workflow je nesmí pushnout), potřebují data z produkce nebo rozhodnutí, nebo mění Apps Script bez Node testů. Noční cron je odložený: úzkým hrdlem je review, ne psaní; zvážit po dalších zhruba pěti bězích bez větších nálezů. Bilance 18.–19. 11.: 4 běhy, 3 mergnuté PR (#83, #84, #85), 1 běh spadl na limitu kroků; každý pod 5 min, odhad ~1 USD.

## Diagnostika

1. **Spuštění** (Apps Script) — stav, délka, po rozkliknutí Logger výstup.
2. **KONTROLY** — auditní řádek každého běhu (typ, počty, vykonavatel).
3. **Test notifikací** z menu — ověří doručovací cestu bez API běhu.

## Bezpečnost

- API klíč a topic jen ve Script Properties — nikdy do kódu ani do repa.
- Kanál ntfy je veřejný pro znalce názvu → držet název v tajnosti,
  případně jednou za čas obměnit (properties + odběry v telefonech).

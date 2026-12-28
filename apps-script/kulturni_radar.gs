/**
 * KULTURNÍ RADAR – automatizace (Apps Script)
 * ============================================
 * Verze: 3.71 (28. 12. 2026) – hlášení nedoběhlé denní kontroly uvádí poslední fázi běhu (#100)
 * (předchozí: 3.70 – časový rozpočet kontroly: záznam a notifikace před souřadnicemi, zbytek souřadnic doběhne později (#100))
 *
 * Co skript dělá:
 *  - Mimořádná kontrola: instalovatelný onEdit trigger hlídá KRITÉRIA!B11.
 *    Po zaškrtnutí spustí hledání přes Anthropic API (web search), zapíše
 *    výsledky do AKCE, přidá řádek do KONTROL, vyplní B12, odškrtne B11
 *    a pošle notifikaci (ntfy + volitelně e-mail).
 *  - Denní kontrola: časový trigger (~8:00) provede totéž v denním režimu
 *    a navíc označí skončené akce jako "proběhlo".
 *  - Menu "Kulturní radar" v tabulce pro ruční spuštění.
 *
 * Zásady (dle dohodnutých pravidel tabulky):
 *  - Zapisuje se POUZE do sloupců A:V, Y a Z listu AKCE. W:X (vzorce) se
 *    nedotýká. Z se zapisuje jen výjimečně (viz níže).
 *  - Deduplikace: profil + datum od + název + místo (normalizovaně) + ID.
 *  - Akce jiných profilů se nemění. Akce se nemažou (jen stav proběhlo/zrušeno).
 *  - Každý běh se zaloguje do KONTROL vč. sloupce "Vykonavatel".
 *
 * NASTAVENÍ (jednorázově):
 *  1. Rozšíření → Apps Script → vložit tento soubor.
 *  2. Project Settings → Script Properties → přidat:
 *       ANTHROPIC_API_KEY  = sk-ant-...          (povinné)
 *       NTFY_TOPIC         = nazev-kanalu        (volitelné, push přes ntfy.sh)
 *       NOTIFY_EMAIL       = adresa@example.com  (volitelné, e-mail navíc)
 *       NOTIFY_EMAIL_VIKEND = dalsi@example.com  (volitelné, jen k Víkendovým tipům navíc)
 *       EMAIL_WEBHOOK_TOKEN = nahodny-token       (volitelné, viz apiEmailTip_ – sdílený
 *                              secret s Cloudflare Email Workerem, NENÍ totéž co WEB_TOKEN)
 *  3. Spustit funkci setupTriggers() (a autorizovat oprávnění).
 */

// ---------------------------------------------------------------------------
// KONSTANTY
// ---------------------------------------------------------------------------

const SHEET = {
  KRITERIA: 'KRITÉRIA',
  LOKALITY: 'LOKALITY',
  AKCE: 'AKCE',
  ZDROJE: 'ZDROJE',
  KONTROLY: 'KONTROLY',
  MISTA: 'MÍSTA',
  PREHLED: 'PŘEHLED',
  OZNACENI: 'OZNAČENÍ',
  SOURADNICE: 'SOUŘADNICE',
  SLEDOVANA_MESTA: 'SLEDOVANÁ MĚSTA',
  UZIVATELE: 'UŽIVATELÉ',
  POCASI: 'POČASÍ',
  EMAIL_TIPY: 'EMAIL_TIPY',
  NAVRH_DUPLICIT: 'NÁVRH DUPLICIT',
  ALIASY: 'ALIASY',
};

const KRIT = {           // adresy v listu KRITÉRIA
  PROFIL: 'B2',
  DOJEZD: 'B3',
  HORIZONT: 'B4',
  KATEGORIE: 'B5',
  MALE_AKCE: 'B6',
  DETSKE: 'B7',
  ZEME: 'B8',
  JAZYK: 'B9',
  CHECKBOX: 'B11',       // Spustit mimořádnou kontrolu
  POSLEDNI: 'B12',       // Poslední mimořádná kontrola
};

const AKCE_COLS = 25;    // A..Y
const AKCE_WRITE_AV = 22; // A..V
const COL_Y = 25;        // Profil lokality
/** v3.41: audit log fuzzy sloučení v upsertEvents_ (viz BACKLOG.md,
 *  "K PROŠETŘENÍ" – upsertEvents_ tiše přepisuje řádek při fuzzy shodě
 *  názvu, bez stopy). Mimo AKCE_COLS/AKCE_WRITE_AV záměrně – čte/zapisuje
 *  se jen adresovaně, stejně jako COL_Y, nikdy se nečte do "existing"
 *  pole ani neposílá do apiEvents_ (ten čte přesně AKCE_COLS sloupců). */
const COL_Z = 26;

const VERZE = '3.71';       // jediný zdroj pravdy – hlásí se v ?api=meta
// v3.47: Sonnet 5.5 pro VŠECHNY běhy. Sonnet 4.6 je legacy a dražší ($3/$15
// vs. $2/$10 za MTok). Haiku pro denní kontrolu (v3.27) ukončen: v září 25
// z 30 běhů vrátilo 0 akcí, v říjnu 10 z 26 (viz CHANGELOG v3.47).
const ANTHROPIC_MODEL = 'claude-sonnet-5-5';

/** v3.47: ceny modelů v USD za milion tokenů [vstup, výstup] pro odhad ceny
 *  běhu v týdenním reportu. Zdroj: ceník Anthropic (říjen 2026) – při změně
 *  ceníku aktualizovat. Webové vyhledávání se účtuje zvlášť a v odhadu NENÍ. */
const CENY_MODELU_USD_MTOK = {
  'claude-sonnet-5-5': [2, 10],
  'claude-opus-5-5': [4, 20],
  'claude-sonnet-4-6': [3, 15],
  'claude-haiku-4-5': [1, 5],
};
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const WEB_COOLDOWN_MS = 10 * 60 * 1000;  // min. rozestup mezi web-spuštěnými kontrolami
const MAX_WEB_SEARCHES = 3;  // v3.6: úspora kreditů (bývalo 5)
// v3.55 (#72): měsíční aktualizace stálých míst ověřuje otevírací dobu až 20
// známých míst; se 3 vyhledáváními 16. 11. 2026 většinu jen odhadla
// („NEOVĚŘENO …“). Běží jednou měsíčně, vyšší limit stojí řádově desítky centů.
const MAX_WEB_SEARCHES_MISTA = 12;

const KONTAKT_EMAIL = 'info@kulturniradar.cz';
const KONTAKT_ZPRAVA_MAX = 2000;        // znaků – proti zneužití formuláře
const KONTAKT_COOLDOWN_MS = 30 * 1000;  // stejný duch jako WEB_COOLDOWN_MS, jen kratší (kontaktní formulář, ne AI dotaz)

const EMAIL_TIP_TEXT_MAX = 5000;   // v3.29: znaků – stejný duch jako KONTAKT_ZPRAVA_MAX, jen vyšší
                                    // strop (mail bývá delší než ruční zpráva – podpis, citované vlákno)

/** v3.28: Slovník podkategorií per hlavní kategorie – jediný zdroj pravdy,
 *  ze kterého se skládá jak `enum` v REPORT_TOOL, tak text instrukce pro AI
 *  (viz callAnthropic_). Frontend tenhle slovník nepotřebuje – druhou úroveň
 *  chipů skládá přímo z `podkategorie` polí už validovaných/vrácených akcí
 *  (viz readEventsApi_), ne z vlastní kopie seznamu.
 *  "folklor" je záměrně vynechaný – jeho podkategorie (folklorní region) se
 *  neurčuje přes AI, ale programově z profilu (viz folklorniRegion_). */
const PODKATEGORIE_SLOVNIK = {
  'koncerty': ['klasika', 'pop/rock', 'jazz/blues', 'dechovka/lidovka', 'elektronika/DJ'],
  'divadlo': ['činohra', 'loutky', 'muzikál/opereta', 'tanec/balet'],
  'festivaly': ['hudební', 'filmový', 'gastro', 'dětský'],
  'výstavy': ['malba/socha', 'fotografie', 'historie/technika', 'multimédia/interaktivní'],
  'historické slavnosti': ['řemesla', 'bitvy/rekonstrukce', 'noční prohlídky'],
  'vinařské/gastro kulturní akce': ['víno', 'pivo', 'farmářské trhy'],
  'jarmarky': ['vánoční/velikonoční', 'řemeslné', 'farmářské'],
  'netradiční kulturní akce': ['street art', 'experimentální', 'jiné'],
};

/** PURE: plochý seznam všech povolených podkategorií napříč PODKATEGORIE_SLOVNIK
 *  (pro `enum` v REPORT_TOOL a pro validaci při čtení – viz readEventsApi_). */
function vsechnyPodkategorie_() {
  return Object.keys(PODKATEGORIE_SLOVNIK).reduce((acc, k) => acc.concat(PODKATEGORIE_SLOVNIK[k]), []);
}

/** Nástroj, kterým model odevzdává výsledky – API garantuje validní strukturu. */
const REPORT_TOOL = {
  name: 'report_events',
  description: 'Odevzdání finálního seznamu nalezených kulturních akcí. Zavolej PRÁVĚ JEDNOU na konci hledání s kompletním seznamem (events = []; pokud nic nenalezeno).',
  input_schema: {
    type: 'object',
    properties: {
      events: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' }, datum_od: { type: 'string' }, datum_do: { type: 'string' },
            cas: { type: 'string' }, nazev: { type: 'string' }, misto: { type: 'string' },
            obec: { type: 'string' }, dojezd: { type: 'string' }, kategorie: { type: 'string' },
            podkategorie: { type: 'array', items: { type: 'string', enum: vsechnyPodkategorie_() } },
            cena: { type: 'string' }, popis: { type: 'string' },
            skore: { type: 'number' }, stav: { type: 'string' }, primarni_zdroj: { type: 'string' },
            url: { type: 'string' }, dalsi_zdroj: { type: 'string' }, poznamka: { type: 'string' },
          },
          required: ['id', 'datum_od', 'nazev', 'misto', 'obec', 'kategorie', 'stav'],
        },
      },
    },
    required: ['events'],
  },
};

/** Nástroj pro odevzdání stálých míst (zoo, science centra, hrady…). */
const REPORT_PLACES_TOOL = {
  name: 'report_places',
  description: 'Odevzdání seznamu stálých atrakcí. Zavolej PRÁVĚ JEDNOU na konci hledání s kompletním seznamem (places = []; pokud nic).',
  input_schema: {
    type: 'object',
    properties: {
      places: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' }, nazev: { type: 'string' }, typ: { type: 'string' },
            obec: { type: 'string' }, dojezd: { type: 'string' }, oteviraci_doba: { type: 'string' },
            sezonni_poznamka: { type: 'string' }, vstupne: { type: 'string' }, deti: { type: 'string' },
            skore: { type: 'number' }, stav: { type: 'string' }, url: { type: 'string' },
            poznamka: { type: 'string' },
          },
          required: ['id', 'nazev', 'typ', 'obec', 'stav'],
        },
      },
    },
    required: ['places'],
  },
};

// ---------------------------------------------------------------------------
// MENU + TRIGGERY
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// WEB APP – doGet / doPost
// ---------------------------------------------------------------------------

/** v3.68 (#99): text, který /exec vrátí bez parametru api. Appka běží jen na
 *  kulturniradar.cz; /exec je čisté API a HTML stránku záměrně nevrací. */
const EXEC_BEZ_API_TEXT = 'Kulturní radar běží na https://kulturniradar.cz';

/**
 * GET /exec              → text s odkazem na kulturniradar.cz (v3.68, #99: žádná HTML stránka)
 * GET /exec?api=events   → JSON akce
 * GET /exec?api=places   → JSON stálá místa
 * GET /exec?api=meta     → profily, kategorie, poslední kontroly
 * v3.69 (#99): GET ?api=run zrušen (token nepatří do URL, spouští se jen POSTem)
 */
function doGet(e) {
  const api = (e && e.parameter && e.parameter.api) || '';
  const profil = (e && e.parameter && e.parameter.profil) || '';

  if (!api) {
    return ContentService
      .createTextOutput(EXEC_BEZ_API_TEXT)
      .setMimeType(ContentService.MimeType.TEXT);
  }

  let data;
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    // v3.69 (#99): parametr uzivatel se ignoruje; osobní označení jen přes POST 'events' s relací
    if (api === 'events') data = readEventsApi_(ss, profil, (e.parameter && e.parameter.oznacene) === '1', '');
    else if (api === 'places') data = readPlacesApi_(ss, profil);
    else if (api === 'meta') data = readMetaApi_(ss);
    else if (api === 'uzivatele') data = apiSeznamUzivatelu_(ss);   // v3.21: seznam profilů pro statický frontend (jen id+jméno, bez PINů)
    else data = { ok: false, error: 'Neznámý endpoint: ' + api };
  } catch (err) {
    data = { ok: false, error: String(err) };
  }

  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

/** v3.21: směrování POST akcí na API funkce – vyčleněno z doPost kvůli
 *  testovatelnosti (Node testy volají routePost_ přímo se stub ss, bez
 *  ContentService). PIN a token jdou POSTem záměrně: nepatří do URL,
 *  kde by končily v prohlížečové historii a serverových lozích. */
function routePost_(body, ss) {
  const akce = (body && body.akce) || '';
  if (akce === 'run')    return spustKontroluCore_(body.token);
  if (akce === 'login')  return apiPrihlaseniUzivatele_(ss, body.uzivatelId, body.pin);
  if (akce === 'email-tip') return apiEmailTip_(ss, body.token, body.from, body.subject, body.text);
  if (akce === 'kontakt') {
    // v3.69 (#99): profil do mailu jen z platné relace, jinak anonymní (formulář jde i bez přihlášení)
    const overeni = body.relace ? overitRelaci_(ss, body.relace) : null;
    return apiKontakt_(body.jmeno, body.zprava, body.email, overeni && overeni.ok ? overeni.uzivatelId : '');
  }
  if (AKCE_POD_PROFILEM.indexOf(akce) < 0) return { ok: false, error: 'Neznámá akce.' };

  // v3.69 (#99): akce pod profilem jen s platnou relací; uzivatelId z relace,
  // body.uzivatelId se ignoruje.
  const overeni = overitRelaci_(ss, body.relace);
  if (!overeni.ok) return overeni;
  const id = overeni.uzivatelId;
  if (akce === 'events') return readEventsApi_(ss, String(body.profil || ''), !!body.oznacene, id);
  if (akce === 'toggle') return apiToggle_(ss, body.id, body.typ, id);
  if (akce === 'toggle-misto') return apiToggleMisto_(ss, body.misto, body.obec, id);
  if (akce === 'filtry') return apiSetFiltry_(ss, id, body.filtry);
  if (akce === 'set-notifikace') return apiSetNotifikace_(ss, id, body.notifikace);
  if (akce === 'vygenerovat-ntfy-tema') return apiVygenerovatNtfyTema_(ss, id);
  return apiNajdiProUzivatele_(ss, id, body.token);   // 'najdi': relace a navíc WEB_TOKEN
}

/** v3.69 (#99): POST akce, které vyžadují platnou relaci (routePost_). */
const AKCE_POD_PROFILEM = ['events', 'toggle', 'toggle-misto', 'filtry', 'set-notifikace',
  'vygenerovat-ntfy-tema', 'najdi'];

/**
 * POST /exec {akce:'run'|'login'|'events'|'toggle'|'toggle-misto'|'filtry'|
 *   'set-notifikace'|'vygenerovat-ntfy-tema'|'najdi'|'kontakt'|'email-tip', ...} → JSON.
 * v3.69: akce pod profilem nesou `relace` z odpovědi loginu (viz overitRelaci_).
 * v3.21: rozšířeno z původního jen-run na plné API pro statický frontend
 * (GitHub Pages) – google.script.run mimo Apps Script neexistuje.
 */
function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (_) { body = {}; }

  let data;
  try {
    data = routePost_(body, SpreadsheetApp.getActiveSpreadsheet());
  } catch (err) {
    data = { ok: false, error: String(err) };
  }

  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

/** PURE: sériové číslo data ze Sheets (dny od 30. 12. 1899 – buňka bez
 *  datumového formátu) → Date o půlnoci místního času; jinak null.
 *  v3.43: vytaženo z cellText_, ať ho sdílí i parseCzDate_ (dřív ho uměla jen
 *  cellText_, takže web ukazoval hezké „8. 8. 2026“, ale filtr proběhlých akcí,
 *  markPastEvents, počasí, digesty i deduplikace takovou buňku neviděly jako datum). */
function serioveCisloNaDatum_(v) {
  if (typeof v !== 'number' || !(v > 30000 && v < 80000)) return null;
  const d = new Date(1899, 11, 30);
  d.setDate(d.getDate() + Math.floor(v));
  return d;
}

/** Převod hodnoty buňky na text: Date → 'd. M. yyyy'; čas (rok 1899) → 'H:mm'. */
function cellText_(v) {
  const zeSeriovehoCisla = serioveCisloNaDatum_(v);
  if (zeSeriovehoCisla) return formatDateOnly_(zeSeriovehoCisla);
  if (v instanceof Date) {
    if (v.getFullYear() < 1930) {  // Sheets ukládá samotný čas jako datum r. 1899
      return Utilities.formatDate(v, Session.getScriptTimeZone(), 'H:mm');
    }
    return formatDateOnly_(v);
  }
  return String(v == null ? '' : v).trim();
}

/** v3.28: PURE – folklorní region se u kategorie "folklor" neurčuje přes AI
 *  (kulturně-geografický pojem, který appka odvodí spolehlivěji z profilu
 *  než by AI odhadla), ale programově z aktivního profilu hledání. */
function folklorniRegion_(profil) {
  const p = norm_(profil);
  if (p === 'brno') return 'Slovácko/Podluží';
  if (p === 'zlín') return 'Valašsko/Luhačovicko';
  if (p === 'olomouc') return 'Haná';
  return 'jiný region';
}

/** v3.28: PURE – sestaví pole podkategorií pro jednu akci. U kategorie
 *  "folklor" ignoruje sloupec J úplně (AI ho pro folklor vůbec neřeší, viz
 *  callAnthropic_) a použije folklorniRegion_ místo něj – i pro akce
 *  kombinující folklor s jinou kategorií (vědomé zjednodušení, viz diskuze
 *  k v3.28: kombinace je řídká a AI stejně není instruovaná, aby v takovém
 *  případě vybírala podkategorie správně). Pro ostatní akce filtruje
 *  hodnoty ze sloupce J proti PODKATEGORIE_SLOVNIK – stará/nekonzistentní
 *  data (volný text bez instrukce, viz ověření 20. 8. 2026) se tiše zahodí. */
function vypoctiPodkategorii_(kategoriePole, podkategorieText, profil) {
  if ((kategoriePole || []).indexOf('folklor') !== -1) return [folklorniRegion_(profil)];
  const povolene = new Set(vsechnyPodkategorie_());
  return String(podkategorieText || '').split(';').map(s => s.trim()).filter(s => s && povolene.has(s));
}

/** PURE: rozhodne, zda akce patří do výsledku apiEvents. Normální okno = ne
 *  proběhlé, ne staré (mimo „zrušeno", které se ukazuje vždy jako info).
 *  Označené akce (oblibene/navstiveno) smí projít i mimo toto okno, ale JEN
 *  když volající o to výslovně požádal (zahrnoutOznacene) – jinak zůstávají
 *  skryté jako neoznačené staré akce (v3.9 filtr, v3.10 vytažen do funkce). */
function zahrnoutAkciDoVysledku_(stav, datumOd, dnes, zahrnoutOznacene, jeOznaceno) {
  const smiVyjimku = !!zahrnoutOznacene && !!jeOznaceno;
  if (stav === 'proběhlo' && !smiVyjimku) return false;
  if (datumOd && datumOd < dnes && stav !== 'zrušeno' && !smiVyjimku) return false;
  return true;
}

// ---------------------------------------------------------------------------
// CACHE pro apiEvents (v3.26) – krátkodobá cache přes CacheService, aby se
// při KAŽDÉM volání nečetly celé 4 listy (AKCE/OZNAČENÍ/SOUŘADNICE/POČASÍ).
// Zjištěno 8. 8. 2026 diagnostikou: apiEvents byl dominantní část 6–10s
// čekání při přihlášení (viz SKILL.md, diagnostika rychlosti). Fail-open:
// jakákoli chyba CacheService (výpadek, kvóta, moc velká položka) spadne
// zpět na normální čtení ze Sheets – cache nikdy nesmí shodit apiEvents.
// ---------------------------------------------------------------------------

const EVENTS_CACHE_TTL_S = 45;               // 30–60s – kompromis rychlost/čerstvost dat
const EVENTS_CACHE_VERZE_KLIC = 'events_cache_verze';

/** PURE: sestaví klíč cache pro apiEvents – zahrnuje verzi (invalidace při
 *  zápisu), profil i uživatele (ať se nesmíchají data různých lidí/měst) a
 *  zahrnoutOznacene (mění obsah odpovědi, viz zahrnoutAkciDoVysledku_). */
function sestavKlicCacheEventu_(verze, profil, uzivatelId, zahrnoutOznacene) {
  return 'events_v' + verze + '_' + norm_(profil) + '_' + norm_(uzivatelId) + '_' + (zahrnoutOznacene ? '1' : '0');
}

/** Aktuální "verze" cache apiEvents – součást klíče. Fail-open: chyba
 *  CacheService → '0' (chová se, jako by cache nebyla, ne pád). */
function ziskatVerziCacheEventu_() {
  try {
    return CacheService.getScriptCache().get(EVENTS_CACHE_VERZE_KLIC) || '0';
  } catch (e) {
    return '0';
  }
}

/** Posune verzi cache apiEvents – volat po KAŽDÉM zápisu, který mění data,
 *  jež apiEvents vrací (AKCE/OZNAČENÍ/SOUŘADNICE/POČASÍ). Staré položky se
 *  nemažou explicitně – s jinou verzí v klíči už nejsou dosažitelné a samy
 *  vyexpirují přes TTL. Fail-open: chyba tady nesmí shodit volající zápis. */
function invalidovatCacheEventu_() {
  try {
    CacheService.getScriptCache().put(EVENTS_CACHE_VERZE_KLIC, String(Date.now()), 6 * 60 * 60);
  } catch (e) { Logger.log('invalidovatCacheEventu_ selhalo (fail-open): ' + e); }
}

/** Načte cachovanou odpověď apiEvents, nebo null (miss i chyba CacheService
 *  – fail-open, volající pak čte normálně ze Sheets). */
function nactiZCacheEventu_(klic) {
  try {
    const hodnota = CacheService.getScriptCache().get(klic);
    return hodnota ? JSON.parse(hodnota) : null;
  } catch (e) {
    return null;
  }
}

/** Uloží odpověď apiEvents do cache s TTL. Fail-open: chyba (výpadek,
 *  překročená kvóta/velikost položky) se jen zaloguje, nikdy nevyhodí. */
function ulozitDoCacheEventu_(klic, hodnota) {
  try {
    CacheService.getScriptCache().put(klic, JSON.stringify(hodnota), EVENTS_CACHE_TTL_S);
  } catch (e) { Logger.log('ulozitDoCacheEventu_ selhalo (fail-open): ' + e); }
}

/** API: akce profilu v databázi (neprobíhající, přijde – nebo označené, viz zahrnoutOznacene).
 *  uzivatelId: ID přihlášeného uživatelského profilu – oblíbené/navštívené jsou
 *  od v3.20 osobní, takže bez přihlášení (uzivatelId = '') vyjdou vždy false/''. */
function readEventsApi_(ss, profilParam, zahrnoutOznacene, uzivatelId) {
  const krit = ss.getSheetByName(SHEET.KRITERIA);
  const aktivniProfil = krit ? String(krit.getRange(KRIT.PROFIL).getValue()).trim() : '';
  const profil = profilParam || aktivniProfil;

  const cacheKlic = sestavKlicCacheEventu_(ziskatVerziCacheEventu_(), profil, uzivatelId, zahrnoutOznacene);
  const zCache = nactiZCacheEventu_(cacheKlic);
  if (zCache) return zCache;

  const sh = ss.getSheetByName(SHEET.AKCE);
  const lastRow = sh ? sh.getLastRow() : 1;
  if (lastRow < 2) {
    const prazdnyVysledek = { ok: true, profil, akce: [] };
    ulozitDoCacheEventu_(cacheKlic, prazdnyVysledek);
    return prazdnyVysledek;
  }

  const data = sh.getRange(2, 1, lastRow - 1, AKCE_COLS).getValues();
  const dnes = new Date(); dnes.setHours(0, 0, 0, 0);
  const rowsTohotoUzivatele = uzivatelId ? readOznaceni_(ss).filter(r => r.uzivatel === uzivatelId) : [];
  const oznaceniMapa = oznaceniMapy_(rowsTohotoUzivatele);
  const mistaOblibenaSada = oblibenaMistaSety_(rowsTohotoUzivatele);   // v3.26
  const souradniceMapa = souradniceMapy_(readSouradnice_(ss));
  const pocasiMapa = pocasiMapy_(readPocasi_(ss));
  const akce = [];

  data.forEach(row => {
    if (norm_(row[24]) !== norm_(profil)) return;
    const id = String(row[0] || '');
    const oznaceni = oznaceniMapa.get(id) || { oblibene: false, navstivenoDne: null };
    const jeOznaceno = oznaceni.oblibene || !!oznaceni.navstivenoDne;
    const stav = norm_(row[13]);
    const datumOd = parseCzDate_(row[1]);
    if (!datumOd) return;   // v3.48: bez rozpoznatelného data (např. „neuvedeno“) na web nepatří
    if (!zahrnoutAkciDoVysledku_(stav, datumOd, dnes, zahrnoutOznacene, jeOznaceno)) return;
    const klicMista = klicSouradnic_(row[5], row[6]);
    const souradnice = souradniceMapa.get(klicMista) || null;
    const pocasi = pocasiMapa.get(id);
    const kategoriePole = String(row[8] || '').split(';').map(k => k.trim()).filter(Boolean);
    akce.push({
      id,
      nazev: String(row[4] || ''),
      datumOd: cellText_(row[1]),
      datumDo: cellText_(row[2]),
      cas: cellText_(row[3]),
      misto: String(row[5] || ''),
      obec: String(row[6] || ''),
      kategorie: kategoriePole,
      podkategorie: vypoctiPodkategorii_(kategoriePole, row[9], profil),   // v3.28
      cena: String(row[10] || ''),
      popis: String(row[11] || ''),
      skore: Number(row[12]) || 0,
      stav: String(row[13] || ''),
      dojezd: String(row[7] || ''),
      url: String(row[19] || ''),
      oblibene: oznaceni.oblibene,
      navstivenoDne: oznaceni.navstivenoDne || '',
      mistoOblibene: mistaOblibenaSada.has(klicMista),   // v3.26
      lat: souradnice ? souradnice.lat : null,
      lng: souradnice ? souradnice.lng : null,
      pocasi: pocasi ? { stav: pocasi.stav, kod: pocasi.kod, teplota: pocasi.teplota } : { stav: 'NA', kod: '', teplota: '' },
    });
  });

  akce.sort((a, b) => {
    const ka = dateKey_(a.datumOd), kb = dateKey_(b.datumOd);
    return ka < kb ? -1 : ka > kb ? 1 : b.skore - a.skore;
  });
  const vysledek = { ok: true, generovano: formatDate_(new Date()), profil, akce };
  ulozitDoCacheEventu_(cacheKlic, vysledek);
  return vysledek;
}

/** API: stálá místa profilu. */
function readPlacesApi_(ss, profilParam) {
  const krit = ss.getSheetByName(SHEET.KRITERIA);
  const aktivniProfil = krit ? String(krit.getRange(KRIT.PROFIL).getValue()).trim() : '';
  const profil = profilParam || aktivniProfil;
  const mista = readMista_(ss, profil);
  return { ok: true, profil, mista };
}

/** API: metadata (profily, kategorie z KRITÉRIÍ, poslední kontroly, verze). */
function readMetaApi_(ss) {
  // Profily z LOKALIT
  const lok = ss.getSheetByName(SHEET.LOKALITY);
  const profily = [];
  if (lok && lok.getLastRow() > 1) {
    lok.getRange(2, 2, lok.getLastRow() - 1, 7).getValues().forEach(row => {
      const p = String(row[0] || '').trim();
      if (p) profily.push({ profil: p, kraj: String(row[1] || ''), posledniKontrola: cellTextCas_(row[6]) });
    });
  }

  // Aktivní profil + kategorie z KRITÉRIÍ
  const krit = ss.getSheetByName(SHEET.KRITERIA);
  const aktivniProfil = krit ? String(krit.getRange(KRIT.PROFIL).getValue()).trim() : '';
  const katString = krit ? String(krit.getRange(KRIT.KATEGORIE).getValue()) : '';
  const kategorie = katString.split(';').map(k => k.trim()).filter(Boolean);

  // Poslední kontrola z KONTROL
  let posledniKontrola = '';
  const kon = ss.getSheetByName(SHEET.KONTROLY);
  if (kon && kon.getLastRow() > 1) {
    const lastVal = kon.getRange(kon.getLastRow(), 1).getValue();
    posledniKontrola = formatDate_(lastVal instanceof Date ? lastVal : new Date(lastVal));
  }

  return { ok: true, aktivniProfil, profily, kategorie, posledniKontrola, verze: VERZE };
}

/** Sdílené jádro spouštění z webu: token → cooldown → asynchronní trigger. */
function spustKontroluCore_(tok) {
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('WEB_TOKEN');
  if (!token || tok !== token) return { ok: false, error: 'Neplatný token.' };
  const posledni = Number(props.getProperty('WEB_LAST_RUN') || 0);
  if (Date.now() - posledni < WEB_COOLDOWN_MS) return { ok: false, error: 'Kontrola právě proběhla, zkus za chvíli.' };
  props.setProperty('WEB_LAST_RUN', String(Date.now()));
  ScriptApp.newTrigger('menuRunNow').timeBased().after(1000).create();
  return { ok: true, zprava: 'Kontrola spuštěna. Výsledek přijde notifikací.' };
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Kulturní radar')
    .addItem('Spustit kontrolu teď', 'menuRunNow')
    .addItem('Označit proběhlé akce', 'markPastEvents')
    .addItem('Najít možné duplicity', 'menuNavrhniDuplicity_')
    .addItem('Smazat potvrzené duplicity', 'menuSmazatPotvrzeneDuplicity_')
    .addItem('Test notifikací', 'testNtfy')
    .addItem('Notifikace: suchý běh (test)', 'sendUserNotificationsDryRun_')
    .addSeparator()
    .addItem('Týdenní přehled teď', 'weeklyDigest')
    .addItem('Víkendové tipy teď', 'weekendDigest')
    .addItem('Aktualizovat stálá místa', 'updateMista')
    .addItem('Doplnit souřadnice (jednorázově)', 'doplnitSouradniceZpetne')
    .addItem('Sledovaná města teď', 'zpracovatSledovanaMesta')
    .addItem('Počasí teď', 'prepocitatPocasi')
    .addSeparator()
    .addItem('Samotest', 'runSelfTest')
    .addSeparator()
    .addItem('Nastavit uživatelské profily (jednorázově)', 'migraceUzivatelskeProfily')
    .addItem('Odemknout všechny profily (limit PINu)', 'odemknoutVsechnyProfily')
    .addItem('Přidat sloupec Notifikace do UŽIVATELÉ (jednorázově)', 'migraceNotifikaceSloupec_')
    .addToUi();
}

/** JEDNORÁZOVÁ migrace v3.20: vytvoří list UŽIVATELÉ (prázdné PINy k doplnění
 *  ručně) a VYMAŽE dosavadní sdílený obsah OZNAČENÍ (rozhodnutí 7. 8. 2026 –
 *  stará data byla bez majitele, nedala by se k nikomu spravedlivě přiřadit,
 *  takže se historie oblíbených/navštívených pro všechny profily začíná od
 *  nuly). Bezpečné spustit i opakovaně – UŽIVATELÉ se založí jen když chybí,
 *  existující řádky v UŽIVATELÍCH se nepřepisují.
 *  PIN se do sloupce PIN_hash zapisuje jako hash (viz hashPin_) – po založení
 *  řádků je potřeba každému profilu nastavit PIN ručně přes apiSetFiltry
 *  nebo přímo doplněním hashPin_('1234', Utilities.getUuid()) do buňky. */
function migraceUzivatelskeProfily() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ensureUzivateleSheet_(ss);
  if (sh.getLastRow() < 2) {
    const vychozi = ['vojta', 'manzelka', 'dcera', 'profil4'];
    sh.getRange(2, 1, vychozi.length, UZIVATELE_HLAVICKA.length).setValues(
      vychozi.map(id => [id, '', '', '{}', formatDateOnly_(new Date()), '{}']));
    SpreadsheetApp.getUi().alert(
      'List UŽIVATELÉ založen se 4 prázdnými řádky. Doplň prosím ručně sloupce ' +
      '"Jméno" a PIN – PIN se zapisuje jako hash, ne čitelný text (spusť v editoru ' +
      'nastavPin_("vojta", "1234") pro každý profil, viz komentář u funkce).');
  }
  zapsatOznaceni_(ss, []);
  SpreadsheetApp.getUi().alert('List OZNAČENÍ vymazán – oblíbené a navštívené jsou od teď osobní, historie začíná od nuly pro všechny profily.');
}

/** JEDNORÁZOVÁ migrace v3.30: doplní hlavičku sloupce F ("Notifikace") do
 *  existujícího listu UŽIVATELÉ, pokud tam ještě není – starší produkční
 *  řádky mají jen 5 sloupců, čtení (readUzivatele_) si s chybějícím 6.
 *  sloupcem poradí (prázdný text = notifikace vypnuté), ale samotná
 *  hlavička by bez týhle migrace zůstala prázdná. Bezpečné spustit i
 *  opakovaně – nic nepřepisuje, jen doplní chybějící hlavičku. */
function migraceNotifikaceSloupec_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ensureUzivateleSheet_(ss);
  if (!sh.getRange(1, 6).getValue()) {
    sh.getRange(1, 6).setValue('Notifikace')
      .setFontWeight('bold').setBackground('#4a235a').setFontColor('#ffffff');
  }
  SpreadsheetApp.getUi().alert('Sloupec "Notifikace" v UŽIVATELÍCH připraven – prázdné nastavení ' +
    'znamená notifikace vypnuté, dokud si je uživatel sám nezapne v appce.');
}

/** Pomocná funkce pro ruční nastavení/změnu PINu profilu z editoru Apps Scriptu
 *  (Spustit → nastavPin_ se zadanými argumenty, nebo zavolat z konzole). */
function nastavPin_(uzivatelId, novyPin) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ensureUzivateleSheet_(ss);
  const data = readUzivatele_(ss);
  const idx = data.findIndex(u => u.id === uzivatelId);
  if (idx < 0) throw new Error('profil "' + uzivatelId + '" nenalezen v UŽIVATELÍCH');
  const sul = Utilities.getUuid();
  sh.getRange(idx + 2, 3).setValue(hashPin_(novyPin, sul));
  Logger.log('PIN pro "' + uzivatelId + '" nastaven.');
}

function menuRunNow() {
  runCheck_('mimořádná kontrola (menu)');
}

/** Otestuje doručení notifikací (ntfy + e-mail) bez spouštění kontroly. */
function testNtfy() {
  sendNotification_('Test notifikací – ěščřž',
    'Testovací zpráva z Apps Scriptu (' + formatDate_(new Date()) + '). Pokud ji vidíš, doručování funguje.');
}

/** Spustit JEDNOU ručně z editoru – vytvoří triggery. */
function setupTriggers() {
  // úklid starých triggerů tohoto projektu
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ScriptApp.newTrigger('onEditInstallable')
    .forSpreadsheet(ss)
    .onEdit()
    .create();

  ScriptApp.newTrigger('dailyCheck')
    .timeBased()
    .atHour(8)          // ~8:00 místního času projektu
    .everyDays(1)
    .create();

  // v3.32: notifikace krok D – PO dailyCheck (8:00), ať jsou data v AKCE
  // čerstvá pro digestProUzivatele_ (stejný princip jako sledovaná města
  // před weeklyDigest/weekendDigest níže).
  ScriptApp.newTrigger('sendUserNotifications')
    .timeBased()
    .atHour(9)
    .everyDays(1)
    .create();

  ScriptApp.newTrigger('weeklyDigest')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.MONDAY)
    .atHour(7)
    .create();

  ScriptApp.newTrigger('weekendDigest')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.THURSDAY)
    .atHour(16)
    .create();

  ScriptApp.newTrigger('updateMista')
    .timeBased()
    .onMonthDay(1)
    .atHour(6)
    .create();

  ScriptApp.newTrigger('runSelfTest')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(18)
    .create();

  ScriptApp.newTrigger('watchdogDailyCheck')
    .timeBased()
    .atHour(20)
    .everyDays(1)
    .create();

  // Sledovaná města (v3.16): tiché doplnění dat na pozadí, žádná notifikace.
  // Od v3.22 stejný běh přepočítá i POČASÍ u budoucích akcí (aktualizujPocasi_).
  // Neděle večer – ať jsou data hotová PŘED pondělním týdenním přehledem (7:00).
  ScriptApp.newTrigger('zpracovatSledovanaMesta')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(20)
    .create();

  // Čtvrtek ráno – ať jsou data hotová PŘED víkendovými tipy (16:00).
  ScriptApp.newTrigger('zpracovatSledovanaMesta')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.THURSDAY)
    .atHour(10)
    .create();

  // v3.59 (#81): přepočet POČASÍ samostatně, hodinu až dvě po sledovaných
  // městech (dostanou ho i akce, které města právě přidala) a před přehledy
  // (pondělí 7:00, čtvrtek 16:00). Neděle 22:00 je i po týdenním RF běhu.
  ScriptApp.newTrigger('prepocitatPocasi')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(22)
    .create();

  ScriptApp.newTrigger('prepocitatPocasi')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.THURSDAY)
    .atHour(11)
    .create();

  Logger.log('Triggery vytvořeny: onEdit + denní 8:00 + notifikace uživatelů 9:00 + pondělní přehled 7:00 + čtvrteční tipy 16:00 + měsíční místa + nedělní samotest 18:00 + denní watchdog 20:00 + sledovaná města (neděle 20:00, čtvrtek 10:00) + počasí (neděle 22:00, čtvrtek 11:00).');
}

/** Instalovatelný onEdit – reaguje jen na zaškrtnutí KRITÉRIA!B11. */
function onEditInstallable(e) {
  try {
    if (!e || !e.range) return;
    const sh = e.range.getSheet();
    if (sh.getName() !== SHEET.KRITERIA) return;
    if (e.range.getA1Notation() !== KRIT.CHECKBOX) return;
    if (e.range.getValue() !== true) return;   // zajímá nás jen TRUE
    runCheck_('mimořádná kontrola');
  } catch (err) {
    notifyFail_('Mimořádná kontrola selhala', err);
    throw err;
  }
}

/** Denní běh (časový trigger). */
function dailyCheck() {
  const startMs = Date.now();   // v3.70 (#100): rozpočet se počítá od startu, včetně e-mailových tipů
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    sHlidanimUkonceni_(ss, BEH_DENNI_KONTROLA, 'denní kontrola', () => {
      zapsatFaziBehu_(BEH_DENNI_KONTROLA, 'označení proběhlých akcí');
      markPastEvents();
      // v3.29: fronta EMAIL_TIPY se zpracuje PŘED běžnou kontrolou, ať jsou obě
      // sady výsledků (email-tipy i běžně nalezené akce) v JEDNOM denním
      // reportu (viz runCheck_/notifyOk_) – ne ve dvou samostatných e-mailech.
      zapsatFaziBehu_(BEH_DENNI_KONTROLA, 'e-mailové tipy');
      const emailTipyStats = zpracovatEmailTipy_(ss);
      runCheck_('denní kontrola', emailTipyStats, startMs);
    });
  } catch (err) {
    notifyFail_('Denní kontrola selhala', err);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// HLAVNÍ BĚH
// ---------------------------------------------------------------------------

// v3.70 (#100): 6. 12. 2026 běh skončil na limitu 6 min bez záznamu i notifikace.
// Jistá je jen jeho délka (AI 2:03, pak přes 4 min). Jestli uvázl zápis do AKCE,
// nebo se tvrdým ukončením ztratily zápisy, které Apps Script dávkuje, z dat
// rozhodnout nejde; při dalším výpadku to ukáže fáze běhu (v3.71).
// Další místo se začne dohledávat jen do 270 s od startu, 90 s zbývá na
// doběhnutí posledního.
const KONTROLA_ROZPOCET_MS = 270 * 1000;

/** PURE (v3.70): je kontrola ještě v časovém rozpočtu? */
function jeVRozpoctuKontroly_(uplynuloMs) {
  return uplynuloMs < KONTROLA_ROZPOCET_MS;
}

/** PURE (v3.70): text do poznámky v KONTROLÁCH: délky fází v ms (casy = {ai,
 *  zapis, souradnice, celkem}) a případné zkrácení rozpočtem. */
function sestavPoznamkuCasu_(casy, zkraceno, nedohledano) {
  const s = ms => Math.round(ms / 1000) + ' s';
  return 'Časy: AI ' + s(casy.ai) + ', zápis akcí ' + s(casy.zapis) + ', souřadnice ' + s(casy.souradnice)
    + ', celkem od startu ' + s(casy.celkem) + '.'
    + (zkraceno ? ' Zkráceno časovým rozpočtem, nedohledané souřadnice: ' + nedohledano + '.' : '');
}

/** v3.70: připíše text do poznámky (sloupec K) řádku v KONTROLÁCH. Chyba
 *  nesmí shodit běh, řádek už je zapsaný. */
function doplnitPoznamkuKontroly_(ss, radek, text) {
  try {
    const bunka = ss.getSheetByName(SHEET.KONTROLY).getRange(radek, 11);
    bunka.setValue(bunka.getValue() + ' ' + text);
  } catch (e) { Logger.log('Doplnění poznámky v KONTROLÁCH selhalo: ' + e); }
}

/** v3.70 (#100): poslední a jediná odložitelná část kontroly. Dohledá souřadnice
 *  nálezů a pak až `limitStarsich` starších míst, dokud je běh v rozpočtu, a do
 *  poznámky v KONTROLÁCH připíše časy fází. Společná cache = místo, které
 *  Nominatim nenašel, se v témže běhu nezkouší podruhé. Zbytek dohledá další
 *  denní kontrola nebo prepocitatPocasi. Chyba tady nesmí shodit kontrolu.
 *  beh = { startMs, radek, casy: {ai, zapis}, zkraceno }. */
function doplnitSouradnicePoKontrole_(ss, events, limitStarsich, beh) {
  const t0 = Date.now();
  const nedohledane = new Set();
  try {
    const volby = {
      cache: souradniceMapy_(readSouradnice_(ss)),
      smiPokracovat: () => jeVRozpoctuKontroly_(Date.now() - beh.startMs),
      nedohledane: nedohledane,
    };
    zajistitSouradniceProAkce_(ss, events, volby);
    if (limitStarsich) doplnitChybejiciSouradnice_(ss, limitStarsich, volby);
  } catch (e) { Logger.log('doplnitSouradnicePoKontrole_ selhalo: ' + e); }
  const ted = Date.now();
  const casy = { ai: beh.casy.ai, zapis: beh.casy.zapis, souradnice: ted - t0, celkem: ted - beh.startMs };
  doplnitPoznamkuKontroly_(ss, beh.radek,
    sestavPoznamkuCasu_(casy, beh.zkraceno || nedohledane.size > 0, nedohledane.size));
}

/** v3.29: emailTipyStats je volitelný ({celkem, ok, chyba, nelzeOverit} z
 *  zpracovatEmailTipy_) – jen dailyCheck ho předává, ostatní volání
 *  (mimořádná kontrola, sledovaná města, osobní hledání) ho vynechávají a
 *  notifyOk_ pak sekci s email-tipy do reportu vůbec nepřidá.
 *  v3.70 (#100): startMs = start celého běhu (dailyCheck), jinak začátek
 *  runCheck_. Pořadí: AI, AKCE, KONTROLY, LOKALITY, notifikace a teprve potom
 *  souřadnice (Nominatim), které jediné smí rozpočet zkrátit. */
function runCheck_(typKontroly, emailTipyStats, startMs) {
  const start = startMs === undefined ? Date.now() : startMs;
  // v3.71: fáze jen u denní kontroly, ostatní běhy tvrdé ukončení nehlídají
  const faze = nazev => { if (typKontroly === 'denní kontrola') zapsatFaziBehu_(BEH_DENNI_KONTROLA, nazev); };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    Logger.log('Jiný běh právě probíhá – končím.');
    return;
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const krit = ss.getSheetByName(SHEET.KRITERIA);
  const isMimoradna = typKontroly.indexOf('mimořádná') === 0;

  try {
    // U mimořádné kontroly ověř, že checkbox stále platí (ochrana proti dvojkliku)
    if (isMimoradna && typKontroly === 'mimořádná kontrola' &&
        krit.getRange(KRIT.CHECKBOX).getValue() !== true) {
      return;
    }

    const cfg = readCriteria_(krit);
    const zdroje = readSources_(ss, cfg.profil);
    if (zdroje.length === 0) {
      throw new Error('Pro profil "' + cfg.profil + '" nejsou v ZDROJÍCH žádné zdroje (ani VŠECHNY).');
    }

    faze('AI');
    const tAi = Date.now();
    const events = callAnthropic_(cfg, zdroje, typKontroly);
    faze('zápis do AKCE');
    const tZapis = Date.now();
    const stats = upsertEvents_(ss, cfg, events);
    SpreadsheetApp.flush();   // v3.71: odložené zápisy se provedou (a změří) ještě v téhle fázi
    const casy = { ai: tZapis - tAi, zapis: Date.now() - tZapis };

    faze('zápis do KONTROLY');
    const radek = logKontrola_(ss, typKontroly, cfg, stats, zdroje.length, vyberModelProKontrolu_(typKontroly));
    updateLokalita_(ss, cfg.profil, new Date());

    const now = new Date();
    if (isMimoradna) {
      krit.getRange(KRIT.POSLEDNI).setValue(formatDate_(now));
      krit.getRange(KRIT.CHECKBOX).setValue(false);
    }

    SpreadsheetApp.flush();   // v3.70: tvrdé ukončení později už zápisy neztratí
    faze('notifikace');
    const zkraceno = !jeVRozpoctuKontroly_(Date.now() - start);
    notifyOk_(typKontroly, cfg, stats, now, emailTipyStats, zkraceno);

    faze('souřadnice');
    // v3.44: denní kontrola dohledává i starší místa bez souřadnic
    doplnitSouradnicePoKontrole_(ss, events, typKontroly === 'denní kontrola' ? SOURADNICE_DENNI_LIMIT : 0,
      { startMs: start, radek: radek, casy: casy, zkraceno: zkraceno });
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------------------
// ČTENÍ KRITÉRIÍ A ZDROJŮ
// ---------------------------------------------------------------------------

function readCriteria_(krit) {
  const val = a1 => String(krit.getRange(a1).getDisplayValue()).trim();

  const horizontTxt = val(KRIT.HORIZONT);          // např. "2 týdny"
  const weeks = parseInt(horizontTxt, 10) || 2;
  const from = new Date();
  const to = new Date(from.getTime() + weeks * 7 * 24 * 3600 * 1000);

  return {
    profil: val(KRIT.PROFIL),
    dojezd: val(KRIT.DOJEZD),                      // např. "90 min"
    horizont: horizontTxt,
    kategorie: val(KRIT.KATEGORIE),
    maleAkce: val(KRIT.MALE_AKCE),
    detske: val(KRIT.DETSKE),
    zeme: val(KRIT.ZEME),
    jazyk: val(KRIT.JAZYK) || 'čeština',
    from: from,
    to: to,
    rozsah: formatDateOnly_(from) + '–' + formatDateOnly_(to),
  };
}

function readSources_(ss, profil) {
  const sh = ss.getSheetByName(SHEET.ZDROJE);
  const data = sh.getDataRange().getValues();
  if (data.length < 2) return [];

  const header = data[0].map(h => String(h).toLowerCase());
  const idx = name => header.findIndex(h => h.indexOf(name) !== -1);
  const iNazev = 0;                                // 1. sloupec = název zdroje
  const iUrl = idx('url');
  const iProfil = idx('profil');
  const iPrio = idx('priorita');

  const out = [];
  for (let r = 1; r < data.length; r++) {
    const row = data[r];
    const p = String(row[iProfil] || '').trim();
    if (!p) continue;
    if (p === profil || p.toUpperCase() === 'VŠECHNY') {
      out.push({
        nazev: String(row[iNazev] || '').trim(),
        url: String(row[iUrl] || '').trim(),
        priorita: iPrio >= 0 ? String(row[iPrio] || '').trim() : '',
      });
    }
  }
  return out.filter(z => z.url);
}

// ---------------------------------------------------------------------------
// ANTHROPIC API
// ---------------------------------------------------------------------------

/** v3.27: Haiku experiment (měření kvality 20.–27. 8. 2026) – jen 'denní
 *  kontrola' (automatický ranní trigger) běží na Haiku, všechno ostatní
 *  (mimořádné běhy, osobní hledání, sledovaná města, měsíční místa) zůstává
 *  na Sonnetu. Sdílené mezi callAnthropic_ (posílá požadavek) a voláními
 *  logKontrola_ (zapisuje, který model se skutečně použil), ať se logika
 *  nerozjede na dvou místech. */
function vyberModelProKontrolu_(typKontroly) {
  // v3.47: jeden model pro všechny typy běhů; funkce zůstává jako jediné místo
  // rozhodnutí, kdyby se v budoucnu zase měřilo s jiným modelem.
  return ANTHROPIC_MODEL;
}

// ---------------------------------------------------------------------------
// SPOTŘEBA TOKENŮ (v3.47) – sčítá usage ze všech odpovědí Anthropic API od
// posledního zápisu do KONTROLY. Zápis (logKontrola_ / řádek stálých míst)
// stav přečte a vynuluje („spotřebuje“). Apps Script má globální stav jen
// v rámci jednoho spuštění, takže se nic nepřenáší mezi běhy triggerů.
// ---------------------------------------------------------------------------

let spotrebaApi_ = { vstup: 0, vystup: 0, hledani: 0 };

/** Přičte usage z jedné odpovědi API (data.usage). Chybějící pole = 0. */
function zapocitatSpotrebu_(data) {
  const u = (data && data.usage) || {};
  spotrebaApi_.vstup += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
  spotrebaApi_.vystup += (u.output_tokens || 0);
  spotrebaApi_.hledani += (u.server_tool_use && u.server_tool_use.web_search_requests) || 0;
}

/** Vrátí nasčítanou spotřebu a vynuluje ji. */
function odebratSpotrebu_() {
  const s = spotrebaApi_;
  spotrebaApi_ = { vstup: 0, vystup: 0, hledani: 0 };
  return s;
}

/** v3.29: řádky instrukce pro pole `podkategorie` – identické ve
 *  callAnthropic_ i callAnthropicEmailTip_, vytažené sem, ať se text
 *  nerozjede na dvou místech (viz PODKATEGORIE_SLOVNIK). */
function podkategorieInstrukce_() {
  return [
    'podkategorie = pole 0–3 hodnot, VÝHRADNĚ z tohoto seznamu podle hlavní kategorie akce (jinou hodnotu nepiš):',
    Object.keys(PODKATEGORIE_SLOVNIK).map(k => '  ' + k + ': ' + PODKATEGORIE_SLOVNIK[k].join(', ')).join('\n'),
    'U kategorie "folklor" podkategorii vůbec neurčuj – nech pole prázdné, appka si ji dopočítá sama.',
  ];
}

/** v3.29: sdílené jádro volání Anthropic API s web_search + report_events
 *  nástrojem – smyčka kvůli stop_reason (pause_turn/end_turn) s časovým
 *  rozpočtem (pojistka proti 6min limitu), a záchranné formátovací dovolání,
 *  když model odevzdá nerozparsovatelný text místo volání nástroje. Vytaženo
 *  z callAnthropic_ beze změny chování – sdíleno i s callAnthropicEmailTip_,
 *  ať se retry logika nerozjede na dvou místech. */
function volatAnthropicSTool_(apiKey, model, system, userMsg, maxWebSearches) {
  const basePayload = {
    model: model,
    max_tokens: 16000,
    system: system,
    tools: [
      { type: 'web_search_20250305', name: 'web_search', max_uses: maxWebSearches },
      REPORT_TOOL,
    ],
  };

  const t0 = Date.now();
  let msgs = [{ role: 'user', content: userMsg }];
  let text = '';
  let lastText = '';
  let data = null;
  for (let pokus = 0; pokus < 5; pokus++) {
    const payload = Object.assign({}, basePayload, { messages: msgs });
    const resp = UrlFetchApp.fetch(ANTHROPIC_URL, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true,
    });

    const code = resp.getResponseCode();
    if (code !== 200) {
      throw new Error('Anthropic API vrátilo ' + code + ': ' + resp.getContentText().slice(0, 500));
    }

    data = JSON.parse(resp.getContentText());
    zapocitatSpotrebu_(data);   // v3.47
    lastText = (data.content || [])
      .filter(b => b.type === 'text')
      .map(b => b.text)
      .join('\n');
    text += lastText;

    // Model odevzdal výsledky nástrojem → struktura je garantovaně validní.
    const toolBlock = (data.content || []).find(b => b.type === 'tool_use' && b.name === 'report_events');
    if (toolBlock && toolBlock.input && Array.isArray(toolBlock.input.events)) {
      Logger.log('Výsledky převzaty z nástroje report_events: ' + toolBlock.input.events.length + ' akcí.');
      return toolBlock.input.events;
    }

    if (data.stop_reason === 'pause_turn' && (Date.now() - t0) < 180000) {
      Logger.log('pause_turn – pokračuji v běhu (' + (pokus + 1) + ').');
      msgs = msgs.concat([{ role: 'assistant', content: data.content }]);
      continue;
    }

    if (data.stop_reason === 'end_turn' && (Date.now() - t0) < 180000) {
      // Model skončil textem bez zavolání nástroje → vyžádat odevzdání.
      Logger.log('Model nezavolal nástroj – vyžaduji report_events (' + (pokus + 1) + ').');
      msgs = msgs.concat([
        { role: 'assistant', content: data.content },
        { role: 'user', content: 'Nyní odevzdej nalezené akce PRÁVĚ JEDNÍM zavoláním nástroje report_events.' },
      ]);
      continue;
    }
    break;
  }

  if (data && data.stop_reason === 'max_tokens') {
    Logger.log('POZOR: odpověď byla uříznuta limitem tokenů – pokusím se zachránit kompletní záznamy.');
  }

  // Primárně text POSLEDNÍ odpovědi (tam bývá finální pole), pak celý poskládaný text.
  let events = parseEvents_(lastText) || parseEvents_(text);
  if (!events) {
    // Druhá fáze: model komentoval nebo nedokončil pole → jedno dovolání BEZ web searche,
    // které z textu sestaví čisté JSON pole.
    Logger.log('JSON se nepodařilo naparsovat napřímo – zkouším formátovací dovolání.');
    const fixResp = UrlFetchApp.fetch(ANTHROPIC_URL, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      payload: JSON.stringify({
        model: model,
        max_tokens: 16000,
        system: 'Vrať VÝHRADNĚ platné JSON pole. Žádný jiný text.',
        messages: [{ role: 'user', content:
          'Z následujícího textu sestav kompletní platné JSON pole kulturních akcí ' +
          'se stejnými klíči, jaké text obsahuje (id, datum_od, datum_do, cas, nazev, misto, obec, ' +
          'dojezd, kategorie, podkategorie, cena, popis, skore, stav, primarni_zdroj, url, dalsi_zdroj, poznamka). ' +
          'Neúplné poslední záznamy vynech. Pokud žádné akce nejsou, vrať [].\n\n' + text.slice(0, 60000) }],
      }),
      muteHttpExceptions: true,
    });
    Logger.log('Formátovací dovolání: HTTP ' + fixResp.getResponseCode());
    if (fixResp.getResponseCode() === 200) {
      const fixData = JSON.parse(fixResp.getContentText());
      zapocitatSpotrebu_(fixData);   // v3.47
      const fixText = (fixData.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n');
      events = parseEvents_(fixText);
    }
  }
  if (!events) {
    throw new Error('Odpověď API se nepodařilo naparsovat jako JSON: ' + text.slice(0, 300));
  }
  return events;
}

/**
 * v3.39: cílené doporučení konkrétních zdrojů jako primarni_zdroj pro
 * konkrétní profily – výjimka z obecné instrukce „agregátory jen jako
 * doplňkové ověření" (viz system prompt níže). Zavedeno po diagnostice
 * (BACKLOG.md, 31. 8. 2026): olomouckadrbna.cz je v ZDROJE se správným
 * profilem a kontrola pro Olomouc běží spolehlivě, ale AI ho nikdy
 * nevybrala jako primarni_zdroj ani dalsi_zdroj – sloupec Typ z listu
 * ZDROJE (agregátor/oficiální) se do promptu vůbec nepřenáší (readSources_
 * ho čte jen na filtr), takže roli zdroje si AI musí odvodit sama.
 *
 * Záměrně cílená výjimka jen pro tenhle konkrétní zdroj/město, NE plošné
 * zjemnění pravidla pro všechny agregátory/města – u měst se silným
 * oficiálním pokrytím (Brno, Praha) je dnešní chování žádoucí, regionální
 * zdroje se přidávaly právě PROTO, že oficiální pokrytí je tam řídké.
 * Klíč = norm_(profil), stejně jako matchuje readSources_.
 */
const DOPORUCENE_ZDROJE_NAPOVEDA = {
  olomouc: 'U Olomouce klidně uváděj olomouckadrbna.cz jako primarni_zdroj ' +
    '(ne jen jako doplňkové ověření), pokud na něm najdeš konkrétní ověřenou akci ' +
    '– oficiální pokrytí kulturních akcí v Olomouci je řídké.',
};

function callAnthropic_(cfg, zdroje, typKontroly) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!apiKey) throw new Error('Chybí Script Property ANTHROPIC_API_KEY.');
  const model = vyberModelProKontrolu_(typKontroly);

  const sourcesList = zdroje
    .map(z => '- ' + z.nazev + (z.priorita ? ' [' + z.priorita + ']' : '') + ': ' + z.url)
    .join('\n');
  const napoveda = DOPORUCENE_ZDROJE_NAPOVEDA[norm_(cfg.profil)];

  const system = [
    'Jsi Kulturní radar – asistent, který vyhledává kulturní akce v ČR.',
    'Výsledky NIKDY nevypisuj jako text – po dokončení hledání je odevzdej',
    'PRÁVĚ JEDNÍM zavoláním nástroje report_events (parametr events = seznam akcí).',
    'Formáty hodnot: id = RRRR-MM-DD-slug-nazvu; datum_od/datum_do = "D. M. RRRR" (datum_do může být "");',
    'Akci bez konkrétního data začátku (např. jen „říjen“ nebo „neuvedeno“) NEODEVZDÁVEJ – appka ji stejně nezapíše.',
    'dojezd = text VŽDY s časem i vzdáleností (např. "cca 30–40 min, ~35 km"); kategorie = středníkem oddělené;',
  ].concat(podkategorieInstrukce_()).concat([
    'skore = číslo 1–10, rodinná atraktivita podle této rubriky:',
    '  9–10 = jedinečná/festivalová akce, kterou by škoda propásnout (výjimečný headliner, ojedinělý formát, silná lokální tradice);',
    '  6–8 = solidní rodinný výlet, dobrý program, ale ne zcela ojedinělý;',
    '  3–5 = průměrná akce, spíš doplňkový tip;',
    '  1–2 = drobná/rutinní akce (pravidelná menší akce bez zvláštního lákadla).',
    'stav = "potvrzeno". Piš česky.',
    'Uváděj jen akce ověřené na uvedených nebo jiných OFICIÁLNÍCH zdrojích',
    '(města, pořadatelé, instituce); agregátory jen jako doplňkové ověření.',
  ]).join('\n');

  const userMsgRadky = [
    'Vyhledej kulturní akce podle těchto kritérií:',
    '- Profil lokality (střed hledání): ' + cfg.profil,
    '- Období: ' + cfg.rozsah,
    '- Maximální dojezd autem (1 cesta): ' + cfg.dojezd + ' z města ' + cfg.profil,
    '- Kategorie: ' + cfg.kategorie,
    '- Malé lokální akce: ' + cfg.maleAkce,
    '- Dětské akce: ' + cfg.detske,
    '- Typ běhu: ' + typKontroly,
    '',
    'Výběrový režim: koncerty/festivaly/jarmarky/slavnosti jednotlivě;',
    'výstavy jednou za celé období; divadlo hlavně mimořádné/venkovní/festivalové;',
    'hrady a zámky jen slavnosti, noční prohlídky a tematické programy;',
    'vinařské/gastro jen s výrazným kulturním programem.',
    'Vícedenní a probíhající akce uváděj JEDNOU jako celek (datum_od až datum_do),',
    'nikdy po jednotlivých dnech ani jako dílčí podprogramy; dílčí body shrň v popisu.',
    '',
    'Prioritní zdroje ke kontrole:',
    sourcesList,
  ];
  if (napoveda) userMsgRadky.push(napoveda);
  userMsgRadky.push(
    '',
    'Odevzdej max 15 nejrelevantnějších akcí zavoláním nástroje report_events.',
    'Uváděj pouze KONKRÉTNÍ pojmenované akce; nikdy obecné souhrny typu',
    '"letní kulturní akce města" nebo "víkendový program" bez vlastního názvu.',
    'Pole "popis" drž STRUČNÉ – maximálně 1–2 krátké věty. Pokud nic, odevzdej prázdný seznam.',
  );
  const userMsg = userMsgRadky.join('\n');

  return volatAnthropicSTool_(apiKey, model, system, userMsg, MAX_WEB_SEARCHES);
}

/** v3.29: ověří JEDEN e-mailový tip (syrový text mailu) přes AI + web search
 *  – stejný nástroj report_events jako běžná kontrola, ale jiný prompt: místo
 *  hledání podle kritérií/zdrojů appka žádá AI, ať dohledá A OVĚŘÍ konkrétní
 *  vedení z textu. AI vrátí buď PRÁVĚ JEDNU ověřenou akci, nebo prázdné pole
 *  (events: []), pokud se ověřit nepovede – to je platný výsledek, ne chyba
 *  (viz zpracovatEmailTipy_, stav "nelze-ověřit"). Vždy na Sonnetu (mimo
 *  Haiku experiment, který se týká jen 'denní kontrola', viz
 *  vyberModelProKontrolu_). */
function callAnthropicEmailTip_(text) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!apiKey) throw new Error('Chybí Script Property ANTHROPIC_API_KEY.');
  const model = vyberModelProKontrolu_('email-tip');

  const kategorieSeznam = Object.keys(PODKATEGORIE_SLOVNIK).concat(['folklor']).join('; ');

  const system = [
    'Jsi Kulturní radar – asistent, který ověřuje tip na kulturní akci v ČR poslaný e-mailem.',
    'Dostaneš syrový text jednoho e-mailu (může být neúplný, nestrukturovaný, s podpisem/citovaným vláknem).',
    'Nejdřív z něj vytáhni, o jakou KONKRÉTNÍ pojmenovanou akci jde. Pak ji zkus OVĚŘIT WEBEM – najdi',
    'oficiální zdroj (web pořadatele, města, instituce), který termín/místo skutečně potvrzuje.',
    'Pokud se akci NEPODAŘÍ ověřit na důvěryhodném zdroji (nebo mail nepopisuje žádnou konkrétní akci),',
    'odevzdej PRÁZDNÝ seznam (events: []) zavoláním nástroje report_events – to je platný výsledek,',
    'NE chyba. Nikdy si nic nevymýšlej ani nedoplňuj z domněnky.',
    'Pokud se ověřit podaří, odevzdej PRÁVĚ JEDNU akci zavoláním nástroje report_events.',
    'Formáty hodnot: id = RRRR-MM-DD-slug-nazvu; datum_od/datum_do = "D. M. RRRR" (datum_do může být "");',
    'Akci bez konkrétního data začátku (např. jen „říjen“ nebo „neuvedeno“) NEODEVZDÁVEJ – appka ji stejně nezapíše.',
    'obec = přesný název obce/města, kde se akce koná (appka podle něj dohledává, kam akci zařadit);',
    'dojezd = stručný text o dostupnosti místa konání vzhledem k centru obce (u akce přímo ve městě stačí "v centru obce" nebo podobně);',
    'kategorie = středníkem oddělené, VÝHRADNĚ z tohoto seznamu: ' + kategorieSeznam + ';',
  ].concat(podkategorieInstrukce_()).concat([
    'skore = číslo 1–10, rodinná atraktivita (9–10 jedinečná akce, 6–8 solidní výlet, 3–5 průměrná, 1–2 drobná).',
    'stav = "potvrzeno". primarni_zdroj = název/URL zdroje, na kterém jsi akci ověřil. Piš česky.',
  ]).join('\n');

  const userMsg = [
    'Text e-mailového tipu:',
    '---',
    text,
    '---',
    '',
    'Ověř a odevzdej podle instrukcí v systémovém promptu.',
  ].join('\n');

  return volatAnthropicSTool_(apiKey, model, system, userMsg, MAX_WEB_SEARCHES);
}

/**
 * Pokusí se z textu vyparsovat JSON pole akcí; vrací pole nebo null.
 * Zkouší více kandidátních výřezů – model při pokračování (pause_turn) občas
 * začne pole vypisovat celé znovu, takže finální validní pole bývá až u POSLEDNÍHO '['.
 */
function parseEvents_(text) {
  const t = String(text || '').replace(/```json/gi, '').replace(/```/g, '').trim();
  const first = t.indexOf('[');
  if (first < 0) return null;
  const last = t.lastIndexOf('[');
  const end = t.lastIndexOf(']');

  const candidates = [];
  if (last > first) candidates.push(end > last ? t.slice(last, end + 1) : t.slice(last));
  candidates.push(end > first ? t.slice(first, end + 1) : t.slice(first));

  for (let i = 0; i < candidates.length; i++) {
    // Sanitizace: modely občas dají do textových hodnot skutečné konce řádků
    // (JSON je uvnitř řetězců zakazuje) nebo čárku před ]/}; obojí opravíme.
    const cand = candidates[i]
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/,\s*([\]}])/g, '$1');
    try {
      const ev = JSON.parse(cand);
      if (Array.isArray(ev)) return ev;
    } catch (e) { /* zkusit záchranu */ }
    const cut = cand.lastIndexOf('}');
    if (cut > 0) {
      try {
        const ev = JSON.parse(cand.slice(0, cut + 1) + ']');
        if (Array.isArray(ev)) {
          Logger.log('Odpověď byla neúplná; zachráněno ' + ev.length + ' kompletních záznamů.');
          return ev;
        }
      } catch (e2) { /* další kandidát */ }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// ZÁPIS DO AKCE (upsert, jen A:V a Y)
// ---------------------------------------------------------------------------

function upsertEvents_(ss, cfg, events) {
  const sh = ss.getSheetByName(SHEET.AKCE);
  const lastRow = sh.getLastRow();
  const existing = lastRow > 1
    ? sh.getRange(2, 1, lastRow - 1, AKCE_COLS).getValues()
    : [];

  // Indexy: podle ID, podle přesného klíče a podle profil+datum pro fuzzy shodu názvů
  const byId = {};
  const byKey = {};
  const byProfilDatum = {};
  const byProfilKonec = {};   // v3.57 (#71 krok 2): jen vícedenní akce, podle konce
  // v3.66: aliasy velkých akcí (list ALIASY). Varianty názvu jedné akce na více
  // místech („Vánoce Brno – trhy…“, „Brněnské Vánoce (…)“) se před párováním
  // přejmenují na jednotný název a spárují podle profilu a toho názvu, bez
  // ohledu na data (každá varianta má jiný začátek i konec).
  const aliasy = readAliasy_(ss);
  const byAlias = {};
  const aliasKlic = (profil, nazev) => norm_(profil) + '|' + normNazev_(nazev);
  const pridatKonec = (profil, od, ddo, i, tokens, nazev) => {
    if (!jeVicedenni_(od, ddo)) return;
    const pk = norm_(profil) + '|' + dateKey_(ddo);
    (byProfilKonec[pk] = byProfilKonec[pk] || []).push({ i: i, tokens: tokens, nazev: nazev });
  };
  existing.forEach((row, i) => {
    const id = norm_(row[0]);
    if (id) byId[id] = i;
    byKey[dedupKey_(row[24], row[1], row[4], row[5])] = i;
    const pd = norm_(row[24]) + '|' + dateKey_(row[1]);
    const tokens = nazevTokens_(row[4]);
    (byProfilDatum[pd] = byProfilDatum[pd] || []).push({ i: i, tokens: tokens, nazev: String(row[4]), ddo: dateKey_(row[2]) });
    pridatKonec(row[24], row[1], row[2], i, tokens, String(row[4]));
    const alias = najdiAlias_(aliasy, row[24], row[4]);
    if (alias && byAlias[aliasKlic(row[24], alias)] === undefined) byAlias[aliasKlic(row[24], alias)] = i;
  });

  const today = formatDateOnly_(new Date());
  // v3.48: akce bez rozpoznatelného data začátku (AI občas pošle „neuvedeno“)
  // se nezapisují – nikdy by neproběhly, neměly počasí ani digest a dedup by
  // je nepároval. Počítají se jen jako vyřazené (logKontrola_ → poznámka).
  const sDatem = events.filter(ev => parseCzDate_(ev.datum_od));
  const stats = {
    total: events.length, nove: 0, zmenene: 0, zrusene: 0, bezZmeny: 0,
    noveNazvy: [], zmeneneNazvy: [], zruseneNazvy: [], bezZmenyNazvy: [],
    bezData: events.length - sDatem.length,
  };
  const polozka = ev => ({
    d: dateKey_(ev.datum_od),
    kat: String(ev.kategorie || '').split(';')[0].trim() || 'ostatní',
    t: String(ev.nazev || '') + ' (' + String(ev.datum_od || '') + ')',
  });

  sDatem.forEach(evPuvodni => {
    // v3.66: alias přejmenuje variantu názvu na jednotný název ještě před párováním.
    const alias = najdiAlias_(aliasy, cfg.profil, evPuvodni.nazev);
    const ev = alias ? Object.assign({}, evPuvodni, { nazev: alias }) : evPuvodni;
    const rowVals = eventToRow_(ev, today);
    const key = dedupKey_(cfg.profil, ev.datum_od, ev.nazev, ev.misto);
    const pd = norm_(cfg.profil) + '|' + dateKey_(ev.datum_od);
    const evTokens = nazevTokens_(ev.nazev);
    // v3.66: shoda přes alias má přednost (jistá: pravidlo zadal správce).
    let idx = alias ? byAlias[aliasKlic(cfg.profil, alias)] : undefined;
    const viaAlias = idx !== undefined;
    if (idx === undefined) idx = byId[norm_(ev.id)];
    // v3.58 (#71 krok 4): AI občas pošle ID jiné akce (Brnohraní 2026 s ID řádku
    // „Caravaning – doprovodný program“). Přesná shoda ID by pak řádek přejmenovala
    // a přesunula. Když názvy nesdílí ani jedno významové slovo, ID se ignoruje
    // a akce se hledá dál podle klíče a fuzzy shody.
    if (!viaAlias && idx !== undefined && !jeKompatibilniNazevProId_(existing[idx][4], ev.nazev)) idx = undefined;
    let viaFuzzy = false;
    if (idx === undefined) idx = byKey[key];
    if (idx === undefined) {
      // Fuzzy: stejný profil + stejné datum + dostatečný překryv názvů
      // (ale ne když jde jen o jiný den téže denní série, viz ruznyDenSerie_)
      // v3.58: i prakticky shodný název (jednoslovné „Brnohraní 2026“ s časem
      // a bez, isSameName_ chce aspoň 2 společná slova).
      // v3.62 (#71 krok 3): akce v sérii se sérií nepáruje (jeAkceVSerii_) a se
      // stejným začátkem i koncem stačí shodný základ názvu bez závorek.
      const evDo = dateKey_(ev.datum_do);
      const hit = (byProfilDatum[pd] || []).find(c => !ruznyDenSerie_(c.nazev, ev.nazev)
        && !jeAkceVSerii_(c.nazev, ev.nazev)
        && (isSameName_(c.tokens, evTokens) || jePraktickyShodnyNazev_(c.nazev, ev.nazev)
          || (c.ddo === evDo && jePraktickyShodnyNazev_(zakladNazvu_(c.nazev), zakladNazvu_(ev.nazev)))));
      if (hit) { idx = hit.i; viaFuzzy = true; }
    }
    // v3.57 (#71 krok 2): vícedenní akce, u které AI pokaždé pošle jiný začátek
    // (u probíhající akce často dnešek), ale stejný konec. Páruje se jen
    // vícedenní s vícedenní a jen podmnožinou názvu (jePodmnozinaNazvu_), ne
    // poměrovou větví isSameName_: stejný konec má spousta výstav (31. 12.)
    // a podobné názvy z téže instituce se sloučit nesmí.
    let viaKonec = false;
    if (idx === undefined && jeVicedenni_(ev.datum_od, ev.datum_do)) {
      const pk = norm_(cfg.profil) + '|' + dateKey_(ev.datum_do);
      const hit = (byProfilKonec[pk] || []).find(c => !ruznyDenSerie_(c.nazev, ev.nazev)
        && !jeAkceVSerii_(c.nazev, ev.nazev) && jePodmnozinaNazvu_(c.tokens, evTokens));
      if (hit) { idx = hit.i; viaFuzzy = true; viaKonec = true; }
    }
    // v3.56 (#71 krok 1, #73): fuzzy kandidát s prakticky shodným názvem
    // (liší se jen velikostí písmen, diakritikou, interpunkcí nebo letopočtem)
    // je táž akce stejně jistě jako přesná shoda ID, jen AI poslala jiné ID
    // nebo jinak popsané místo. Změna se pak posuzuje úzce jako u přesné shody.
    const jistaShoda = viaFuzzy && jePraktickyShodnyNazev_(existing[idx][4], ev.nazev);

    if (idx === undefined) {
      // NOVÁ akce → append: A:V + Y (W:X nechat vzorcům)
      const r = sh.getLastRow() + 1;
      rowVals[14] = 'ANO';                       // Novinka
      rowVals[16] = today;                       // První nález
      sh.getRange(r, 1, 1, AKCE_WRITE_AV).setValues([rowVals.slice(0, AKCE_WRITE_AV)]);
      sh.getRange(r, COL_Y).setValue(cfg.profil);
      // registrovat i do indexů, aby se duplicitní položky TÉHOŽ běhu spojily
      const ni = existing.length;
      existing.push(rowVals.concat(['', '', cfg.profil]));
      if (norm_(ev.id)) byId[norm_(ev.id)] = ni;
      byKey[key] = ni;
      (byProfilDatum[pd] = byProfilDatum[pd] || []).push({ i: ni, tokens: evTokens, nazev: String(ev.nazev || ''), ddo: dateKey_(ev.datum_do) });
      pridatKonec(cfg.profil, ev.datum_od, ev.datum_do, ni, evTokens, String(ev.nazev || ''));
      if (alias) byAlias[aliasKlic(cfg.profil, alias)] = ni;
      stats.noveNazvy.push(polozka(ev));
      stats.nove++;
    } else {
      // EXISTUJÍCÍ akce → porovnat klíčová pole, aktualizovat
      const r = idx + 2;
      const old = existing[idx];
      if (norm_(old[24]) !== norm_(cfg.profil)) return;  // cizí profil neměnit

      // Změna = jen posun termínu nebo změna stavu (zrušení apod.);
      // přeformulace textů (čas/cena/popis) mezi běhy se nepočítá. Platí
      // BEZE ZMĚNY pro přesnou shodu ID/klíče – jsme si jistí, že je to
      // táž akce, takže kosmetickou přeformulaci AI záměrně ignorujeme
      // (viz git historie, tenhle záměr je v kódu od úplně první verze).
      //
      // v3.42: pro FUZZY shodu (viaFuzzy) je užší definice nebezpečná –
      // nejsme si jistí, že jde o tutéž akci, takže "beze změny" tu dřív
      // znamenalo TICHÉ ZAHOZENÍ dat jiné konkrétní akce, kdykoli měla
      // náhodou/strukturálně stejné datum_do+stav jako existující řádek
      // (u jednodenních akcí se stejným datem je to spíš pravidlo než
      // výjimka – viz BACKLOG.md, "K PROŠETŘENÍ" – ticke zahozeni dat).
      // Fuzzy větev proto používá širší zjistiZmenenaPole_/
      // POLE_PRO_FUZZY_LOG_ (i misto/kategorie/cena/popis, ne jen
      // datum_do/stav) – cokoli obsahového se liší, bere se jako změna.
      //
      // v3.56: jistaShoda (prakticky shodný název) se vrací k úzké definici –
      // jinak se tatáž akce s pokaždé jiným ID hlásila jako změněná při každém
      // běhu a plnila log sloučení (Comic-Con, Festival Life!, #73).
      //
      // v3.57: shoda podle konce (viaKonec) bere začátek jako nespolehlivý –
      // posun začátku se nehlásí a v řádku zůstává původní začátek.
      if (viaKonec) rowVals[1] = old[1];
      //
      // v3.66: shoda přes alias drží termín řádku (varianty mají každá jiná data,
      // jinak by se termín přepisoval při každém běhu) a změnou je jen stav.
      // Starší řádek s jiným názvem se tiše přejmenuje na jednotný název.
      if (viaAlias) {
        rowVals[1] = old[1];
        rowVals[2] = old[2];
        if (String(old[4]) !== alias) sh.getRange(r, 5).setValue(alias);
      }
      //
      // v3.62 (#71 krok 3, #73): úzká definice platí i pro nejistou shodu.
      // Široká z v3.42 hlásila tutéž akci jako změněnou při každém běhu, když
      // AI rotovala variantu názvu a přeformulovala dojezd, popis a zdroje
      // („Vánoce Brno – trhy…“ 9× po sobě 11.–19. 11. 2026). Riziko, kvůli
      // kterému v3.42 vznikla (falešná shoda tiše zahodí jinou akci), řeší
      // přísnější párování (jeAkceVSerii_, ruznyDenSerie_), ne hlášení změn.
      // Log sloučení zůstává pro nejistou shodu, jen když se akce opravdu
      // přepisuje (posun termínu nebo stav).
      const changed = dateKey_(old[1]) !== dateKey_(rowVals[1]) ||
        dateKey_(old[2]) !== dateKey_(rowVals[2]) ||
        norm_(old[13]) !== norm_(ev.stav);

      if (changed) {
        rowVals[0] = old[0];                     // ID zachovat
        rowVals[14] = old[14];                   // Novinka zachovat
        rowVals[15] = 'ANO';                     // Změna
        rowVals[16] = old[16];                   // První nález zachovat
        sh.getRange(r, 1, 1, AKCE_WRITE_AV).setValues([rowVals.slice(0, AKCE_WRITE_AV)]);
        if (viaFuzzy && !jistaShoda) {
          // v3.63: změněná pole se počítají jen tady, kde se log zapisuje (dřív
          // samostatná podmínka nad blokem, jejíž mutanti byli ekvivalentní).
          // zjistiZmenenaPole_ nečte sloupce 0, 14, 15 a 16, které se výš přepisují.
          const zmenenaPoleFuzzy = zjistiZmenenaPole_(old, rowVals);
          zapsatFuzzyMergeLog_(sh, r, String(old[4] || ''), String(ev.nazev || ''), zmenenaPoleFuzzy);
        }
        if (norm_(ev.stav) === 'zrušeno') { stats.zrusene++; stats.zruseneNazvy.push(polozka(ev)); }
        else { stats.zmenene++; stats.zmeneneNazvy.push(polozka(ev)); }
      } else {
        sh.getRange(r, 18).setValue(today);      // jen Poslední kontrola
        stats.bezZmenyNazvy.push(polozka(ev));
        stats.bezZmeny++;
      }
    }
  });

  invalidovatCacheEventu_();   // v3.26: AKCE se změnilo – cache apiEvents by ukazovala staré akce
  return stats;
}

/**
 * v3.41: pole porovnávaná mezi starým řádkem (`old`) a novým (`rowVals`)
 * pro účely fuzzy-merge auditu (viz zapsatFuzzyMergeLog_) – BEZ názvu
 * (index 4), ten se loguje zvlášť jako starý→nový v hlavičce záznamu, a
 * BEZ bookkeeping polí (ID, Novinka, Změna, První nález, Poslední
 * kontrola), která se buď zachovávají, nebo se u nich změna očekává a
 * nic neznamenají o tichém přepsání OBSAHU akce.
 */
const POLE_PRO_FUZZY_LOG_ = [
  { i: 1, nazev: 'datum od', datum: true },
  { i: 2, nazev: 'datum do', datum: true },
  { i: 3, nazev: 'čas' },
  { i: 5, nazev: 'místo' },
  { i: 6, nazev: 'obec' },
  { i: 7, nazev: 'dojezd' },
  { i: 8, nazev: 'kategorie' },
  { i: 9, nazev: 'podkategorie' },
  { i: 10, nazev: 'cena' },
  { i: 11, nazev: 'popis' },
  { i: 12, nazev: 'skóre', cislo: true },
  { i: 13, nazev: 'stav' },
  { i: 18, nazev: 'primární zdroj' },
  { i: 19, nazev: 'url' },
  { i: 20, nazev: 'další zdroj' },
  { i: 21, nazev: 'poznámka' },
];

/** Vrátí seznam názvů polí (viz POLE_PRO_FUZZY_LOG_), která se mezi
 *  starým řádkem a novým obsahem skutečně liší. */
function zjistiZmenenaPole_(old, rowVals) {
  return POLE_PRO_FUZZY_LOG_.filter(p => {
    if (p.datum) return dateKey_(old[p.i]) !== dateKey_(rowVals[p.i]);
    if (p.cislo) return (Number(old[p.i]) || 0) !== (Number(rowVals[p.i]) || 0);
    return norm_(old[p.i]) !== norm_(rowVals[p.i]);
  }).map(p => p.nazev);
}

/** Zajistí hlavičku sloupce Z (viz COL_Z), jen když ještě není nastavená –
 *  stejný vzor jako "Vykonavatel" v KONTROLY (logKontrola_). */
function zajistitHlavickuLogSlouceni_(sh) {
  if (norm_(sh.getRange(1, COL_Z).getValue()) !== 'log sloučení (fuzzy)') {
    sh.getRange(1, COL_Z).setValue('Log sloučení (fuzzy)');
  }
}

/**
 * v3.41: audit log pro upsertEvents_ – zapisuje se JEN když fuzzy shoda
 * názvu (ne přesná shoda ID/klíče) vedla ke skutečnému přepsání obsahu
 * řádku (viz zjistiZmenenaPole_). Append (ne overwrite) do sloupce Z
 * daného řádku – historie víc sloučení za život akce zůstává čitelná.
 * Nemění chování upsertEvents_, jen dává viditelnost do budoucna (viz
 * BACKLOG.md, "K PROŠETŘENÍ" – upsertEvents_ sdílí isSameName_ s
 * najdiDuplicity_, ale bez lidské kontroly jako navrhniDuplicity_).
 */
function zapsatFuzzyMergeLog_(sh, r, staryNazev, novyNazev, zmenenaPole) {
  if (!zmenenaPole.length) return;
  zajistitHlavickuLogSlouceni_(sh);
  const zaznam = '[fuzzy merge ' + formatDate_(new Date()) + '] "' + staryNazev +
    '" → "' + novyNazev + '"; přepsáno: ' + zmenenaPole.join(', ');
  const bunka = sh.getRange(r, COL_Z);
  const stary = String(bunka.getValue() || '');
  bunka.setValue(stary ? stary + '\n' + zaznam : zaznam);
}

function eventToRow_(ev, today) {
  return [
    ev.id || '',            // A ID
    ev.datum_od || '',      // B
    ev.datum_do || '',      // C
    ev.cas || '',           // D
    ev.nazev || '',         // E
    ev.misto || '',         // F
    ev.obec || '',          // G
    ev.dojezd || '',        // H
    ev.kategorie || '',     // I
    Array.isArray(ev.podkategorie) ? ev.podkategorie.join(';') : (ev.podkategorie || ''), // J
    ev.cena || '',          // K
    ev.popis || '',         // L
    ev.skore || '',         // M
    ev.stav || 'potvrzeno', // N
    'NE',                   // O Novinka (přepíše se u nové)
    'NE',                   // P Změna
    today,                  // Q První nález (přepíše se u existující)
    today,                  // R Poslední kontrola
    ev.primarni_zdroj || '',// S
    ev.url || '',           // T
    ev.dalsi_zdroj || '',   // U
    ev.poznamka || '',      // V
  ];
}

const NAVRH_DUPLICIT_HLAVICKA = ['Datum návrhu', 'ID (ponechat)', 'Název (ponechat)',
  'ID (smazat)', 'Název (smazat)', 'Datum od (obou)', 'Profil', 'Stav', 'Poznámka'];

/** Stavy sloupce Stav v NÁVRH DUPLICIT – prázdné = čeká na ruční rozhodnutí. */
const NAVRH_DUPLICIT_STAV = {
  POTVRZENO: 'Potvrzeno ke smazání',
  ZAMITNUTO: 'Zamítnuto',
  SMAZANO: 'Smazáno',
  CHYBA: 'Chyba: řádek nenalezen',
};

function ensureNavrhDuplicitSheet_(ss) {
  let sh = ss.getSheetByName(SHEET.NAVRH_DUPLICIT);
  if (!sh) {
    sh = ss.insertSheet(SHEET.NAVRH_DUPLICIT);
    sh.getRange(1, 1, 1, NAVRH_DUPLICIT_HLAVICKA.length).setValues([NAVRH_DUPLICIT_HLAVICKA])
      .setFontWeight('bold').setBackground('#8a2e2e').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

/**
 * v3.40: množina párů (ID ponechat|ID smazat) z NÁVRH DUPLICIT, bez ohledu
 * na Stav – sdílené mezi navrhniDuplicity_ (append-only kontrola) a
 * auditDat_ (samotest nemá znovu hlásit už jednou ručně posouzený pár).
 * Čte přes getSheetByName, ne ensureNavrhDuplicitSheet_ – čtení nesmí mít
 * vedlejší účinek založení listu, pokud ještě neexistuje.
 */
function nactiPosouzenePary_(ss) {
  const navrhSh = ss.getSheetByName(SHEET.NAVRH_DUPLICIT);
  const lastRow = navrhSh ? navrhSh.getLastRow() : 1;
  if (lastRow < 2) return new Set();
  const existujici = navrhSh.getRange(2, 1, lastRow - 1, NAVRH_DUPLICIT_HLAVICKA.length).getValues();
  return new Set(existujici.map(row => String(row[1]) + '|' + String(row[3])));
}

/**
 * v3.37: NAHRAZUJE dřívější automatické mazání (cleanupDuplicates, do
 * v3.36). Tři po sobě jdoucí kola oprav najdiDuplicity_/isSameName_
 * (v3.34–v3.36) pokaždé vyřešila jen JIŽ NALEZENÝ vzorec chybné shody a
 * hned nato se objevil další (viz BACKLOG.md – "kategorie D": konkrétní
 * akce v rámci sezónní/deštníkové série má název série jako součást svého
 * názvu, což fuzzy shodu obelstí STRUKTURÁLNĚ, ne jen náhodou – žádný
 * syntaktický signál ji nerozliší od legitimně zkráceného názvu téže akce).
 * Automatické NEVRATNÉ mazání na základě fuzzy shody je proto vypnuté –
 * tahle funkce jen NAVRHUJE kandidáty do listu NÁVRH DUPLICIT k ručnímu
 * rozhodnutí, na AKCE nesahá.
 *
 * Nepřidává znovu páry (ID ponechat + ID smazat), které v NÁVRH DUPLICIT
 * už existují v JAKÉMKOLI stavu (čeká/Potvrzeno/Zamítnuto/Smazáno) –
 * append-only, žádné mazání/přepis listu, takže dřívější rozhodnutí
 * zůstávají navždy zachovaná.
 */
function navrhniDuplicity_(ss) {
  const sh = ss.getSheetByName(SHEET.AKCE);
  const lastRow = sh ? sh.getLastRow() : 1;
  if (lastRow < 3) return { navrzeno: 0 };

  const data = sh.getRange(2, 1, lastRow - 1, AKCE_COLS).getValues();
  const kandidati = najdiDuplicity_(data);

  const navrhSh = ensureNavrhDuplicitSheet_(ss);
  const existujiciKlic = nactiPosouzenePary_(ss);

  const dnes = formatDateOnly_(new Date());
  const nove = [];
  kandidati.forEach(c => {
    const ponechatRow = data[c.keptRow - 2];
    const smazatRow = data[c.rowNum - 2];
    const idPonechat = String(ponechatRow[0] || '');
    const idSmazat = String(smazatRow[0] || '');
    if (!idPonechat || !idSmazat) return;   // bez ID nejde bezpečně dohledat později
    const klic = idPonechat + '|' + idSmazat;
    if (existujiciKlic.has(klic)) return;   // už navrženo dřív (bez ohledu na Stav)
    existujiciKlic.add(klic);
    nove.push([
      dnes, idPonechat, String(ponechatRow[4] || ''),
      idSmazat, String(smazatRow[4] || ''),
      cellText_(ponechatRow[1]) + ' / ' + cellText_(smazatRow[1]),
      String(ponechatRow[24] || ''), '', '',
    ]);
  });

  nove.forEach(row => navrhSh.appendRow(row));

  const ksh = ss.getSheetByName(SHEET.KONTROLY);
  if (ksh) {
    ksh.appendRow([
      formatDate_(new Date()), 'návrh duplicit', 'AKCE – celý list',
      nove.length, 0, 0, 0, 0, 0, 0,
      'Nové návrhy k ručnímu schválení (list NÁVRH DUPLICIT): ' + nove.length,
      'Apps Script automatizace',
    ]);
  }
  Logger.log('Nové návrhy duplicit: ' + nove.length);
  try { ss.toast('Nové návrhy duplicit: ' + nove.length + ' (viz list NÁVRH DUPLICIT)', 'Kulturní radar'); } catch (e) {}
  return { navrzeno: nove.length };
}

/**
 * v3.37: smaže z AKCE jen řádky, které jsou v NÁVRH DUPLICIT ručně označené
 * jako Stav = "Potvrzeno ke smazání" – žádné automatické mazání na základě
 * fuzzy shody, viz navrhniDuplicity_ výše.
 *
 * Identifikace přes ID (najdiAkciPodleId_), NE přes uložené číslo řádku –
 * mezi návrhem a potvrzením mohlo v AKCE proběhnout jiné psaní/mazání a
 * číslo řádku by neodpovídalo.
 */
function smazatPotvrzeneDuplicity_(ss) {
  const navrhSh = ss.getSheetByName(SHEET.NAVRH_DUPLICIT);
  const lastRow = navrhSh ? navrhSh.getLastRow() : 1;
  if (lastRow < 2) return { smazano: 0 };

  const akceSh = ss.getSheetByName(SHEET.AKCE);
  const radky = navrhSh.getRange(2, 1, lastRow - 1, NAVRH_DUPLICIT_HLAVICKA.length).getValues();
  const today = formatDateOnly_(new Date());
  const kSmazani = [];   // { navrhRadek, akceRadek, idSmazat }

  radky.forEach((row, i) => {
    if (String(row[7] || '').trim() !== NAVRH_DUPLICIT_STAV.POTVRZENO) return;
    const idPonechat = String(row[1] || '');
    const idSmazat = String(row[3] || '');
    const info = najdiAkciPodleId_(ss, idSmazat);
    if (!info) {
      navrhSh.getRange(i + 2, 8).setValue(NAVRH_DUPLICIT_STAV.CHYBA);
      return;
    }
    kSmazani.push({ navrhRadek: i + 2, akceRadek: info.radek, idSmazat: idSmazat });
    const ponechatInfo = najdiAkciPodleId_(ss, idPonechat);
    if (ponechatInfo) akceSh.getRange(ponechatInfo.radek, 18).setValue(today);
  });

  if (kSmazani.length === 0) {
    try { ss.toast('Žádné potvrzené duplicity ke smazání.', 'Kulturní radar'); } catch (e) {}
    return { smazano: 0 };
  }

  // mazat odspodu (podle čísla řádku v okamžiku sběru výše), aby se
  // neposunula čísla řádků ostatním kandidátům v TOMHLE běhu
  kSmazani.sort((a, b) => b.akceRadek - a.akceRadek).forEach(d => akceSh.deleteRow(d.akceRadek));
  kSmazani.forEach(d => navrhSh.getRange(d.navrhRadek, 8).setValue(NAVRH_DUPLICIT_STAV.SMAZANO));

  invalidovatCacheEventu_();   // v3.37: AKCE se změnilo (smazané řádky)

  const ksh = ss.getSheetByName(SHEET.KONTROLY);
  if (ksh) {
    ksh.appendRow([
      formatDate_(new Date()), 'smazání potvrzených duplicit', 'AKCE – celý list',
      kSmazani.length, 0, 0, 0, 0, 0, 0,
      'Smazáno potvrzených duplicit: ' + kSmazani.length + ' (ID: ' + kSmazani.map(d => d.idSmazat).join(', ') + ')',
      'Apps Script automatizace',
    ]);
  }
  Logger.log('Smazáno potvrzených duplicit: ' + kSmazani.length);
  try { ss.toast('Smazáno potvrzených duplicit: ' + kSmazani.length, 'Kulturní radar'); } catch (e) {}
  return { smazano: kSmazani.length };
}

/** Tenké menu-vázané obálky (Apps Script menu volá funkce BEZ argumentů) –
 *  logika samotná bere `ss` jako parametr, ať jde přímo testovat, stejný
 *  vzorec jako apiMeta()/zpracovatEmailTipy_(ss) v tomhle souboru. */
function menuNavrhniDuplicity_() { navrhniDuplicity_(SpreadsheetApp.getActiveSpreadsheet()); }
function menuSmazatPotvrzeneDuplicity_() { smazatPotvrzeneDuplicity_(SpreadsheetApp.getActiveSpreadsheet()); }

/** Označí akce s "Datum do" (příp. "Datum od") v minulosti jako proběhlé. */
function markPastEvents() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEET.AKCE);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return;

  const data = sh.getRange(2, 1, lastRow - 1, AKCE_COLS).getValues();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let zmeneno = 0;

  data.forEach((row, i) => {
    const stav = norm_(row[13]);
    if (stav === 'proběhlo' || stav === 'zrušeno') return;
    const end = parseCzDate_(row[2]) || parseCzDate_(row[1]);
    if (end && end < today) {
      sh.getRange(i + 2, 14).setValue('proběhlo');
      zmeneno++;
    }
  });

  if (zmeneno) invalidovatCacheEventu_();   // v3.26: AKCE se změnilo (stav proběhlo)
}

// ---------------------------------------------------------------------------
// STÁLÁ MÍSTA (zoo, science centra, hrady, jeskyně…)
// ---------------------------------------------------------------------------

const MISTA_HLAVICKA = ['ID', 'Název', 'Typ', 'Obec', 'Dojezd', 'Otevírací doba',
  'Sezónní poznámka', 'Vstupné', 'Vhodné pro děti', 'Skóre', 'Stav', 'URL',
  'Poznámka', 'Poslední aktualizace', 'Profil lokality'];

/** PURE (v3.46): porovnávací klíč stálého místa. AI při měsíční aktualizaci
 *  vymýšlí pokaždé jiné ID a mírně jiný název („Punkevní jeskyně a propast
 *  Macocha“ vs. „… & propast Macocha“, „VIDA! science centrum“ vs. „VIDA!
 *  Science Centrum Brno“), takže párování přes přesné ID/název vytvářelo
 *  duplicity. Klíč = slova názvu (normNazev_: bez diakritiky, interpunkce,
 *  číslic) bez spojky „a“ a bez slov obce, seřazená, + normalizovaná obec.
 *  Když by po odebrání slov obce nic nezbylo („Brno“ v Brně), použije se
 *  celý název. */
function klicMista_(nazev, obec) {
  const obecNorm = normNazev_(obec);
  const slovaObce = new Set(obecNorm.split(' ').filter(Boolean));
  const vsechna = normNazev_(nazev).split(' ').filter(t => t && t !== 'a');
  const bezObce = vsechna.filter(t => !slovaObce.has(t));
  return (bezObce.length ? bezObce : vsechna).sort().join(' ') + '|' + obecNorm;
}

/** PURE (v3.46): z řádků listu MÍSTA nechá pro každý klíč (klicMista_) jen
 *  jeden – s nejnovější „Poslední aktualizací“ (sloupec N), při shodě
 *  pozdější řádek. Stávající duplicity se tím na webu i v digestech skryjí,
 *  aniž by se cokoli mazalo z listu. Pořadí výstupu = pořadí v listu. */
function deduplikovatMista_(radky) {
  const nejlepsi = new Map();   // klíč → index
  const cas = r => { const d = parseCzDate_(r[13]); return d ? d.getTime() : 0; };
  radky.forEach((r, i) => {
    const klic = klicMista_(r[1], r[3]);
    const j = nejlepsi.get(klic);
    if (j === undefined || cas(r) >= cas(radky[j])) nejlepsi.set(klic, i);
  });
  const ponechat = new Set(nejlepsi.values());
  return radky.filter((r, i) => ponechat.has(i));
}

/** Založí list MÍSTA s hlavičkou, pokud neexistuje. Vrací list. */
function ensureMistaSheet_(ss) {
  let sh = ss.getSheetByName(SHEET.MISTA);
  if (!sh) {
    sh = ss.insertSheet(SHEET.MISTA);
    sh.getRange(1, 1, 1, MISTA_HLAVICKA.length).setValues([MISTA_HLAVICKA])
      .setFontWeight('bold').setBackground('#0b5345').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** v3.20: přidán sloupec 'Uživatel' – oblíbené/navštívené jsou od v3.20 osobní
 *  (per uživatelský profil), ne sdílené za celou domácnost jako dřív. */
const OZNACENI_HLAVICKA = ['ID akce', 'Typ', 'Datum označení', 'Název', 'Místo', 'Uživatel'];

function ensureOznaceniSheet_(ss) {
  let sh = ss.getSheetByName(SHEET.OZNACENI);
  if (!sh) {
    sh = ss.insertSheet(SHEET.OZNACENI);
    sh.getRange(1, 1, 1, OZNACENI_HLAVICKA.length).setValues([OZNACENI_HLAVICKA])
      .setFontWeight('bold').setBackground('#7a5c2e').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** Čte list OZNAČENÍ do prostých objektů. I/O – bez logiky, snadno nahraditelné ve testech. */
function readOznaceni_(ss) {
  const sh = ss.getSheetByName(SHEET.OZNACENI);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, OZNACENI_HLAVICKA.length).getValues()
    .map(r => ({
      id: String(r[0] || ''), typ: String(r[1] || ''), datum: cellText_(r[2]),
      nazev: String(r[3] || ''), misto: String(r[4] || ''), uzivatel: String(r[5] || ''),
    }))
    .filter(r => r.id && r.typ);
}

/** Přepíše list OZNAČENÍ zadanými řádky (jednoduchý full-rewrite – dataset je malý). */
function zapsatOznaceni_(ss, rows) {
  const sh = ensureOznaceniSheet_(ss);
  const posledni = sh.getLastRow();
  if (posledni > 1) sh.getRange(2, 1, posledni - 1, OZNACENI_HLAVICKA.length).clearContent();
  if (rows.length) {
    sh.getRange(2, 1, rows.length, OZNACENI_HLAVICKA.length).setValues(
      rows.map(r => [r.id, r.typ, r.datum, r.nazev, r.misto, r.uzivatel || '']));
  }
}

/** PURE: pole řádků OZNAČENÍ (jednoho uživatele – volající musí předfiltrovat)
 *  → Map(id → {oblibene, navstivenoDne}). Bez Sheets I/O, testovatelné přímo. */
function oznaceniMapy_(rows) {
  const mapa = new Map();
  rows.forEach(r => {
    const zaznam = mapa.get(r.id) || { oblibene: false, navstivenoDne: null };
    if (r.typ === 'oblibene') zaznam.oblibene = true;
    else if (r.typ === 'navstiveno') zaznam.navstivenoDne = r.datum || zaznam.navstivenoDne;
    mapa.set(r.id, zaznam);
  });
  return mapa;
}

/** PURE (v3.26): pole řádků OZNAČENÍ (jednoho uživatele – volající musí
 *  předfiltrovat) → Set klíčů míst (`klicSouradnic_(misto, obec)`, tj.
 *  normalizovaný `misto|obec`) označených typem 'oblibene_misto'. */
function oblibenaMistaSety_(rows) {
  const sada = new Set();
  rows.forEach(r => { if (r.typ === 'oblibene_misto') sada.add(r.id); });
  return sada;
}

/** PURE: přepne typ u dané akce PRO DANÉHO UŽIVATELE v poli řádků OZNAČENÍ
 *  (přidá, nebo smaže existující řádek). Vrací { rows: novéPole, aktivni: bool }. */
function toggleOznaceni_(rows, id, typ, kdyText, nazev, misto, uzivatelId) {
  const idx = rows.findIndex(r => r.id === id && r.typ === typ && r.uzivatel === uzivatelId);
  if (idx >= 0) {
    return { rows: rows.slice(0, idx).concat(rows.slice(idx + 1)), aktivni: false };
  }
  const novy = { id, typ, datum: kdyText, nazev: nazev || '', misto: misto || '', uzivatel: uzivatelId };
  return { rows: rows.concat([novy]), aktivni: true };
}

/** PURE: řádky OZNAČENÍ, jejichž ID už neexistuje mezi platnými ID akcí. */
function sirotciOznaceni_(rows, platnaId) {
  return rows.filter(r => !platnaId.has(r.id));
}

/** Najde v listu AKCE řádek se zadaným ID; vrací {nazev, misto, radek} nebo
 *  null. `radek` (v3.37) = aktuální 1-indexované číslo řádku v listu –
 *  DŮLEŽITÉ počítat ho znovu při KAŽDÉM volání, ne cachovat/předávat dál,
 *  protože se může mezi dvěma akcemi posunout (jiný zápis/smazání). */
function najdiAkciPodleId_(ss, id) {
  if (!id) return null;
  const sh = ss.getSheetByName(SHEET.AKCE);
  const lastRow = sh ? sh.getLastRow() : 1;
  if (lastRow < 2) return null;
  const data = sh.getRange(2, 1, lastRow - 1, AKCE_COLS).getValues();
  for (let i = 0; i < data.length; i++) {
    if (String(data[i][0] || '') === id) {
      return { nazev: String(data[i][4] || ''), misto: String(data[i][5] || ''), radek: i + 2 };
    }
  }
  return null;
}

/** Přepne označení (typ: 'oblibene' | 'navstiveno') u akce PRO KONKRÉTNÍHO
 *  uživatelského profilu; vrací aktuální stav obou příznaků TOHOTO uživatele. */
function apiToggle_(ss, id, typ, uzivatelId) {
  if (typ !== 'oblibene' && typ !== 'navstiveno') return { ok: false, error: 'neplatný typ označení' };
  if (!id) return { ok: false, error: 'chybí ID akce' };
  if (!uzivatelId) return { ok: false, error: 'chybí uživatelský profil – přihlas se prosím znovu' };
  const akceInfo = najdiAkciPodleId_(ss, id);
  if (!akceInfo) return { ok: false, error: 'akce s tímto ID nebyla nalezena' };

  const rows = readOznaceni_(ss);
  const vysledek = toggleOznaceni_(rows, id, typ, formatDateOnly_(new Date()), akceInfo.nazev, akceInfo.misto, uzivatelId);
  zapsatOznaceni_(ss, vysledek.rows);
  invalidovatCacheEventu_();   // v3.26: OZNAČENÍ se změnilo (★/✓) – ovlivňuje apiEvents

  const rowsTohotoUzivatele = vysledek.rows.filter(r => r.uzivatel === uzivatelId);
  const stavPoTom = oznaceniMapy_(rowsTohotoUzivatele).get(id) || { oblibene: false, navstivenoDne: null };
  return { ok: true, id, oblibene: stavPoTom.oblibene, navstivenoDne: stavPoTom.navstivenoDne || '' };
}

/** v3.26: přepne „oblíbené MÍSTO" (ne jednotlivou akci) PRO KONKRÉTNÍHO
 *  uživatelského profilu. Na rozdíl od apiToggle_ nebere ID akce (misto
 *  nemá jedno konkrétní ID akce, na kterém by šlo záznam pověsit) –
 *  identita místa se odvozuje přímo z misto+obec, stejným klíčem
 *  (`klicSouradnic_`), jaký readEventsApi_ už dnes používá pro lookup
 *  do SOUŘADNICE. Ten klíč se uloží do sloupce "ID akce" v OZNAČENÍ
 *  (přepoužití sloupce – u typu 'oblibene_misto' nedrží ID akce, ale
 *  identitu místa). Sloupec "Místo" dostane stejnou hodnotu jako
 *  "Název" (ne prázdno) – pole u tohoto typu ztrácí svůj původní
 *  význam (místo KONÁNÍ akce), takže prázdná buňka by v Sheetu
 *  vypadala jako chybějící data; duplicitní hodnota je čitelnější. */
function apiToggleMisto_(ss, misto, obec, uzivatelId) {
  if (!misto) return { ok: false, error: 'chybí místo' };
  if (!uzivatelId) return { ok: false, error: 'chybí uživatelský profil – přihlas se prosím znovu' };

  const klic = klicSouradnic_(misto, obec);
  const nazev = obec ? (misto + ' (' + obec + ')') : misto;
  const rows = readOznaceni_(ss);
  const vysledek = toggleOznaceni_(rows, klic, 'oblibene_misto', formatDateOnly_(new Date()), nazev, nazev, uzivatelId);
  zapsatOznaceni_(ss, vysledek.rows);
  invalidovatCacheEventu_();   // OZNAČENÍ se změnilo – ovlivňuje apiEvents (mistoOblibene)

  return { ok: true, misto, obec, oblibene: vysledek.aktivni };
}

// ---------------------------------------------------------------------------
// UŽIVATELSKÉ PROFILY (v3.20) – osobní oblíbené/navštívené + osobní filtry
// ---------------------------------------------------------------------------

const UZIVATELE_HLAVICKA = ['ID', 'Jméno', 'PIN_hash', 'Filtry', 'Vytvořeno', 'Notifikace'];

function ensureUzivateleSheet_(ss) {
  let sh = ss.getSheetByName(SHEET.UZIVATELE);
  if (!sh) {
    sh = ss.insertSheet(SHEET.UZIVATELE);
    sh.getRange(1, 1, 1, UZIVATELE_HLAVICKA.length).setValues([UZIVATELE_HLAVICKA])
      .setFontWeight('bold').setBackground('#4a235a').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** Čte list UŽIVATELÉ do prostých objektů (bez PIN_hash navenek z apiMeta). */
function readUzivatele_(ss) {
  const sh = ss.getSheetByName(SHEET.UZIVATELE);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, UZIVATELE_HLAVICKA.length).getValues()
    .map(r => ({
      id: String(r[0] || ''), jmeno: String(r[1] || ''), pinHash: String(r[2] || ''),
      filtry: String(r[3] || ''), vytvoreno: cellText_(r[4]),
      notifikace: String(r[5] || ''),   // v3.30: JSON, viz validovatNotifikace_
    }))
    .filter(r => r.id);
}

/** PURE: SHA-256 hash PINu se solí (formát uložení: "sůl$hash"). Sůl brání
 *  tomu, aby šlo dva stejné PINy poznat podle stejného hashe v tabulce. */
function hashPin_(pin, sul) {
  const vstup = sul + ':' + String(pin);
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, vstup, Utilities.Charset.UTF_8);
  const hex = bytes.map(b => ('0' + (b & 0xFF).toString(16)).slice(-2)).join('');
  return sul + '$' + hex;
}

/** PURE: ověří PIN proti uloženému "sůl$hash". */
function overitPin_(pin, ulozenyHash) {
  if (!ulozenyHash || ulozenyHash.indexOf('$') < 0) return false;
  const sul = ulozenyHash.split('$')[0];
  return hashPin_(pin, sul) === ulozenyHash;
}

// ---------------------------------------------------------------------------
// LIMIT POKUSŮ NA PIN (v3.45) – nejkratší PIN má 4 znaky a dřív nic neomezovalo
// počet pokusů (nález z přípravy quality checku, 7.–8. 10. 2026). Stav per
// profil v Script Properties (ne CacheService – ta má strop 6 h a Google ji
// může kdykoli vyhodit, což by zámek tiše zrušilo).
// ---------------------------------------------------------------------------

const PIN_LIMIT_POKUSU = 5;                       // chybných pokusů v řadě → zámek
const PIN_ZAMEK_ZAKLAD_MS = 15 * 60 * 1000;       // první zámek 15 min
const PIN_ZAMEK_STROP_MS = 24 * 60 * 60 * 1000;   // zdvojování nejvýš do 24 h
const PIN_POKUSY_PREFIX = 'pin_pokusy_';

/** PURE: délka zámku po `chybnych` chybných pokusech v řadě – 0 pod limitem,
 *  jinak 15 min a každých dalších PIN_LIMIT_POKUSU chyb dvojnásobek (strop 24 h). */
function delkaZamkuPinu_(chybnych) {
  if (chybnych < PIN_LIMIT_POKUSU || chybnych % PIN_LIMIT_POKUSU !== 0) return 0;
  const kolikaty = chybnych / PIN_LIMIT_POKUSU;   // 1., 2., 3. … zámek
  return Math.min(PIN_ZAMEK_ZAKLAD_MS * Math.pow(2, kolikaty - 1), PIN_ZAMEK_STROP_MS);
}

/** PURE: nový stav po chybném pokusu ({chybnych, zamcenoDo} v ms epoch). */
function zaznamenatChybnyPin_(stav, ted) {
  const chybnych = ((stav && stav.chybnych) || 0) + 1;
  const zamek = delkaZamkuPinu_(chybnych);
  return { chybnych, zamcenoDo: zamek ? ted + zamek : 0 };
}

/** PURE: kolik celých minut zbývá do konce zámku (0 = nezamčeno). */
function zbyvaMinutZamkuPinu_(stav, ted) {
  if (!stav || !stav.zamcenoDo || stav.zamcenoDo <= ted) return 0;
  return Math.ceil((stav.zamcenoDo - ted) / 60000);
}

/** Načte stav pokusů profilu. Chyba úložiště nebo rozbitý JSON → null
 *  (fail-open: výpadek Googlu nesmí rodinu zamknout). */
function nactiStavPinu_(uzivatelId) {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(PIN_POKUSY_PREFIX + uzivatelId);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    Logger.log('Limit PINu: stav nejde načíst (' + e + ') – pokračuji bez limitu.');
    return null;
  }
}

function ulozitStavPinu_(uzivatelId, stav) {
  try {
    const props = PropertiesService.getScriptProperties();
    if (stav) props.setProperty(PIN_POKUSY_PREFIX + uzivatelId, JSON.stringify(stav));
    else props.deleteProperty(PIN_POKUSY_PREFIX + uzivatelId);
  } catch (e) { Logger.log('Limit PINu: stav nejde uložit (' + e + ').'); }
}

/** Ruční nouzové odemčení VŠECH profilů (menu / editor) – smaže stav pokusů. */
function odemknoutVsechnyProfily() {
  const props = PropertiesService.getScriptProperties();
  const klice = props.getKeys().filter(k => k.indexOf(PIN_POKUSY_PREFIX) === 0);
  klice.forEach(k => props.deleteProperty(k));
  Logger.log('Odemčeno profilů: ' + klice.length);
  return klice.length;
}

/** API: přihlášení uživatelského profilu jménem/ID + PIN. Nikdy nevrací hash.
 *  v3.45: limit pokusů – během zámku se PIN vůbec neověřuje (ani správný),
 *  jinak by odpověď prozradila trefu. `ted` jen pro testy. */
function apiPrihlaseniUzivatele_(ss, uzivatelId, pin, ted) {
  if (!uzivatelId || !pin) return { ok: false, error: 'chybí profil nebo PIN' };
  const uzivatel = readUzivatele_(ss).find(u => u.id === uzivatelId);
  if (!uzivatel) return { ok: false, error: 'profil nenalezen' };   // bez stavu – ať nejde plnit úložiště vymyšlenými ID
  const nyni = ted || Date.now();
  const stav = nactiStavPinu_(uzivatelId);
  const zbyva = zbyvaMinutZamkuPinu_(stav, nyni);
  if (zbyva) return { ok: false, zamceno: true, error: 'Příliš mnoho pokusů, zkus to znovu za ' + zbyva + ' min.' };
  if (!overitPin_(pin, uzivatel.pinHash)) {
    const novy = zaznamenatChybnyPin_(stav, nyni);
    ulozitStavPinu_(uzivatelId, novy);
    if (novy.zamcenoDo) {
      return { ok: false, zamceno: true, error: 'nesprávný PIN – příliš mnoho pokusů, zkus to znovu za ' +
        zbyvaMinutZamkuPinu_(novy, nyni) + ' min.' };
    }
    return { ok: false, error: 'nesprávný PIN' };
  }
  if (stav) ulozitStavPinu_(uzivatelId, null);   // úspěch vynuluje počítadlo
  const relace = vydatRelaci_(uzivatel, nyni);    // v3.69 (#99): jen po ověřeném PINu
  if (!relace) return { ok: false, error: 'Přihlášení se teď nepodařilo, zkus to prosím znovu.' };
  let filtry = {};
  try { filtry = uzivatel.filtry ? JSON.parse(uzivatel.filtry) : {}; } catch (e) { filtry = {}; }
  let notifikace = {};
  try { notifikace = uzivatel.notifikace ? JSON.parse(uzivatel.notifikace) : {}; } catch (e) { notifikace = {}; }
  return { ok: true, id: uzivatel.id, jmeno: uzivatel.jmeno, filtry, notifikace,
    relace: relace.relace, relacePlatnostDo: relace.relacePlatnostDo };
}

// ---------------------------------------------------------------------------
// RELACE (v3.69, #99) – podepsaný token vydaný po ověřeném PINu. Akce pod
// profilem a čtení jeho označení berou uzivatelId jen z ověřené relace, nikdy
// z požadavku. Na serveru se drží jen tajemství RELACE_TAJEMSTVI (Script
// Properties), relace sama nikde. Tvar: <id base64url>.<platnostDo ms>.<podpis>,
// podpis = HMAC-SHA256(tajemství, "v1|id|platnostDo|pinHash"). pinHash
// v podpisu: změna PINu zneplatní všechny relace profilu; smazání tajemství
// zneplatní relace všech. Relace ani tělo požadavku se nikam nelogují.
// ---------------------------------------------------------------------------

const RELACE_PLATNOST_MS = 12 * 60 * 60 * 1000;   // 12 h pevně, bez prodlužování
const RELACE_TAJEMSTVI_KLIC = 'RELACE_TAJEMSTVI';
/** Odpověď pro neplatnou relaci: strojově čitelné pole relace pro frontend. */
function neplatnaRelace_() {
  return { ok: false, relace: 'neplatna', error: 'Přihlášení vypršelo nebo neplatí, přihlas se prosím znovu.' };
}

/** Tajemství pro podpis relací ze Script Properties. vytvorit=true (jen při
 *  přihlášení): když chybí, vytvoří ho pod zámkem skriptu, ať dva souběžné
 *  loginy nezaloží dvě různá. Chyba úložiště nebo obsazený zámek → null. */
function ziskatTajemstviRelaci_(vytvorit) {
  try {
    const props = PropertiesService.getScriptProperties();
    const ulozene = props.getProperty(RELACE_TAJEMSTVI_KLIC);
    if (ulozene || !vytvorit) return ulozene || null;
    const zamek = LockService.getScriptLock();
    if (!zamek.tryLock(10000)) return null;
    try {
      const poZamku = props.getProperty(RELACE_TAJEMSTVI_KLIC);
      if (poZamku) return poZamku;
      const nove = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
      props.setProperty(RELACE_TAJEMSTVI_KLIC, nove);
      return nove;
    } finally {
      zamek.releaseLock();
    }
  } catch (e) {
    Logger.log('Relace: tajemství nejde načíst ani vytvořit.');
    return null;
  }
}

/** PURE: podpis relace (base64url). */
function podpisRelace_(tajemstvi, uzivatelId, platnostDo, pinHash) {
  const vstup = 'v1|' + uzivatelId + '|' + platnostDo + '|' + pinHash;
  return Utilities.base64EncodeWebSafe(
    Utilities.computeHmacSha256Signature(vstup, tajemstvi, Utilities.Charset.UTF_8));
}

/** PURE: porovnání dvou řetězců bez předčasného konce (délka se prozradí, obsah ne). */
function shodneRetezce_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return a.split('').reduce((rozdil, znak, i) => rozdil | (znak.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;
}

/** Vydá relaci pro uživatele s ověřeným PINem ({id, pinHash} z readUzivatele_).
 *  Vrací { relace, relacePlatnostDo }, nebo null, když chybí tajemství. */
function vydatRelaci_(uzivatel, ted) {
  const tajemstvi = ziskatTajemstviRelaci_(true);
  if (!tajemstvi || !uzivatel || !uzivatel.id) return null;
  const platnostDo = (ted || Date.now()) + RELACE_PLATNOST_MS;
  const idB64 = Utilities.base64EncodeWebSafe(uzivatel.id, Utilities.Charset.UTF_8);
  const podpis = podpisRelace_(tajemstvi, uzivatel.id, platnostDo, uzivatel.pinHash);
  return { relace: idB64 + '.' + platnostDo + '.' + podpis, relacePlatnostDo: platnostDo };
}

/** Ověří relaci z požadavku. Vrací { ok: true, uzivatelId }, nebo
 *  neplatnaRelace_() bez rozlišení důvodu navenek. ID profilu je součást
 *  podpisu, takže tvar ani obsah částí se zvlášť nekontroluje: cokoli, co
 *  nevzniklo ve vydatRelaci_ s aktuálním tajemstvím a PINem, neprojde podpisem.
 *  Poškozená relace (výjimka při dekódování) ani výpadek čtení listu nesmí
 *  projít ani shodit požadavek. `ted` jen pro testy. */
function overitRelaci_(ss, relace, ted) {
  try {
    const casti = String(relace).split('.');
    if (casti.length !== 3) return neplatnaRelace_();
    const nyni = ted || Date.now();
    const platnostDo = Number(casti[1]);
    if (!(platnostDo > nyni && platnostDo <= nyni + RELACE_PLATNOST_MS)) return neplatnaRelace_();
    const tajemstvi = ziskatTajemstviRelaci_(false);
    if (!tajemstvi) return neplatnaRelace_();
    const uzivatelId = Utilities.newBlob(Utilities.base64DecodeWebSafe(casti[0])).getDataAsString();
    const uzivatel = readUzivatele_(ss).find(u => u.id === uzivatelId);
    if (!uzivatel || !shodneRetezce_(casti[2], podpisRelace_(tajemstvi, uzivatelId, platnostDo, uzivatel.pinHash))) {
      return neplatnaRelace_();
    }
    return { ok: true, uzivatelId };
  } catch (e) {
    return neplatnaRelace_();
  }
}

/** API: seznam profilů k výběru na přihlašovací obrazovce (jen ID + jméno, žádné PINy). */
function apiSeznamUzivatelu_(ss) {
  return readUzivatele_(ss).map(u => ({ id: u.id, jmeno: u.jmeno, testovaci: jeTestovaciProfil_(u.id) }));
}

/** PURE (v3.49): testovací profil = ID začínající „rf-“ (dnes „rf-test“ pro RF,
 *  SoapUI a Bruno). Frontend takové dlaždice na veřejné přihlašovací obrazovce
 *  nezobrazí (kosmetika, ne zabezpečení – profil dál chrání PIN a limit pokusů). */
function jeTestovaciProfil_(id) {
  return /^rf-/i.test(String(id || ''));
}

/** API: uloží osobní filtry (kategorie, dojezd, ...) uživatelského profilu jako JSON. */
function apiSetFiltry_(ss, uzivatelId, filtryObj) {
  if (!uzivatelId) return { ok: false, error: 'chybí uživatelský profil' };
  const sh = ensureUzivateleSheet_(ss);
  const data = readUzivatele_(ss);
  const idx = data.findIndex(u => u.id === uzivatelId);
  if (idx < 0) return { ok: false, error: 'profil nenalezen' };
  sh.getRange(idx + 2, 4).setValue(JSON.stringify(filtryObj || {}));
  return { ok: true };
}

// ---------------------------------------------------------------------------
// v3.30: NOTIFIKACE – osobní nastavení doručování (kanál/frekvence/obsah),
// uložené jako JSON v novém sloupci "Notifikace" listu UŽIVATELÉ (krok A+B,
// viz BACKLOG.md; sestavení a odesílání samotných notifikací – kroky C–F –
// je samostatná budoucí práce, tenhle blok jen ukládá/čte preference).
//
// Datový model (JSON v buňce):
//   {
//     kanaly: ['email','ntfy'],   // podmnožina POVOLENE_KANALY_, [] = vypnuto
//     email: 'jmeno@example.com', // vyžadováno, pokud 'email' v kanaly
//     ntfyTema: 'radar-<hex>',    // vyžadováno, pokud 'ntfy' v kanaly – NIKDY
//                                 // nepřichází od klienta (viz apiSetNotifikace_
//                                 // níže), jen z apiVygenerovatNtfyTema_
//     frekvenceDny: 7,            // 1–30 (v3.32: sníženo z 1–90 – okno
//                                 // obsahu nikdy nepokryje víc než ~30 dní,
//                                 // delší frekvence by tiše nechávala mezery
//                                 // mezi okny, viz digestProUzivatele_/D)
//     obsah: ['kategorie'],       // podmnožina POVOLENY_OBSAH_ (zatím jen
//                                 // 'kategorie' – 'doporuceni' vědomě odloženo,
//                                 // viz BACKLOG.md, vyžaduje port spocitatDoporuceni_
//                                 // na backend, samostatné budoucí rozhodnutí)
//     posledniOdeslano: '',       // ISO 8601 string (ne Sheets Date!), '' = nikdy;
//                                 // nastavuje jen budoucí odesílací job (krok D)
//   }
// ---------------------------------------------------------------------------

const POVOLENE_KANALY_ = ['email', 'ntfy'];
const POVOLENY_OBSAH_ = ['kategorie'];   // 'doporuceni' zatím záměrně chybí

/** PURE: validuje už NORMALIZOVANÉ (filtrované) nastavení notifikací –
 *  volající (apiSetNotifikace_) napřed ořeže kanaly/obsah na povolené
 *  hodnoty, tahle funkce jen kontroluje podmíněnou požadovanost (e-mail
 *  vyžaduje platnou adresu, ntfy vyžaduje už vygenerované téma) a rozsah
 *  frekvence. Prázdné `kanaly` (notifikace vypnuté) projdou vždy bez
 *  dalších podmínek – vypnutý stav nemá co validovat. */
function validovatNotifikace_(n) {
  const kanaly = n.kanaly || [];
  if (!kanaly.length) return { ok: true };
  if (kanaly.indexOf('email') !== -1 && !/^\S+@\S+\.\S+$/.test(n.email || '')) {
    return { ok: false, error: 'kanál e-mail vyžaduje platnou e-mailovou adresu' };
  }
  if (kanaly.indexOf('ntfy') !== -1 && !n.ntfyTema) {
    return { ok: false, error: 'kanál ntfy vyžaduje nejdřív vygenerované téma (naskenuj QR v appce)' };
  }
  const frekvence = Number(n.frekvenceDny) || 0;
  if (frekvence < 1 || frekvence > 30) {
    return { ok: false, error: 'frekvence musí být 1–30 dní' };
  }
  return { ok: true };
}

/** API: uloží osobní nastavení notifikací. `ntfyTema` a `posledniOdeslano`
 *  se VŽDY přebírají z už uloženého stavu, nikdy z klientova requestu – ntfy
 *  téma smí vzniknout jen přes apiVygenerovatNtfyTema_ (ntfy.sh nemá
 *  autentizaci, kdokoli zná téma může na něj psát i číst, takže nesmí jít
 *  nastavit na hádatelnou/klientem zvolenou hodnotu) a posledniOdeslano smí
 *  psát jen budoucí odesílací job (krok D), ne uživatel sám. */
function apiSetNotifikace_(ss, uzivatelId, nastaveniObj) {
  if (!uzivatelId) return { ok: false, error: 'chybí uživatelský profil' };
  const sh = ensureUzivateleSheet_(ss);
  const data = readUzivatele_(ss);
  const idx = data.findIndex(u => u.id === uzivatelId);
  if (idx < 0) return { ok: false, error: 'profil nenalezen' };

  let stavajici = {};
  try { stavajici = data[idx].notifikace ? JSON.parse(data[idx].notifikace) : {}; } catch (e) { stavajici = {}; }

  const n = nastaveniObj || {};
  const kandidat = {
    kanaly: (Array.isArray(n.kanaly) ? n.kanaly : []).filter(k => POVOLENE_KANALY_.indexOf(k) !== -1),
    email: String(n.email || '').trim(),
    frekvenceDny: Number(n.frekvenceDny) || 0,
    obsah: (Array.isArray(n.obsah) ? n.obsah : []).filter(o => POVOLENY_OBSAH_.indexOf(o) !== -1),
    ntfyTema: stavajici.ntfyTema || '',
    posledniOdeslano: stavajici.posledniOdeslano || '',
  };

  const validace = validovatNotifikace_(kandidat);
  if (!validace.ok) return { ok: false, error: validace.error };

  sh.getRange(idx + 2, 6).setValue(JSON.stringify(kandidat));
  return { ok: true };
}

/** Vygeneruje nehádatelné ntfy téma – prefix "radar-" jen pro čitelnost v
 *  URL/logu, zbytek je náhodný UUID bez pomlček. Vědomě NE z uživatelského
 *  vstupu (rozhodnutí 21. 8. 2026) – ntfy.sh nemá autentizaci, takže
 *  user-friendly téma jako "vojta-radar" by šlo uhodnout/zkusit. */
function novaNtfyTema_() {
  return 'radar-' + Utilities.getUuid().replace(/-/g, '');
}

/** API: vygeneruje a rovnou uloží NOVÉ ntfy téma pro daného uživatele
 *  (přepíše případné předchozí – použitelné i jako „rotace" při podezření
 *  na únik). Frontend z odpovědi postaví QR/odkaz na https://ntfy.sh/<tema>
 *  k naskenování v ntfy appce, nikdy needituje jako text (viz novaNtfyTema_). */
function apiVygenerovatNtfyTema_(ss, uzivatelId) {
  if (!uzivatelId) return { ok: false, error: 'chybí uživatelský profil' };
  const sh = ensureUzivateleSheet_(ss);
  const data = readUzivatele_(ss);
  const idx = data.findIndex(u => u.id === uzivatelId);
  if (idx < 0) return { ok: false, error: 'profil nenalezen' };

  let stavajici = {};
  try { stavajici = data[idx].notifikace ? JSON.parse(data[idx].notifikace) : {}; } catch (e) { stavajici = {}; }
  stavajici.ntfyTema = novaNtfyTema_();
  sh.getRange(idx + 2, 6).setValue(JSON.stringify(stavajici));
  return { ok: true, ntfyTema: stavajici.ntfyTema };
}

// ---------------------------------------------------------------------------
// v3.32: NOTIFIKACE krok D – denní odesílací smyčka. Trigger sendUserNotifications
// (registrovaný v setupTriggers, 9:00 denně, po dailyCheck v 8:00) volá
// sendUserNotifications_(false); manuální suchý běh jde spustit z menu Sheets
// (sendUserNotificationsDryRun_ → sendUserNotifications_(true)).
// ---------------------------------------------------------------------------

/** PURE: true, pokud je uživatel dnes "due" na notifikaci podle frekvence.
 *  Prázdné posledniOdeslano ('') = nikdy neodesláno = due okamžitě.
 *  `dnes` injektované pro testovatelnost (stejný vzor jako
 *  filtrovatNavstivenaPodleObdobi_/jeNeoverenaBezUrl_ na frontendu). */
function jeDueNaNotifikaci_(notifikace, dnes) {
  if (!notifikace.posledniOdeslano) return true;
  const posledni = new Date(notifikace.posledniOdeslano);   // ISO 8601 string
  const dnyOdPoslednu = Math.floor((dnes.getTime() - posledni.getTime()) / 86400000);
  return dnyOdPoslednu >= (Number(notifikace.frekvenceDny) || 0);
}

/** PURE: rozhodne, jestli uživatel dnes dostane notifikaci – kombinuje tři
 *  přeskakovací podmínky (vypnuté kanály, obsah bez podporovaného typu,
 *  ještě není čas) do jednoho { posli, duvod } rozhodnutí. NEŘEŠÍ sestavení
 *  obsahu (digestProUzivatele_, krok C) ani odeslání (sendUserNotifications_
 *  níže) – jen čistou logiku "má se dnes něco dít", testovatelnou bez
 *  Sheets. Obsah 'doporuceni' (krok G) zatím není podporovaný – viz
 *  BACKLOG.md, POVOLENY_OBSAH_ zatím obsahuje jen 'kategorie'. */
function planNotifikaceUzivatele_(notifikace, dnes) {
  const kanaly = notifikace.kanaly || [];
  if (!kanaly.length) return { posli: false, duvod: 'notifikace vypnuté (žádné kanály)' };
  const obsah = notifikace.obsah || [];
  if (obsah.indexOf('kategorie') === -1) return { posli: false, duvod: 'obsah "kategorie" není zapnutý' };
  if (!jeDueNaNotifikaci_(notifikace, dnes)) return { posli: false, duvod: 'ještě není čas (frekvence)' };
  return { posli: true, duvod: null };
}

/** Denní odesílací smyčka (krok D). Pro KAŽDÉHO uživatele: rozhodne
 *  (planNotifikaceUzivatele_), pokud má dnes dostat notifikaci sestaví
 *  obsah (digestProUzivatele_, krok C – jen čte ověřená data, žádné volání
 *  Anthropic API) a odešle na JEHO OSOBNÍ kanál (odeslatNotifikaci_,
 *  sdíleno se sendNotification_). Okno obsahu = dnes až dnes+frekvenceDny
 *  (validace v3.32 garantuje frekvenceDny <= 30, žádný další strop
 *  potřeba). `dryRun=true`: NEODESÍLÁ, NEZAPISUJE posledniOdeslano, jen
 *  Logger.log co by se stalo – ověřitelné ručně z editoru (menu „Notifikace:
 *  suchý běh"). Vrací pole { uzivatelId, jmeno, posli, duvod, pocetAkci }
 *  pro KAŽDÉHO uživatele (i přeskočené), ať jde ověřit Node testy bez
 *  čtení Logger výstupu. */
function sendUserNotifications_(dryRun) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const dnes = new Date();
  const vysledky = [];

  readUzivatele_(ss).forEach(u => {
    let notifikace = {};
    try { notifikace = u.notifikace ? JSON.parse(u.notifikace) : {}; } catch (e) { notifikace = {}; }

    const plan = planNotifikaceUzivatele_(notifikace, dnes);
    if (!plan.posli) {
      Logger.log('Notifikace ' + u.jmeno + ': přeskočeno – ' + plan.duvod);
      vysledky.push({ uzivatelId: u.id, jmeno: u.jmeno, posli: false, duvod: plan.duvod, pocetAkci: 0 });
      return;
    }

    const from = new Date(dnes); from.setHours(0, 0, 0, 0);
    const to = new Date(from.getTime() + (Number(notifikace.frekvenceDny) || 1) * 86400000);
    const obsah = digestProUzivatele_(ss, u.id, from, to);
    if (!obsah.ok) {
      Logger.log('Notifikace ' + u.jmeno + ': přeskočeno – ' + obsah.error);
      vysledky.push({ uzivatelId: u.id, jmeno: u.jmeno, posli: false, duvod: obsah.error, pocetAkci: 0 });
      return;
    }

    if (dryRun) {
      Logger.log('[SUCHÝ BĚH] Notifikace ' + u.jmeno + ' (' + notifikace.kanaly.join('+') + '): ' +
        obsah.pocetAkci + ' akcí, NEODESLÁNO.');
      vysledky.push({ uzivatelId: u.id, jmeno: u.jmeno, posli: true, duvod: null, pocetAkci: obsah.pocetAkci });
      return;
    }

    const topic = notifikace.kanaly.indexOf('ntfy') !== -1 ? notifikace.ntfyTema : '';
    const email = notifikace.kanaly.indexOf('email') !== -1 ? notifikace.email : '';
    odeslatNotifikaci_('Tvůj přehled akcí', obsah.text, obsah.html, topic, email);

    const sh = ensureUzivateleSheet_(ss);
    const data = readUzivatele_(ss);
    const idx = data.findIndex(x => x.id === u.id);
    if (idx >= 0) {
      const aktualni = Object.assign({}, notifikace, { posledniOdeslano: dnes.toISOString() });
      sh.getRange(idx + 2, 6).setValue(JSON.stringify(aktualni));
    }

    Logger.log('Notifikace ' + u.jmeno + ' odeslána (' + notifikace.kanaly.join('+') + '), ' + obsah.pocetAkci + ' akcí.');
    vysledky.push({ uzivatelId: u.id, jmeno: u.jmeno, posli: true, duvod: null, pocetAkci: obsah.pocetAkci });
  });

  return vysledky;
}

/** Trigger cíl (time-based, viz setupTriggers) – no-arg wrapper, stejný
 *  vzor jako menuRunNow/dailyCheck. */
function sendUserNotifications() {
  try {
    sendUserNotifications_(false);
  } catch (err) {
    // #48: dřív bez try/catch – chyba byla vidět jen ve Spuštění Apps Scriptu
    notifyFail_('Notifikace uživatelům selhaly', err);
    throw err;
  }
}

/** Ruční suchý běh z menu Sheets – nic neodešle, jen zaloguje a zobrazí
 *  souhrn v alertu (View → Executions by fungovalo taky, ale alert je
 *  rychlejší k ověření bez otevírání logu). getUi() funguje jen v UI
 *  kontextu (menu klik), proto je to samostatná funkce, ne parametr
 *  sdílený s time-based triggerem sendUserNotifications() výš. */
function sendUserNotificationsDryRun_() {
  const vysledky = sendUserNotifications_(true);
  const radky = vysledky.map(v => v.jmeno + ': ' +
    (v.posli ? ('POSLALO BY SE (' + v.pocetAkci + ' akcí)') : ('přeskočeno – ' + v.duvod)));
  const posli = vysledky.filter(v => v.posli).length;
  SpreadsheetApp.getUi().alert('Suchý běh notifikací (nic se neodeslalo)\n\n' + radky.join('\n') +
    '\n\nCelkem by se poslalo: ' + posli + ' / ' + vysledky.length);
}

// ---------------------------------------------------------------------------
// v3.29: EMAIL_TIPY – fronta e-mailových tipů přijatých přes webhook
// z Cloudflare Email Workeru (viz cloudflare-worker/email-webhook.js).
// Appka zpracovává frontu jednou denně (zpracovatEmailTipy_, součást
// dailyCheck), ne synchronně při příjmu – viz apiEmailTip_ níže.
// ---------------------------------------------------------------------------

const EMAIL_TIPY_HLAVICKA = ['ID', 'Přijato', 'Odesílatel', 'Předmět', 'Text', 'Stav', 'ID akce', 'Zpracováno kdy', 'Poznámka'];

/** Stavy řádku EMAIL_TIPY – sdíleno mezi apiEmailTip_ (zápis) a
 *  zpracovatEmailTipy_ (čtení fronty + update po zpracování), ať se
 *  řetězcové hodnoty nerozjedou na dvou místech. */
const EMAIL_TIP_STAV = {
  NOVE: 'nové',
  OK: 'zpracováno-ok',
  CHYBA: 'zpracováno-chyba',
  NELZE_OVERIT: 'nelze-ověřit',
  TEST: 'test-ignorováno',   // v3.53 (#79): zpráva z testovacího profilu, bez AI ověření
};

/** PURE (v3.53, #79): je zpráva v EMAIL_TIPY z testovacího profilu? Kontaktní
 *  formulář (apiKontakt_) píše do těla řádek „Uživatelský profil: <id>“; RF test
 *  ho posílá z profilu rf-test, takže by jinak každý běh RF skončil jako tip
 *  ověřovaný přes AI („nešlo ověřit“ v denní notifikaci). Pravidlo pro testovací
 *  profil je stejné jako jinde (jeTestovaciProfil_). Konec řádku může být
 *  skutečný, nebo doslovné \n (tak je tělo uložené v listu EMAIL_TIPY). */
function jeTestovaciEmailTip_(text) {
  const m = /Uživatelský profil:\s*([^\s\\]+)/.exec(String(text || ''));
  return !!m && jeTestovaciProfil_(m[1]);
}

function ensureEmailTipySheet_(ss) {
  let sh = ss.getSheetByName(SHEET.EMAIL_TIPY);
  if (!sh) {
    sh = ss.insertSheet(SHEET.EMAIL_TIPY);
    sh.getRange(1, 1, 1, EMAIL_TIPY_HLAVICKA.length).setValues([EMAIL_TIPY_HLAVICKA])
      .setFontWeight('bold').setBackground('#8a2e2e').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** API: přijme e-mailový tip z Cloudflare Email Workeru (webhook na tomhle
 *  /exec endpointu) a zařadí ho do fronty EMAIL_TIPY ke zpracování při
 *  příští denní kontrole (zpracovatEmailTipy_). Autentizace přes VLASTNÍ
 *  sdílený token EMAIL_WEBHOOK_TOKEN (Script Property) – záměrně NE stejný
 *  jako WEB_TOKEN (ten odemyká přímé spuštění AI hledání, jiná důvěryhodnostní
 *  hranice; únik jednoho tokenu nemá odemknout obojí). Endpoint jen ZAPÍŠE
 *  do fronty a hned vrátí – žádné volání Anthropic API tady (webhook musí
 *  odpovědět rychle, a AI zpracování má běžet v denním rytmu, ne při každém
 *  příchozím mailu). */
function apiEmailTip_(ss, token, from, subject, text) {
  const props = PropertiesService.getScriptProperties();
  const ocekavanyToken = props.getProperty('EMAIL_WEBHOOK_TOKEN');
  if (!ocekavanyToken || token !== ocekavanyToken) return { ok: false, error: 'Neplatný token.' };

  const textOrez = String(text || '').trim();
  if (!textOrez) return { ok: false, error: 'Prázdný text mailu.' };
  if (textOrez.length > EMAIL_TIP_TEXT_MAX) {
    return { ok: false, error: 'Text je příliš dlouhý (max ' + EMAIL_TIP_TEXT_MAX + ' znaků).' };
  }

  const sh = ensureEmailTipySheet_(ss);
  const id = Utilities.getUuid();
  sh.appendRow([
    id,
    formatDate_(new Date()),
    String(from || '').trim(),
    String(subject || '').trim(),
    textOrez,
    EMAIL_TIP_STAV.NOVE,
    '',
    '',
    '',
  ]);
  return { ok: true, id };
}

/** PURE-ish: seznam názvů profilů z LOKALITY (sloupec B), bez prázdných
 *  řádků. Stejná data jako readMetaApi_.profily, jen zúžená na pouhé názvy
 *  – použito v zpracovatEmailTipy_ pro mapování obec→profil. */
function nazvyProfiluLokalit_(ss) {
  const sh = ss.getSheetByName(SHEET.LOKALITY);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 2, sh.getLastRow() - 1, 1).getValues()
    .map(row => String(row[0] || '').trim())
    .filter(Boolean);
}

/** v3.29: zpracuje frontu EMAIL_TIPY (řádky se stavem "nové") – pro každý
 *  zavolá callAnthropicEmailTip_ (AI ověření webem), a pokud se podaří najít
 *  a ověřit konkrétní akci, zapíše ji do AKCE stejnou cestou jako běžná
 *  kontrola (upsertEvents_/zajistitSouradniceProAkce_). Volá se z dailyCheck
 *  PŘED runCheck_('denní kontrola') – viz krok C.
 *
 *  Mapování obec→profil: normalizovaný přesný match proti profilům v
 *  LOKALITY (nazvyProfiluLokalit_). Bez shody se akce NEZAPISUJE do AKCE
 *  (rozhodnutí 20. 8. 2026: raději nezapsat nespolehlivá data než riskovat
 *  matoucí výsledek, který by se nikde nezobrazil) – řádek dostane stav
 *  "nelze-ověřit" s poznámkou k ruční kontrole.
 *
 *  Časový rozpočet 2 min – dailyCheck pak ještě potřebuje čas na běžnou
 *  kontrolu (runCheck_) v rámci 6min limitu Apps Scriptu, stejný duch jako
 *  zpracovatSledovanaMesta (tam 4,5 min, protože běží samostatně).
 *
 *  Vrací { celkem, ok, chyba, nelzeOverit } pro denní report (notifyOk_). */
function zpracovatEmailTipy_(ss) {
  const stats = { celkem: 0, ok: 0, chyba: 0, nelzeOverit: 0 };
  const sh = ss.getSheetByName(SHEET.EMAIL_TIPY);
  if (!sh) return stats;   // list ještě nikdy nevznikl (žádný tip nikdy nepřišel)

  const lastRow = sh.getLastRow();
  if (lastRow < 2) return stats;

  const data = sh.getRange(2, 1, lastRow - 1, EMAIL_TIPY_HLAVICKA.length).getValues();
  const profily = new Set(nazvyProfiluLokalit_(ss).map(p => norm_(p)));
  const dnes = formatDate_(new Date());
  const CAS_LIMIT_MS = 2 * 60 * 1000;
  const t0 = Date.now();

  for (let i = 0; i < data.length; i++) {
    if (Date.now() - t0 > CAS_LIMIT_MS) {
      Logger.log('zpracovatEmailTipy_: přerušeno kvůli časovému limitu po ' + stats.celkem + ' tipech.');
      break;
    }
    const row = data[i];
    if (String(row[5] || '') !== EMAIL_TIP_STAV.NOVE) continue;   // jen nezpracované
    const r = i + 2;   // 1-based řádek v listu (řádek 1 = hlavička)
    const text = String(row[4] || '');
    // v3.53 (#79): zprávy z testovacího profilu bez AI ověření a mimo statistiku
    // denní notifikace (jen záznam stavu, ať je fronta čistá).
    if (jeTestovaciEmailTip_(text)) {
      sh.getRange(r, 6, 1, 4).setValues([[EMAIL_TIP_STAV.TEST, '', dnes, 'Zpráva z testovacího profilu, bez AI ověření (#79).']]);
      continue;
    }
    stats.celkem++;

    try {
      const events = callAnthropicEmailTip_(text);
      if (!events || events.length === 0) {
        sh.getRange(r, 6, 1, 4).setValues([[EMAIL_TIP_STAV.NELZE_OVERIT, '', dnes, 'AI nenašla/neověřila konkrétní akci.']]);
        stats.nelzeOverit++;
        continue;
      }

      const ev = events[0];
      if (!profily.has(norm_(ev.obec))) {
        sh.getRange(r, 6, 1, 4).setValues([[EMAIL_TIP_STAV.NELZE_OVERIT, '', dnes,
          'Obec "' + (ev.obec || '') + '" není mezi pokrytými profily – nutná ruční kontrola.']]);
        stats.nelzeOverit++;
        continue;
      }

      const zakladniCfg = readCriteria_(ss.getSheetByName(SHEET.KRITERIA));
      const cfg = cfgProMesto_(zakladniCfg, ev.obec);
      ev.primarni_zdroj = ev.primarni_zdroj || 'e-mailový tip';
      ev.poznamka = ['e-mailový tip'].concat(ev.poznamka ? [ev.poznamka] : []).join(' – ');

      const upsertStats = upsertEvents_(ss, cfg, [ev]);
      zajistitSouradniceProAkce_(ss, [ev]);
      logKontrola_(ss, 'email-tip', cfg, upsertStats, 0, vyberModelProKontrolu_('email-tip'));

      // Pozn.: ev.id je ID vygenerované AI pro TENHLE požadavek – pokud
      // upsertEvents_ akci spároval s JIŽ existujícím řádkem (dedup podle
      // data+názvu+místa), skutečné ID v AKCE může být jiné (starší). Pro
      // účely audit stopy v EMAIL_TIPY je to přijatelná nepřesnost, ne bug.
      sh.getRange(r, 6, 1, 4).setValues([[EMAIL_TIP_STAV.OK, ev.id || '', dnes, '']]);
      stats.ok++;
    } catch (err) {
      sh.getRange(r, 6, 1, 4).setValues([[EMAIL_TIP_STAV.CHYBA, '', dnes, String(err).slice(0, 500)]]);
      stats.chyba++;
    }
  }

  return stats;
}

/** API: kontaktní formulář ("Kontakt" vedle profilového badge) – e-mail na
 *  KONTAKT_EMAIL přes MailApp. Dostupné i bez přihlášení (anonymní rodinný
 *  tip) – uzivatelId je jen kontext do těla zprávy, ne podmínka. Jednoduchý
 *  globální cooldown proti spamu, stejný duch jako spustKontroluCore_/
 *  WEB_COOLDOWN_MS. Cooldown se nastaví, až když se e-mail skutečně podaří
 *  odeslat – neúspěšný pokus (výpadek MailApp) nemá blokovat opakování.
 *  `email` je nepovinný kontakt pro odpověď (bez validace formátu) – jde do
 *  `replyTo`, protože MailApp.sendEmail() odesílá jako vlastní Google účet
 *  provozovatele, takže by jinak nešlo poznat, komu odpovědět (ověřeno
 *  naostro 10. 8. 2026). */
function apiKontakt_(jmeno, zprava, email, uzivatelId) {
  const zpravaOrez = String(zprava || '').trim();
  if (!zpravaOrez) return { ok: false, error: 'Napiš prosím nějakou zprávu.' };
  if (zpravaOrez.length > KONTAKT_ZPRAVA_MAX) {
    return { ok: false, error: 'Zpráva je příliš dlouhá (max ' + KONTAKT_ZPRAVA_MAX + ' znaků).' };
  }

  const props = PropertiesService.getScriptProperties();
  const posledni = Number(props.getProperty('KONTAKT_LAST_SENT') || 0);
  if (Date.now() - posledni < KONTAKT_COOLDOWN_MS) {
    // Cooldown je globální (celá appka, ne jen tenhle profil) – hláška proto
    // výslovně počítá s tím, že "poslední" odeslání mohl spustit kdokoli
    // jiný z rodiny, ne nutně stejný člověk, co teď dostal odmítnutí.
    return { ok: false, error: 'Zpráva byla odeslána před chvílí (možná někým jiným z rodiny) - zkus to prosím za půl minuty.' };
  }

  const jmenoOrez = String(jmeno || '').trim();
  const emailOrez = String(email || '').trim();
  const telo = [
    'Jméno: ' + (jmenoOrez || '(neuvedeno)'),
    'Email pro odpověď: ' + (emailOrez || '(neuveden)'),
    'Uživatelský profil: ' + (uzivatelId || '(anonymní)'),
    'Odesláno: ' + formatDate_(new Date()),
    '',
    zpravaOrez,
  ].join('\n');
  const predmet = '[Kulturní radar] Zpráva od ' + (jmenoOrez || 'anonym');

  try {
    if (emailOrez) {
      MailApp.sendEmail(KONTAKT_EMAIL, predmet, telo, { replyTo: emailOrez });
    } else {
      MailApp.sendEmail(KONTAKT_EMAIL, predmet, telo);
    }
  } catch (e) {
    return { ok: false, error: 'Odeslání selhalo, zkus to prosím později.' };
  }
  props.setProperty('KONTAKT_LAST_SENT', String(Date.now()));
  return { ok: true };
}

/** Spustí AI hledání akcí NA VYŽÁDÁNÍ s osobními kritérii uživatelského profilu
 *  (kategorie/dojezd přepsané, zbytek – lokalita, horizont – z domácího profilu
 *  v KRITÉRIÍCH). Náklad na API vzniká jen při explicitním kliknutí uživatele,
 *  ne automaticky. Nalezené akce se zapíší do AKCE stejnou cestou jako běžná
 *  kontrola (upsertEvents_), takže je uvidí i ostatní profily. */
function apiNajdiProUzivatele_(ss, uzivatelId, tok) {
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('WEB_TOKEN');
  if (!token || tok !== token) return { ok: false, error: 'Neplatný token.' };

  const uzivatel = readUzivatele_(ss).find(u => u.id === uzivatelId);
  if (!uzivatel) return { ok: false, error: 'profil nenalezen' };
  let osobniFiltry = {};
  try { osobniFiltry = uzivatel.filtry ? JSON.parse(uzivatel.filtry) : {}; } catch (e) { osobniFiltry = {}; }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { ok: false, error: 'Jiná kontrola právě probíhá, zkus to za chvíli.' };

  try {
    const krit = ss.getSheetByName(SHEET.KRITERIA);
    const cfg = readCriteria_(krit);
    if (osobniFiltry.kategorie) cfg.kategorie = osobniFiltry.kategorie;
    if (osobniFiltry.dojezd) cfg.dojezd = osobniFiltry.dojezd;

    const zdroje = readSources_(ss, cfg.profil);
    if (zdroje.length === 0) {
      return { ok: false, error: 'Pro profil "' + cfg.profil + '" nejsou v ZDROJÍCH žádné zdroje (ani VŠECHNY).' };
    }

    const typKontroly = 'osobní hledání (' + uzivatel.jmeno + ')';
    const events = callAnthropic_(cfg, zdroje, typKontroly);
    const stats = upsertEvents_(ss, cfg, events);
    zajistitSouradniceProAkce_(ss, events);
    logKontrola_(ss, typKontroly, cfg, stats, zdroje.length, vyberModelProKontrolu_(typKontroly));

    return { ok: true, jmeno: uzivatel.jmeno, nove: stats.nove || 0, aktualizovano: stats.zmenene || 0 };
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------------------
// SOUŘADNICE – cache geokódovaných míst pro garantovaný pin na mapě (v3.14).
// Zdroj: Nominatim (OpenStreetMap) – zdarma, bez klíče, vyžaduje identifikační
// User-Agent a max 1 dotaz/s (zdvořilostní pravidla, stejný duch jako met.no).
// ---------------------------------------------------------------------------

const SOURADNICE_HLAVICKA = ['Klíč', 'Lat', 'Lng', 'Zdrojový text', 'Zjištěno'];
const NOMINATIM_USER_AGENT = 'KulturniRadar/' + VERZE + ' (+https://github.com/Akimto01/Kulturni_radar)';

function ensureSouradniceSheet_(ss) {
  let sh = ss.getSheetByName(SHEET.SOURADNICE);
  if (!sh) {
    sh = ss.insertSheet(SHEET.SOURADNICE);
    sh.getRange(1, 1, 1, SOURADNICE_HLAVICKA.length).setValues([SOURADNICE_HLAVICKA])
      .setFontWeight('bold').setBackground('#2e6e5e').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** PURE: klíč do cache SOUŘADNIC – normalizované misto+obec (nezávislé na
 *  velikosti písmen/diakritice, stejná lokalita = stejný klíč napříč akcemi). */
function klicSouradnic_(misto, obec) {
  return norm_(String(misto || '').trim() + '|' + String(obec || '').trim());
}

/** PURE: dotaz pro Nominatim – misto+obec (nebo jen obec), vždy s „Česko“
 *  jako nápovědou země pro přesnější/rychlejší shodu. '' když není co hledat. */
function sestavDotazGeokodovani_(misto, obec) {
  const cast = [misto, obec].map(s => String(s || '').trim()).filter(Boolean);
  if (!cast.length) return '';
  return cast.join(', ') + ', Česko';
}

/** PURE (v3.44): záložní, zjednodušený dotaz pro Nominatim – jen první část
 *  místa před čárkou, pomlčkou nebo závorkou + obec. „Fléda, Štefánikova 266/24,
 *  Brno“ → „Fléda, Brno, Česko“; „Zelný trh – horní část“ → „Zelný trh, Brno,
 *  Česko“. Plný text s číslem popisným/upřesněním Nominatim často nenajde.
 *  '' když zjednodušit nejde (místo bez oddělovače, příliš krátká první část). */
function sestavZjednodusenyDotazGeokodovani_(misto, obec) {
  const m = String(misto || '').trim();
  const prvni = m.split(/\s*(?:,|\(|\s[-\u2013\u2014]\s)\s*/)[0].trim();
  if (!prvni || prvni.length < 3 || prvni === m) return '';
  return sestavDotazGeokodovani_(prvni, obec);
}

/** v3.66: aliasy velkých akcí z listu ALIASY (A Klíčová slova, B Jednotný název,
 *  C Profil – prázdné = všechny profily, D Poznámka). Chybějící list = žádné aliasy. */
function readAliasy_(ss) {
  const sh = ss.getSheetByName(SHEET.ALIASY);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues()
    .map(r => ({ vzor: parsovatVzorAliasu_(r[0]), nazev: String(r[1] || '').trim(), profil: String(r[2] || '').trim() }))
    .filter(a => a.vzor.length && a.nazev);
}

/** PURE (v3.66): „vánoce brn*“ → [{slovo: 'vanoce', prefix: false}, {slovo: 'brn', prefix: true}].
 *  Slova odděluje mezera, čárka nebo „+“; velikost písmen a diakritika se ignorují,
 *  hvězdička na konci znamená „začíná na“ (brn* = Brno, Brněnské, brněnský…). */
function parsovatVzorAliasu_(text) {
  return String(text == null ? '' : text).split(/[\s,+]+/).filter(Boolean)
    .map(w => ({ prefix: /\*$/.test(w), slovo: normNazev_(w.replace(/\*+$/, '')).replace(/ /g, '') }))
    .filter(t => t.slovo);
}

/** PURE (v3.66): jednotný název z prvního aliasu, jehož všechna klíčová slova
 *  název obsahuje (jako celá slova, nebo jako začátek slova u „*“) a jehož profil
 *  je prázdný nebo shodný. '' když žádný alias nesedí.
 *  Porovnává se jen hlavní část názvu: bez závorek a bez textu za první pomlčkou.
 *  Konkrétní akce v sérii („LUCIE – koncert (Vánoce Brno)“, „Koncert – Vánoce
 *  v Brně“) tak alias série nedostane, stejně jako u jeAkceVSerii_ (v3.62). */
function najdiAlias_(aliasy, profil, nazev) {
  if (!aliasy || !aliasy.length) return '';
  const hlavni = zakladNazvu_(nazev).split(/\s+[–—-]\s+/)[0];
  const slova = normNazev_(hlavni).split(' ').filter(Boolean);
  const hit = aliasy.find(a => (!a.profil || norm_(a.profil) === norm_(profil))
    && a.vzor.every(t => slova.some(w => (t.prefix ? w.indexOf(t.slovo) === 0 : w === t.slovo))));
  return hit ? hit.nazev : '';
}

/** Čte list SOUŘADNICE do prostých objektů. I/O – bez logiky. */
function readSouradnice_(ss) {
  const sh = ss.getSheetByName(SHEET.SOURADNICE);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, SOURADNICE_HLAVICKA.length).getValues()
    .map(r => ({ klic: String(r[0] || ''), lat: Number(r[1]), lng: Number(r[2]) }))
    .filter(r => r.klic && !isNaN(r.lat) && !isNaN(r.lng));
}

/** PURE: pole řádků SOUŘADNIC → Map(klíč → {lat, lng}). */
function souradniceMapy_(rows) {
  const mapa = new Map();
  rows.forEach(r => mapa.set(r.klic, { lat: r.lat, lng: r.lng }));
  return mapa;
}

/** Připíše novou souřadnici do listu (jen přidání řádku – cache se nikdy
 *  netoggluje ani nemaže, na rozdíl od OZNAČENÍ). */
function pridatSouradnici_(ss, klic, lat, lng, zdrojText) {
  const sh = ensureSouradniceSheet_(ss);
  sh.appendRow([klic, lat, lng, zdrojText, formatDateOnly_(new Date())]);
  invalidovatCacheEventu_();   // v3.26: SOUŘADNICE se změnilo – ovlivňuje lat/lng v apiEvents
}

/** Zavolá Nominatim pro daný dotaz; vrací {lat, lng} nebo null. Sama si
 *  odpočká zdvořilostní pauzu (1,1 s) – volá se JEN při cache-miss, takže
 *  jedna pauza na jednu skutečně novou lokalitu, ne na každý dotaz akce. */
function geocodovatNominatim_(dotaz) {
  if (!dotaz) return null;
  Utilities.sleep(1100);
  const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=cz&q=' + encodeURIComponent(dotaz);
  const vysledky = fetchJson_(url, { 'User-Agent': NOMINATIM_USER_AGENT });
  if (!vysledky || !vysledky.length) return null;
  const lat = Number(vysledky[0].lat);
  const lng = Number(vysledky[0].lon);
  if (isNaN(lat) || isNaN(lng)) return null;
  return { lat, lng };
}

/** Vrátí souřadnice pro misto+obec – z cache, nebo (při cache-miss) čerstvě
 *  z Nominatim a rovnou zapíše do listu i do `cache` (aby se v rámci jednoho
 *  běhu stejná lokalita negeokódovala dvakrát). null při neúspěchu (např.
 *  nejednoznačný text „Kabinet MÚZ nebo open air lokace“ – to je v pořádku,
 *  frontend pak spadne zpět na textové vyhledávání). */
function zajistitSouradnice_(ss, misto, obec, cache) {
  const klic = klicSouradnic_(misto, obec);
  if (!klic) return null;
  if (cache.has(klic)) return cache.get(klic);
  const dotaz = sestavDotazGeokodovani_(misto, obec);
  let vysledek = null;
  let pouzityDotaz = dotaz;
  try {
    vysledek = geocodovatNominatim_(dotaz);
  } catch (e) { Logger.log('geokódování selhalo pro "' + dotaz + '": ' + e); }
  // v3.44: plný text neprošel → zkusit zjednodušený (první část místa + obec),
  // výsledek se uloží pod PŮVODNÍ klíč, ať ho readEventsApi_ najde.
  if (!vysledek) {
    const zjednoduseny = sestavZjednodusenyDotazGeokodovani_(misto, obec);
    if (zjednoduseny && zjednoduseny !== dotaz) {
      try {
        vysledek = geocodovatNominatim_(zjednoduseny);
        if (vysledek) pouzityDotaz = zjednoduseny;
      } catch (e) { Logger.log('geokódování selhalo pro "' + zjednoduseny + '": ' + e); }
    }
  }
  if (vysledek) {
    pridatSouradnici_(ss, klic, vysledek.lat, vysledek.lng, pouzityDotaz);
  }
  cache.set(klic, vysledek);   // i null se cachuje – ať se nejednoznačný text nezkouší pořád dokola
  return vysledek;
}

/** Po každém běhu kontroly proaktivně doplní souřadnice pro lokality nově
 *  nalezených/aktualizovaných akcí – na POZADÍ (je to trigger, nikdo nečeká),
 *  takže frontend při běžném načtení stránky čte jen hotovou cache, nikdy
 *  negeokóduje synchronně za uživatele. Chyba tady nesmí shodit celou kontrolu.
 *  v3.70: volby (nepovinné) = { cache, smiPokracovat, nedohledane } – sdílená
 *  cache, funkce rozpočtu volaná před každým místem mimo cache a Set, kam se
 *  přidají klíče míst, na která nezbyl čas. */
function zajistitSouradniceProAkce_(ss, events, volby) {
  try {
    const v = volby || {};
    const cache = v.cache || souradniceMapy_(readSouradnice_(ss));
    const zpracovano = new Set();
    events.forEach(ev => {
      const klic = klicSouradnic_(ev.misto, ev.obec);
      if (!klic || zpracovano.has(klic)) return;
      zpracovano.add(klic);
      if (cache.has(klic)) return;
      if (v.smiPokracovat && !v.smiPokracovat()) { v.nedohledane.add(klic); return; }
      zajistitSouradnice_(ss, ev.misto, ev.obec, cache);
    });
  } catch (e) { Logger.log('zajistitSouradniceProAkce_ selhalo: ' + e); }
}

/** v3.44: kolik lokalit bez souřadnic se smí zkusit dohledat v jednom denním
 *  běhu – každá stojí 1–2 dotazy na Nominatim (1,1 s pauza, pravidlo 1 dotaz/s). */
const SOURADNICE_DENNI_LIMIT = 10;

/** PURE (v3.44): lokality budoucích (i právě probíhajících) akcí, které ještě
 *  nemají souřadnice v cache – bez duplicit, seřazené od nejbližšího termínu
 *  (nejbližší akce mají z pinu/počasí největší užitek). */
function vyberLokalityBezSouradnic_(data, cache, dnes) {
  const kandidati = [];
  const videno = new Set();
  data.forEach(row => {
    const stav = norm_(row[13]);
    if (stav === 'zrušeno' || stav === 'proběhlo') return;
    const od = parseCzDate_(row[1]);
    if (!od) return;
    const konec = parseCzDate_(row[2]) || od;
    if (konec < dnes) return;
    const klic = klicSouradnic_(row[5], row[6]);
    if (!klic || cache.has(klic) || videno.has(klic)) return;
    videno.add(klic);
    kandidati.push({ misto: row[5], obec: row[6], od });
  });
  kandidati.sort((a, b) => a.od - b.od);
  return kandidati.map(k => ({ misto: k.misto, obec: k.obec }));
}

/** v3.44: denní pokus dohledat souřadnice u budoucích akcí, kterým chybí –
 *  dřív se geokódovalo jen pro akce z právě proběhlého běhu, takže lokalita,
 *  která jednou neprošla, zůstala bez pinu i počasí navždy. Max `limit`
 *  lokalit na běh. Chyba tady nesmí shodit denní kontrolu. Vrací počet doplněných.
 *  v3.70: volby stejné jako u zajistitSouradniceProAkce_ (nepovinné). */
function doplnitChybejiciSouradnice_(ss, limit, volby) {
  try {
    const v = volby || {};
    const sh = ss.getSheetByName(SHEET.AKCE);
    if (!sh || sh.getLastRow() < 2) return 0;
    const data = sh.getRange(2, 1, sh.getLastRow() - 1, AKCE_COLS).getValues();
    const dnes = new Date(); dnes.setHours(0, 0, 0, 0);
    const cache = v.cache || souradniceMapy_(readSouradnice_(ss));
    let doplneno = 0;
    vyberLokalityBezSouradnic_(data, cache, dnes).slice(0, limit).forEach(k => {
      if (v.smiPokracovat && !v.smiPokracovat()) {
        if (v.nedohledane) v.nedohledane.add(klicSouradnic_(k.misto, k.obec));
        return;
      }
      if (zajistitSouradnice_(ss, k.misto, k.obec, cache)) doplneno++;
    });
    return doplneno;
  } catch (e) {
    Logger.log('doplnitChybejiciSouradnice_ selhalo: ' + e);
    return 0;
  }
}

/** Jednorázové (ruční, z menu) doplnění souřadnic pro VŠECHNY existující akce
 *  v AKCÍCH – pro lokality, které vznikly před nasazením v3.14. Respektuje
 *  6min limit běhu Apps Scriptu: přestane včas, příští ruční spuštění
 *  pokračuje tam, kde cache skončila (už hotové lokality se přeskočí). */
function doplnitSouradniceZpetne() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEET.AKCE);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return;
  const data = sh.getRange(2, 1, lastRow - 1, AKCE_COLS).getValues();
  const cache = souradniceMapy_(readSouradnice_(ss));
  const zpracovano = new Set();
  const t0 = Date.now();
  let doplneno = 0;
  for (let i = 0; i < data.length; i++) {
    if (Date.now() - t0 > 4.5 * 60 * 1000) {
      Logger.log('doplnitSouradniceZpetne: přerušeno kvůli časovému limitu, doplněno ' + doplneno + '.');
      break;
    }
    const misto = data[i][5], obec = data[i][6];
    const klic = klicSouradnic_(misto, obec);
    if (!klic || zpracovano.has(klic) || cache.has(klic)) continue;
    zpracovano.add(klic);
    const vysledek = zajistitSouradnice_(ss, misto, obec, cache);
    if (vysledek) doplneno++;
  }
  Logger.log('doplnitSouradniceZpetne: hotovo, nově doplněno ' + doplneno + ' souřadnic.');
}

// ---------------------------------------------------------------------------
// POČASÍ (v3.22) – předpověď u budoucích akcí, přepočítává se při každém
// běhu triggeru prepocitatPocasi (od v3.59 neděle 22:00, čtvrtek 11:00), ne
// jen jednou při vzniku akce. Souřadnice se berou z existující cache
// SOUŘADNICE (Nominatim) – žádné druhé geokódování jen pro počasí.
// Zdroj: od v3.60 jen met.no (~9 dní dopředu, dál NA); Open-Meteo z Apps
// Scriptu trvale vracelo 429 (#81). Oddělený list, žádný zásah do sloupců AKCE A:V.
// ---------------------------------------------------------------------------

const POCASI_HLAVICKA = ['ID akce', 'Aktualizováno', 'Stav', 'Kód počasí', 'Teplota (°C)'];
const POCASI_LIMIT_NOVYCH_OBCI = 10;   // v3.44: max nově geokódovaných obcí za běh (Nominatim 1 dotaz/s)

function ensurePocasiSheet_(ss) {
  let sh = ss.getSheetByName(SHEET.POCASI);
  if (!sh) {
    sh = ss.insertSheet(SHEET.POCASI);
    sh.getRange(1, 1, 1, POCASI_HLAVICKA.length).setValues([POCASI_HLAVICKA])
      .setFontWeight('bold').setBackground('#2e5c7a').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** Čte list POČASÍ do prostých objektů. I/O – bez logiky. */
function readPocasi_(ss) {
  const sh = ss.getSheetByName(SHEET.POCASI);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, POCASI_HLAVICKA.length).getValues()
    .map(r => ({
      id: String(r[0] || ''), aktualizovano: cellText_(r[1]), stav: String(r[2] || ''),
      kod: r[3] === '' ? '' : Number(r[3]), teplota: r[4] === '' ? '' : Number(r[4]),
    }))
    .filter(r => r.id);
}

/** PURE: pole řádků POČASÍ → Map(id akce → záznam). */
function pocasiMapy_(rows) {
  const mapa = new Map();
  rows.forEach(r => mapa.set(r.id, r));
  return mapa;
}

/** Přepíše list POČASÍ zadanými řádky (full-rewrite jako OZNAČENÍ – dataset je
 *  malý a vždy jen budoucí akce, staré řádky tak přirozeně odpadnou samy). */
function zapsatPocasi_(ss, rows) {
  const sh = ensurePocasiSheet_(ss);
  const posledni = sh.getLastRow();
  if (posledni > 1) sh.getRange(2, 1, posledni - 1, POCASI_HLAVICKA.length).clearContent();
  if (rows.length) {
    sh.getRange(2, 1, rows.length, POCASI_HLAVICKA.length).setValues(
      rows.map(r => [r.id, r.aktualizovano, r.stav, r.kod, r.teplota]));
  }
  invalidovatCacheEventu_();   // v3.26: POČASÍ se změnilo – ovlivňuje pole pocasi v apiEvents
}

/** PURE: převod hrubého met.no textu (metNoTextFor_) na číselný kód ve
 *  stejné škále jako WMO weathercode z Open-Meteo – aby políčko počasí u
 *  akce mělo JEDNOTNÝ číselný kód bez ohledu na zdroj (frontend mapuje jen
 *  jednou, na weathercode). */
function metNoTextNaKod_(text) {
  const mapa = {
    'jasno': 0, 'skoro jasno': 1, 'polojasno': 2, 'zataženo': 3, 'mlha': 45,
    'mrholení': 51, 'déšť': 61, 'sněžení': 71, 'přeháňky': 80,
    'sněhové přeháňky': 85, 'bouřky': 95, 'proměnlivo': 2,
  };
  return mapa.hasOwnProperty(text) ? mapa[text] : 2;
}

/** PURE: rozhodne výsledný záznam počasí pro JEDNU budoucí akci (od v3.60 jen
 *  z met.no; v3.65 odstraněna dřívější větev pro Open-Meteo i parametry iso
 *  a forecast, které už dostávaly jen null).
 *  - souradnice chybí (ještě negeokódováno) → NA.
 *  - metNoDenni (výsledek agregovatMetNoDen_ pro datum akce) → OK.
 *  - v3.44: met.no odpověděl (metNoOdpovedel), ale pro datum akce nemá data
 *    (vidí ~9 dní) → NA, ne CHYBA – dosah předpovědi, ne výpadek.
 *  - met.no neodpověděl → CHYBA, se zachováním poslední OK hodnoty ze
 *    `stary`, pokud existuje (jinak prázdno, ale stav zůstává CHYBA, ať
 *    frontend a KONTROLY vidí skutečný výpadek). */
function vyhodnotPocasiUdalosti_(souradnice, metNoDenni, stary, metNoOdpovedel) {
  if (!souradnice) return { stav: 'NA', kod: '', teplota: '' };
  if (metNoDenni) {
    return {
      stav: 'OK',
      kod: metNoTextNaKod_(metNoTextFor_(metNoDenni.symbolCode)),
      teplota: Math.round(metNoDenni.maxTeplota),
    };
  }
  // v3.44: met.no odpověděl, jen pro tohle datum nemá data (vidí ~9 dní, akce
  // je dál) → to není výpadek, ale dosah předpovědi: NA, ne CHYBA.
  if (metNoOdpovedel) return { stav: 'NA', kod: '', teplota: '' };
  if (stary && stary.kod !== '' && stary.kod != null) {
    return { stav: 'CHYBA', kod: stary.kod, teplota: stary.teplota };
  }
  return { stav: 'CHYBA', kod: '', teplota: '' };
}

/** PURE (v3.44): pole důvodů selhání → „HTTP 429 ×3, síť ×1“ (nejčastější
 *  první). Prázdné pole → ''. */
function shrnoutKodySelhani_(kody) {
  const pocty = {};
  (kody || []).forEach(k => {
    const popis = typeof k === 'number' ? 'HTTP ' + k : String(k == null ? 'neznámo' : k);
    pocty[popis] = (pocty[popis] || 0) + 1;
  });
  return Object.keys(pocty)
    .sort((a, b) => pocty[b] - pocty[a] || a.localeCompare(b))
    .map(p => p + ' ×' + pocty[p])
    .join(', ');
}

/** Zaloguje do KONTROL, že se pro část akcí nepodařilo počasí získat ani ze
 *  záložního met.no – stejný vzor jako ostatní API chyby v projektu (viz
 *  runSelfTest / weatherApiDostupne_), ať je to vidět i mimo Apps Script log. */
function logKontrolaPocasi_(ss, pocetChyb, diag) {
  try {
    const sh = ss.getSheetByName(SHEET.KONTROLY);
    if (!sh) return;
    // v3.44: kromě počtu akcí ve stavu CHYBA i skutečné důvody selhání
    // (HTTP kódy) – dřív fetchJson_ kód zahazoval a příčina nebyla vidět.
    const d = diag || {};
    let rozsah = 'CHYBA u ' + pocetChyb + ' akc(í/e)';
    if (d.metNoKody && d.metNoKody.length) {
      rozsah += '; met.no selhalo ' + d.metNoKody.length + '× (' + shrnoutKodySelhani_(d.metNoKody) + ')';
    }
    sh.appendRow([
      formatDate_(new Date()), 'aktualizace počasí',
      rozsah,
      0, 0, 0, 0, 0, 0, 0,
      pocetChyb ? 'Poslední známá hodnota zachována v listu POČASÍ (stav CHYBA).'
        : 'Žádná akce ve stavu CHYBA – N/A mimo dosah předpovědi met.no.',
      'Apps Script automatizace']);
  } catch (e) { Logger.log('Log do KONTROL (počasí) selhal: ' + e); }
}

// v3.70 (#100): dohledání míst bez souřadnic před přepočtem počasí.
const POCASI_DOHLEDANI_LIMIT = 30;                // míst na běh
const POCASI_DOHLEDANI_ROZPOCET_MS = 120 * 1000;  // pak se další místo nezačne, zbytek běhu má počasí

/** v3.59 (#81 krok 1): obsluha triggeru přepočtu počasí (neděle 22:00,
 *  čtvrtek 11:00). Vlastní běh s vlastním limitem 6 min, nezávislý na AI
 *  části. Sdílí zámek se sledovanými městy, ať nepřepisují AKCE a POČASÍ
 *  souběžně; když je zámek obsazený ani po 30 s, běh skončí a počasí
 *  přepočítá příští trigger.
 *  v3.70 (#100): napřed dohledá souřadnice míst, na která v denní kontrole
 *  nezbyl čas, ať z nich počasí rovnou vychází. */
function prepocitatPocasi() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { Logger.log('prepocitatPocasi: jiný běh právě probíhá – končím.'); return; }
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    sHlidanimUkonceni_(ss, 'POCASI', 'přepočet počasí', () => {
      const t0 = Date.now();
      doplnitChybejiciSouradnice_(ss, POCASI_DOHLEDANI_LIMIT,
        { smiPokracovat: () => Date.now() - t0 < POCASI_DOHLEDANI_ROZPOCET_MS });
      aktualizujPocasi_(ss);
    });
  } finally {
    lock.releaseLock();
  }
}

/** v3.61 (#81 krok 3, varianta D z #49): tvrdé ukončení limitem 6 min nejde
 *  zachytit (try/finally neproběhne). Běh si proto pod zámkem zapíše do Script
 *  Properties značku se startem a po doběhnutí (i s výjimkou) ji smaže. Když
 *  další běh značku najde, předchozí nedoběhl: řádek do KONTROL a notifikace.
 *  Hlášení přijde až s dalším během, dřív to bez vlastního triggeru nejde.
 *  v3.70: dailyCheck ho používá bez zámku (běží jen z jednoho denního triggeru).
 *  v3.71: hlášení uvede i poslední fázi, pokud ji běh zapisoval (zapsatFaziBehu_). */
function sHlidanimUkonceni_(ss, klic, popis, fn) {
  const props = PropertiesService.getScriptProperties();
  const znacka = 'BEH_' + klic;
  const znackaFaze = znacka + '_FAZE';
  const predchozi = props.getProperty(znacka);
  if (predchozi) nahlasitTvrdeUkonceni_(ss, popis, Number(predchozi), props.getProperty(znackaFaze));
  props.deleteProperty(znackaFaze);   // ať se fáze minulého běhu nepřičte tomuhle
  props.setProperty(znacka, String(Date.now()));
  try {
    return fn();
  } finally {
    props.deleteProperty(znacka);
    props.deleteProperty(znackaFaze);
  }
}

/** v3.71 (#100): klíč značky denní kontroly pro sHlidanimUkonceni_ a zapsatFaziBehu_. */
const BEH_DENNI_KONTROLA = 'DENNI_KONTROLA';

/** v3.71 (#100): na začátku fáze zapíše do Script Properties „čas|název“ vedle
 *  značky běhu (BEH_<klic>_FAZE). Script Properties se na rozdíl od Sheets
 *  nedávkují, takže fáze přežije i tvrdé ukončení. Chyba nesmí shodit běh. */
function zapsatFaziBehu_(klic, nazev) {
  try {
    PropertiesService.getScriptProperties().setProperty('BEH_' + klic + '_FAZE', Date.now() + '|' + nazev);
  } catch (e) { Logger.log('Zápis fáze běhu selhal: ' + e); }
}

/** PURE (v3.71): „čas|název“ → věta do hlášení; '' když běh fázi nezapsal. */
function popisFazeBehu_(faze, startMs) {
  if (!faze) return '';
  const [cas, nazev] = faze.split('|');
  return ' Poslední fáze: ' + nazev + ' (začala ' + formatDate_(new Date(Number(cas))) + ', '
    + Math.round((Number(cas) - startMs) / 1000) + ' s po startu).';
}

/** Zapíše do KONTROL řádek „běh ukončen limitem“ a pošle notifikaci. Chyba
 *  zápisu ani notifikace nesmí shodit nový běh. */
function nahlasitTvrdeUkonceni_(ss, popis, startMs, faze) {
  const zacal = isFinite(startMs) && startMs > 0 ? formatDate_(new Date(startMs)) : 'neznámo kdy';
  const text = 'Předchozí běh (' + popis + ') začal ' + zacal + ' a nedoběhl: '
    + 'nejspíš ho ukončil limit 6 min Apps Scriptu.' + popisFazeBehu_(faze, startMs);
  try {
    const sh = ss.getSheetByName(SHEET.KONTROLY);
    if (sh) sh.appendRow([formatDate_(new Date()), 'běh ukončen limitem', popis, 0, 0, 0, 0, 0, 0, 0, text, 'Apps Script automatizace']);
  } catch (e) { Logger.log('Log do KONTROL (tvrdé ukončení) selhal: ' + e); }
  try { notifyFail_('Běh nedoběhl: ' + popis, text); } catch (e) { Logger.log('Notifikace (tvrdé ukončení) selhala: ' + e); }
}

/** Hlavní běh: pro VŠECHNY budoucí akce (i mimo 16denní dosah – ty dostanou
 *  NA) přepočítá počasí a přepíše list POČASÍ. Od v3.59 ho volá vlastní
 *  trigger prepocitatPocasi (dřív zpracovatSledovanaMesta). Chyba tady nesmí
 *  shodit volajícího (proto vlastní try/catch, stejně jako u souřadnic). */
function aktualizujPocasi_(ss) {
  try {
    const akceSh = ss.getSheetByName(SHEET.AKCE);
    const lastRow = akceSh ? akceSh.getLastRow() : 1;
    if (lastRow < 2) return;
    const data = akceSh.getRange(2, 1, lastRow - 1, AKCE_COLS).getValues();
    const dnes = new Date(); dnes.setHours(0, 0, 0, 0);
    const dnesText = formatDateOnly_(new Date());
    const souradniceMapa = souradniceMapy_(readSouradnice_(ss));
    const staryMapa = pocasiMapy_(readPocasi_(ss));

    const udalosti = [];
    data.forEach(row => {
      const stav = norm_(row[13]);
      if (stav === 'zrušeno' || stav === 'proběhlo') return;
      const id = String(row[0] || '');
      const od = parseCzDate_(row[1]);
      if (!id || !od || od < dnes) return;
      udalosti.push({
        id,
        iso: Utilities.formatDate(od, Session.getScriptTimeZone(), 'yyyy-MM-dd'),
        klic: klicSouradnic_(row[5], row[6]),
        obec: String(row[6] || '').trim(),
      });
    });
    if (!udalosti.length) return;

    // v3.60 (#81 krok 2): jen met.no. Open-Meteo z Apps Scriptu od 1. 11.
    // vracelo HTTP 429 pro všechny lokality (sdílené IP), každý běh tak nejdřív
    // spálil desítky marných volání (rozhodnutí 13. 11.). Dosah met.no je ~9 dní,
    // akce dál mají NA, stejně jako dřív při výpadku Open-Meteo.
    const metNoCache = {};      // klic souřadnic → parsovaný met.no JSON | false
    let chyby = 0;
    const metNoKody = [];       // v3.44: důvody selhání, jeden záznam na lokalitu
    let novychObci = 0;         // v3.44: limit nových geokódování obce v jednom běhu

    // v3.44: když místo akce nemá souřadnice, pro POČASÍ stačí souřadnice obce
    // (pin na mapu z nich nevzniká – readEventsApi_ hledá klíč místo+obec).
    const souradniceObce = (obec) => {
      if (!obec) return null;
      const klicObce = klicSouradnic_('', obec);
      if (!souradniceMapa.has(klicObce)) {
        if (novychObci >= POCASI_LIMIT_NOVYCH_OBCI) return null;
        novychObci++;
      }
      return zajistitSouradnice_(ss, '', obec, souradniceMapa);
    };

    const nove = udalosti.map(u => {
      const souradnice = souradniceMapa.get(u.klic) || souradniceObce(u.obec) || null;
      const klicPredpovedi = souradnice ? souradnice.lat + ',' + souradnice.lng : '';
      let metNoDenni = null, metNoOdpovedel = false;

      if (souradnice) {
        if (!(klicPredpovedi in metNoCache)) {
          const odpMetNo = fetchJsonSKodem_(
            'https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=' + souradnice.lat + '&lon=' + souradnice.lng,
            { 'User-Agent': METNO_USER_AGENT });
          metNoCache[klicPredpovedi] = odpMetNo.data || false;
          if (!odpMetNo.data) metNoKody.push(odpMetNo.kod);
        }
        const metNo = metNoCache[klicPredpovedi];
        if (metNo && metNo.properties && metNo.properties.timeseries) {
          metNoOdpovedel = true;
          metNoDenni = agregovatMetNoDen_(metNo.properties.timeseries, u.iso);
        }
      }

      const stary = staryMapa.get(u.id) || null;
      const vysledek = vyhodnotPocasiUdalosti_(souradnice, metNoDenni, stary, metNoOdpovedel);
      if (vysledek.stav === 'CHYBA') chyby++;
      return { id: u.id, aktualizovano: dnesText, stav: vysledek.stav, kod: vysledek.kod, teplota: vysledek.teplota };
    });

    zapsatPocasi_(ss, nove);
    if (chyby || metNoKody.length) logKontrolaPocasi_(ss, chyby, { metNoKody });
  } catch (e) {
    Logger.log('aktualizujPocasi_ selhalo: ' + e);
  }
}

// ---------------------------------------------------------------------------
// SLEDOVANÁ MĚSTA (v3.16) – tiché doplnění dat na pozadí pro města mimo
// domácí profil. Žádná notifikace (potvrzeno) – jen se doplní AKCE/SOUŘADNICE,
// uživatel je uvidí, až si dané město sám vybere v dropdownu.
// ---------------------------------------------------------------------------

const SLEDOVANA_MESTA_HLAVICKA = ['Profil (musí přesně sedět s LOKALITY, sloupec B)'];

function ensureSledovanaMestaSheet_(ss) {
  let sh = ss.getSheetByName(SHEET.SLEDOVANA_MESTA);
  if (!sh) {
    sh = ss.insertSheet(SHEET.SLEDOVANA_MESTA);
    sh.getRange(1, 1, 1, SLEDOVANA_MESTA_HLAVICKA.length).setValues([SLEDOVANA_MESTA_HLAVICKA])
      .setFontWeight('bold').setBackground('#7a3e2e').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** Čte seznam sledovaných měst (jen sloupec A, bez hlavičky). */
function readSledovanaMesta_(ss) {
  const sh = ensureSledovanaMestaSheet_(ss);
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues()
    .map(r => String(r[0] || '').trim())
    .filter(Boolean);
}

/** PURE: cfg pro konkrétní sledované město – kritéria (dojezd, horizont,
 *  kategorie…) beze změny z domácího profilu, jen profil přepsaný. Testovatelné
 *  bez Sheets I/O. */
function cfgProMesto_(zakladniCfg, mesto) {
  const cfg = {};
  Object.keys(zakladniCfg).forEach(k => { cfg[k] = zakladniCfg[k]; });
  cfg.profil = mesto;
  return cfg;
}

/** PURE: text poslední kontroly z LOKALITY → je to dnešek (>= půlnoc dneška)?
 *  Používá se k tomu, aby opakované spuštění zpracovatSledovanaMesta ve
 *  stejný den PŘESKOČILO už hotová města, místo aby začínalo pořád od
 *  začátku seznamu (BUG nalezený 5. 8. 2026 – druhé ruční spuštění zpracovalo
 *  znovu ta samá první 3 města a k dalším se vůbec nedostalo). */
function jeDnesJizZpracovano_(posledniKontrolaText, dnes) {
  const d = parseCzDate_(posledniKontrolaText);
  if (!d) return false;
  const pulnocDnes = new Date(dnes.getFullYear(), dnes.getMonth(), dnes.getDate());
  return d >= pulnocDnes;
}

/** Čte poslední kontrolu všech profilů z LOKALITY (sloupec H) jako Map
 *  normalizovaný-profil → syrový text data (needitovaný, na interpretaci
 *  slouží jeDnesJizZpracovano_). */
function readPosledniKontrolyLokalit_(ss) {
  const sh = ss.getSheetByName(SHEET.LOKALITY);
  const mapa = new Map();
  if (!sh || sh.getLastRow() < 2) return mapa;
  sh.getRange(2, 2, sh.getLastRow() - 1, 7).getValues().forEach(row => {
    const profil = String(row[0] || '').trim();
    if (profil) mapa.set(norm_(profil), cellText_(row[6]));
  });
  return mapa;
}

/**
 * PURE: seřadí sledovaná města podle stáří poslední kontroly – nejstarší
 * (nebo NIKDY nekontrolované) první.
 *
 * v3.38: zpracovatSledovanaMesta dřív procházela mesta v pevném pořadí
 * řádků listu SLEDOVANÁ MĚSTA, s časovým rozpočtem ~4,5 min na běh a BEZ
 * paměti mezi různými dny (jeDnesJizZpracovano_ řeší jen "bylo to dnes",
 * ne "kdy naposledy") – triggery běží ve čtvrtek a v neděli, takže neděle
 * začínala zase od indexu 0. Město na konci seznamu se tak nemuselo dostat
 * na řadu NIKDY (nalezeno diagnostikou 31. 8. 2026 – Třinec 0 běhů za 11
 * dní, zatímco město na začátku seznamu běželo spolehlivě při každém
 * triggeru). Řazení podle stáří kontroly je samoopravné – když nějaký běh
 * skončí dřív kvůli časovému limitu, příští běh automaticky upřednostní
 * právě ty přeskočené, bez nutnosti ukládat si zvlášť nějaký rotační stav.
 */
function serazenaSledovanaMesta_(mesta, kontroly) {
  return mesta.slice().sort((a, b) => {
    const da = parseCzDate_(kontroly.get(norm_(a))) || new Date(0);
    const db = parseCzDate_(kontroly.get(norm_(b))) || new Date(0);
    return da - db;
  });
}

// v3.51 (#49): rozpočet běhu zpracovatSledovanaMesta. Limit Apps Scriptu je
// 6 min, město trvá ~2 min (callAnthropic_ s web search), takže rozpočet musí
// počítat s délkou města, ne jen s časem před jeho začátkem.
const SLEDOVANA_LIMIT_MS = 6 * 60 * 1000 - 30 * 1000;   // limit 6 min minus rezerva 30 s = 330 s
const SLEDOVANA_MIN_ODHAD_MESTA_MS = 150 * 1000;        // spodní mez odhadu délky jednoho města

/** PURE: smí běh začít další město? Odhad jeho délky = nejdelší dosavadní město,
 *  nejméně SLEDOVANA_MIN_ODHAD_MESTA_MS (když žádné není změřené, jen to minimum);
 *  město začne jen když uplynulo + odhad < SLEDOVANA_LIMIT_MS. Vzorec platí i pro
 *  PRVNÍ město: zabité zaplacené volání AI je horší než přeskočený běh, a
 *  přerušení je vidět v KONTROLÁCH (logPreruseniSledovanychMest_). */
function smiZacitDalsiMesto_(uplynuloMs, delkyMestMs) {
  const delky = delkyMestMs || [];
  const odhad = Math.max.apply(null, [SLEDOVANA_MIN_ODHAD_MESTA_MS].concat(delky));
  return uplynuloMs + odhad < SLEDOVANA_LIMIT_MS;
}

/** PURE: obsah řádku KONTROL o běhu přerušeném rozpočtem {typ, rozsah, poznamka}. */
function sestavRadekPreruseniSledovanychMest_(zpracovano, zbyva, uplynuloMs) {
  return {
    typ: 'sledovaná města přerušena',
    rozsah: 'Zpracováno měst: ' + zpracovano + ', zbývá: ' + zbyva,
    poznamka: 'Běh ukončen rozpočtem po ' + Math.round(uplynuloMs / 1000) + ' s (rozpočet '
      + Math.round(SLEDOVANA_LIMIT_MS / 1000) + ' s z limitu Apps Scriptu 360 s). '
      + 'Zbylá města zpracuje další běh (řazení podle stáří poslední kontroly).',
  };
}

/** Zapíše do KONTROL řádek o běhu přerušeném rozpočtem (stejný tvar jako
 *  logKontrolaPocasi_). Chyba zápisu nesmí shodit běh. */
function logPreruseniSledovanychMest_(ss, zpracovano, zbyva, uplynuloMs) {
  try {
    const sh = ss.getSheetByName(SHEET.KONTROLY);
    if (!sh) return;
    const r = sestavRadekPreruseniSledovanychMest_(zpracovano, zbyva, uplynuloMs);
    sh.appendRow([formatDate_(new Date()), r.typ, r.rozsah, 0, 0, 0, 0, 0, 0, 0, r.poznamka, 'Apps Script automatizace']);
  } catch (e) { Logger.log('Log do KONTROL (přerušení sledovaných měst) selhal: ' + e); }
}

/** Hlavní běh: projde sledovaná města, pro každé (mimo domácí profil, mimo
 *  ty už dnes zpracované) spustí hledání – stejná kritéria (dojezd/horizont/
 *  kategorie) jako domácí profil, jen jiné město. Časově rozpočtováno
 *  (v3.51: smiZacitDalsiMesto_, limit 330 s podle délky města); PŘESKAKUJE dnes už hotová města
 *  (viz jeDnesJizZpracovano_), takže opakované ruční spuštění postupně
 *  projde celý seznam, ne pořád jen jeho začátek. Bez notifikace.
 *
 *  v3.38: pořadí měst v RÁMCI běhu už není pevné pořadí řádků listu – řadí
 *  se podle stáří poslední kontroly (serazenaSledovanaMesta_), nejstarší/
 *  nikdy-kontrolované první. Řeší to mezeru v PŘEDCHOZÍM řešení: skip-dnes
 *  kontrola nepomáhala napříč RŮZNÝMI dny (čtvrteční a nedělní trigger obě
 *  dřív začínaly od indexu 0), takže město na konci seznamu se při dost
 *  dlouhém seznamu nemuselo v časovém rozpočtu dostat na řadu nikdy. */
function zpracovatSledovanaMesta() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) { Logger.log('zpracovatSledovanaMesta: jiný běh právě probíhá – končím.'); return; }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  try {
    sHlidanimUkonceni_(ss, 'SLEDOVANA_MESTA', 'sledovaná města', () => zpracovatSledovanaMestaBezZamku_(ss));
  } finally {
    lock.releaseLock();
  }
}

/** Vlastní práce zpracovatSledovanaMesta (v3.61 vyčleněno kvůli hlídání
 *  tvrdého ukončení). Volá se jen pod zámkem. */
function zpracovatSledovanaMestaBezZamku_(ss) {
  const t0 = Date.now();
  // v3.59 (#81 krok 1): počasí už tady neběží, má vlastní trigger
  // prepocitatPocasi (hodinu po městech). V3.51 ho volala před smyčkou
  // a bralo 1–2 min z rozpočtu, takže se vešlo jen 1 město za běh.

  const krit = ss.getSheetByName(SHEET.KRITERIA);
  const zakladniCfg = readCriteria_(krit);
  const kontroly = readPosledniKontrolyLokalit_(ss);
  const mesta = serazenaSledovanaMesta_(readSledovanaMesta_(ss), kontroly);
  const dnes = new Date();
  const delkyMestMs = [];   // v3.51: naměřená délka každého zpracovaného města
  let zpracovano = 0, preskocenoDnes = 0;
  for (let i = 0; i < mesta.length; i++) {
    const mesto = mesta[i];
    if (norm_(mesto) === norm_(zakladniCfg.profil)) continue;   // domácí profil řeší dailyCheck
    if (jeDnesJizZpracovano_(kontroly.get(norm_(mesto)), dnes)) { preskocenoDnes++; continue; }
    // v3.51 (#49): rozpočet podle délky města, ne pevných 4,5 min před městem
    // (město trvá ~2 min, takže třetí město začalo a běh skončil na limitu).
    if (!smiZacitDalsiMesto_(Date.now() - t0, delkyMestMs)) {
      const zbyva = mesta.slice(i).filter(m =>
        norm_(m) !== norm_(zakladniCfg.profil) && !jeDnesJizZpracovano_(kontroly.get(norm_(m)), dnes)).length;
      Logger.log('zpracovatSledovanaMesta: přerušeno rozpočtem po ' + zpracovano + ' městech (zbývá ' + zbyva + ').');
      logPreruseniSledovanychMest_(ss, zpracovano, zbyva, Date.now() - t0);
      break;
    }
    const tMesta = Date.now();
    try {
      const cfg = cfgProMesto_(zakladniCfg, mesto);
      const zdroje = readSources_(ss, mesto);
      const events = callAnthropic_(cfg, zdroje, 'sledované město');
      const stats = upsertEvents_(ss, cfg, events);
      zajistitSouradniceProAkce_(ss, events);
      logKontrola_(ss, 'sledované město', cfg, stats, zdroje.length, vyberModelProKontrolu_('sledované město'));
      updateLokalita_(ss, mesto, new Date());
      zpracovano++;
    } catch (e) {
      Logger.log('Sledované město "' + mesto + '" selhalo: ' + e);
    }
    delkyMestMs.push(Date.now() - tMesta);   // i selhané město se počítá do odhadu
  }
  Logger.log('zpracovatSledovanaMesta: hotovo, zpracováno ' + zpracovano + ' z ' + mesta.length
    + ' měst (přeskočeno jako dnes už hotové: ' + preskocenoDnes + ').');
}


function updateMista() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const cfg = readCriteria_(ss.getSheetByName(SHEET.KRITERIA));
    ensureMistaSheet_(ss);
    const places = callAnthropicPlaces_(cfg, znamaMista_(ss, cfg.profil));   // v3.54 (#72)
    const stats = upsertMista_(ss, cfg, places);
    updateLokalita_(ss, cfg.profil, new Date());
    const body = [
      cfg.profil + ' · do ' + cfg.dojezd,
      'Nalezeno míst: ' + places.length + ' | Nová: ' + stats.nove + ' | Aktualizovaná: ' + stats.aktualizovane,
      'Kompletní seznam: ' + ss.getUrl(),
    ].join('\n');
    sendNotification_('Stálá místa aktualizována', body);
    try {
      const ksh = ss.getSheetByName(SHEET.KONTROLY);
      zajistitHlavickuSpotreby_(ksh);
      const spotreba = odebratSpotrebu_();
      ksh.appendRow([
        formatDate_(new Date()), 'aktualizace stálých míst',
        cfg.profil + '; do ' + cfg.dojezd, places.length, stats.nove,
        stats.aktualizovane, 0, 0, 0, places.length,
        'Automatický běh přes Anthropic API (' + ANTHROPIC_MODEL + ').',
        'Apps Script automatizace',
        spotreba.vstup, spotreba.vystup, spotreba.hledani]);   // v3.47: M–O
    } catch (e) { Logger.log('Log do KONTROL selhal: ' + e); }
  } catch (err) {
    notifyFail_('Aktualizace stálých míst selhala', err);
    throw err;
  } finally {
    lock.releaseLock();
  }
}

/** PURE (v3.54, #72): řádky promptu se seznamem už známých míst profilu.
 *  Bez nich model vrací jen část míst a ostatním zůstane otevírací doba
 *  z minulých měsíců; se stejným id je upsertMista_ přepíše místo duplicit. */
function textZnamychMist_(znama) {
  const seznam = (znama || []).filter(m => m && m.nazev).slice(0, 20);
  if (!seznam.length) return [];
  return [
    'Už známá místa (nejdřív aktualizuj jejich otevírací dobu pro toto období a použij STEJNÉ id;',
    'místo, které už neexistuje, vrať se stavem "zavřeno"; pak případně doplň nová, celkem max 20):',
  ].concat(seznam.map(m => '- ' + m.id + ': ' + m.nazev + (m.obec ? ' (' + m.obec + ')' : '')));
}

/** v3.54 (#72): už známá místa profilu pro prompt (bez duplicit, s ID). */
function znamaMista_(ss, profil) {
  const sh = ss.getSheetByName(SHEET.MISTA);
  if (!sh || sh.getLastRow() < 2) return [];
  const data = sh.getRange(2, 1, sh.getLastRow() - 1, 15).getValues()
    .filter(r => norm_(r[14]) === norm_(profil) && String(r[0] || '').trim());
  return deduplikovatMista_(data).map(r => ({
    id: String(r[0]).trim(), nazev: String(r[1] || '').trim(), obec: String(r[3] || '').trim(),
  }));
}

/** Hledání stálých míst přes Anthropic API (tool use, web search). */
function callAnthropicPlaces_(cfg, znama) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!apiKey) throw new Error('Chybí ANTHROPIC_API_KEY ve Script Properties.');

  const system = [
    'Jsi Kulturní radar – asistent, který mapuje STÁLÉ atrakce v ČR.',
    'Výsledky NIKDY nevypisuj jako text – po dokončení hledání je odevzdej',
    'PRÁVĚ JEDNÍM zavoláním nástroje report_places (parametr places).',
    'Formáty: id = slug-nazvu; typ = jedna z: zoo; botanická zahrada; science centrum;',
    'hvězdárna/planetárium; hrad/zámek; jeskyně; skanzen; technická památka; aquapark;',
    'rozhledna; zábavní park; muzeum; jiné. skore = číslo 1–10, rodinná atraktivita: 9–10 = celodenní',
    'výlet hodný cesty odjinud, 6–8 = solidní půldenní výlet, 3–5 = pěkné doplnění programu, 1–2 = drobnost.',
    'stav = "aktivní" / "sezónně zavřeno" / "zavřeno". Piš česky.',
    'Otevírací dobu uváděj AKTUÁLNÍ pro toto roční období a ověřenou na OFICIÁLNÍM webu místa.',
    'Stav "sezónně zavřeno" uveď jen tehdy, když to oficiální web místa potvrzuje; jinak "aktivní".',   // v3.55 (#72)
  ].join('\n');

  const userMsg = [
    'Najdi stálé atrakce vhodné pro rodinné výlety v okolí lokality: ' + cfg.profil + '.',
    'Maximální dojezd: ' + cfg.dojezd + ' (1 cesta autem).',
    'Zaměř se na: zoo, botanické zahrady, science centra, hvězdárny/planetária,',
    'významné hrady a zámky, jeskyně, skanzeny, technické památky, aquaparky,',
    'rozhledny a zábavní parky. U každého místa ověř AKTUÁLNÍ otevírací dobu.',
    'Odevzdej max ' + ((znama || []).length ? 20 : 12) + ' nejzajímavějších míst zavoláním nástroje report_places.',   // v3.54: se známými místy 20
    'Uváděj pouze KONKRÉTNÍ existující místa; žádné obecné položky.',
  ].concat(textZnamychMist_(znama)).join('\n');

  const basePayload = {
    model: ANTHROPIC_MODEL,
    max_tokens: 16000,
    system: system,
    tools: [
      { type: 'web_search_20250305', name: 'web_search', max_uses: MAX_WEB_SEARCHES_MISTA },   // v3.55 (#72)
      REPORT_PLACES_TOOL,
    ],
  };

  const t0 = Date.now();
  let msgs = [{ role: 'user', content: userMsg }];
  let data = null;
  for (let pokus = 0; pokus < 5; pokus++) {
    const resp = UrlFetchApp.fetch(ANTHROPIC_URL, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      payload: JSON.stringify(Object.assign({}, basePayload, { messages: msgs })),
      muteHttpExceptions: true,
    });
    const code = resp.getResponseCode();
    if (code !== 200) {
      throw new Error('Anthropic API vrátilo ' + code + ': ' + resp.getContentText().slice(0, 500));
    }
    data = JSON.parse(resp.getContentText());
    zapocitatSpotrebu_(data);   // v3.47

    const toolBlock = (data.content || []).find(b => b.type === 'tool_use' && b.name === 'report_places');
    if (toolBlock && toolBlock.input && Array.isArray(toolBlock.input.places)) {
      Logger.log('Výsledky převzaty z nástroje report_places: ' + toolBlock.input.places.length + ' míst.');
      return toolBlock.input.places;
    }
    if (data.stop_reason === 'pause_turn' && (Date.now() - t0) < 180000) {
      msgs = msgs.concat([{ role: 'assistant', content: data.content }]);
      continue;
    }
    if (data.stop_reason === 'end_turn' && (Date.now() - t0) < 180000) {
      msgs = msgs.concat([
        { role: 'assistant', content: data.content },
        { role: 'user', content: 'Nyní odevzdej nalezená místa PRÁVĚ JEDNÍM zavoláním nástroje report_places.' },
      ]);
      continue;
    }
    break;
  }
  throw new Error('Model neodevzdal stálá místa nástrojem report_places.');
}

/** Upsert stálých míst: klíč ID, jinak název+obec. Vrací statistiky. */
function upsertMista_(ss, cfg, places) {
  const sh = ensureMistaSheet_(ss);
  const stats = { nove: 0, aktualizovane: 0 };
  const lastRow = sh.getLastRow();
  const existing = lastRow > 1 ? sh.getRange(2, 1, lastRow - 1, 15).getValues() : [];
  const byId = {}, byKey = {};
  existing.forEach((row, i) => {
    if (norm_(row[14]) !== norm_(cfg.profil)) return;
    if (row[0]) byId[norm_(row[0])] = i;
    byKey[klicMista_(row[1], row[3])] = i;   // v3.46: tolerantní klíč místo přesného názvu
  });

  const today = formatDate_(new Date());
  places.forEach(p => {
    const rowVals = [
      String(p.id || ''), String(p.nazev || ''), String(p.typ || ''), String(p.obec || ''),
      String(p.dojezd || ''), String(p.oteviraci_doba || ''), String(p.sezonni_poznamka || ''),
      String(p.vstupne || ''), String(p.deti || ''), (typeof p.skore === 'number' ? p.skore : ''),
      String(p.stav || 'aktivní'), String(p.url || ''), String(p.poznamka || ''), today, cfg.profil,
    ];
    let idx = byId[norm_(p.id)];
    if (idx === undefined) idx = byKey[klicMista_(p.nazev, p.obec)];
    if (idx === undefined) {
      const r = sh.getLastRow() + 1;
      sh.getRange(r, 1, 1, 15).setValues([rowVals]);
      const ni = existing.length;
      existing.push(rowVals);
      if (p.id) byId[norm_(p.id)] = ni;
      byKey[klicMista_(p.nazev, p.obec)] = ni;
      stats.nove++;
    } else {
      sh.getRange(idx + 2, 1, 1, 15).setValues([rowVals]);
      stats.aktualizovane++;
    }
  });
  return stats;
}

// ---------------------------------------------------------------------------
// SAMOTEST + WATCHDOG + DATOVÁ HYGIENA
// ---------------------------------------------------------------------------

/** Toleranční okno (dny) pro shodu data v najdiDuplicity_ – viz komentář tam. */
const DUPLICITY_OKNO_DNI = 2;

/** Dvě data jsou si "blízko" pro účely detekce duplicit (viz DUPLICITY_OKNO_DNI).
 *  Když se ani jedno nepodaří naparsovat na Date, spadne zpět na přesnou shodu
 *  textového klíče (stejné chování jako dřív pro neparsovatelné hodnoty). */
function jsouDataBlizkoProDuplicitu_(rawA, rawB) {
  const a = parseCzDate_(rawA), b = parseCzDate_(rawB);
  if (a && b) return Math.abs(a - b) / 86400000 <= DUPLICITY_OKNO_DNI;
  return dateKey_(rawA) === dateKey_(rawB);
}

/**
 * Najde duplicitní řádky AKCÍ (stejná logika jako úklid, bez mazání).
 *
 * v3.34: dřív se kandidáti bucketovali podle PŘESNÉ shody profil+datum_od,
 * teprve uvnitř bucketu se porovnávaly názvy (isSameName_). To přehlédlo
 * duplicitu, kde dva nezávislé zdroje popsaly TUTÉŽ akci s datem_od
 * posunutým o 1 den (viz BACKLOG.md, "Light Up Tugendhat" 6.8. vs. 7.8.2026)
 * – isSameName_ by shodu názvů odhalil, ale k porovnání vůbec nedošlo, protože
 * záznamy skončily v různých bucketech. Teď se skupina tvoří jen podle
 * profilu a shoda data se ověřuje tolerančním oknem ±DUPLICITY_OKNO_DNI dní
 * (jsouDataBlizkoProDuplicitu_) až při samotném porovnání kandidátů – dvě
 * akce se stejným názvem/místem o měsíc od sebe (jiný běh, jiný termín)
 * se tak pořád správně NEspojí.
 *
 * upsertEvents_ (zápisová cesta) záměrně zůstává na přesné shodě data beze
 * změny – vyšší cena chybného sloučení dvou různých akcí při zápisu, tenhle
 * úklid/samotest naopak běží periodicky a dá se bez rizika spustit znovu.
 */
function najdiDuplicity_(data) {
  const groups = {};
  const toDelete = [];
  data.forEach((row, i) => {
    if (!norm_(row[4])) return;                       // bez názvu ignorovat
    const gk = norm_(row[24]);
    const nazev = String(row[4]);
    const tokens = nazevTokens_(nazev);
    const g = (groups[gk] = groups[gk] || []);
    // v3.67: stejná pojistka série jako při zápisu (jeAkceVSerii_, v3.62),
    // jinak samotest hlásí koncert v sérii proti celé sérii („Pražský výběr
    // tribute – Kulturní léto na Poděbradech“ vs. „Kulturní léto na Poděbradech“).
    const dup = g.find(c =>
      jsouDataBlizkoProDuplicitu_(c.datumRaw, row[1]) &&
      !ruznyDenSerie_(c.nazev, nazev) &&
      !jeAkceVSerii_(c.nazev, nazev) &&
      isSameName_(c.tokens, tokens)
    );
    if (dup) {
      toDelete.push({ rowNum: i + 2, nazev: nazev, keptRow: dup.rowNum });
    } else {
      g.push({ rowNum: i + 2, tokens: tokens, datumRaw: row[1], nazev: nazev });
    }
  });
  return toDelete;
}

/** Vycpávkový (obecný) název akce bez vlastního jména – model je má zakázané. */
function jeVycpavka_(nazev) {
  const n = norm_(nazev);
  if (!n) return false;
  return /(kulturní akce|víkendová akce|víkendové akce|víkendový program|vícedenní akce|letní akce)/.test(n);
}

/**
 * Datová hygiena AKCÍ: duplicity (suchý běh), vycpávky, budoucí akce bez URL.
 * v3.40: kandidáty na duplicitu, které už mají záznam v NÁVRH DUPLICIT
 * (bez ohledu na Stav – tedy i ručně "Zamítnuto"), znovu nehlásí jako
 * problém – jednou ručně posouzeno, navždy ticho, viz nactiPosouzenePary_.
 */
function auditDat_(ss) {
  const out = { duplicity: [], vycpavky: [], bezUrl: 0, bezData: [] };
  const sh = ss.getSheetByName(SHEET.AKCE);
  if (!sh || sh.getLastRow() < 2) return out;
  const data = sh.getRange(2, 1, sh.getLastRow() - 1, AKCE_COLS).getValues();

  const posouzenePary = nactiPosouzenePary_(ss);
  najdiDuplicity_(data).forEach(d => {
    const idPonechat = String(data[d.keptRow - 2][0] || '');
    const idSmazat = String(data[d.rowNum - 2][0] || '');
    if (posouzenePary.has(idPonechat + '|' + idSmazat)) return;
    out.duplicity.push(d.nazev);
  });

  const dnes = new Date(); dnes.setHours(0, 0, 0, 0);
  data.forEach(row => {
    const stav = norm_(row[13]);
    if (stav === 'proběhlo' || stav === 'zrušeno') return;
    if (jeVycpavka_(row[4])) out.vycpavky.push(String(row[4]));
    const od = parseCzDate_(row[1]);
    if (!od && String(row[0] || '').trim()) out.bezData.push(String(row[4] || row[0]));   // v3.48
    if (od && od >= dnes && !String(row[19] || '').trim()) out.bezUrl++;
  });
  return out;
}

/** #48: obslužné funkce všech triggerů ze setupTriggers (každá jednou).
 *  Samotest hlídá, že žádný nechybí; test v unit.test.js ověřuje, že seznam
 *  odpovídá tomu, co setupTriggers skutečně zakládá (ochrana proti rozjetí). */
const POTREBNE_TRIGGERY = ['onEditInstallable', 'dailyCheck', 'sendUserNotifications',
  'weeklyDigest', 'weekendDigest', 'updateMista', 'runSelfTest', 'watchdogDailyCheck',
  'zpracovatSledovanaMesta', 'prepocitatPocasi'];

/** PURE: které obslužné funkce z POTREBNE_TRIGGERY chybí mezi existujícími triggery. */
function chybejiciTriggery_(mame) {
  return POTREBNE_TRIGGERY.filter(f => (mame || []).indexOf(f) < 0);
}

/** Týdenní samotest prostředí + hygiena dat; výsledek jde notifikací. */
function runSelfTest() {
  const problemy = [];
  const varovani = [];   // externí, neblokující nálezy (např. výpadek cizí služby)
  let prosle = 0;
  const ok = () => prosle++;
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  [SHEET.KRITERIA, SHEET.LOKALITY, SHEET.AKCE, SHEET.ZDROJE, SHEET.KONTROLY, SHEET.MISTA]
    .forEach(n => { if (ss.getSheetByName(n)) ok(); else problemy.push('chybí list ' + n); });

  let cfg = null;
  try {
    cfg = readCriteria_(ss.getSheetByName(SHEET.KRITERIA));
    if (cfg.profil) ok(); else problemy.push('KRITÉRIA!B2: prázdný profil');
  } catch (e) { problemy.push('KRITÉRIA nečitelná: ' + e); }

  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('ANTHROPIC_API_KEY')) ok(); else problemy.push('chybí ANTHROPIC_API_KEY');
  if (props.getProperty('NTFY_TOPIC') || props.getProperty('NOTIFY_EMAIL')) ok();
  else problemy.push('není nastaven žádný notifikační kanál');

  const mame = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());
  const chybi = chybejiciTriggery_(mame);
  POTREBNE_TRIGGERY.forEach(f => { if (chybi.indexOf(f) < 0) ok(); });
  chybi.forEach(f => problemy.push('chybí trigger ' + f));

  try {
    const p = ss.getSheetByName(SHEET.PREHLED);
    if (p) {
      p.getRange('E4:E7').getDisplayValues().forEach((r, i) => {
        if (String(r[0]).charAt(0) === '#') problemy.push('PŘEHLED!E' + (4 + i) + ' = ' + r[0]);
        else ok();
      });
    }
  } catch (e) { problemy.push('kontrola PŘEHLEDU selhala: ' + e); }

  try {
    const w = weatherFor_((cfg && cfg.profil) || 'Brno', new Date(Date.now() + 86400000), {});
    if (w) ok();
    else if (weatherApiDostupne_()) problemy.push('met.no dostupné, ale předpověď pro profil se nezískala (souřadnice obce?)');
    else varovani.push('met.no nedostupné (externí výpadek) – počasí v digestech dočasně chybí');
  } catch (e) { problemy.push('počasí selhalo: ' + e); }

  const audit = auditDat_(ss);
  const vypis = arr => arr.slice(0, 3).join('; ') + (arr.length > 3 ? ' …' : '');
  if (audit.duplicity.length) problemy.push('duplicity v AKCÍCH (' + audit.duplicity.length + '): ' + vypis(audit.duplicity));
  else ok();
  if (audit.vycpavky.length) problemy.push('vycpávkové názvy (' + audit.vycpavky.length + '): ' + vypis(audit.vycpavky));
  else ok();
  if (audit.bezUrl) problemy.push('budoucí akce bez URL: ' + audit.bezUrl);
  if (audit.bezData.length) problemy.push('akce bez rozpoznatelného data (' + audit.bezData.length + '): ' + vypis(audit.bezData));   // v3.48

  try {
    const oznaceni = readOznaceni_(ss);
    if (oznaceni.length) {
      const akceSheet = ss.getSheetByName(SHEET.AKCE);
      const platnaId = new Set(
        akceSheet && akceSheet.getLastRow() > 1
          ? akceSheet.getRange(2, 1, akceSheet.getLastRow() - 1, 1).getValues().map(r => String(r[0] || ''))
          : []);
      const sirotci = sirotciOznaceni_(oznaceni, platnaId);
      if (sirotci.length) {
        problemy.push('OZNAČENÍ obsahuje ' + sirotci.length + ' záznamů k neexistujícím akcím: '
          + vypis(sirotci.map(s => s.id)));
      } else ok();

      const platniUzivatele = new Set(readUzivatele_(ss).map(u => u.id));
      const sirotciUzivatele = oznaceni.filter(r => r.uzivatel && !platniUzivatele.has(r.uzivatel));
      if (sirotciUzivatele.length) {
        problemy.push('OZNAČENÍ obsahuje ' + sirotciUzivatele.length + ' záznamů k neexistujícímu uživatelskému profilu: '
          + vypis(sirotciUzivatele.map(s => s.id + '/' + s.uzivatel)));
      } else ok();
    }
  } catch (e) { problemy.push('kontrola OZNAČENÍ selhala: ' + e); }

  // v3.47: týdenní report kvality hledání + poplachy (propad = problém)
  let reportKvality = '';
  try {
    const ksh = ss.getSheetByName(SHEET.KONTROLY);
    if (ksh && ksh.getLastRow() > 1) {
      const radky = ksh.getRange(2, 1, ksh.getLastRow() - 1, 15).getValues();
      const hodnoceni = hodnotitKvalituHledani_(radky, new Date());
      hodnoceni.poplachy.forEach(p => problemy.push('kvalita hledání – ' + p));
      // v3.50: počet fuzzy sloučení ze sloupce Z listu AKCE (jen viditelnost)
      const ash = ss.getSheetByName(SHEET.AKCE);
      if (ash && ash.getLastRow() > 1 && ash.getLastColumn() >= COL_Z) {
        const bunky = ash.getRange(2, COL_Z, ash.getLastRow() - 1, 1).getValues().map(r => r[0]);
        hodnoceni.fuzzy = spocitatFuzzySlouceni_(bunky, new Date());
      }
      reportKvality = sestavReportKvality_(hodnoceni);
    }
  } catch (e) { varovani.push('report kvality hledání selhal: ' + e); }

  const title = problemy.length
    ? 'Samotest: ' + problemy.length + ' ' + sklonuj_(problemy.length, 'problém', 'problémy', 'problémů')
    : (varovani.length ? 'Samotest: OK (' + varovani.length + ' varování)' : 'Samotest: OK');
  let body = problemy.length
    ? 'Nalezené problémy:\n' + problemy.map(p => '• ' + p).join('\n')
    : 'Všech ' + prosle + ' kontrol prošlo. Systém je zdravý.';
  if (varovani.length) {
    body += '\n\nVarování (externí, neblokující):\n' + varovani.map(p => '• ' + p).join('\n');
  }
  if (reportKvality) body += '\n\n' + reportKvality;
  sendNotification_(title, body);
}

// ---------------------------------------------------------------------------
// TÝDENNÍ REPORT KVALITY HLEDÁNÍ (v3.47) – součást nedělního samotestu, bez
// dalšího volání API: jen výpočet z listu KONTROLY. Hlavní metrika je počet
// NOVÝCH akcí na běh – v srpnu 2026 se Haiku vyhodnotil jen podle „nalezeno
// celkem“ a propad nových akcí (0,3 vs. 1,2 na běh) zůstal přehlédnutý.
// ---------------------------------------------------------------------------

const KVALITA_TYPY = ['denní kontrola', 'sledované město'];
const KVALITA_POPLACH_NULOVYCH_BEHU = 3;     // denní kontrola: tolik nul za týden = poplach
const KVALITA_POPLACH_NOVYCH_NA_BEH = 0.5;   // denní kontrola: průměr nových pod tímto = poplach

/** PURE: odhad ceny v USD z tokenů podle CENY_MODELU_USD_MTOK; null u neznámého modelu. */
function odhadCenyUsd_(model, vstup, vystup) {
  const c = CENY_MODELU_USD_MTOK[model];
  if (!c) return null;
  return (vstup * c[0] + vystup * c[1]) / 1e6;
}

/** PURE: z řádků KONTROLY spočítá souhrn pro posledních 7 KALENDÁŘNÍCH dní
 *  (včetně dneška) a 7 dní před tím, per typ (KVALITA_TYPY), + seznam
 *  poplachů. Okno je po dnech, ne po hodinách: datum v KONTROLY se často čte
 *  bez času (parseCzDate_ → půlnoc), takže hodinové okno by běh z minulé
 *  neděle ráno při nedělním samotestu večer vyřadilo. `ted` = Date reportu. */
function hodnotitKvalituHledani_(radky, ted) {
  const den = 86400000;
  const dnes = new Date(ted.getFullYear(), ted.getMonth(), ted.getDate());
  const prazdne = () => ({ behu: 0, nove: 0, nul: 0, vstup: 0, vystup: 0, hledani: 0, cena: 0, behuSTokeny: 0 });
  const vysledek = {};
  KVALITA_TYPY.forEach(t => { vysledek[t] = { aktualni: prazdne(), predchozi: prazdne() }; });
  radky.forEach(r => {
    const typ = norm_(r[1]);
    if (!vysledek[typ]) return;
    const d = r[0] instanceof Date ? r[0] : parseCzDate_(r[0]);
    if (!d) return;
    const denRadku = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const stariDni = Math.round((dnes - denRadku) / den);   // round: posun letního/zimního času
    const okno = stariDni >= 0 && stariDni < 7 ? 'aktualni' : (stariDni >= 7 && stariDni < 14 ? 'predchozi' : null);
    if (!okno) return;
    const s = vysledek[typ][okno];
    const nalezeno = Number(r[3]) || 0;
    s.behu++;
    s.nove += Number(r[4]) || 0;
    if (nalezeno === 0) s.nul++;
    const vstup = Number(r[12]) || 0, vystup = Number(r[13]) || 0;
    if (vstup || vystup) {
      s.behuSTokeny++;
      s.vstup += vstup; s.vystup += vystup; s.hledani += Number(r[14]) || 0;
      const model = (String(r[10] || '').match(/claude-[a-z0-9-]+/) || [''])[0];
      s.cena += odhadCenyUsd_(model, vstup, vystup) || 0;
    }
  });
  const poplachy = [];
  const denni = vysledek['denní kontrola'].aktualni;
  if (denni.behu >= 3) {
    if (denni.nul >= KVALITA_POPLACH_NULOVYCH_BEHU) {
      poplachy.push('denní kontrola: ' + denni.nul + ' z ' + denni.behu + ' běhů za týden nenašlo žádnou akci');
    }
    if (denni.nove / denni.behu < KVALITA_POPLACH_NOVYCH_NA_BEH) {
      poplachy.push('denní kontrola: průměr nových akcí ' + (denni.nove / denni.behu).toFixed(1) +
        ' na běh (práh ' + KVALITA_POPLACH_NOVYCH_NA_BEH + ')');
    }
  }
  return { typy: vysledek, poplachy };
}

/** PURE (v3.50): počet fuzzy sloučení (záznamů „[fuzzy merge D. M. RRRR …]“
 *  ve sloupci Z listu AKCE) za posledních 7 kalendářních dní a 7 dní před
 *  tím – stejné okno jako hodnotitKvalituHledani_. Jen viditelnost: analýza
 *  27. 10. 2026 ukázala, že ~4 z 5 sloučení jsou správná (přejmenování téže
 *  akce), chybná (série/„kategorie D“) jsou vzácná. Kdyby jich výrazně
 *  přibylo, má to být v reportu vidět. `bunky` = hodnoty sloupce Z. */
function spocitatFuzzySlouceni_(bunky, ted) {
  const den = 86400000;
  const dnes = new Date(ted.getFullYear(), ted.getMonth(), ted.getDate());
  const vysledek = { aktualni: 0, predchozi: 0 };
  (bunky || []).forEach(b => {
    const re = /\[fuzzy merge (\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/g;
    let m;
    while ((m = re.exec(String(b || '')))) {
      const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
      const stariDni = Math.round((dnes - d) / den);
      if (stariDni >= 0 && stariDni < 7) vysledek.aktualni++;
      else if (stariDni >= 7 && stariDni < 14) vysledek.predchozi++;
    }
  });
  return vysledek;
}

/** PURE: textová sekce reportu do samotestu. */
function sestavReportKvality_(hodnoceni) {
  const radek = (s) => s.behu
    ? s.behu + ' běhů, nové ø ' + (s.nove / s.behu).toFixed(1) + ', nulových ' + s.nul +
      (s.behuSTokeny ? ', ~$' + s.cena.toFixed(2) + ' (' + Math.round(s.vstup / 1000) + 'k/' +
        Math.round(s.vystup / 1000) + 'k tokenů, ' + s.hledani + ' vyhledávání)' : '')
    : 'žádný běh';
  const casti = ['Kvalita hledání (7 dní / předchozích 7):'];
  KVALITA_TYPY.forEach(t => {
    const v = hodnoceni.typy[t];
    casti.push('• ' + t + ': ' + radek(v.aktualni) + ' | dříve: ' + radek(v.predchozi));
  });
  if (hodnoceni.fuzzy) {   // v3.50
    casti.push('• fuzzy sloučení v AKCE: ' + hodnoceni.fuzzy.aktualni + ' | dříve: ' + hodnoceni.fuzzy.predchozi);
  }
  casti.push('(cena bez poplatků za webové vyhledávání)');
  return casti.join('\n');
}

/** Denní hlídač (~20:00): ohlásí, pokud dnes neproběhla denní kontrola. */
function watchdogDailyCheck() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = ss.getSheetByName(SHEET.KONTROLY);
    if (!sh || sh.getLastRow() < 2) return;
    const data = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
    const dnes = dateKey_(new Date());
    const probehla = data.some(r => dateKey_(r[0]) === dnes && norm_(r[1]).indexOf('denní') === 0);
    if (!probehla) {
      sendNotification_('Watchdog: denní kontrola dnes neproběhla',
        'V KONTROLÁCH chybí dnešní záznam denní kontroly.\n' +
        'Zkontroluj Spuštění v Apps Scriptu (tiché selhání nebo nevystřelený trigger).\n' +
        'Kompletní přehled: ' + ss.getUrl());
    }
  } catch (e) { Logger.log('Watchdog selhal: ' + e); }
}

// ---------------------------------------------------------------------------
// PŘEHLEDY (týdenní / víkendový) S POČASÍM
// ---------------------------------------------------------------------------

/** Pondělní přehled: akce z databáze na nejbližších 7 dní. */
function weeklyDigest() {
  try {
    const from = new Date(); from.setHours(0, 0, 0, 0);
    const to = new Date(from.getTime() + 6 * 24 * 3600 * 1000);
    digestRange_('Týdenní přehled', from, to);
  } catch (err) {
    notifyFail_('Týdenní přehled selhal', err);
    throw err;
  }
}

/** Čtvrteční tipy: akce nadcházejícího víkendu (pátek–neděle). Volitelný
 *  druhý příjemce jen pro tenhle digest (Script Property NOTIFY_EMAIL_VIKEND,
 *  žádný vliv na ostatní notifikace). */
function weekendDigest() {
  try {
    const now = new Date(); now.setHours(0, 0, 0, 0);
    const toFri = ((5 - now.getDay()) + 7) % 7;   // dní do nejbližšího pátku
    const from = new Date(now.getTime() + toFri * 24 * 3600 * 1000);
    const to = new Date(from.getTime() + 2 * 24 * 3600 * 1000);
    const extraEmail = PropertiesService.getScriptProperties().getProperty('NOTIFY_EMAIL_VIKEND');
    digestRange_('Víkendové tipy', from, to, extraEmail);
  } catch (err) {
    notifyFail_('Víkendové tipy selhaly', err);
    throw err;
  }
}

/** Sestaví pole bloků {nadpis, polozky:[{titulek, detaily}]} pro danou
 *  množinu akcí – seskupené podle kategorie (abecedně, cs), s datem/časem
 *  a počasím vloženým do detailů každé položky. Sdílený stavební blok mezi
 *  family-wide digestRange_ a personalizovaným digestProUzivatele_ (v3.31,
 *  krok C notifikací) – ať existuje jen JEDNA verze formátování položky
 *  digestu, ne dvě mírně odlišné kopie, co se časem rozejdou.
 *  `prazdnyText` je volitelný (výchozí = hláška family-wide digestu),
 *  volající si může předat vlastní (např. zmínit aktivní filtr kategorií). */
function sestavBlokyAkci_(evs, profil, prazdnyText) {
  if (evs.length === 0) {
    return [{ nadpis: prazdnyText || 'Na toto období nejsou v databázi žádné akce.', polozky: [] }];
  }
  const bloky = [];
  const cache = {};
  const skupiny = {};
  evs.forEach(ev => {
    const k = ev.kat || 'ostatní';
    (skupiny[k] = skupiny[k] || []).push(ev);
  });
  Object.keys(skupiny).sort((a, b) => a.localeCompare(b, 'cs')).forEach(k => {
    const blok = { nadpis: k.charAt(0).toUpperCase() + k.slice(1), polozky: [] };
    skupiny[k].forEach(ev => {
      const detaily = [];
      if (ev.probihaOd) detaily.push('probíhá od ' + formatDateOnly_(ev.probihaOd));
      if (ev.cas) detaily.push('čas: ' + ev.cas);
      const w = weatherFor_(ev.obec, ev.den, cache);
      if (w) detaily.push('počasí (' + (ev.obec || profil) + '): ' + w);
      blok.polozky.push({ titulek: formatDateOnly_(ev.den) + ' — ' + ev.nazev, detaily });
    });
    bloky.push(blok);
  });
  return bloky;
}

/** Sestaví a odešle přehled akcí aktivního profilu v daném okně, s počasím.
 *  v3.6: staví datový model bloků a renderuje ho dvakrát – prostý text
 *  (ntfy, záloha) a HTML s předsazenými odrážkami (e-mail, mobil).
 *  v3.31: bloky-building extrahováno do sestavBlokyAkci_ (sdíleno s
 *  digestProUzivatele_), beze změny chování. */
function digestRange_(title, from, to, extraEmail) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const profil = String(ss.getSheetByName(SHEET.KRITERIA).getRange(KRIT.PROFIL).getDisplayValue()).trim();
  const evs = readEventsInRange_(ss, profil, from, to);

  const hlavicka = profil + ' \u00b7 ' + formatDateOnly_(from) + '\u2013' + formatDateOnly_(to);
  const bloky = sestavBlokyAkci_(evs, profil);
  // Stálá místa – top 5 dle skóre, seskupená podle typu, počasí na sobotu v okně
  const mista = readMista_(ss, profil);
  if (mista.length) {
    let denPocasi = from;
    for (let d = new Date(from.getTime()); d <= to; d = new Date(d.getTime() + 86400000)) {
      if (d.getDay() === 6) { denPocasi = d; break; }
    }
    const cacheM = {};
    bloky.push({ nadpis: 'Stálá místa (' + formatDateOnly_(denPocasi) + ')', polozky: [] });
    const dleTypu = {};
    mista.slice(0, 5).forEach(m => {
      const t = m.typ || 'ostatní';
      (dleTypu[t] = dleTypu[t] || []).push(m);
    });
    Object.keys(dleTypu).sort((a, b) => a.localeCompare(b, 'cs')).forEach(t => {
      const blok = { nadpis: '\u00b7 ' + t.charAt(0).toUpperCase() + t.slice(1), polozky: [] };
      dleTypu[t].forEach(m => {
        const detaily = [];
        if (m.doba) detaily.push('otevřeno: ' + m.doba);
        const w = weatherFor_(m.obec, denPocasi, cacheM);
        if (w) detaily.push('počasí (' + m.obec + '): ' + w);
        blok.polozky.push({ titulek: m.nazev, detaily });
      });
      bloky.push(blok);
    });
  }
  sendNotification_(title,
    renderDigestText_(hlavicka, bloky, ss.getUrl()),
    renderDigestHtml_(hlavicka, bloky, ss.getUrl()),
    extraEmail);
}

/** v3.31 (krok C notifikací): sestaví TEXTOVÝ i HTML obsah personalizovaného
 *  digestu pro JEDNOHO uživatele – analogické digestRange_, ale filtrované
 *  podle jeho osobních kategorií (UŽIVATELÉ.Filtry.kategorie) místo celého
 *  rodinného profilu. ŽÁDNÝ side-effect – nevolá sendNotification_ ani
 *  Anthropic API, jen čte už ověřená data z AKCE (readEventsInRange_,
 *  stejný zdroj jako digestRange_). Vrací hotový obsah; odeslání je úkolem
 *  budoucího odesílacího jobu (krok D).
 *
 *  Kategorie ve Filtry jsou volný text (stejný formát jako KRIT.KATEGORIE
 *  – uživatel si ho ručně napsal do #filtry-kategorie), porovnává se
 *  case-insensitive přes norm_() proti ev.kat. Prázdné/chybějící
 *  Filtry.kategorie = ŽÁDNÝ filtr, zobrazí se vše z okna – stejná
 *  konvence jako frontendové filtrovatKategorii_ ("prázdná množina =
 *  žádný filtr"), ne prázdný obsah: uživatel bez nastavené kategorie
 *  pravděpodobně chce obecný přehled, ne ticho.
 *
 *  ZNÁMÉ OMEZENÍ (viz BACKLOG.md): readEventsInRange_ bere jen JEDNO
 *  aktivní KRITERIA město pro celou domácnost – osobní digest dnes
 *  nemůže sledovat jiné město, než je zrovna aktivní v KRITÉRIÍCH.
 *  Existující limitace celého systému (stejně jako digestRange_), ne
 *  něco, co tenhle krok zavádí nově.
 *
 *  Vědomě mimo rozsah (krok C): sekce "Stálá místa" z digestRange_ –
 *  není kategorie-related, nechána na budoucí iteraci. */
function digestProUzivatele_(ss, uzivatelId, from, to) {
  const uzivatel = readUzivatele_(ss).find(u => u.id === uzivatelId);
  if (!uzivatel) return { ok: false, error: 'profil nenalezen' };

  let filtry = {};
  try { filtry = uzivatel.filtry ? JSON.parse(uzivatel.filtry) : {}; } catch (e) { filtry = {}; }
  const kategorie = new Set(
    String(filtry.kategorie || '').split(';').map(k => norm_(k)).filter(Boolean));

  const krit = ss.getSheetByName(SHEET.KRITERIA);
  const profil = krit ? String(krit.getRange(KRIT.PROFIL).getDisplayValue()).trim() : '';
  const vsechny = readEventsInRange_(ss, profil, from, to);
  const evs = kategorie.size ? vsechny.filter(ev => kategorie.has(norm_(ev.kat))) : vsechny;

  const hlavicka = uzivatel.jmeno + ' · ' + profil + ' · ' +
    formatDateOnly_(from) + '–' + formatDateOnly_(to);
  const prazdnyText = kategorie.size
    ? 'Na toto období nejsou v databázi žádné akce ve tvých kategoriích.'
    : 'Na toto období nejsou v databázi žádné akce.';
  const bloky = sestavBlokyAkci_(evs, profil, prazdnyText);

  return {
    ok: true,
    pocetAkci: evs.length,
    hlavicka,
    text: renderDigestText_(hlavicka, bloky, ss.getUrl()),
    html: renderDigestHtml_(hlavicka, bloky, ss.getUrl()),
  };
}

/** Prostý text digestu (ntfy + záloha pro e-mailové klienty bez HTML). */
function renderDigestText_(hlavicka, bloky, url) {
  const lines = [hlavicka];
  bloky.forEach(b => {
    lines.push('');
    lines.push(b.nadpis + (b.polozky.length ? ':' : ''));
    b.polozky.forEach(p => {
      let line = '\u2022 ' + p.titulek;
      p.detaily.forEach(d => { line += '\n   ' + d; });
      lines.push(line);
    });
  });
  lines.push('');
  lines.push('Kompletní přehled: ' + url);
  return lines.join('\n');
}

/** HTML digestu – odrážky s předsazením, detaily menším písmem pod titulkem. */
function renderDigestHtml_(hlavicka, bloky, url) {
  let h = '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1a1a2e">';
  h += '<p style="margin:0 0 10px 0"><strong>' + esc_(hlavicka) + '</strong></p>';
  bloky.forEach(b => {
    h += '<p style="margin:12px 0 4px 0"><strong>' + esc_(b.nadpis) + '</strong></p>';
    if (b.polozky.length) {
      h += '<ul style="margin:0;padding-left:20px">';
      b.polozky.forEach(p => {
        h += '<li style="margin:0 0 6px 0">' + esc_(p.titulek);
        p.detaily.forEach(d => {
          h += '<br><span style="color:#4a4a6a;font-size:13px">' + esc_(d) + '</span>';
        });
        h += '</li>';
      });
      h += '</ul>';
    }
  });
  h += '<p style="margin:14px 0 0 0"><a href="' + esc_(url) + '">Kompletní přehled v tabulce</a></p>';
  h += '</div>';
  return h;
}

/** Escapování textu do HTML. */
function esc_(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** v3.54 (#72): stáří údaje o otevírací době stálého místa, po kterém se už
 *  nezobrazuje. Aktualizace míst běží 1. den v měsíci, takže údaj z minulého
 *  měsíce je ještě platný; starší (místo se při aktualizaci nevrátilo) by
 *  ukazoval např. říjnovou dobu v listopadu. */
const MISTA_DOBA_PLATNOST_DNI = 35;

/** PURE (v3.54, #72): otevírací doba pro web a přehledy. Starší než
 *  MISTA_DOBA_PLATNOST_DNI → výzva k ověření na webu místa místo zastaralého
 *  textu. Bez data aktualizace (ruční řádek) se text ponechá. */
function oteviraciDobaProPrehled_(doba, aktualizovano, dnes) {
  const text = String(doba || '').trim();
  if (!text) return '';
  const d = parseCzDate_(aktualizovano);
  if (!d) return text;   // bez data (ruční řádek) stáří neznáme, text ponechat
  if ((dnes.getTime() - d.getTime()) / 86400000 > MISTA_DOBA_PLATNOST_DNI) {
    return 'ověřte na webu místa (údaj z ' + formatDateOnly_(d) + ')';
  }
  return text;
}

/** Načte aktivní stálá místa profilu, seřazená podle skóre sestupně. */
function readMista_(ss, profil) {
  const sh = ss.getSheetByName(SHEET.MISTA);
  if (!sh || sh.getLastRow() < 2) return [];
  const data = sh.getRange(2, 1, sh.getLastRow() - 1, 15).getValues();
  const out = [];
  // v3.46: jen aktivní řádky profilu, pak skrýt duplicity (viz deduplikovatMista_)
  const relevantni = data.filter(row => norm_(row[14]) === norm_(profil) && norm_(row[10]).indexOf('aktiv') === 0);
  deduplikovatMista_(relevantni).forEach(row => {
    out.push({
      nazev: String(row[1] || '').trim(),
      typ: String(row[2] || '').split(';')[0].trim(),
      obec: String(row[3] || '').trim(),
      doba: oteviraciDobaProPrehled_(row[5], row[13], new Date()),   // v3.54 (#72)
      skore: Number(row[9]) || 0,
    });
  });
  out.sort((a, b) => b.skore - a.skore);
  return out;
}

/** Načte akce profilu zasahující do okna, seřazené podle dne v okně. */
function readEventsInRange_(ss, profil, from, to) {
  const sh = ss.getSheetByName(SHEET.AKCE);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  const data = sh.getRange(2, 1, lastRow - 1, AKCE_COLS).getValues();

  const out = [];
  data.forEach(row => {
    if (norm_(row[24]) !== norm_(profil)) return;
    const stav = norm_(row[13]);
    if (stav === 'zrušeno' || stav === 'proběhlo') return;
    const od = parseCzDate_(row[1]);
    if (!od) return;
    const doD = parseCzDate_(row[2]) || od;
    if (doD < from || od > to) return;
    out.push({
      nazev: String(row[4] || '').trim(),
      den: od < from ? from : od,                 // pro vícedenní akce první den v okně
      probihaOd: od < from ? od : null,
      cas: cellText_(row[3]),
      obec: String(row[6] || '').trim(),
      kat: String(row[8] || '').split(';')[0].trim(),
    });
  });
  out.sort((a, b) => a.den - b.den);
  return out;
}

/** GET s jedním opakováním po pauze (přechodné výpadky); parsovaný JSON, nebo null. */
function fetchJson_(url, headers) {
  return fetchJsonSKodem_(url, headers).data;
}

/** v3.44: jako fetchJson_, ale vrací i důvod posledního neúspěchu:
 *  {data, kod} – kod je HTTP kód (číslo), 'síť' (výjimka UrlFetchApp) nebo
 *  'neplatný JSON'. Dřív se kód zahazoval a příčina selhání nebyla vidět. */
function fetchJsonSKodem_(url, headers) {
  const volby = { muteHttpExceptions: true };
  if (headers) volby.headers = headers;
  let kod = null;
  for (let pokus = 0; pokus < 2; pokus++) {
    let r = null;
    try {
      r = UrlFetchApp.fetch(url, volby);
    } catch (e) { kod = 'síť'; }
    if (r) {
      kod = r.getResponseCode();
      if (kod === 200) {
        try { return { data: JSON.parse(r.getContentText()), kod: 200 }; }
        catch (e) { kod = 'neplatný JSON'; }
      }
    }
    if (pokus === 0) Utilities.sleep(1500);
  }
  return { data: null, kod };
}

/** Sonda dostupnosti met.no (fixní souřadnice Brna) – rozliší v samotestu
 *  externí výpadek (varování) od chyby na naší straně (problém). Od v3.64
 *  met.no, protože Open-Meteo už se z Apps Scriptu nevolá (#81). */
function weatherApiDostupne_() {
  const d = fetchJson_('https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=49.19&lon=16.61',
    { 'User-Agent': METNO_USER_AGENT });
  return !!(d && d.properties && d.properties.timeseries && d.properties.timeseries.length);
}

/** met.no vyžaduje identifikační User-Agent (jinak blokuje) – oficiální zásada MET Norway. */
const METNO_USER_AGENT = 'KulturniRadar/' + VERZE + ' (+https://github.com/Akimto01/Kulturni_radar)';

/** Klíč v `cache` weatherFor_ pro mapu SOUŘADNIC (obec se na něj normalizovat nemůže). */
const KLIC_CACHE_SOURADNIC_ = '#souradnice';

/** Předpověď pro obec a den do přehledů a samotestu: „polojasno, max 27 °C“.
 *  Od v3.64 (#81 krok 4) bez Open-Meteo, které z Apps Scriptu trvale vracelo
 *  429: souřadnice obce z cache SOUŘADNICE (při chybějícím záznamu Nominatim
 *  přes zajistitSouradnice_), předpověď z met.no (~9 dní). met.no nemá
 *  pravděpodobnost srážek, ta z textu odpadla. '' při neúspěchu, nikdy pád.
 *  `cache` drží za běh souřadnice i předpověď obce, takže met.no se volá
 *  nejvýš jednou na obec. */
function weatherFor_(obec, den, cache) {
  try {
    if (!obec) return '';
    const key = norm_(obec);
    if (!(key in cache)) {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      if (!cache[KLIC_CACHE_SOURADNIC_]) cache[KLIC_CACHE_SOURADNIC_] = souradniceMapy_(readSouradnice_(ss));
      const sour = zajistitSouradnice_(ss, '', obec, cache[KLIC_CACHE_SOURADNIC_]);
      if (!sour) { cache[key] = null; return ''; }
      const odp = fetchJson_(
        'https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=' + sour.lat + '&lon=' + sour.lng,
        { 'User-Agent': METNO_USER_AGENT });
      cache[key] = odp && odp.properties && odp.properties.timeseries ? odp.properties.timeseries : null;
    }
    const timeseries = cache[key];
    if (!timeseries) return '';
    const iso = Utilities.formatDate(den, Session.getScriptTimeZone(), 'yyyy-MM-dd');
    const denMetNo = agregovatMetNoDen_(timeseries, iso);
    return denMetNo ? metNoTextFor_(denMetNo.symbolCode) + ', max ' + Math.round(denMetNo.maxTeplota) + ' °C' : '';
  } catch (e) {
    return '';
  }
}

/** PURE: z met.no timeseries vybere záznamy pro daný den (YYYY-MM-DD) a vrátí
 *  { maxTeplota, symbolCode } – teplota jako maximum, symbol z okamžiku
 *  nejblíž poledni (nejreprezentativnější pro celý den). null, když pro
 *  daný den nejsou žádné záznamy. */
function agregovatMetNoDen_(timeseries, isoDatum) {
  const zaznamyDne = timeseries.filter(t => String(t.time || '').slice(0, 10) === isoDatum);
  if (!zaznamyDne.length) return null;
  let maxTeplota = null;
  let symbolCode = null;
  let nejblizeKPoledni = Infinity;
  zaznamyDne.forEach(t => {
    const teplota = t.data && t.data.instant && t.data.instant.details
      ? t.data.instant.details.air_temperature : null;
    if (teplota != null && (maxTeplota === null || teplota > maxTeplota)) maxTeplota = teplota;
    const hodina = Number(String(t.time).slice(11, 13));
    const vzdalenost = Math.abs(hodina - 12);
    const shrnuti = (t.data && t.data.next_1_hours && t.data.next_1_hours.summary)
      || (t.data && t.data.next_6_hours && t.data.next_6_hours.summary);
    if (shrnuti && shrnuti.symbol_code && vzdalenost < nejblizeKPoledni) {
      nejblizeKPoledni = vzdalenost;
      symbolCode = shrnuti.symbol_code;
    }
  });
  if (maxTeplota === null) return null;
  return { maxTeplota, symbolCode };
}

/** Převod met.no symbol_code (např. 'partlycloudy_day') na český popis.
 *  Číselný kód pro frontend z něj dělá metNoTextNaKod_. */
function metNoTextFor_(symbolCode) {
  const s = String(symbolCode || '');
  if (!s) return 'proměnlivo';
  // substring, ne jen prefix – met.no má i složené kódy jako
  // 'heavyrainandthunder', kde 'thunder' není na začátku řetězce.
  if (s.indexOf('thunder') !== -1) return 'bouřky';
  if (s.indexOf('sleet') !== -1) return 'přeháňky';
  if (s.indexOf('snow') !== -1) return 'sněžení';
  if (s.indexOf('rain') !== -1) return 'déšť';
  if (s.indexOf('fog') !== -1) return 'mlha';
  if (s.indexOf('partlycloudy') !== -1) return 'polojasno';   // před 'cloudy' – je jeho podřetězcem
  if (s.indexOf('cloudy') !== -1) return 'zataženo';
  if (s.indexOf('fair') !== -1) return 'skoro jasno';
  if (s.indexOf('clearsky') !== -1) return 'jasno';
  return 'proměnlivo';
}

// ---------------------------------------------------------------------------
// KONTROLY + NOTIFIKACE
// ---------------------------------------------------------------------------

/** Zapíše čas kontroly profilu do LOKALITY (sloupec H) a případně posune stav mapy (G). */
function updateLokalita_(ss, profil, when) {
  try {
    const sh = ss.getSheetByName(SHEET.LOKALITY);
    if (!sh) return;
    const lastRow = sh.getLastRow();
    if (lastRow < 2) return;
    const profily = sh.getRange(1, 2, lastRow, 1).getValues();   // sloupec B
    for (let i = 0; i < profily.length; i++) {
      if (norm_(profily[i][0]) === norm_(profil)) {
        const row = i + 1;
        sh.getRange(row, 8).setValue(formatDate_(when));         // H: Poslední kontrola profilu
        const stav = norm_(sh.getRange(row, 7).getValue());      // G: Stav zdrojové mapy
        if (stav.indexOf('čeká') === 0) {
          sh.getRange(row, 7).setValue('základ naplněn');
        }
        return;
      }
    }
  } catch (e) { Logger.log('Aktualizace LOKALIT selhala: ' + e); }
}

/** v3.47: hlavička sloupců M–O listu KONTROLY (spotřeba API běhu). */
const KONTROLY_SPOTREBA_HLAVICKA = ['Tokeny vstup', 'Tokeny výstup', 'Web vyhledávání'];

/** v3.47: doplní hlavičku M–O, pokud chybí (starší listy ji nemají). */
function zajistitHlavickuSpotreby_(sh) {
  if (norm_(sh.getRange(1, 13).getValue()) !== norm_(KONTROLY_SPOTREBA_HLAVICKA[0])) {
    sh.getRange(1, 13, 1, 3).setValues([KONTROLY_SPOTREBA_HLAVICKA]);
  }
}

/** Zapíše řádek o kontrole do KONTROL a vrátí jeho číslo (v3.70, pro
 *  doplnitPoznamkuKontroly_). */
function logKontrola_(ss, typ, cfg, stats, pocetZdroju, model) {
  const sh = ss.getSheetByName(SHEET.KONTROLY);

  // zajistit sloupec "Vykonavatel" (L)
  if (norm_(sh.getRange(1, 12).getValue()) !== 'vykonavatel') {
    sh.getRange(1, 12).setValue('Vykonavatel');
  }
  zajistitHlavickuSpotreby_(sh);
  const spotreba = odebratSpotrebu_();

  sh.appendRow([
    formatDate_(new Date()),
    typ,
    cfg.profil + '; ' + cfg.rozsah + '; do ' + cfg.dojezd + '; ' + cfg.horizont,
    stats.total,
    stats.nove,
    stats.zmenene,
    stats.zrusene,
    0,
    stats.bezZmeny,
    pocetZdroju,
    'Automatický běh přes Anthropic API (' + (model || ANTHROPIC_MODEL) + ').' +
      (stats.bezData ? ' Vyřazeno bez data: ' + stats.bezData + '.' : ''),   // v3.48
    'Apps Script automatizace',
    spotreba.vstup, spotreba.vystup, spotreba.hledani,   // v3.47: M–O
  ]);
  return sh.getLastRow();
}

/** emailTipyStats: volitelné {celkem, ok, chyba, nelzeOverit} ze
 *  zpracovatEmailTipy_ (viz runCheck_) – jen dailyCheck ho posílá, jiné typy
 *  běhů sekci v reportu vůbec nemají.
 *  zkraceno (v3.70, #100): rozpočet došel ještě před souřadnicemi. */
function notifyOk_(typ, cfg, stats, when, emailTipyStats, zkraceno) {
  const title = (typ.indexOf('mimořádná') === 0 ? 'Mimořádná kontrola dokončena' :
                 typ.indexOf('denní') === 0 ? 'Denní kontrola dokončena' :
                 'Kontrola dokončena');
  const seznam = arr => {
    const vybrane = arr.slice()
      .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0))
      .slice(0, 20);
    const map = {};
    vybrane.forEach(x => { const k = x.kat || 'ostatní'; (map[k] = map[k] || []).push(x); });
    const out = [];
    Object.keys(map).sort((a, b) => a.localeCompare(b, 'cs')).forEach(k => {
      out.push(k.charAt(0).toUpperCase() + k.slice(1));
      map[k].forEach(x => out.push('• ' + x.t));
    });
    if (arr.length > 20) out.push('… a dalších ' + (arr.length - 20));
    return out.join('\n');
  };
  const lines = [
    cfg.profil + ' · ' + cfg.rozsah + ' · do ' + cfg.dojezd,
    'Dokončeno: ' + formatDate_(when),
  ];
  if (stats.nove) lines.push('Nové (' + stats.nove + '):\n' + seznam(stats.noveNazvy));
  if (stats.zmenene) lines.push('Změněné (' + stats.zmenene + '):\n' + seznam(stats.zmeneneNazvy));
  if (stats.zrusene) lines.push('Zrušené (' + stats.zrusene + '):\n' + seznam(stats.zruseneNazvy));
  if (!stats.nove && !stats.zmenene && !stats.zrusene) lines.push('Žádné novinky.');
  if (stats.bezZmeny) lines.push('Beze změny (' + stats.bezZmeny + '):\n' + seznam(stats.bezZmenyNazvy));
  else lines.push('Beze změny: 0');
  if (emailTipyStats) {
    lines.push('E-mailové tipy: ' + emailTipyStats.celkem + ' přišlo' + (emailTipyStats.celkem
      ? ' (' + emailTipyStats.ok + ' zpracováno, ' + emailTipyStats.nelzeOverit + ' nešlo ověřit, ' + emailTipyStats.chyba + ' chyba)'
      : ''));
  }
  if (zkraceno) lines.push('Zkráceno: běh vyčerpal časový rozpočet, souřadnice míst doplní další běh.');
  try {
    lines.push('Kompletní přehled: ' + SpreadsheetApp.getActiveSpreadsheet().getUrl());
  } catch (e) { /* odkaz je jen bonus */ }
  sendNotification_(title, lines.join('\n'));
}

function notifyFail_(title, err) {
  sendNotification_(title, 'Chyba: ' + (err && err.message ? err.message : err));
}

/** PURE: spojí základního příjemce (NOTIFY_EMAIL) s volitelným extra
 *  příjemcem (jen pro konkrétní digest) do jednoho řetězce pro MailApp –
 *  ta bere adresy oddělené čárkou (ověřeno v dokumentaci). Prázdné/chybějící
 *  hodnoty se vynechají, duplicity se nezdvojí. */
function spojitPrijemce_(zakladni, extra) {
  const adresy = [zakladni, extra]
    .map(a => String(a || '').trim())
    .filter(Boolean);
  return [...new Set(adresy)].join(',');
}

/** Nízkoúrovňové odeslání na EXPLICITNÍ příjemce (ntfy téma + e-mail) –
 *  žádné čtení Script Properties, jen mechanika odeslání (ntfy e-mailová
 *  brána včetně zkracování dlouhých těl, MailApp pro e-mail). Sdíleno mezi
 *  sendNotification_ (family-wide, čte NOTIFY_EMAIL/NTFY_TOPIC) a
 *  sendUserNotifications_ (v3.32, krok D notifikací – adresuje konkrétního
 *  uživatele jeho vlastním kanálem) – ať existuje jen JEDNA verze mechaniky
 *  odeslání, ne dvě kopie. Prázdný topic/email = ten kanál se přeskočí
 *  (žádná chyba – volající řídí, které kanály jsou pro příjemce aktivní). */
function odeslatNotifikaci_(title, body, htmlBody, topic, email) {
  if (topic) {
    // ntfy.sh omezuje HTTP publikování podle IP odesílatele a sdílené IP Google
    // serverů mají kvótu trvale vyčerpanou (429). E-mailová brána ntfy-<topic>@ntfy.sh
    // jde přes Gmail infrastrukturu a limitům nepodléhá. Předmět = titulek, tělo = zpráva.
    // POZOR: těla delší než ~4 kB brána mění na přílohu .txt → dlouhé zprávy zkrátit.
    try {
      let ntfyBody = body;
      const LIMIT = 3500;  // bajtů (UTF-8), s rezervou pod 4kB limitem brány
      if (Utilities.newBlob(ntfyBody, 'text/plain').getBytes().length > LIMIT) {
        const radky = body.split('\n');
        const ponechane = [];
        let velikost = 0;
        for (let i = 0; i < radky.length; i++) {
          const b = Utilities.newBlob(radky[i] + '\n', 'text/plain').getBytes().length;
          if (velikost + b > LIMIT) break;
          ponechane.push(radky[i]);
          velikost += b;
        }
        ponechane.push('… zkráceno; kompletní verze je v e-mailu a v tabulce.');
        ntfyBody = ponechane.join('\n');
      }
      MailApp.sendEmail('ntfy-' + topic + '@ntfy.sh', title, ntfyBody);
      Logger.log('ntfy: odesláno přes e-mailovou bránu.');
    } catch (e) { Logger.log('ntfy e-mailová brána selhala: ' + e); }
  }
  if (email) {
    try {
      if (htmlBody) {
        MailApp.sendEmail(email, '[Kulturní radar] ' + title, body, { htmlBody: htmlBody });
      } else {
        MailApp.sendEmail(email, '[Kulturní radar] ' + title, body);
      }
    } catch (e) { Logger.log('e-mail selhal: ' + e); }
  }
  Logger.log(title + '\n' + body);
}

/** Family-wide notifikace (denní/týdenní/víkendové reporty) – tenký wrapper
 *  nad odeslatNotifikaci_, čte příjemce z globálních Script Properties
 *  (NOTIFY_EMAIL/NTFY_TOPIC). v3.32: mechanika odeslání extrahována do
 *  odeslatNotifikaci_ (sdíleno s per-user notifikacemi), beze změny
 *  chování – viz regresní test. */
function sendNotification_(title, body, htmlBody, extraEmail) {
  const props = PropertiesService.getScriptProperties();
  const topic = props.getProperty('NTFY_TOPIC');
  const email = spojitPrijemce_(props.getProperty('NOTIFY_EMAIL'), extraEmail);
  odeslatNotifikaci_(title, body, htmlBody, topic, email);
}

// ---------------------------------------------------------------------------
// POMOCNÉ FUNKCE
// ---------------------------------------------------------------------------

function norm_(v) {
  return String(v == null ? '' : v).trim().toLowerCase();
}

function dedupKey_(profil, datumOd, nazev, misto) {
  return [norm_(profil), dateKey_(datumOd), normNazev_(nazev), normNazev_(misto)].join('|');
}

/** Datum (Date objekt i český text) → klíč "yyyy-mm-dd"; jinak normalizovaný text. */
function dateKey_(v) {
  const d = parseCzDate_(v);
  if (!d) return norm_(v);
  return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

/** Normalizace názvu: malá písmena, bez diakritiky, číslic a interpunkce. */
function normNazev_(v) {
  return norm_(v)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[0-9]+/g, ' ')
    .replace(/[^a-z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Obecná/brandingová slova bez vlastní identifikační hodnoty — vyloučena
 *  z fuzzy shody názvů (isSameName_). Záměrně malý seznam: jen slova,
 *  která už prokazatelně způsobila chybné sloučení různých akcí (v3.35 —
 *  "Balkan Soirée" vs. "Balkan Night", denní seriál "Letní kulturní
 *  program Ostrava"). NEobsahuje obecnější slova jako "festival"/
 *  "slavnosti" — ta bývají legitimní součást vlastního jména akce
 *  (viz test se Shakespearovskými slavnostmi), jejich vynechání by mohlo
 *  přehlédnout skutečné duplicity. */
const NAZEV_STOPWORDS_ = { maraton: true, maratonu: true, hudba: true, hudby: true,
  letni: true, kulturni: true, program: true };

/** Množina významových tokenů názvu (slova o 3+ znacích, bez NAZEV_STOPWORDS_). */
function nazevTokens_(v) {
  const out = {};
  normNazev_(v).split(' ').forEach(w => {
    if (w.length >= 3 && !NAZEV_STOPWORDS_[w]) out[w] = true;
  });
  return out;
}

/** Práh poměru sdílených slov k menší z obou množin (viz isSameName_ níže). */
const NAZEV_SHODA_POMER_PRAH = 0.5;

/**
 * Dva názvy = tatáž akce, pokud je menší množina PODMNOŽINOU větší
 * (zkrácený název — poměr je tam vždy 100 % z definice), NEBO mají 3+
 * společných slov A ZÁROVEŇ ta tvoří aspoň NAZEV_SHODA_POMER_PRAH (50 %)
 * menší z obou množin.
 *
 * v3.35: dřív stačila samotná podmínka `inter >= 3` bez ohledu na to, jak
 * velký podíl porovnávaných názvů ta 3 slova tvoří — u dvou jinak zcela
 * odlišných, mnohem delších názvů to procházelo i s jen náhodným/
 * brandingovým překryvem (viz BACKLOG.md, "Balkan Soirée" vs. "Balkan
 * Night": sdílený "maraton"+"hudby"+"balkan" byl jen 3 z 8, resp. 9 slov).
 */
function isSameName_(tokA, tokB) {
  const a = Object.keys(tokA), b = Object.keys(tokB);
  if (!a.length || !b.length) return false;
  const inter = a.filter(w => tokB[w]).length;
  if (inter < 2) return false;
  const mensi = Math.min(a.length, b.length);
  if (inter === mensi) return true;
  return inter >= 3 && (inter / mensi) >= NAZEV_SHODA_POMER_PRAH;
}

/** Vzor "N. měsíc v genitivu" (např. "13. srpna") v NEnormalizovaném názvu —
 *  narozdíl od normNazev_/nazevTokens_ (ty číslice i tečky maží úplně) tenhle
 *  vzor potřebuje číslice i tečku zachované, proto samostatná funkce na
 *  syrovém textu, jen s odstraněnou diakritikou. */
const RE_DEN_SERIE_ = /\b(\d{1,2})\.\s*(?:ledna|unora|brezna|dubna|kvetna|cervna|cervence|srpna|zari|rijna|listopadu|prosince)\b/;

/** Vrátí číslo dne z "N. měsíc" vzoru v názvu (RE_DEN_SERIE_), nebo null,
 *  když vzor chybí. "25 let" NEMÁ tečku hned za číslem ani měsíc hned po ní
 *  (Light Up Tugendhat, "25 let UNESCO") — regex na to bezpečně neudeří. */
function denZeSerie_(nazev) {
  const bezDiakritiky = String(nazev || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const m = bezDiakritiky.match(RE_DEN_SERIE_);
  return m ? Number(m[1]) : null;
}

/**
 * Když OBĚ porovnávaná jména mají vzor "N. měsíc" a čísla dne se LIŠÍ,
 * nikdy nepovažovat za duplicitu bez ohledu na jinou shodu — jasný signál
 * dvou různých dnů denní série (v3.36, viz BACKLOG.md, "Letní kulturní
 * program Ostrava – N. srpna": normNazev_ maže číslice, takže bez tohohle
 * by na obou stranách zbyla identická sada {ostrava, srpna} a podmnožinová
 * větev isSameName_ by poměrový práh z v3.35 úplně obešla).
 *
 * Když aspoň jedna strana vzor nemá, nebo je číslo stejné (typicky
 * duplicitní zápis TÉHOŽ dne), o ničem to nerozhoduje — vrací false,
 * isSameName_ rozhodne jako dřív.
 */
function ruznyDenSerie_(nazevA, nazevB) {
  const dA = denZeSerie_(nazevA), dB = denZeSerie_(nazevB);
  return dA !== null && dB !== null && dA !== dB;
}

/** PURE (v3.58, #71 krok 4): smí přesná shoda ID spojit tyto dva názvy?
 *  Ano, když jeden z nich chybí, když jsou prakticky shodné, nebo když sdílí
 *  aspoň jedno významové slovo (legitimní přejmenování typu „Dýňobraní 2026“
 *  na „Dýňobraní v Zoo Brno“). Ne pro různé dny téže série ani pro názvy
 *  bez jediného společného slova (znovu použité ID jiné akce). */
function jeKompatibilniNazevProId_(stary, novy) {
  if (!String(stary || '').trim() || !String(novy || '').trim()) return true;
  if (ruznyDenSerie_(stary, novy)) return false;
  if (jePraktickyShodnyNazev_(stary, novy)) return true;
  const a = nazevTokens_(stary), b = nazevTokens_(novy);
  return Object.keys(a).some(w => b[w]);
}

/** PURE (v3.57, #71 krok 2): vícedenní akce = obě data rozpoznaná a konec
 *  je jiný den než začátek. */
function jeVicedenni_(od, ddo) {
  return !!(parseCzDate_(od) && parseCzDate_(ddo)) && dateKey_(od) !== dateKey_(ddo);
}

/** PURE (v3.57, #71 krok 2): menší množina tokenů názvu je podmnožinou větší
 *  a má aspoň 2 tokeny. Přísnější než isSameName_ (bez poměrové větve), pro
 *  párování podle konce vícedenní akce. */
function jePodmnozinaNazvu_(tokA, tokB) {
  const a = Object.keys(tokA), b = Object.keys(tokB);
  const [mensi, vetsi] = a.length <= b.length ? [a, tokB] : [b, tokA];
  return mensi.length >= 2 && mensi.every(w => vetsi[w]);
}

/** PURE (v3.62, #71 krok 3): název bez částí v závorkách („Brněnské Vánoce
 *  (nám. Svobody, …)“ → „Brněnské Vánoce“). Závorky nesou místo nebo sérii. */
function zakladNazvu_(v) {
  return String(v == null ? '' : v).replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
}

/** PURE (v3.62, #71 krok 3): je jeden název konkrétní akcí v sérii, kterou je
 *  druhý název? Taková dvojice se nepáruje, jinak série pohltí akci (falešné
 *  sloučení 11. 11. 2026). Série se pozná dvojím způsobem:
 *  - v závorce: „LUCIE – koncert (Vánoce Brno)“ proti „Vánoce Brno 2026“;
 *  - za pomlčkou, ne na začátku: „Divadelní představení – Kulturní léto na
 *    Poděbradech“ proti „Kulturní léto na Poděbradech“.
 *  Část PŘED první pomlčkou se za sérii nebere: „Vánoce Brno – trhy na Zelném
 *  trhu…“ je táž akce jako „Vánoce Brno 2026“, jen s popisem za pomlčkou. */
function jeAkceVSerii_(a, b) {
  const odpovida = (cast, y) => jePraktickyShodnyNazev_(cast, y) || jePraktickyShodnyNazev_(cast, zakladNazvu_(y));
  const vSerii = (x, y) => {
    const text = String(x == null ? '' : x);
    const zavorky = (text.match(/\(([^)]*)\)/g) || []).map(z => z.slice(1, -1));
    const zaPomlckou = zakladNazvu_(text).split(/\s+[–—-]\s+/).slice(1);
    return zavorky.concat(zaPomlckou).some(cast => odpovida(cast, y));
  };
  return vSerii(a, b) || vSerii(b, a);
}

/** PURE (v3.56, #71 krok 1): prakticky shodný název – po odstranění velikosti
 *  písmen, diakritiky, interpunkce a samostatného letopočtu (19xx/20xx) zbude
 *  stejný text. Na rozdíl od normNazev_ zachovává ostatní čísla, takže
 *  „Prohlídka 1“ a „Prohlídka 2“ nebo různé dny série shodné nejsou.
 *  Prázdný název shodu nikdy nedává. */
function jePraktickyShodnyNazev_(a, b) {
  const klic = v => norm_(v)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(?:19|20)\d{2}\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const ka = klic(a);
  return ka !== '' && ka === klic(b);
}

function parseCzDate_(v) {
  if (v instanceof Date) return v;
  const zeSeriovehoCisla = serioveCisloNaDatum_(v);   // v3.43
  if (zeSeriovehoCisla) return zeSeriovehoCisla;
  const m = String(v || '').match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/);
  if (!m) return null;
  return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
}

function formatDate_(d) {
  return Utilities.formatDate(d, Session.getScriptTimeZone(), 'd. M. yyyy H:mm');
}

/** Jako cellText_, ale u Date s nenulovým časem zachová i čas (pro „poslední
 *  kontrola" – Sheets řetězec s časem autokonvertuje na Date a čas by se ztratil). */
function cellTextCas_(v) {
  if (v instanceof Date && (v.getHours() || v.getMinutes() || v.getSeconds())) {
    return formatDate_(v);
  }
  return cellText_(v);
}

/** České skloňování počítaných výrazů: sklonuj_(n, 'problém', 'problémy', 'problémů'). */
function sklonuj_(n, jeden, dvaAzCtyri, petAVic) {
  if (n === 1) return jeden;
  if (n >= 2 && n <= 4) return dvaAzCtyri;
  return petAVic;
}

function formatDateOnly_(d) {
  return Utilities.formatDate(d, Session.getScriptTimeZone(), 'd. M. yyyy');
}

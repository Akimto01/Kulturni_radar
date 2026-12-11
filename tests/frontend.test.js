/**
 * Jednotkové testy čisté JS logiky frontendu (Index.html), spuštěné mimo
 * prohlížeč přes frontend-harness.js. Doplňuje RF testy (které pokrývají DOM
 * a interakci), ne nahrazuje je – tady testujeme jen výpočty bez DOM/serveru.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { nactiFrontendFunkce } = require('./frontend-harness');
const fs = require('node:fs');
const path = require('node:path');

const f = nactiFrontendFunkce([
  'parseCeskeDatum', 'dateKeyBezpecne_', 'pad2_', 'gcalUrl_',
  'filtrovatNavstivenaPodleObdobi_', 'spocitatStatistikuNavstivenych_', 'spocitatDoporuceni_', 'jeNeoverena_', 'jeNeoverenaBezUrl_', 'sestavTextSdileni_', 'mapsUrl_',
  'klicMistoUkladani_', 'akceSeStejnymMistem_',
  'sestavFiltry_', 'pinVypadaPlatne_', 'sestavFetchPozadavek_',
  'sestavNotifikace_', 'validovatNotifikaceKlient_', 'sestavPrihlasenehoUzivatele_', 'jeNeplatnaRelace_',
  'klicUlozenychChipu_', 'serializovatKategorie_', 'deserializovatKategorie_',
  'sestavOdkazNaAkci_', 'parsovatOdkazNaAkci_', 'sestavEventJsonLd_',
  'sestavOdkazNaVyber_', 'parsovatOdkazNaVyber_',
  'weathercodeEmoji_', 'pocasiZobrazeni_',
  'isoDatum_', 'dnySAkcemi_', 'sestavKalendarMrizku_',
  'jeViditelnaVSeznamu_', 'filtrovatKategorii_', 'filtrovatOblibenaMista_', 'akceProMapu_',
  'dostupnePodkategorie_', 'filtrovatPodkategorii_',
  'viditelneProfily_', 'testovaciProfilyPovoleny_',
  'hlaskaPrazdnehoStavuProProfil_', 'stavPrazdnehoStavuProProfil_', 'podkategorieProAtribut_',
  'akceDnePodleData_', 'seskupitPodleSouradnic_', 'sestavPopupDataMapy_',
  'vypocitejPoziciTooltipuKalendare_',
  'klicSouradnic_', 'sestavSeznamMist_', 'prepnoutVyberPinu_',
  'spocitejStatistikuVyberu_', 'vycistitVyberPinu_',
  'sestavOznaceniProfiluDropdown_', 'sestavHlaskuPrazdnehoStavu_',
]);

// ---------------------------------------------------------------------------
// parseCeskeDatum / dateKeyBezpecne_
// ---------------------------------------------------------------------------

test('parseCeskeDatum: běžný formát i s mezerami kolem teček', () => {
  const d = f.parseCeskeDatum('3. 8. 2026');
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 7);
  assert.equal(d.getDate(), 3);
});

test('parseCeskeDatum: nevalidní vstup (sériové číslo, prázdno, „Probíhá…“) → null', () => {
  assert.equal(f.parseCeskeDatum('46156'), null);
  assert.equal(f.parseCeskeDatum(''), null);
  assert.equal(f.parseCeskeDatum('Probíhá / dlouhodobé'), null);
  assert.equal(f.parseCeskeDatum(undefined), null);
});

test('dateKeyBezpecne_: neparsovatelné datum jde na konec řazení (MAX_SAFE_INTEGER)', () => {
  const a = f.dateKeyBezpecne_('3. 8. 2026');
  const b = f.dateKeyBezpecne_('neplatne');
  assert.ok(a < b);
  assert.equal(b, Number.MAX_SAFE_INTEGER);
});

// ---------------------------------------------------------------------------
// gcalUrl_ – odkaz „Do kalendáře“
// ---------------------------------------------------------------------------

test('gcalUrl_: jednodenní akce – exkluzivní konec o den později, diakritika escapovaná', () => {
  const url = f.gcalUrl_({ nazev: 'Balkan Night', datumOd: '7. 8. 2026', datumDo: '', misto: 'Špilberk', popis: '', url: '' });
  assert.ok(url.includes('dates=20260807%2F20260808'));
  assert.ok(url.includes('location=%C5%A0pilberk'));
});

test('gcalUrl_: vícedenní akce – konec je datumDo + 1 den', () => {
  const url = f.gcalUrl_({ nazev: 'Festival', datumOd: '3. 8. 2026', datumDo: '9. 8. 2026' });
  assert.ok(url.includes('dates=20260803%2F20260810'));
});

test('gcalUrl_: nevalidní/chybějící datumOd → null (žádný odkaz)', () => {
  assert.equal(f.gcalUrl_({ nazev: 'X', datumOd: '' }), null);
  assert.equal(f.gcalUrl_({ nazev: 'X', datumOd: 'Probíhá / dlouhodobé' }), null);
});

test('gcalUrl_: popis i URL akce jdou do details, oddělené novým řádkem', () => {
  const url = f.gcalUrl_({ nazev: 'X', datumOd: '1. 1. 2026', popis: 'Skvělé', url: 'https://example.com' });
  const params = new URLSearchParams(url.split('?')[1]);
  assert.equal(params.get('details'), 'Skvělé\nhttps://example.com');
});

// ---------------------------------------------------------------------------
// filtrovatNavstivenaPodleObdobi_ – retrospektiva „✓ Navštívené“
// (tvůj původní požadavek z večera – dřív netestováno vůbec)
// ---------------------------------------------------------------------------

const TED = new Date(2026, 7, 3);   // „dnes“ pro účely testu, injektované

function akce(navstivenoDne) { return { navstivenoDne }; }

test('filtrovatNavstivenaPodleObdobi_: nenavštívené akce (bez data) se vynechají vždy', () => {
  const vysledek = f.filtrovatNavstivenaPodleObdobi_(
    [akce(''), { /* navstivenoDne chybí úplně */ }], 'vse', TED);
  assert.equal(vysledek.length, 0);
});

test('filtrovatNavstivenaPodleObdobi_: „vse“ nefiltruje podle data vůbec', () => {
  const vysledek = f.filtrovatNavstivenaPodleObdobi_(
    [akce('1. 1. 2020'), akce('3. 8. 2026')], 'vse', TED);
  assert.equal(vysledek.length, 2);
});

test('filtrovatNavstivenaPodleObdobi_: přesně na hranici (30 dní) se ještě počítá (>=)', () => {
  const presnaHranice = new Date(TED.getTime() - 30 * 86400000);
  const den = presnaHranice.getDate() + '. ' + (presnaHranice.getMonth() + 1) + '. ' + presnaHranice.getFullYear();
  const vysledek = f.filtrovatNavstivenaPodleObdobi_([akce(den)], '30', TED);
  assert.equal(vysledek.length, 1, 'návštěva přesně 30 dní zpět patří do "posledního měsíce"');
});

test('filtrovatNavstivenaPodleObdobi_: den za hranicí (31 dní) se do 30denního okna nevejde', () => {
  const zaHranici = new Date(TED.getTime() - 31 * 86400000);
  const den = zaHranici.getDate() + '. ' + (zaHranici.getMonth() + 1) + '. ' + zaHranici.getFullYear();
  const vysledek = f.filtrovatNavstivenaPodleObdobi_([akce(den)], '30', TED);
  assert.equal(vysledek.length, 0);
});

test('filtrovatNavstivenaPodleObdobi_: „dnes“ (0 dní) patří do každého období', () => {
  const dnesText = TED.getDate() + '. ' + (TED.getMonth() + 1) + '. ' + TED.getFullYear();
  ['30', '90', '180', '365', 'vse'].forEach(obdobi => {
    const vysledek = f.filtrovatNavstivenaPodleObdobi_([akce(dnesText)], obdobi, TED);
    assert.equal(vysledek.length, 1, 'období ' + obdobi + ' by mělo zahrnout dnešní návštěvu');
  });
});

test('filtrovatNavstivenaPodleObdobi_: 90 vs 365 dní – různá okna vrátí různý počet', () => {
  const pred100dny = new Date(TED.getTime() - 100 * 86400000);
  const den = pred100dny.getDate() + '. ' + (pred100dny.getMonth() + 1) + '. ' + pred100dny.getFullYear();
  const v90 = f.filtrovatNavstivenaPodleObdobi_([akce(den)], '90', TED);
  const v365 = f.filtrovatNavstivenaPodleObdobi_([akce(den)], '365', TED);
  assert.equal(v90.length, 0, '100 dní staré nepatří do 90denního okna');
  assert.equal(v365.length, 1, '100 dní staré patří do ročního okna');
});

test('filtrovatNavstivenaPodleObdobi_: řadí od nejnovější návštěvy', () => {
  const vysledek = f.filtrovatNavstivenaPodleObdobi_(
    [akce('1. 8. 2026'), akce('3. 8. 2026'), akce('2. 8. 2026')], 'vse', TED);
  assert.deepEqual(vysledek.map(a => a.navstivenoDne), ['3. 8. 2026', '2. 8. 2026', '1. 8. 2026']);
});

// ---------------------------------------------------------------------------
// spocitatStatistikuNavstivenych_ – souhrn nad „✓ Navštívené“ (Roční přehled)
// ---------------------------------------------------------------------------

function navstiveny(kategorie, misto, obec) {
  return { kategorie: kategorie ? [kategorie] : [], misto: misto || '', obec: obec || '' };
}

test('spocitatStatistikuNavstivenych_: prázdný seznam → počet 0, prázdné rozpady', () => {
  const s = f.spocitatStatistikuNavstivenych_([]);
  assert.equal(s.pocet, 0);
  assert.equal(Object.keys(s.podleKategorie).length, 0);
  assert.equal(Object.keys(s.podleMista).length, 0);
});

test('spocitatStatistikuNavstivenych_: počítá výskyty podle první kategorie', () => {
  const s = f.spocitatStatistikuNavstivenych_([
    navstiveny('koncerty', 'Sono Centrum', 'Brno'),
    navstiveny('koncerty', 'Stadion', 'Brno'),
    navstiveny('divadlo', 'Mahenovo divadlo', 'Brno'),
  ]);
  assert.equal(s.pocet, 3);
  assert.equal(s.podleKategorie.koncerty, 2);
  assert.equal(s.podleKategorie.divadlo, 1);
});

test('spocitatStatistikuNavstivenych_: akce bez kategorie spadne pod "ostatní"', () => {
  const s = f.spocitatStatistikuNavstivenych_([navstiveny(null, 'X')]);
  assert.equal(s.podleKategorie['ostatní'], 1);
});

test('spocitatStatistikuNavstivenych_: místo se skládá z misto+obec, bez obce jen misto', () => {
  const s = f.spocitatStatistikuNavstivenych_([
    navstiveny('koncerty', 'Sono Centrum', 'Brno'),
    navstiveny('koncerty', 'Nádvoří', ''),
  ]);
  assert.equal(s.podleMista['Sono Centrum (Brno)'], 1);
  assert.equal(s.podleMista['Nádvoří'], 1);
});

test('spocitatStatistikuNavstivenych_: akce bez místa spadne pod "neuvedeno"', () => {
  const s = f.spocitatStatistikuNavstivenych_([navstiveny('koncerty', '')]);
  assert.equal(s.podleMista['neuvedeno'], 1);
});

// ---------------------------------------------------------------------------
// spocitatDoporuceni_ – heuristika skóre pro „Doporučujeme pro vás“
// (Roční přehled Část 2, v3.53)
// ---------------------------------------------------------------------------

function navstivenaHistorie(kategorie, podkategorie) {
  return { navstivenoDne: '1. 8. 2026', kategorie: kategorie || [], podkategorie: podkategorie || [] };
}

function kandidat(nazev, kategorie, podkategorie, mistoOblibene, extra) {
  return Object.assign({
    nazev, kategorie: kategorie || [], podkategorie: podkategorie || [], mistoOblibene: !!mistoOblibene,
    navstivenoDne: '', stav: 'potvrzeno', datumOd: '25. 8. 2026', url: 'https://example.com',
  }, extra || {});
}

test('spocitatDoporuceni_: shoda hlavní kategorie s historií dá doporučení', () => {
  const vysledek = f.spocitatDoporuceni_([
    navstivenaHistorie(['koncerty']),
    kandidat('A', ['koncerty']),
  ], TED);
  assert.deepEqual(vysledek.map(a => a.nazev), ['A']);
});

test('spocitatDoporuceni_: bez jakékoli shody (jiná kategorie, žádná podkategorie, ne oblíbené místo) se nedoporučí', () => {
  const vysledek = f.spocitatDoporuceni_([
    navstivenaHistorie(['koncerty']),
    kandidat('B', ['divadlo']),
  ], TED);
  assert.deepEqual(vysledek, []);
});

test('spocitatDoporuceni_: prázdná historie (žádné navštívené akce) → žádná doporučení bez shody místa', () => {
  const vysledek = f.spocitatDoporuceni_([kandidat('C', ['koncerty'])], TED);
  assert.deepEqual(vysledek, []);
});

test('spocitatDoporuceni_: bonus za mistoOblibene i bez shody kategorie/podkategorie', () => {
  const vysledek = f.spocitatDoporuceni_([
    navstivenaHistorie(['koncerty']),
    kandidat('E', ['divadlo'], [], true),
  ], TED);
  assert.deepEqual(vysledek.map(a => a.nazev), ['E']);
});

test('spocitatDoporuceni_: shoda podkategorie je capovaná na max 2 body – 3 shody nepřeváží samotnou shodu kategorie', () => {
  const historie = [navstivenaHistorie(['festivaly'], ['hudební', 'filmový', 'gastro']), navstivenaHistorie(['koncerty'])];
  const jenKategorie = kandidat('F', ['koncerty'], []);                                    // skóre 2 (jen kategorie)
  const tripodkategorie = kandidat('G', ['výstavy'], ['hudební', 'filmový', 'gastro']);    // bez cappingu by bylo skóre 3
  const vysledek = f.spocitatDoporuceni_(historie.concat([jenKategorie, tripodkategorie]), TED);
  // Se stropem 2 mají F i G stejné skóre (2) a stabilní řazení zachová pořadí ze
  // vstupu (F před G) – kdyby strop neplatil, G (skóre 3) by bylo první.
  assert.deepEqual(vysledek.map(a => a.nazev), ['F', 'G']);
});

test('spocitatDoporuceni_: kombinace víc faktorů (kategorie+podkategorie+místo) řadí výš než jen jeden faktor', () => {
  const historie = [navstivenaHistorie(['koncerty'], ['jazz/blues'])];
  const jedenFaktor = kandidat('J', ['koncerty']);                          // skóre 2
  const vicFaktoru = kandidat('K', ['koncerty'], ['jazz/blues'], true);     // skóre 2+1+1 = 4
  const vysledek = f.spocitatDoporuceni_(historie.concat([jedenFaktor, vicFaktoru]), TED);
  assert.deepEqual(vysledek.map(a => a.nazev), ['K', 'J']);
});

test('spocitatDoporuceni_: akce, která už je navštívená, se znovu nedoporučí i při shodě kategorie', () => {
  const vysledek = f.spocitatDoporuceni_([
    navstivenaHistorie(['koncerty']),
    Object.assign(kandidat('H', ['koncerty']), { navstivenoDne: '10. 8. 2026' }),
  ], TED);
  assert.deepEqual(vysledek, []);
});

test('spocitatDoporuceni_: proběhlá akce (stav "proběhlo") se nedoporučí i při shodě kategorie', () => {
  const vysledek = f.spocitatDoporuceni_([
    navstivenaHistorie(['koncerty']),
    kandidat('I', ['koncerty'], [], false, { stav: 'proběhlo' }),
  ], TED);
  assert.deepEqual(vysledek, []);
});

// ---------------------------------------------------------------------------
// jeNeoverena_ – vizuální štítek "❓ Neověřeno" na kartě (9. 8. 2026),
// bez ohledu na datum (na rozdíl od jeNeoverenaBezUrl_ níže).
// ---------------------------------------------------------------------------

test('jeNeoverena_: stav neověřeno + prázdné URL → true', () => {
  assert.equal(f.jeNeoverena_({ stav: 'neověřeno', url: '' }), true);
});

test('jeNeoverena_: stav neověřeno + vyplněné URL → false', () => {
  assert.equal(f.jeNeoverena_({ stav: 'neověřeno', url: 'https://example.com' }), false);
});

test('jeNeoverena_: stav potvrzeno + prázdné URL → false', () => {
  assert.equal(f.jeNeoverena_({ stav: 'potvrzeno', url: '' }), false);
});

test('jeNeoverena_: dávno proběhlá neověřená akce bez URL → true (na rozdíl od jeNeoverenaBezUrl_, datum se tu neřeší)', () => {
  assert.equal(f.jeNeoverena_({ stav: 'neověřeno', url: '', datumOd: '1. 1. 2020' }), true);
});

// ---------------------------------------------------------------------------
// jeNeoverenaBezUrl_ – chip „❓ Neověřeno" (rozhodnutí 9. 8. 2026)
// TED = 3. 8. 2026 (viz výše u filtrovatNavstivenaPodleObdobi_)
// ---------------------------------------------------------------------------

test('jeNeoverenaBezUrl_: stav neověřeno + prázdné URL + budoucí datum → true', () => {
  assert.equal(f.jeNeoverenaBezUrl_({ stav: 'neověřeno', url: '', datumOd: '10. 8. 2026' }, TED), true);
});

test('jeNeoverenaBezUrl_: stav neověřeno + jen bílé znaky v URL + budoucí datum → true', () => {
  assert.equal(f.jeNeoverenaBezUrl_({ stav: 'neověřeno', url: '   ', datumOd: '10. 8. 2026' }, TED), true);
});

test('jeNeoverenaBezUrl_: datum přesně „dnes" (TED) se ještě počítá (>=)', () => {
  assert.equal(f.jeNeoverenaBezUrl_({ stav: 'neověřeno', url: '', datumOd: '3. 8. 2026' }, TED), true);
});

test('jeNeoverenaBezUrl_: stav neověřeno, ale URL vyplněné → false', () => {
  assert.equal(f.jeNeoverenaBezUrl_({ stav: 'neověřeno', url: 'https://example.com', datumOd: '10. 8. 2026' }, TED), false);
});

test('jeNeoverenaBezUrl_: stav potvrzeno + prázdné URL → false (jiný stav se neskrývá)', () => {
  assert.equal(f.jeNeoverenaBezUrl_({ stav: 'potvrzeno', url: '', datumOd: '10. 8. 2026' }, TED), false);
});

test('jeNeoverenaBezUrl_: stav zrušeno + prázdné URL → false', () => {
  assert.equal(f.jeNeoverenaBezUrl_({ stav: 'zrušeno', url: '', datumOd: '10. 8. 2026' }, TED), false);
});

test('jeNeoverenaBezUrl_: chybějící pole url (undefined) + budoucí datum → true', () => {
  assert.equal(f.jeNeoverenaBezUrl_({ stav: 'neověřeno', datumOd: '10. 8. 2026' }, TED), true);
});

test('jeNeoverenaBezUrl_: dávno proběhlá neověřená akce bez URL → false (nesmí se vloudit z ★/✓ výjimky)', () => {
  assert.equal(f.jeNeoverenaBezUrl_({ stav: 'neověřeno', url: '', datumOd: '1. 1. 2026' }, TED), false);
});

test('jeNeoverenaBezUrl_: neparsovatelné/chybějící datumOd → false (bezpečný default, ne pád)', () => {
  assert.equal(f.jeNeoverenaBezUrl_({ stav: 'neověřeno', url: '' }, TED), false);
  assert.equal(f.jeNeoverenaBezUrl_({ stav: 'neověřeno', url: '', datumOd: 'Probíhá / dlouhodobé' }, TED), false);
});

// ---------------------------------------------------------------------------
// sestavTextSdileni_ – text pro sdílení akce (WhatsApp/SMS/e-mail)
// ---------------------------------------------------------------------------

test('sestavTextSdileni_: kompletní akce – název, odrážka s datem+místem, odrážka s odkazem, podpis appky na konci', () => {
  const text = f.sestavTextSdileni_({
    nazev: 'Balkan Night', datumOd: '7. 8. 2026', misto: 'Špilberk', url: 'https://example.com',
  });
  assert.equal(text, 'Balkan Night\n• 7. 8. 2026 · Špilberk\n• Odkaz: https://example.com\n\n— Kulturní radar');
});

test('sestavTextSdileni_: chybějící misto – odrážka jen s datem, žádná osamocená čárka', () => {
  const text = f.sestavTextSdileni_({ nazev: 'X', datumOd: '7. 8. 2026', misto: '', url: '' });
  assert.equal(text, 'X\n• 7. 8. 2026\n\n— Kulturní radar');
});

test('sestavTextSdileni_: chybějící datum i misto – žádná odrážka s datem, jen název + podpis', () => {
  const text = f.sestavTextSdileni_({ nazev: 'X', datumOd: '', misto: '', url: '' });
  assert.equal(text, 'X\n\n— Kulturní radar');
});

test('sestavTextSdileni_: bez url se odrážka s odkazem vynechá', () => {
  const text = f.sestavTextSdileni_({ nazev: 'X', datumOd: '1. 1. 2026', misto: 'Y', url: '' });
  assert.equal(text, 'X\n• 1. 1. 2026 · Y\n\n— Kulturní radar');
});

test('sestavTextSdileni_: chybějící nazev nepadá (prázdný první řádek)', () => {
  const text = f.sestavTextSdileni_({ datumOd: '1. 1. 2026' });
  assert.equal(text, '\n• 1. 1. 2026\n\n— Kulturní radar');
});

test('v3.24: sestavTextSdileni_ – vždy končí viditelným podpisem appky (odolné proti ořezání whitespace)', () => {
  const varianty = [
    { nazev: 'A', datumOd: 'd', misto: 'm', url: 'u' },
    { nazev: 'A', datumOd: '', misto: '', url: '' },
    { nazev: '', datumOd: '', misto: '', url: '' },
  ];
  varianty.forEach(a => {
    const text = f.sestavTextSdileni_(a);
    assert.ok(text.endsWith('— Kulturní radar'), 'text má končit podpisem appky: ' + JSON.stringify(text));
  });
});

// ---------------------------------------------------------------------------
// mapsUrl_ – odkaz „📍 Mapa“ (Google Maps URL schéma, bez API klíče)
// ---------------------------------------------------------------------------

test('mapsUrl_: se souřadnicemi (v3.14) vygeneruje odkaz přímo z lat,lng – garantovaný pin', () => {
  const url = f.mapsUrl_({ misto: 'Zelný trh', obec: 'Brno', lat: 49.1925, lng: 16.6087 });
  assert.equal(url, 'https://www.google.com/maps/search/?api=1&query=49.1925,16.6087');
});

test('mapsUrl_: bez souřadnic (ještě negeokódováno) spadá zpět na textové vyhledávání', () => {
  const url = f.mapsUrl_({ misto: 'Zelný trh', obec: 'Brno', lat: null, lng: null });
  assert.ok(url.includes(encodeURIComponent('Zelný trh, Brno')));
  assert.ok(!url.includes('49.'));
});

test('mapsUrl_: misto i obec – spojené čárkou, escapované, žádný api klíč v URL', () => {
  const url = f.mapsUrl_({ misto: 'Špilberk', obec: 'Brno' });
  assert.ok(url.startsWith('https://www.google.com/maps/search/?api=1&query='));
  assert.ok(url.includes(encodeURIComponent('Špilberk, Brno')));
  assert.ok(!url.toLowerCase().includes('key='));
});

test('mapsUrl_: jen obec (misto chybí) – funguje i tak', () => {
  const url = f.mapsUrl_({ misto: '', obec: 'Brno' });
  assert.ok(url.includes(encodeURIComponent('Brno')));
});

test('mapsUrl_: chybí misto i obec → null (žádný odkaz)', () => {
  assert.equal(f.mapsUrl_({ misto: '', obec: '' }), null);
  assert.equal(f.mapsUrl_({}), null);
});

// ---------------------------------------------------------------------------
// klicMistoUkladani_ (H, v3.48) – klíč do Setu probihaUkladani pro 🏛,
// sdílený mezi render karty (btnMisto) a prepniOznaceniMista
// ---------------------------------------------------------------------------

test('klicMistoUkladani_: skládá misto|obec:misto', () => {
  assert.equal(f.klicMistoUkladani_({ misto: 'Špilberk', obec: 'Brno' }), 'Špilberk|Brno:misto');
});

test('klicMistoUkladani_: dvě různá místa ve stejné obci dávají různé klíče', () => {
  const a = f.klicMistoUkladani_({ misto: 'Špilberk', obec: 'Brno' });
  const b = f.klicMistoUkladani_({ misto: 'Zelný trh', obec: 'Brno' });
  assert.notEqual(a, b);
});

test('klicMistoUkladani_: stejné misto ve dvou obcích dává různé klíče', () => {
  const a = f.klicMistoUkladani_({ misto: 'Zámek', obec: 'Brno' });
  const b = f.klicMistoUkladani_({ misto: 'Zámek', obec: 'Olomouc' });
  assert.notEqual(a, b);
});

// ---------------------------------------------------------------------------
// akceSeStejnymMistem_ (G, v3.49) – sync ikony 🏛 napříč kartami se stejným
// místem po přepnutí v prepniOznaceniMista
// ---------------------------------------------------------------------------

test('akceSeStejnymMistem_: najde všechny akce se stejným misto+obec, včetně vstupní', () => {
  const spilberk1 = { id: '1', misto: 'Špilberk', obec: 'Brno' };
  const spilberk2 = { id: '2', misto: 'Špilberk', obec: 'Brno' };
  const jine = { id: '3', misto: 'Zelný trh', obec: 'Brno' };
  const vysledek = f.akceSeStejnymMistem_([spilberk1, spilberk2, jine], spilberk1);
  assert.deepEqual(vysledek.map(x => x.id).sort(), ['1', '2']);
});

test('akceSeStejnymMistem_: stejné misto v jiné obci se nepočítá', () => {
  const a = { id: '1', misto: 'Zámek', obec: 'Brno' };
  const b = { id: '2', misto: 'Zámek', obec: 'Olomouc' };
  assert.deepEqual(f.akceSeStejnymMistem_([a, b], a).map(x => x.id), ['1']);
});

test('akceSeStejnymMistem_: žádná shoda kromě vstupní akce samotné', () => {
  const a = { id: '1', misto: 'Špilberk', obec: 'Brno' };
  const jine = { id: '2', misto: 'Zelný trh', obec: 'Brno' };
  assert.deepEqual(f.akceSeStejnymMistem_([a, jine], a).map(x => x.id), ['1']);
});

// ---------------------------------------------------------------------------
// v3.13: Uživatelské profily – čisté funkce přihlášení a osobních filtrů
// ---------------------------------------------------------------------------

test('v3.13: sestavFiltry_ – vyplněné hodnoty se přenesou, mezery okolo se ořežou', () => {
  const filtry = f.sestavFiltry_('  koncerty; festivaly ', ' 60 min ');
  assert.equal(filtry.kategorie, 'koncerty; festivaly');
  assert.equal(filtry.dojezd, '60 min');
});

test('v3.13: sestavFiltry_ – prázdné/null hodnoty se VYNECHAJÍ (= použije se výchozí z KRITÉRIÍ)', () => {
  assert.equal(Object.keys(f.sestavFiltry_('', '')).length, 0);
  assert.equal(Object.keys(f.sestavFiltry_(null, undefined)).length, 0);
  const jenDojezd = f.sestavFiltry_('', '90 min');
  assert.equal('kategorie' in jenDojezd, false, 'prázdná kategorie se do filtrů vůbec nezapíše');
  assert.equal(jenDojezd.dojezd, '90 min');
});

test('v3.13: pinVypadaPlatne_ – 4–8 znaků bez mezer uvnitř, okolní mezery se ořežou', () => {
  assert.equal(f.pinVypadaPlatne_('1234'), true);
  assert.equal(f.pinVypadaPlatne_('12345678'), true);
  assert.equal(f.pinVypadaPlatne_('abc4'), true, 'PIN nemusí být jen číslice');
  assert.equal(f.pinVypadaPlatne_('123'), false, 'moc krátký');
  assert.equal(f.pinVypadaPlatne_('123456789'), false, 'moc dlouhý');
  assert.equal(f.pinVypadaPlatne_('12 34'), false, 'mezera uvnitř');
  assert.equal(f.pinVypadaPlatne_(''), false);
  assert.equal(f.pinVypadaPlatne_(null), false);
  assert.equal(f.pinVypadaPlatne_('  1234  '), true, 'mezery okolo se před kontrolou ořežou');
});

/** Cross-realm porovnání: objekty z vm sandboxu nejsou referenčně shodné
 *  s objekty testu (viz harness.js pozn. o Date) – porovnáváme přes JSON. */
function shodneNapricRealmy(skutecne, ocekavane, zprava) {
  assert.equal(JSON.stringify(skutecne), JSON.stringify(ocekavane), zprava);
}

// ---------------------------------------------------------------------------
// v3.15: sestavFetchPozadavek_ – překlad gsr volání na HTTP pro statický hosting
// ---------------------------------------------------------------------------

const EXEC = 'https://example.com/exec';

test('v3.15/v3.70: sestavFetchPozadavek_ – GET routy (meta, events bez relace, places, uzivatele)', () => {
  shodneNapricRealmy(f.sestavFetchPozadavek_('apiMeta', [], EXEC),
    { metoda: 'GET', url: EXEC + '?api=meta' });
  const events = f.sestavFetchPozadavek_('apiEvents', ['Brno', true, ''], EXEC);
  assert.equal(events.metoda, 'GET');
  assert.ok(events.url.includes('api=events'));
  assert.ok(events.url.includes('profil=Brno'));
  assert.ok(events.url.includes('oznacene=1'));
  assert.ok(!events.url.includes('uzivatel'), 'v3.70: GET events bez parametru uzivatel');
  const eventsBez = f.sestavFetchPozadavek_('apiEvents', ['', false, ''], EXEC);
  assert.ok(!eventsBez.url.includes('oznacene'), 'bez oznacene=1 když false');
  shodneNapricRealmy(f.sestavFetchPozadavek_('apiSeznamUzivatelu', [], EXEC),
    { metoda: 'GET', url: EXEC + '?api=uzivatele' });
});

test('v3.15: sestavFetchPozadavek_ – diakritika v profilu se URL-escapuje', () => {
  const poz = f.sestavFetchPozadavek_('apiPlaces', ['Plzeň'], EXEC);
  assert.ok(poz.url.includes(encodeURIComponent('Plzeň')));
  assert.ok(!poz.url.includes('Plzeň'), 'surová diakritika nemá být v URL');
});

test('v3.15: sestavFetchPozadavek_ – POST routy: PIN a token jdou v TĚLE, nikdy v URL', () => {
  const login = f.sestavFetchPozadavek_('apiPrihlaseniUzivatele', ['vojta', '1234'], EXEC);
  assert.equal(login.metoda, 'POST');
  assert.equal(login.url, EXEC, 'POST URL bez query parametrů');
  shodneNapricRealmy(login.telo, { akce: 'login', uzivatelId: 'vojta', pin: '1234' });
  assert.ok(!login.url.includes('1234'), 'PIN nesmí být v URL');

  const toggle = f.sestavFetchPozadavek_('apiToggle', ['42', 'oblibene', 'rel-1'], EXEC);
  shodneNapricRealmy(toggle.telo, { akce: 'toggle', id: '42', typ: 'oblibene', relace: 'rel-1' });

  const filtry = f.sestavFetchPozadavek_('apiSetFiltry', ['rel-1', { dojezd: '60 min' }], EXEC);
  shodneNapricRealmy(filtry.telo, { akce: 'filtry', relace: 'rel-1', filtry: { dojezd: '60 min' } });

  const najdi = f.sestavFetchPozadavek_('apiNajdiProUzivatele', ['rel-1', 'tok-x'], EXEC);
  shodneNapricRealmy(najdi.telo, { akce: 'najdi', relace: 'rel-1', token: 'tok-x' });
  assert.ok(!najdi.url.includes('tok-x'), 'token nesmí být v URL');

  const run = f.sestavFetchPozadavek_('apiSpustKontrolu', ['tok-y'], EXEC);
  shodneNapricRealmy(run.telo, { akce: 'run', token: 'tok-y' });

  // v3.33 (krok E): notifikace – bez překladu by frontend na Cloudflare Pages
  // tiše dostal null a spadl.
  const notif = { kanaly: ['email'], email: 'a@b.cz', frekvenceDny: 7, obsah: ['kategorie'] };
  const setNotif = f.sestavFetchPozadavek_('apiSetNotifikace', ['rel-1', notif], EXEC);
  shodneNapricRealmy(setNotif.telo, { akce: 'set-notifikace', relace: 'rel-1', notifikace: notif });

  const tema = f.sestavFetchPozadavek_('apiVygenerovatNtfyTema', ['rel-1'], EXEC);
  shodneNapricRealmy(tema.telo, { akce: 'vygenerovat-ntfy-tema', relace: 'rel-1' });
});

test('v3.70: sestavFetchPozadavek_ – akce pod profilem posílají relaci v těle, nikdy ID profilu ani relaci v URL', () => {
  const pripady = [
    ['apiEvents', ['Brno', true, 'rel-1']],
    ['apiToggle', ['42', 'oblibene', 'rel-1']],
    ['apiToggleMisto', ['Sál', 'Brno', 'rel-1']],
    ['apiSetFiltry', ['rel-1', {}]],
    ['apiSetNotifikace', ['rel-1', {}]],
    ['apiVygenerovatNtfyTema', ['rel-1']],
    ['apiNajdiProUzivatele', ['rel-1', 'tok']],
    ['apiKontakt', ['Jméno', 'Zpráva', '', 'rel-1']],
  ];
  for (const [fn, args] of pripady) {
    const poz = f.sestavFetchPozadavek_(fn, args, EXEC);
    assert.equal(poz.metoda, 'POST', fn);
    assert.equal(poz.url, EXEC, fn + ': URL bez query');
    assert.equal(poz.telo.relace, 'rel-1', fn);
    assert.equal(poz.telo.uzivatelId, undefined, fn + ': ID profilu se neposílá');
  }
});

test('v3.70: sestavFetchPozadavek_ – osobní events s relací jdou POSTem (akce events), profil a označené v těle', () => {
  const poz = f.sestavFetchPozadavek_('apiEvents', ['Plzeň', true, 'rel-1'], EXEC);
  shodneNapricRealmy(poz, { metoda: 'POST', url: EXEC, telo: { akce: 'events', profil: 'Plzeň', oznacene: true, relace: 'rel-1' } });
  const bezProfilu = f.sestavFetchPozadavek_('apiEvents', [undefined, 0, 'rel-1'], EXEC);
  shodneNapricRealmy(bezProfilu.telo, { akce: 'events', profil: '', oznacene: false, relace: 'rel-1' });
});

test('v3.70: sestavFetchPozadavek_ – kontakt bez přihlášení pošle prázdnou relaci (zpráva jde anonymně)', () => {
  const poz = f.sestavFetchPozadavek_('apiKontakt', ['', 'Tip', '', ''], EXEC);
  shodneNapricRealmy(poz.telo, { akce: 'kontakt', jmeno: '', zprava: 'Tip', email: '', relace: '' });
});

test('v3.70: jeNeplatnaRelace_ – jen ok:false s relace „neplatna“, ne podle textu hlášky', () => {
  assert.equal(f.jeNeplatnaRelace_({ ok: false, relace: 'neplatna', error: 'cokoli' }), true);
  assert.equal(f.jeNeplatnaRelace_({ ok: false, error: 'Přihlášení vypršelo' }), false, 'text hlášky nestačí');
  assert.equal(f.jeNeplatnaRelace_({ ok: true, relace: 'neplatna' }), false);
  assert.equal(f.jeNeplatnaRelace_({ ok: false, relace: 'jina' }), false);
  assert.equal(f.jeNeplatnaRelace_({ relace: 'neplatna' }), false, 'chybějící ok není false');
  assert.equal(f.jeNeplatnaRelace_(null), false);
  assert.equal(f.jeNeplatnaRelace_(undefined), false);
});

test('v3.15: sestavFetchPozadavek_ – neznámá funkce vrací null (gsr vyhodí srozumitelnou chybu)', () => {
  assert.equal(f.sestavFetchPozadavek_('apiNeexistuje', [], EXEC), null);
});

// ---------------------------------------------------------------------------
// v3.33: NOTIFIKACE krok E – sestavNotifikace_/validovatNotifikaceKlient_/
// sestavPrihlasenehoUzivatele_ (dialog #filtry-dialog, sekce Notifikace)
// ---------------------------------------------------------------------------

test('v3.33: sestavNotifikace_ – kanály podle checkboxů, obsah vždy ["kategorie"]', () => {
  const zadny = f.sestavNotifikace_(false, false, '', '7');
  shodneNapricRealmy(zadny.kanaly, []);
  shodneNapricRealmy(zadny.obsah, ['kategorie']);

  const oba = f.sestavNotifikace_(true, true, '  vojta@example.com  ', '14');
  shodneNapricRealmy(oba.kanaly, ['email', 'ntfy']);
  assert.equal(oba.email, 'vojta@example.com', 'e-mail se ořeže o mezery');
  assert.equal(oba.frekvenceDny, 14);
});

test('v3.33: sestavNotifikace_ – jen ntfy zaškrtnuté, e-mail zůstává prázdný i při nesmyslném vstupu', () => {
  const n = f.sestavNotifikace_(false, true, 'cokoliv', '30');
  shodneNapricRealmy(n.kanaly, ['ntfy']);
  assert.equal(n.email, 'cokoliv', 'sestavNotifikace_ sama nevaliduje formát – to dělá validovatNotifikaceKlient_');
});

test('v3.33: validovatNotifikaceKlient_ – prázdné kanály (vypnuto) projdou vždy', () => {
  assert.equal(f.validovatNotifikaceKlient_({ kanaly: [] }, false).ok, true);
});

test('v3.33: validovatNotifikaceKlient_ – kanál email vyžaduje platnou adresu', () => {
  const spatny = f.validovatNotifikaceKlient_({ kanaly: ['email'], email: 'neplatne' }, false);
  assert.equal(spatny.ok, false);
  assert.match(spatny.error, /e-mailovou adresu/);
  const ok = f.validovatNotifikaceKlient_({ kanaly: ['email'], email: 'a@b.cz' }, false);
  assert.equal(ok.ok, true);
});

test('v3.33: validovatNotifikaceKlient_ – kanál ntfy bez vygenerovaného tématu se odmítne', () => {
  const spatny = f.validovatNotifikaceKlient_({ kanaly: ['ntfy'] }, false);
  assert.equal(spatny.ok, false);
  assert.match(spatny.error, /téma/);
  const ok = f.validovatNotifikaceKlient_({ kanaly: ['ntfy'] }, true);
  assert.equal(ok.ok, true);
});

test('v3.33: sestavPrihlasenehoUzivatele_ – notifikace z odpovědi serveru se NEZAHODÍ', () => {
  const vysledek = f.sestavPrihlasenehoUzivatele_({
    id: 'vojta', jmeno: 'Vojta', filtry: { dojezd: '60 min' },
    notifikace: { kanaly: ['ntfy'], ntfyTema: 'radar-abc123' },
  });
  assert.deepEqual(vysledek.notifikace, { kanaly: ['ntfy'], ntfyTema: 'radar-abc123' });
});

test('v3.33: sestavPrihlasenehoUzivatele_ – chybějící notifikace v odpovědi → prázdný objekt, ne undefined/pád', () => {
  const vysledek = f.sestavPrihlasenehoUzivatele_({ id: 'vojta', jmeno: 'Vojta', filtry: {} });
  assert.equal(Object.keys(vysledek.notifikace).length, 0);
});

test('v3.70: sestavPrihlasenehoUzivatele_ – relace a její platnost z odpovědi loginu, bez nich prázdné', () => {
  const s = f.sestavPrihlasenehoUzivatele_({ id: 'vojta', jmeno: 'Vojta', relace: 'rel-1', relacePlatnostDo: 1790000000000 });
  assert.equal(s.relace, 'rel-1');
  assert.equal(s.relacePlatnostDo, 1790000000000);
  const bez = f.sestavPrihlasenehoUzivatele_({ id: 'vojta', jmeno: 'Vojta' });
  assert.equal(bez.relace, '');
  assert.equal(bez.relacePlatnostDo, 0);
});

// ---------------------------------------------------------------------------
// v3.16: zapamatování kategorie-chipů per uživatelský profil (localStorage)
// ---------------------------------------------------------------------------

test('v3.16: klicUlozenychChipu_ – stabilní klíč per profil, různí uživatelé nekolidují', () => {
  assert.equal(f.klicUlozenychChipu_('vojta'), 'radar_chipy:vojta');
  assert.notEqual(f.klicUlozenychChipu_('vojta'), f.klicUlozenychChipu_('monika'));
});

test('v3.16: serializovatKategorie_ – Set → JSON pole, prázdný Set → "[]"', () => {
  assert.equal(f.serializovatKategorie_(new Set(['koncerty', 'festivaly'])),
    JSON.stringify(['koncerty', 'festivaly']));
  assert.equal(f.serializovatKategorie_(new Set()), '[]');
});

test('v3.16: deserializovatKategorie_ – validní JSON pole se vrátí beze změny', () => {
  shodneNapricRealmy(f.deserializovatKategorie_('["koncerty","festivaly"]'), ['koncerty', 'festivaly']);
  shodneNapricRealmy(f.deserializovatKategorie_('[]'), []);
});

test('v3.16: deserializovatKategorie_ – chybějící/rozbitá/nepolová data → bezpečně [] (appka nespadne)', () => {
  shodneNapricRealmy(f.deserializovatKategorie_(null), []);
  shodneNapricRealmy(f.deserializovatKategorie_(''), []);
  shodneNapricRealmy(f.deserializovatKategorie_('{rozbite json'), []);
  shodneNapricRealmy(f.deserializovatKategorie_('"jen retezec, ne pole"'), []);
  shodneNapricRealmy(f.deserializovatKategorie_('{"a":1}'), []);
});

test('v3.16: deserializovatKategorie_ – nečistá data v poli (čísla/null) se vyfiltrují, ne pád', () => {
  shodneNapricRealmy(f.deserializovatKategorie_('["koncerty", 42, null, "folklor"]'), ['koncerty', 'folklor']);
});

test('v3.16: round-trip serializace/deserializace zachová obsah', () => {
  const puvodni = new Set(['koncerty', 'divadlo', 'folklor']);
  const obnovene = f.deserializovatKategorie_(f.serializovatKategorie_(puvodni));
  shodneNapricRealmy([...obnovene].sort(), [...puvodni].sort());
});

// ---------------------------------------------------------------------------
// v3.17: Lehčí sdílení – deep link zpátky do appky (?akce=ID&profil=Město)
// ---------------------------------------------------------------------------

test('v3.17: sestavOdkazNaAkci_ – sestaví URL s id a profilem, diakritika escapovaná', () => {
  const url = f.sestavOdkazNaAkci_('2026-05-14-leto-na-zelnaku', 'Brno', 'https://kulturniradar.cz');
  assert.equal(url, 'https://kulturniradar.cz/?akce=2026-05-14-leto-na-zelnaku&profil=Brno');

  const sPlzni = f.sestavOdkazNaAkci_('x', 'Plzeň', 'https://kulturniradar.cz');
  assert.ok(sPlzni.includes(encodeURIComponent('Plzeň')));
  assert.ok(!sPlzni.includes('Plzeň'), 'surová diakritika nemá být v URL');
});

test('v3.17: sestavOdkazNaAkci_ – koncové lomítko v baseUrl se nezdvojí', () => {
  const url = f.sestavOdkazNaAkci_('x', 'Brno', 'https://kulturniradar.cz/');
  assert.equal(url, 'https://kulturniradar.cz/?akce=x&profil=Brno');
});

test('v3.17: sestavOdkazNaAkci_ – chybějící id/profil nepadá, jen prázdná hodnota v URL', () => {
  const url = f.sestavOdkazNaAkci_('', '', 'https://kulturniradar.cz');
  assert.equal(url, 'https://kulturniradar.cz/?akce=&profil=');
});

test('v3.17: parsovatOdkazNaAkci_ – validní query string se rozparsuje', () => {
  const vysledek = f.parsovatOdkazNaAkci_('?akce=2026-05-14-leto-na-zelnaku&profil=Brno');
  assert.equal(vysledek.id, '2026-05-14-leto-na-zelnaku');
  assert.equal(vysledek.profil, 'Brno');
});

test('v3.17: parsovatOdkazNaAkci_ – chybějící parametr akce → null (žádný deep link)', () => {
  assert.equal(f.parsovatOdkazNaAkci_(''), null);
  assert.equal(f.parsovatOdkazNaAkci_('?profil=Brno'), null);
  assert.equal(f.parsovatOdkazNaAkci_(null), null);
});

test('v3.17: parsovatOdkazNaAkci_ – chybějící profil je prázdný řetězec, ne pád', () => {
  const vysledek = f.parsovatOdkazNaAkci_('?akce=x');
  assert.equal(vysledek.id, 'x');
  assert.equal(vysledek.profil, '');
});

test('v3.17: round-trip sestavení → parsování zachová id i profil', () => {
  const url = f.sestavOdkazNaAkci_('nejaka-akce', 'Znojmo', 'https://kulturniradar.cz');
  const query = url.slice(url.indexOf('?'));
  const zpet = f.parsovatOdkazNaAkci_(query);
  assert.equal(zpet.id, 'nejaka-akce');
  assert.equal(zpet.profil, 'Znojmo');
});

// ---------------------------------------------------------------------------
// v3.20: Lehčí sdílení – celý výběr (?profil=Město&kategorie=a,b,c)
// ---------------------------------------------------------------------------

test('v3.20: sestavOdkazNaVyber_ – jen profil, žádná kategorie (== "Vše")', () => {
  const url = f.sestavOdkazNaVyber_('Brno', new Set(), 'https://kulturniradar.cz');
  assert.equal(url, 'https://kulturniradar.cz/?profil=Brno');
});

test('v3.20: sestavOdkazNaVyber_ – profil i kategorie, spojené čárkou', () => {
  const url = f.sestavOdkazNaVyber_('Brno', new Set(['koncerty', 'folklor']), 'https://kulturniradar.cz');
  assert.equal(url, 'https://kulturniradar.cz/?profil=Brno&kategorie=koncerty%2Cfolklor');
});

test('v3.20: sestavOdkazNaVyber_ – koncové lomítko v baseUrl se nezdvojí', () => {
  const url = f.sestavOdkazNaVyber_('Brno', new Set(), 'https://kulturniradar.cz/');
  assert.equal(url, 'https://kulturniradar.cz/?profil=Brno');
});

test('v3.20: sestavOdkazNaVyber_ – bez profilu i kategorií vrátí jen kořen domény', () => {
  const url = f.sestavOdkazNaVyber_('', new Set(), 'https://kulturniradar.cz');
  assert.equal(url, 'https://kulturniradar.cz/');
});

test('v3.20: parsovatOdkazNaVyber_ – profil i kategorie se rozparsují', () => {
  const vysledek = f.parsovatOdkazNaVyber_('?profil=Brno&kategorie=koncerty,folklor');
  assert.equal(vysledek.profil, 'Brno');
  shodneNapricRealmy(vysledek.kategorie, ['koncerty', 'folklor']);
});

test('v3.20: parsovatOdkazNaVyber_ – jen profil, bez kategorie → prázdné pole, ne pád', () => {
  const vysledek = f.parsovatOdkazNaVyber_('?profil=Brno');
  assert.equal(vysledek.profil, 'Brno');
  shodneNapricRealmy(vysledek.kategorie, []);
});

test('v3.20: parsovatOdkazNaVyber_ – ani profil ani kategorie → null (žádný deep link)', () => {
  assert.equal(f.parsovatOdkazNaVyber_(''), null);
  assert.equal(f.parsovatOdkazNaVyber_(null), null);
  assert.equal(f.parsovatOdkazNaVyber_('?akce=x'), null);
});

test('v3.20: parsovatOdkazNaVyber_ – prázdné položky a mezery v kategoriích se vyčistí', () => {
  const vysledek = f.parsovatOdkazNaVyber_('?kategorie=koncerty, ,folklor,');
  shodneNapricRealmy(vysledek.kategorie, ['koncerty', 'folklor']);
});

test('v3.20: round-trip sestavení → parsování zachová profil i kategorie', () => {
  const url = f.sestavOdkazNaVyber_('Znojmo', new Set(['divadlo', 'jarmarky']), 'https://kulturniradar.cz');
  const query = url.slice(url.indexOf('?'));
  const zpet = f.parsovatOdkazNaVyber_(query);
  assert.equal(zpet.profil, 'Znojmo');
  shodneNapricRealmy([...zpet.kategorie].sort(), ['divadlo', 'jarmarky'].sort());
});

// ---------------------------------------------------------------------------
// v3.25: Počasí u akce – weathercodeEmoji_, pocasiZobrazeni_
// ---------------------------------------------------------------------------

test('v3.25: weathercodeEmoji_ – reprezentativní kódy podle bucketingu škály WMO (jako metNoTextNaKod_ v .gs)', () => {
  assert.equal(f.weathercodeEmoji_(0), '☀️');
  assert.equal(f.weathercodeEmoji_(2), '🌤️');
  assert.equal(f.weathercodeEmoji_(3), '☁️');
  assert.equal(f.weathercodeEmoji_(45), '🌫️');
  assert.equal(f.weathercodeEmoji_(63), '🌧️');
  assert.equal(f.weathercodeEmoji_(71), '❄️');
  assert.equal(f.weathercodeEmoji_(95), '⛈️');
});

test('v3.25: weathercodeEmoji_ – nečíselný/chybějící kód nespadne, vrátí placeholder', () => {
  assert.equal(f.weathercodeEmoji_(''), '❓');
  assert.equal(f.weathercodeEmoji_(null), '❓');
  assert.equal(f.weathercodeEmoji_(undefined), '❓');
});

test('v3.25: pocasiZobrazeni_ – stav OK: ikona + zaokrouhlená teplota, normální třída', () => {
  const v = f.pocasiZobrazeni_({ stav: 'OK', kod: 61, teplota: 14.6 });
  assert.equal(v.text, '🌧️ 15°C');
  assert.equal(v.trida, 'pocasi-ok');
});

test('v3.25: pocasiZobrazeni_ – stav NA (mimo dosah) → tlumené "N/A", ne chybová hláška', () => {
  const v = f.pocasiZobrazeni_({ stav: 'NA', kod: '', teplota: '' });
  assert.equal(v.text, 'N/A');
  assert.equal(v.trida, 'pocasi-na');
});

test('v3.25: pocasiZobrazeni_ – stav CHYBA se zachovanou hodnotou se zobrazí jako běžné počasí, ne jako chyba', () => {
  const v = f.pocasiZobrazeni_({ stav: 'CHYBA', kod: 3, teplota: 19 });
  assert.equal(v.text, '☁️ 19°C');
  assert.equal(v.trida, 'pocasi-ok');
});

test('v3.25: pocasiZobrazeni_ – stav CHYBA bez jakékoli předchozí hodnoty → taky N/A', () => {
  const v = f.pocasiZobrazeni_({ stav: 'CHYBA', kod: '', teplota: '' });
  assert.equal(v.text, 'N/A');
  assert.equal(v.trida, 'pocasi-na');
});

test('v3.25: pocasiZobrazeni_ – chybějící pocasi objekt (akce ještě nezpracována triggerem) → N/A', () => {
  assert.equal(f.pocasiZobrazeni_(undefined).text, 'N/A');
  assert.equal(f.pocasiZobrazeni_(null).text, 'N/A');
});

// ---------------------------------------------------------------------------
// v3.33: Kalendářní pohled (redesign fáze 2) – isoDatum_, dnySAkcemi_,
// sestavKalendarMrizku_. Referenční data ověřena přímo přes new Date().getDay()
// (ne odhadem): 1. 8. 2026 = sobota, 1. 2. 2026 = neděle, 1. 9. 2026 = úterý.
// ---------------------------------------------------------------------------

test('isoDatum_: formátuje datum na YYYY-MM-DD s nulami zleva', () => {
  assert.equal(f.isoDatum_(new Date(2026, 0, 5)), '2026-01-05');
  assert.equal(f.isoDatum_(new Date(2026, 10, 23)), '2026-11-23');
});

test('sestavKalendarMrizku_: srpen 2026 (1. 8. = sobota) – 5 prázdných buněk, pak 1.–31.', () => {
  const bunky = f.sestavKalendarMrizku_(2026, 7, new Set());
  assert.equal(bunky.length, 36);   // 5 prázdných + 31 dní
  for (let i = 0; i < 5; i++) assert.equal(bunky[i].den, null);
  assert.equal(bunky[5].den, 1);
  assert.equal(bunky[5].iso, '2026-08-01');
  assert.equal(bunky[bunky.length - 1].den, 31);
  assert.equal(bunky[bunky.length - 1].iso, '2026-08-31');
});

test('sestavKalendarMrizku_: únor 2026 (1. 2. = neděle, 28 dní) – 6 prázdných buněk', () => {
  const bunky = f.sestavKalendarMrizku_(2026, 1, new Set());
  assert.equal(bunky.length, 34);   // 6 prázdných + 28 dní
  for (let i = 0; i < 6; i++) assert.equal(bunky[i].den, null);
  assert.equal(bunky[6].den, 1);
  assert.equal(bunky[bunky.length - 1].den, 28);
});

test('sestavKalendarMrizku_: září 2026 (1. 9. = úterý) – jen 1 prázdná buňka na začátku', () => {
  const bunky = f.sestavKalendarMrizku_(2026, 8, new Set());
  assert.equal(bunky[0].den, null);
  assert.equal(bunky[1].den, 1);
  assert.equal(bunky[1].iso, '2026-09-01');
});

test('sestavKalendarMrizku_: maAkce se nastaví přesně podle předané množiny, jinak false', () => {
  const bunky = f.sestavKalendarMrizku_(2026, 7, new Set(['2026-08-15', '2026-08-01']));
  const podleDne = {};
  bunky.forEach(b => { if (b.den != null) podleDne[b.den] = b.maAkce; });
  assert.equal(podleDne[1], true);
  assert.equal(podleDne[15], true);
  assert.equal(podleDne[2], false);
  assert.equal(podleDne[31], false);
});

const KAL_DNES = new Date(2026, 7, 10);   // „dnes" pro dnySAkcemi_ testy, injektované

test('dnySAkcemi_: platná budoucí akce se propíše do množiny jako YYYY-MM-DD', () => {
  const dny = f.dnySAkcemi_([{ stav: 'potvrzeno', datumOd: '15. 8. 2026', url: '' }], KAL_DNES);
  assert.equal(dny.has('2026-08-15'), true);
  assert.equal(dny.size, 1);
});

test('dnySAkcemi_: dvě akce stejný den → jeden záznam v množině (Set dedup)', () => {
  const dny = f.dnySAkcemi_([
    { stav: 'potvrzeno', datumOd: '15. 8. 2026', url: '' },
    { stav: 'potvrzeno', datumOd: '15. 8. 2026', url: '' },
  ], KAL_DNES);
  assert.equal(dny.size, 1);
});

test('dnySAkcemi_: stav "proběhlo" se vynechá, i když má platné datum (stejný filtr jako seznam "Vše")', () => {
  const dny = f.dnySAkcemi_([{ stav: 'proběhlo', datumOd: '15. 8. 2026', url: '' }], KAL_DNES);
  assert.equal(dny.size, 0);
});

test('dnySAkcemi_: neověřená akce bez URL a datum v budoucnu se vynechá (nemá .den-hlavicka v seznamu "Vše")', () => {
  const dny = f.dnySAkcemi_([{ stav: 'neověřeno', datumOd: '20. 8. 2026', url: '' }], KAL_DNES);
  assert.equal(dny.size, 0);
});

test('dnySAkcemi_: neověřená akce bez URL, ale datum v minulosti, se NEVYNECHÁ (jeNeoverenaBezUrl_ platí jen pro budoucí)', () => {
  const dny = f.dnySAkcemi_([{ stav: 'neověřeno', datumOd: '1. 8. 2026', url: '' }], KAL_DNES);
  assert.equal(dny.has('2026-08-01'), true);
});

test('dnySAkcemi_: neověřená akce S URL se nevynechává (jeNeoverena_ vyžaduje prázdné URL)', () => {
  const dny = f.dnySAkcemi_([{ stav: 'neověřeno', datumOd: '20. 8. 2026', url: 'https://example.com' }], KAL_DNES);
  assert.equal(dny.has('2026-08-20'), true);
});

test('dnySAkcemi_: nevalidní/chybějící datumOd se přeskočí bez pádu', () => {
  const dny = f.dnySAkcemi_([
    { stav: 'potvrzeno', datumOd: '', url: '' },
    { stav: 'potvrzeno', datumOd: 'Probíhá / dlouhodobé', url: '' },
  ], KAL_DNES);
  assert.equal(dny.size, 0);
});

test('dnySAkcemi_: prázdné/chybějící pole akcí nespadne, vrátí prázdnou množinu', () => {
  assert.equal(f.dnySAkcemi_([], KAL_DNES).size, 0);
  assert.equal(f.dnySAkcemi_(undefined, KAL_DNES).size, 0);
});

// ---------------------------------------------------------------------------
// v3.35: Redesign fáze 3 – jeViditelnaVSeznamu_, filtrovatKategorii_,
// akceProMapu_ (mapa + oprava fázování kalendáře, aby respektovalo
// kategorie-chip stejně jako seznam „Vše").
// ---------------------------------------------------------------------------

test('jeViditelnaVSeznamu_: potvrzená budoucí akce je viditelná', () => {
  assert.equal(f.jeViditelnaVSeznamu_({ stav: 'potvrzeno', datumOd: '15. 8. 2026', url: '' }, KAL_DNES), true);
});

test('jeViditelnaVSeznamu_: stav "proběhlo" není viditelný', () => {
  assert.equal(f.jeViditelnaVSeznamu_({ stav: 'proběhlo', datumOd: '15. 8. 2026', url: '' }, KAL_DNES), false);
});

test('jeViditelnaVSeznamu_: neověřená bez URL a budoucí datum není viditelná', () => {
  assert.equal(f.jeViditelnaVSeznamu_({ stav: 'neověřeno', datumOd: '20. 8. 2026', url: '' }, KAL_DNES), false);
});

test('jeViditelnaVSeznamu_: neověřená bez URL, ale minulé datum, JE viditelná', () => {
  assert.equal(f.jeViditelnaVSeznamu_({ stav: 'neověřeno', datumOd: '1. 8. 2026', url: '' }, KAL_DNES), true);
});

test('jeViditelnaVSeznamu_: neověřená S URL je viditelná i v budoucnu', () => {
  assert.equal(f.jeViditelnaVSeznamu_({ stav: 'neověřeno', datumOd: '20. 8. 2026', url: 'https://example.com' }, KAL_DNES), true);
});

function akceKat(kategorie) { return { kategorie }; }

test('filtrovatKategorii_: prázdná/chybějící množina vrátí pole beze změny', () => {
  const akce = [akceKat(['koncerty']), akceKat(['divadlo'])];
  assert.equal(f.filtrovatKategorii_(akce, new Set()), akce);
  assert.equal(f.filtrovatKategorii_(akce, null), akce);
});

test('filtrovatKategorii_: neprázdná množina ponechá jen akce s průnikem', () => {
  const akce = [akceKat(['koncerty']), akceKat(['divadlo']), akceKat(['koncerty', 'festivaly'])];
  const vysledek = f.filtrovatKategorii_(akce, new Set(['koncerty']));
  assert.equal(vysledek.length, 2);
});

test('filtrovatKategorii_: žádná akce nesedí → prázdné pole', () => {
  const akce = [akceKat(['divadlo'])];
  assert.equal(f.filtrovatKategorii_(akce, new Set(['koncerty'])).length, 0);
});

function akceMistoOblibene_(mistoOblibene) { return { mistoOblibene }; }

test('filtrovatOblibenaMista_: neaktivní filtr vrátí pole beze změny', () => {
  const akce = [akceMistoOblibene_(true), akceMistoOblibene_(false), akceMistoOblibene_(undefined)];
  assert.equal(f.filtrovatOblibenaMista_(akce, false), akce);
  assert.equal(f.filtrovatOblibenaMista_(akce, undefined), akce);
});

test('filtrovatOblibenaMista_: aktivní filtr ponechá jen akce s mistoOblibene === true', () => {
  const akce = [akceMistoOblibene_(true), akceMistoOblibene_(false), akceMistoOblibene_(undefined)];
  const vysledek = f.filtrovatOblibenaMista_(akce, true);
  assert.equal(vysledek.length, 1);
  assert.equal(vysledek[0].mistoOblibene, true);
});

test('filtrovatOblibenaMista_: aktivní filtr, žádná akce nesedí → prázdné pole', () => {
  const akce = [akceMistoOblibene_(false), akceMistoOblibene_(undefined)];
  assert.equal(f.filtrovatOblibenaMista_(akce, true).length, 0);
});

function akceMapa(over) {
  return Object.assign({ stav: 'potvrzeno', datumOd: '15. 8. 2026', url: '', kategorie: ['koncerty'], lat: 49.2, lng: 16.6 }, over);
}

test('akceProMapu_: akce bez souřadnic se vynechá, i když je jinak v pořádku', () => {
  const vysledek = f.akceProMapu_([akceMapa({ lat: undefined, lng: undefined })], new Set(), KAL_DNES);
  assert.equal(vysledek.length, 0);
});

test('akceProMapu_: proběhlá akce se souřadnicemi se vynechá (stejný filtr jako seznam)', () => {
  const vysledek = f.akceProMapu_([akceMapa({ stav: 'proběhlo' })], new Set(), KAL_DNES);
  assert.equal(vysledek.length, 0);
});

test('akceProMapu_: aktivní kategorie-filtr akci bez shody vynechá', () => {
  const vysledek = f.akceProMapu_([akceMapa({ kategorie: ['divadlo'] })], new Set(['koncerty']), KAL_DNES);
  assert.equal(vysledek.length, 0);
});

test('akceProMapu_: akce, co projde vším, se vrátí beze změny', () => {
  const a = akceMapa({});
  const vysledek = f.akceProMapu_([a], new Set(), KAL_DNES);
  assert.equal(vysledek.length, 1);
  assert.equal(vysledek[0], a);
});

test('akceProMapu_: prázdné/chybějící pole akcí nespadne', () => {
  assert.equal(f.akceProMapu_([], new Set(), KAL_DNES).length, 0);
  assert.equal(f.akceProMapu_(undefined, new Set(), KAL_DNES).length, 0);
});

test('akceProMapu_: chybějící 4. argument (filtr oblíbených míst) = beze změny, jako dřív', () => {
  const a = akceMapa({ mistoOblibene: false });
  assert.equal(f.akceProMapu_([a], new Set(), KAL_DNES).length, 1);
});

test('akceProMapu_: aktivní filtr oblíbených míst akci bez mistoOblibene vynechá', () => {
  const vysledek = f.akceProMapu_([akceMapa({ mistoOblibene: false })], new Set(), KAL_DNES, true);
  assert.equal(vysledek.length, 0);
});

test('akceProMapu_: aktivní filtr oblíbených míst + kategorie-filtr se kombinují', () => {
  const akce = [
    akceMapa({ mistoOblibene: true, kategorie: ['koncerty'] }),
    akceMapa({ mistoOblibene: true, kategorie: ['divadlo'] }),
    akceMapa({ mistoOblibene: false, kategorie: ['koncerty'] }),
  ];
  const vysledek = f.akceProMapu_(akce, new Set(['koncerty']), KAL_DNES, true);
  assert.equal(vysledek.length, 1);
  assert.equal(vysledek[0].mistoOblibene, true);
});

// ---------------------------------------------------------------------------
// v3.50: druhá úroveň filtru – dostupnePodkategorie_, filtrovatPodkategorii_
// ---------------------------------------------------------------------------

function akceKatPodkat(kategorie, podkategorie) { return { kategorie, podkategorie }; }

test('dostupnePodkategorie_: prázdný výběr hlavní kategorie ("Vše") → []', () => {
  const akce = [akceKatPodkat(['koncerty'], ['jazz/blues'])];
  shodneNapricRealmy(f.dostupnePodkategorie_(akce, new Set()), []);
  shodneNapricRealmy(f.dostupnePodkategorie_(akce, null), []);
});

test('dostupnePodkategorie_: sjednotí podkategorie jen z akcí patřících do vybrané hlavní kategorie', () => {
  const akce = [
    akceKatPodkat(['koncerty'], ['jazz/blues']),
    akceKatPodkat(['koncerty'], ['klasika', 'jazz/blues']),
    akceKatPodkat(['divadlo'], ['činohra']),
  ];
  const vysledek = f.dostupnePodkategorie_(akce, new Set(['koncerty']));
  shodneNapricRealmy(vysledek, ['jazz/blues', 'klasika']);   // unikátní, řazené
});

test('dostupnePodkategorie_: akce bez pole podkategorie nespadne (chybějící = žádný příspěvek)', () => {
  const akce = [{ kategorie: ['koncerty'] }];
  shodneNapricRealmy(f.dostupnePodkategorie_(akce, new Set(['koncerty'])), []);
});

test('dostupnePodkategorie_: v3.51 – folklorní region kombinované akce (folklor+koncerty) se nenabídne pod jinou kategorií, jen pod folklorem', () => {
  const akce = [akceKatPodkat(['koncerty', 'folklor'], ['Slovácko/Podluží'])];
  shodneNapricRealmy(f.dostupnePodkategorie_(akce, new Set(['koncerty'])), []);
  shodneNapricRealmy(f.dostupnePodkategorie_(akce, new Set(['folklor'])), ['Slovácko/Podluží']);
});

test('dostupnePodkategorie_: prázdné/chybějící pole akcí nespadne', () => {
  shodneNapricRealmy(f.dostupnePodkategorie_([], new Set(['koncerty'])), []);
  shodneNapricRealmy(f.dostupnePodkategorie_(undefined, new Set(['koncerty'])), []);
});

test('filtrovatPodkategorii_: prázdná/chybějící množina vrátí pole beze změny', () => {
  const akce = [akceKatPodkat(['koncerty'], ['jazz/blues'])];
  assert.equal(f.filtrovatPodkategorii_(akce, new Set()), akce);
  assert.equal(f.filtrovatPodkategorii_(akce, null), akce);
});

test('filtrovatPodkategorii_: neprázdná množina ponechá jen akce s průnikem', () => {
  const akce = [
    akceKatPodkat(['koncerty'], ['jazz/blues']),
    akceKatPodkat(['koncerty'], ['klasika']),
  ];
  const vysledek = f.filtrovatPodkategorii_(akce, new Set(['jazz/blues']));
  assert.equal(vysledek.length, 1);
});

test('akceProMapu_: chybějící 5. argument (podkategorie-filtr) = beze změny, jako dřív', () => {
  const a = akceMapa({ podkategorie: ['jazz/blues'] });
  assert.equal(f.akceProMapu_([a], new Set(), KAL_DNES, false).length, 1);
});

test('akceProMapu_: aktivní podkategorie-filtr akci bez shody vynechá', () => {
  const vysledek = f.akceProMapu_(
    [akceMapa({ podkategorie: ['klasika'] })], new Set(), KAL_DNES, false, new Set(['jazz/blues']));
  assert.equal(vysledek.length, 0);
});

// ---------------------------------------------------------------------------
// v3.38: akceDnePodleData_ (tooltip v kalendáři) a seskupitPodleSouradnic_
// (seskupené piny na mapě).
// ---------------------------------------------------------------------------

test('akceDnePodleData_: jedna akce → mapa s jedním dnem a jedním názvem', () => {
  const m = f.akceDnePodleData_([{ stav: 'potvrzeno', datumOd: '15. 8. 2026', url: '', nazev: 'Koncert' }], KAL_DNES);
  shodneNapricRealmy([...m.keys()], ['2026-08-15']);
  shodneNapricRealmy(m.get('2026-08-15'), ['Koncert']);
});

test('akceDnePodleData_: víc akcí stejný den → pole víc názvů, pořadí podle vstupu', () => {
  const m = f.akceDnePodleData_([
    { stav: 'potvrzeno', datumOd: '15. 8. 2026', url: '', nazev: 'Koncert' },
    { stav: 'potvrzeno', datumOd: '15. 8. 2026', url: '', nazev: 'Festival' },
  ], KAL_DNES);
  shodneNapricRealmy(m.get('2026-08-15'), ['Koncert', 'Festival']);
});

test('akceDnePodleData_: stav "proběhlo" se vynechá (stejný filtr jako dnySAkcemi_)', () => {
  const m = f.akceDnePodleData_([{ stav: 'proběhlo', datumOd: '15. 8. 2026', url: '', nazev: 'X' }], KAL_DNES);
  assert.equal(m.size, 0);
});

test('akceDnePodleData_: neověřená bez URL a budoucí datum se vynechá', () => {
  const m = f.akceDnePodleData_([{ stav: 'neověřeno', datumOd: '20. 8. 2026', url: '', nazev: 'X' }], KAL_DNES);
  assert.equal(m.size, 0);
});

test('akceDnePodleData_: nevalidní/chybějící datumOd se přeskočí bez pádu', () => {
  const m = f.akceDnePodleData_([{ stav: 'potvrzeno', datumOd: '', url: '', nazev: 'X' }], KAL_DNES);
  assert.equal(m.size, 0);
});

test('akceDnePodleData_: prázdné/chybějící pole akcí nespadne', () => {
  assert.equal(f.akceDnePodleData_([], KAL_DNES).size, 0);
  assert.equal(f.akceDnePodleData_(undefined, KAL_DNES).size, 0);
});

test('dnySAkcemi_ a akceDnePodleData_ dávají konzistentní dny (odvozeno v3.38)', () => {
  const akce = [
    { stav: 'potvrzeno', datumOd: '15. 8. 2026', url: '', nazev: 'A' },
    { stav: 'proběhlo', datumOd: '10. 8. 2026', url: '', nazev: 'B' },
  ];
  const dny = f.dnySAkcemi_(akce, KAL_DNES);
  const podleDne = f.akceDnePodleData_(akce, KAL_DNES);
  shodneNapricRealmy([...dny], [...podleDne.keys()]);
});

// ---------------------------------------------------------------------------
// v3.40: vypocitejPoziciTooltipuKalendare_ (tooltip v hranicích #kat-sidebar)
// ---------------------------------------------------------------------------

test('vypocitejPoziciTooltipuKalendare_: dost místa vpravo → left = levý okraj buňky', () => {
  const cellRect = { left: 20, bottom: 100 };
  const sidebarRect = { left: 0, right: 300 };
  const pozice = f.vypocitejPoziciTooltipuKalendare_(cellRect, sidebarRect, 240);
  assert.equal(pozice.left, 20);
  assert.equal(pozice.top, 104);
});

test('vypocitejPoziciTooltipuKalendare_: buňka u pravého okraje sidebaru → zarovná se k pravému okraji sidebaru (žádný přesah)', () => {
  const cellRect = { left: 280, bottom: 200 };
  const sidebarRect = { left: 0, right: 300 };
  const pozice = f.vypocitejPoziciTooltipuKalendare_(cellRect, sidebarRect, 240);
  assert.equal(pozice.left, 300 - 240);
  assert.ok(pozice.left + 240 <= sidebarRect.right);
});

test('vypocitejPoziciTooltipuKalendare_: sidebar užší než tooltip → left nikdy pod levý okraj sidebaru', () => {
  const cellRect = { left: 10, bottom: 50 };
  const sidebarRect = { left: 0, right: 168 };   // typický ≥900px sidebar (200px - padding)
  const pozice = f.vypocitejPoziciTooltipuKalendare_(cellRect, sidebarRect, 240);
  assert.equal(pozice.left, 0);
});

function akceMisto(over) {
  return Object.assign({ id: 'a', nazev: 'Akce', lat: 49.2, lng: 16.6 }, over);
}

test('seskupitPodleSouradnic_: dvě akce na identických souřadnicích → jedna skupina, 2 akce', () => {
  const skupiny = f.seskupitPodleSouradnic_([akceMisto({ id: 'a' }), akceMisto({ id: 'b' })]);
  assert.equal(skupiny.length, 1);
  assert.equal(skupiny[0].akce.length, 2);
});

test('seskupitPodleSouradnic_: rozdíl na 4. desetinném místě (~11m) → dvě skupiny', () => {
  const skupiny = f.seskupitPodleSouradnic_([
    akceMisto({ id: 'a', lat: 49.1000, lng: 16.6000 }),
    akceMisto({ id: 'b', lat: 49.1001, lng: 16.6000 }),
  ]);
  assert.equal(skupiny.length, 2);
});

test('seskupitPodleSouradnic_: rozdíl jen za 5. desetinným místem → stejná skupina (zaokrouhlení ~1m)', () => {
  const skupiny = f.seskupitPodleSouradnic_([
    akceMisto({ id: 'a', lat: 49.123451, lng: 16.654321 }),
    akceMisto({ id: 'b', lat: 49.123454, lng: 16.654324 }),
  ]);
  assert.equal(skupiny.length, 1);
  assert.equal(skupiny[0].akce.length, 2);
});

test('seskupitPodleSouradnic_: jedna akce → jedna skupina s polem o délce 1', () => {
  const skupiny = f.seskupitPodleSouradnic_([akceMisto({})]);
  assert.equal(skupiny.length, 1);
  assert.equal(skupiny[0].akce.length, 1);
  assert.equal(skupiny[0].lat, 49.2);
  assert.equal(skupiny[0].lng, 16.6);
});

test('seskupitPodleSouradnic_: prázdné/chybějící pole akcí nespadne', () => {
  assert.equal(f.seskupitPodleSouradnic_([]).length, 0);
  assert.equal(f.seskupitPodleSouradnic_(undefined).length, 0);
});

test('seskupitPodleSouradnic_: klíč skupiny odpovídá klicSouradnic_ (v3.41 – sdílený s výběrem pinů)', () => {
  const skupiny = f.seskupitPodleSouradnic_([akceMisto({})]);
  assert.equal(skupiny[0].klic, f.klicSouradnic_(49.2, 16.6));
});

// ---------------------------------------------------------------------------
// v3.56 (testovací dluh, krok 5 auditu): sestavPopupDataMapy_ – čistá
// obsahová data popupu mapy, oddělená od DOM stavby (sestavPopupMapy_,
// DOM-only, testovaná jen přes RF).
// ---------------------------------------------------------------------------

test('sestavPopupDataMapy_: jedna akce → pole s jednou položkou {nazev, id}', () => {
  const data = f.sestavPopupDataMapy_([akceMisto({ id: 'a', nazev: 'Koncert' })]);
  assert.equal(data.length, 1);
  assert.equal(data[0].nazev, 'Koncert');
  assert.equal(data[0].id, 'a');
});

test('sestavPopupDataMapy_: víc akcí → pořadí a počet zachovány', () => {
  const data = f.sestavPopupDataMapy_([
    akceMisto({ id: 'a', nazev: 'Koncert' }),
    akceMisto({ id: 'b', nazev: 'Festival' }),
    akceMisto({ id: 'c', nazev: 'Výstava' }),
  ]);
  assert.equal(data.length, 3);
  shodneNapricRealmy(data.map(d => d.id), ['a', 'b', 'c']);
  shodneNapricRealmy(data.map(d => d.nazev), ['Koncert', 'Festival', 'Výstava']);
});

test('sestavPopupDataMapy_: chybějící/prázdný název → prázdný řetězec, ne undefined', () => {
  const data = f.sestavPopupDataMapy_([akceMisto({ id: 'a', nazev: undefined })]);
  assert.equal(data[0].nazev, '');
});

test('sestavPopupDataMapy_: prázdné/chybějící pole akcí nespadne', () => {
  assert.equal(f.sestavPopupDataMapy_([]).length, 0);
  assert.equal(f.sestavPopupDataMapy_(undefined).length, 0);
});

test('sestavPopupDataMapy_: cizí pole vstupního objektu (lat/lng/kategorie) se do výstupu nepropíšou', () => {
  const data = f.sestavPopupDataMapy_([akceMisto({ id: 'a', nazev: 'Koncert', kategorie: ['hudba'] })]);
  shodneNapricRealmy(Object.keys(data[0]).sort(), ['id', 'nazev']);
});

// ---------------------------------------------------------------------------
// v3.41: sestavSeznamMist_ (F – seznam míst pod mapou)
// ---------------------------------------------------------------------------

test('sestavSeznamMist_: víc akcí na stejném místě → jeden řádek, pocet = počet akcí', () => {
  const mista = f.sestavSeznamMist_([
    akceMisto({ id: 'a', misto: 'Stadion' }),
    akceMisto({ id: 'b', misto: 'Stadion' }),
  ]);
  assert.equal(mista.length, 1);
  assert.equal(mista[0].nazev, 'Stadion');
  assert.equal(mista[0].pocet, 2);
  assert.equal(mista[0].klic, f.klicSouradnic_(49.2, 16.6));
});

test('sestavSeznamMist_: různá místa → víc řádků, seřazeno podle počtu akcí sestupně', () => {
  const mista = f.sestavSeznamMist_([
    akceMisto({ id: 'a', lat: 49.10, lng: 16.60, misto: 'Málo akcí' }),
    akceMisto({ id: 'b', lat: 49.20, lng: 16.70, misto: 'Hodně akcí' }),
    akceMisto({ id: 'c', lat: 49.20, lng: 16.70, misto: 'Hodně akcí' }),
  ]);
  assert.equal(mista.length, 2);
  assert.equal(mista[0].nazev, 'Hodně akcí');
  assert.equal(mista[0].pocet, 2);
  assert.equal(mista[1].nazev, 'Málo akcí');
  assert.equal(mista[1].pocet, 1);
});

test('sestavSeznamMist_: chybějící a.misto → pojmenováno "Neznámé místo"', () => {
  const mista = f.sestavSeznamMist_([akceMisto({ misto: undefined })]);
  assert.equal(mista[0].nazev, 'Neznámé místo');
});

test('sestavSeznamMist_: prázdné/chybějící pole akcí nespadne', () => {
  assert.equal(f.sestavSeznamMist_([]).length, 0);
  assert.equal(f.sestavSeznamMist_(undefined).length, 0);
});

// ---------------------------------------------------------------------------
// v3.41: prepnoutVyberPinu_ (D – sdílený mechanismus "vybrané piny")
// ---------------------------------------------------------------------------

test('prepnoutVyberPinu_: klíč není v sadě → přidá ho, vrátí true', () => {
  const sada = new Set();
  const vysledek = f.prepnoutVyberPinu_(sada, 'a,b');
  assert.equal(vysledek, true);
  assert.equal(sada.has('a,b'), true);
});

test('prepnoutVyberPinu_: klíč už v sadě je → odebere ho, vrátí false', () => {
  const sada = new Set(['a,b']);
  const vysledek = f.prepnoutVyberPinu_(sada, 'a,b');
  assert.equal(vysledek, false);
  assert.equal(sada.has('a,b'), false);
});

test('prepnoutVyberPinu_: opakovaný toggle stejného klíče se chová konzistentně (select/deselect/select)', () => {
  const sada = new Set();
  assert.equal(f.prepnoutVyberPinu_(sada, 'x'), true);
  assert.equal(f.prepnoutVyberPinu_(sada, 'x'), false);
  assert.equal(f.prepnoutVyberPinu_(sada, 'x'), true);
  assert.equal(sada.size, 1);
});

test('prepnoutVyberPinu_: ostatní klíče v sadě zůstanou nedotčené', () => {
  const sada = new Set(['jiny-klic']);
  f.prepnoutVyberPinu_(sada, 'novy-klic');
  assert.equal(sada.has('jiny-klic'), true);
  assert.equal(sada.has('novy-klic'), true);
});

// ---------------------------------------------------------------------------
// v3.44: spocitejStatistikuVyberu_ (O – mini statistika pod mapou)
// ---------------------------------------------------------------------------

test('spocitejStatistikuVyberu_: jedna akce → 1 akce, 1 místo, počet kategorií podle pole', () => {
  const s = f.spocitejStatistikuVyberu_([akceMisto({ kategorie: ['koncerty', 'festivaly'] })]);
  assert.equal(s.pocetAkci, 1);
  assert.equal(s.pocetMist, 1);
  assert.equal(s.pocetKategorii, 2);
});

test('spocitejStatistikuVyberu_: víc akcí na stejném místě → pocetMist počítá unikátně (stejný klíč jako sestavSeznamMist_)', () => {
  const s = f.spocitejStatistikuVyberu_([
    akceMisto({ id: 'a', kategorie: ['koncerty'] }),
    akceMisto({ id: 'b', kategorie: ['divadlo'] }),
  ]);
  assert.equal(s.pocetAkci, 2);
  assert.equal(s.pocetMist, 1);
});

test('spocitejStatistikuVyberu_: kategorie se deduplikují napříč akcemi', () => {
  const s = f.spocitejStatistikuVyberu_([
    akceMisto({ id: 'a', lat: 49.10, lng: 16.60, kategorie: ['koncerty', 'festivaly'] }),
    akceMisto({ id: 'b', lat: 49.20, lng: 16.70, kategorie: ['festivaly'] }),
  ]);
  assert.equal(s.pocetMist, 2);
  assert.equal(s.pocetKategorii, 2);
});

test('spocitejStatistikuVyberu_: chybějící/prázdné pole kategorie nespadne', () => {
  const s = f.spocitejStatistikuVyberu_([akceMisto({ kategorie: undefined }), akceMisto({ id: 'b', kategorie: [] })]);
  assert.equal(s.pocetKategorii, 0);
});

test('spocitejStatistikuVyberu_: prázdné/chybějící pole akcí nespadne', () => {
  const prazdne = f.spocitejStatistikuVyberu_([]);
  assert.equal(prazdne.pocetAkci, 0);
  assert.equal(prazdne.pocetMist, 0);
  assert.equal(prazdne.pocetKategorii, 0);
  const chybejici = f.spocitejStatistikuVyberu_(undefined);
  assert.equal(chybejici.pocetAkci, 0);
});

// ---------------------------------------------------------------------------
// v3.44: vycistitVyberPinu_ (Q – reset výběru pinů)
// ---------------------------------------------------------------------------

test('vycistitVyberPinu_: vyprázdní neprázdnou sadu', () => {
  const sada = new Set(['a', 'b', 'c']);
  f.vycistitVyberPinu_(sada);
  assert.equal(sada.size, 0);
});

test('vycistitVyberPinu_: na prázdné sadě je no-op, nespadne', () => {
  const sada = new Set();
  f.vycistitVyberPinu_(sada);
  assert.equal(sada.size, 0);
});

// ---------------------------------------------------------------------------
// v3.58 (indexace pro Google/AI crawlery, návrh Docs/audity/AUDIT-INDEXACE.md):
// sestavEventJsonLd_ – Schema.org Event JSON-LD pro sdílenou akci.
// ---------------------------------------------------------------------------

test('sestavEventJsonLd_: běžná akce se všemi poli', () => {
  const jsonLd = f.sestavEventJsonLd_({
    nazev: 'Koncert', datumOd: '14. 5. 2026', datumDo: '16. 5. 2026',
    misto: 'Zelný trh', obec: 'Brno', popis: 'Bezplatný kulturní program.',
    stav: 'potvrzeno', lat: 49.19, lng: 16.61,
  }, 'https://kulturniradar.cz/?akce=x&profil=Brno');
  assert.equal(jsonLd['@type'], 'Event');
  assert.equal(jsonLd.name, 'Koncert');
  assert.equal(jsonLd.startDate, '2026-05-14');
  assert.equal(jsonLd.endDate, '2026-05-16');
  assert.equal(jsonLd.eventStatus, 'https://schema.org/EventScheduled');
  assert.equal(jsonLd.location.name, 'Zelný trh');
  assert.equal(jsonLd.location.address.addressLocality, 'Brno');
  assert.equal(jsonLd.location.geo.latitude, 49.19);
  assert.equal(jsonLd.location.geo.longitude, 16.61);
  assert.equal(jsonLd.description, 'Bezplatný kulturní program.');
  assert.equal(jsonLd.url, 'https://kulturniradar.cz/?akce=x&profil=Brno');
});

test('sestavEventJsonLd_: bez platného data (parseCeskeDatum → null) vrací null', () => {
  assert.equal(f.sestavEventJsonLd_({ nazev: 'Probíhající akce', datumOd: 'Probíhá / dlouhodobé' }, ''), null);
  assert.equal(f.sestavEventJsonLd_({ nazev: 'Bez data', datumOd: '' }, ''), null);
  assert.equal(f.sestavEventJsonLd_(null, ''), null);
});

test('sestavEventJsonLd_: stav "zrušeno" → EventCancelled, jinak EventScheduled', () => {
  const zruseno = f.sestavEventJsonLd_({ nazev: 'A', datumOd: '1. 1. 2026', stav: 'zrušeno' }, '');
  assert.equal(zruseno.eventStatus, 'https://schema.org/EventCancelled');
  const neovereno = f.sestavEventJsonLd_({ nazev: 'B', datumOd: '1. 1. 2026', stav: 'neověřeno' }, '');
  assert.equal(neovereno.eventStatus, 'https://schema.org/EventScheduled');
});

test('sestavEventJsonLd_: chybějící volitelná pole (datumDo/popis/url/lat/lng) se do výstupu nepropíšou', () => {
  const jsonLd = f.sestavEventJsonLd_({ nazev: 'C', datumOd: '1. 1. 2026' }, '');
  assert.equal('endDate' in jsonLd, false);
  assert.equal('description' in jsonLd, false);
  assert.equal('url' in jsonLd, false);
  assert.equal('geo' in jsonLd.location, false);
});

// ---------------------------------------------------------------------------
// v3.59: sestavOznaceniProfiluDropdown_ / sestavHlaskuPrazdnehoStavu_ – viz
// BACKLOG.md „UX: rozlišit 0 akcí nikdy neprohledáno od prohledáno, nic
// nenalezeno" (zpětná vazba syna, 5. 8. 2026).
// ---------------------------------------------------------------------------

test('sestavOznaceniProfiluDropdown_: nikdy nekontrolované město (posledniKontrola prázdné) dostane marker', () => {
  assert.equal(
    f.sestavOznaceniProfiluDropdown_('Třinec', 'Moravskoslezský kraj', ''),
    'Třinec · Moravskoslezský kraj (nikdy neprohledáno)'
  );
});

test('sestavOznaceniProfiluDropdown_: už kontrolované město marker nedostane', () => {
  assert.equal(
    f.sestavOznaceniProfiluDropdown_('Brno', 'Jihomoravský kraj', '9. 9. 2026 8:12'),
    'Brno · Jihomoravský kraj'
  );
});

test('sestavOznaceniProfiluDropdown_: chybějící kraj se prostě vynechá (beze změny oproti dřívějšímu chování)', () => {
  assert.equal(f.sestavOznaceniProfiluDropdown_('Brno', '', '9. 9. 2026 8:12'), 'Brno');
  assert.equal(f.sestavOznaceniProfiluDropdown_('Brno', '', ''), 'Brno (nikdy neprohledáno)');
});

test('sestavHlaskuPrazdnehoStavu_: bez posledniKontrola → hláška "nikdy neprohledala"', () => {
  assert.equal(f.sestavHlaskuPrazdnehoStavu_(''), 'Tohle město appka ještě nikdy neprohledala.');
  assert.equal(f.sestavHlaskuPrazdnehoStavu_(undefined), 'Tohle město appka ještě nikdy neprohledala.');
});

test('sestavHlaskuPrazdnehoStavu_: s posledniKontrola → hláška s datem, beze změny formátu ze serveru', () => {
  assert.equal(
    f.sestavHlaskuPrazdnehoStavu_('9. 9. 2026 8:12'),
    'Žádné akce pro vybraný filtr (naposledy zkontrolováno: 9. 9. 2026 8:12).'
  );
});

// ---------------------------------------------------------------------------
// v3.60: testovací profily (rf-…) skryté na veřejné přihlašovací obrazovce
// ---------------------------------------------------------------------------

const SEZNAM_PROFILU_ = [
  { id: 'vojta', jmeno: 'Vojta', testovaci: false },
  { id: 'rf-test', jmeno: 'RF Test', testovaci: true },
  { id: 'monika', jmeno: 'Monika', testovaci: false },
];

test('v3.60: viditelneProfily_ – bez příznaku testovací profil vypustí, pořadí ostatních zachová', () => {
  shodneNapricRealmy(f.viditelneProfily_(SEZNAM_PROFILU_, false).map(u => u.id), ['vojta', 'monika']);
});

test('v3.60: viditelneProfily_ – s příznakem ukáže všechny (RF Suite Setup)', () => {
  shodneNapricRealmy(f.viditelneProfily_(SEZNAM_PROFILU_, true).map(u => u.id), ['vojta', 'rf-test', 'monika']);
});

test('v3.60: viditelneProfily_ – starší backend bez pole testovaci → nic se neskryje; null → prázdné pole', () => {
  shodneNapricRealmy(f.viditelneProfily_([{ id: 'rf-test', jmeno: 'RF Test' }], false).map(u => u.id), ['rf-test']);
  assert.equal(f.viditelneProfily_(null, false).length, 0);
});

test('v3.60: testovaciProfilyPovoleny_ – bez localStorage (vyjímka) bezpečně false', () => {
  assert.equal(f.testovaciProfilyPovoleny_(), false);
});

// ---------------------------------------------------------------------------
// v3.61: pozdní odpověď pro dříve vybraný profil nesmí přepsat aktuální
// (ověřeno v prohlížeči 26. 10. 2026 zpožděním odpovědi pro Českou Lípu:
// pod volbou Brno se zobrazilo 0 akcí a 0 míst)
// ---------------------------------------------------------------------------

/** Kontext s nactiAkce/nactiMista a stuby; api vrací odložené sliby, které
 *  test vyřeší v libovolném pořadí. */
function kontextNacitani_() {
  const g = nactiFrontendFunkce(['nactiAkce', 'nactiMista']);
  const cekajici = {};
  g.api = (endpoint, dotaz) => new Promise((resolve, reject) => {
    cekajici[endpoint + ':' + decodeURIComponent(dotaz.replace('profil=', ''))] = { resolve, reject };
  });
  g.vsechnaAkce = [];
  g.zobrazenyProfil_ = '';
  g.poradiNacteniAkci_ = 0;
  g.poradiNacteniMist_ = 0;
  g.stavy = [];
  g.zobrazitStatus_ = (t) => { g.stavy.push(t); };
  g.prekreslit = () => {};
  g.document = { getElementById: () => ({}) };
  g.mista = null;
  g.renderMista = (m) => { g.mista = m; };
  return { g, cekajici };
}

test('v3.61: nactiAkce – pozdní odpověď pro dříve vybraný profil se zahodí', async () => {
  const { g, cekajici } = kontextNacitani_();
  const p1 = g.nactiAkce('Česká Lípa');
  const p2 = g.nactiAkce('Brno');
  cekajici['events:Brno'].resolve({ akce: [{ id: 'brno-1' }] });
  await p2;
  cekajici['events:Česká Lípa'].resolve({ akce: [] });   // dorazí až po Brnu
  await p1;
  assert.equal(g.vsechnaAkce.length, 1, 'zůstávají akce Brna, ne prázdná Česká Lípa');
  assert.equal(g.vsechnaAkce[0].id, 'brno-1');
});

test('v3.61: nactiAkce – chyba zastaralého požadavku nepřepíše stav aktuálního', async () => {
  const { g, cekajici } = kontextNacitani_();
  const p1 = g.nactiAkce('Česká Lípa');
  const p2 = g.nactiAkce('Brno');
  cekajici['events:Brno'].resolve({ akce: [{ id: 'brno-1' }] });
  await p2;
  cekajici['events:Česká Lípa'].reject(new Error('HTTP 404'));
  await p1;
  assert.equal(g.stavy.some(t => /Chyba/.test(t)), false, 'žádná chybová hláška ze zastaralého požadavku');
});

test('v3.61: nactiAkce – jediný požadavek se zpracuje normálně (regrese)', async () => {
  const { g, cekajici } = kontextNacitani_();
  const p = g.nactiAkce('Brno');
  cekajici['events:Brno'].resolve({ akce: [{ id: 'a' }, { id: 'b' }] });
  await p;
  assert.equal(g.vsechnaAkce.length, 2);
});

test('v3.61: nactiMista – pozdní odpověď pro dříve vybraný profil se zahodí', async () => {
  const { g, cekajici } = kontextNacitani_();
  const p1 = g.nactiMista('Česká Lípa');
  const p2 = g.nactiMista('Brno');
  cekajici['places:Brno'].resolve({ mista: [{ nazev: 'Zoo Brno' }] });
  await p2;
  cekajici['places:Česká Lípa'].resolve({ mista: [] });
  await p1;
  assert.equal(g.mista.length, 1, 'zůstávají místa Brna');
});

// ---------------------------------------------------------------------------
// v3.62: hláška prázdného stavu podle ZOBRAZENÉHO profilu (nalezeno 27. 10.
// 2026 novým RF testem přepnutí profilu: Česká Lípa „nikdy neprohledáno“
// hlásila „naposledy zkontrolováno: 27. 10. 2026 8:13“ – čas Brna)
// ---------------------------------------------------------------------------

const KONTROLY_PROFILU_ = { 'Brno': '27. 10. 2026 8:13', 'Česká Lípa': '' };

test('v3.62: hlaskaPrazdnehoStavuProProfil_ – po přepnutí na nikdy neprohledané město hlásí „nikdy neprohledala“, ne čas startovního profilu', () => {
  assert.equal(f.hlaskaPrazdnehoStavuProProfil_(KONTROLY_PROFILU_, 'Česká Lípa', 'Brno'),
    'Tohle město appka ještě nikdy neprohledala.');
});

test('v3.62: hlaskaPrazdnehoStavuProProfil_ – zobrazený prohledaný profil hlásí svůj čas', () => {
  assert.match(f.hlaskaPrazdnehoStavuProProfil_(KONTROLY_PROFILU_, 'Brno', 'Praha'), /naposledy zkontrolováno: 27\. 10\. 2026 8:13/);
});

test('v3.62: hlaskaPrazdnehoStavuProProfil_ – před prvním načtením (zobrazený prázdný) použije startovní profil', () => {
  assert.match(f.hlaskaPrazdnehoStavuProProfil_(KONTROLY_PROFILU_, '', 'Brno'), /naposledy zkontrolováno/);
  assert.equal(f.hlaskaPrazdnehoStavuProProfil_(null, 'Brno', 'Brno'), 'Tohle město appka ještě nikdy neprohledala.');
});

test('v3.68: stavPrazdnehoStavuProProfil_ – nikdy neprohledané město = neprohledano, prohledané = prazdny-filtr', () => {
  assert.equal(f.stavPrazdnehoStavuProProfil_(KONTROLY_PROFILU_, 'Česká Lípa', 'Brno'), 'neprohledano');
  assert.equal(f.stavPrazdnehoStavuProProfil_(KONTROLY_PROFILU_, 'Brno', 'Praha'), 'prazdny-filtr');
});

test('v3.68: stavPrazdnehoStavuProProfil_ – před prvním načtením použije startovní profil, bez mapy kontrol = neprohledano', () => {
  assert.equal(f.stavPrazdnehoStavuProProfil_(KONTROLY_PROFILU_, '', 'Brno'), 'prazdny-filtr');
  assert.equal(f.stavPrazdnehoStavuProProfil_(null, 'Brno', 'Brno'), 'neprohledano');
});

test('v3.68: podkategorieProAtribut_ – podkategorie oddělené svislítkem, bez podkategorie prázdný řetězec', () => {
  assert.equal(f.podkategorieProAtribut_({ podkategorie: ['street art', 'jazz/blues'] }), 'street art|jazz/blues');
  assert.equal(f.podkategorieProAtribut_({ podkategorie: ['dětský'] }), 'dětský');
  assert.equal(f.podkategorieProAtribut_({ podkategorie: [] }), '');
  assert.equal(f.podkategorieProAtribut_({}), '');
});

test('v3.62: nactiAkce – zobrazený profil se nastaví jen z aktuální odpovědi, zastaralá ho nepřepíše', async () => {
  const { g, cekajici } = kontextNacitani_();
  const p1 = g.nactiAkce('Brno');
  const p2 = g.nactiAkce('Česká Lípa');
  cekajici['events:Česká Lípa'].resolve({ akce: [] });
  await p2;
  assert.equal(g.zobrazenyProfil_, 'Česká Lípa');
  cekajici['events:Brno'].resolve({ akce: [{ id: 'brno-1' }] });   // pozdní, zastaralá
  await p1;
  assert.equal(g.zobrazenyProfil_, 'Česká Lípa', 'zastaralá odpověď Brna nesmí přepnout hlášku zpět na Brno');
});

// ---------------------------------------------------------------------------
// v3.63: jeden retry při HTTP 404 z echo URL – jen čtení a idempotentní zápisy
// (při 404 na echo už skript na serveru proběhl, ztratila se jen odpověď)
// ---------------------------------------------------------------------------

const EXEC_TEST_ = 'https://script.google.com/macros/s/X/exec';

/** IDEMPOTENTNI_POST_AKCE_ je const (harness vytahuje jen funkce): čte se ze zdroje. */
const IDEMPOTENTNI_ZE_ZDROJE_ = (() => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Index.html'), 'utf8');
  return /const IDEMPOTENTNI_POST_AKCE_ = \[([^\]]*)\]/.exec(html)[1].match(/'[^']+'/g).map(x => x.slice(1, -1));
})();

/** Kontext s gsrPresFetch_ a frontou HTTP odpovědí; zaznamenává volání.
 *  v3.70: odpoved = tělo JSON odpovědi; priNeplatneRelaci_ je zachytávací stub. */
function kontextFetch_(kody, odpoved = { ok: true }) {
  const g = nactiFrontendFunkce(['gsrPresFetch_', 'lzeOpakovatPozadavek_', 'sestavFetchPozadavek_', 'jeNeplatnaRelace_']);
  g.EXEC_URL = EXEC_TEST_;
  g.IDEMPOTENTNI_POST_AKCE_ = IDEMPOTENTNI_ZE_ZDROJE_;
  g.OPAKOVANI_PAUZA_MS_ = 0;
  g.setTimeout = (fn) => fn();
  g.volani = [];
  g.neplatneRelace = [];
  g.priNeplatneRelaci_ = (relace) => g.neplatneRelace.push(relace);
  const fronta = kody.slice();
  g.fetch = async (url, opts) => {
    g.volani.push({ url, metoda: opts ? opts.method : 'GET', telo: opts ? opts.body : undefined });
    const kod = fronta.shift();
    return { ok: kod === 200, status: kod, json: async () => odpoved };
  };
  return g;
}

test('v3.63: lzeOpakovatPozadavek_ – jen 404, GET ano, chybějící požadavek ne (POST viz testy níže)', () => {
  const g = kontextFetch_([]);
  const get = g.sestavFetchPozadavek_('apiEvents', ['Brno'], EXEC_TEST_);
  assert.equal(g.lzeOpakovatPozadavek_(get, 404), true);
  assert.equal(g.lzeOpakovatPozadavek_(get, 500), false, 'jen 404 (známý vzorec echo URL)');
  assert.equal(g.lzeOpakovatPozadavek_(null, 404), false);
});

test('v3.63: GET – 404 a pak 200 → data se vrátí po jednom opakování', async () => {
  const g = kontextFetch_([404, 200]);
  const data = await g.gsrPresFetch_('apiEvents', ['Brno', true, '']);
  assert.equal(data.ok, true);
  assert.equal(g.volani.length, 2);
});

test('v3.63: GET – 404 dvakrát → chyba po jediném opakování (žádná smyčka)', async () => {
  const g = kontextFetch_([404, 404, 200]);
  await assert.rejects(() => g.gsrPresFetch_('apiMeta', []), /HTTP 404/);
  assert.equal(g.volani.length, 2);
});

test('v3.63: GET – jiný kód než 404 se neopakuje', async () => {
  const g = kontextFetch_([500, 200]);
  await assert.rejects(() => g.gsrPresFetch_('apiPlaces', ['Brno']), /HTTP 500/);
  assert.equal(g.volani.length, 1);
});

test('v3.63: POST přepínač ★/✓ (toggle) se při 404 neopakuje – druhý pokus by označení vrátil', async () => {
  const g = kontextFetch_([404, 200]);
  await assert.rejects(() => g.gsrPresFetch_('apiToggle', ['akce-1', 'oblibene', 'rel-1']), /HTTP 404/);
  assert.equal(g.volani.length, 1);
});

test('v3.63: POST neidempotentní akce se při 404 neopakují (login, kontakt, kontrola, ntfy, 🏛)', async () => {
  const pripady = [
    ['apiPrihlaseniUzivatele', ['vojta', '0000']],
    ['apiKontakt', ['Jméno', 'Zpráva', '', '']],
    ['apiSpustKontrolu', ['token']],
    ['apiNajdiProUzivatele', ['rel-1', 'token']],
    ['apiVygenerovatNtfyTema', ['rel-1']],
    ['apiToggleMisto', ['Sál', 'Brno', 'rel-1']],
  ];
  for (const [fn, args] of pripady) {
    const g = kontextFetch_([404, 200]);
    await assert.rejects(() => g.gsrPresFetch_(fn, args), /HTTP 404/, fn);
    assert.equal(g.volani.length, 1, fn + ' se nesmí opakovat');
  }
});

test('v3.63: POST idempotentní zápis (filtry, notifikace) se při 404 jednou zopakuje', async () => {
  for (const [fn, args] of [['apiSetFiltry', ['rel-1', {}]], ['apiSetNotifikace', ['rel-1', {}]]]) {
    const g = kontextFetch_([404, 200]);
    const data = await g.gsrPresFetch_(fn, args);
    assert.equal(data.ok, true, fn);
    assert.equal(g.volani.length, 2, fn);
  }
});

test('v3.70: POST events (osobní čtení s relací) se při 404 jednou zopakuje, dvakrát 404 → chyba', async () => {
  assert.ok(IDEMPOTENTNI_ZE_ZDROJE_.includes('events'), 'events patří do IDEMPOTENTNI_POST_AKCE_');
  const g = kontextFetch_([404, 200]);
  const data = await g.gsrPresFetch_('apiEvents', ['Brno', true, 'rel-1']);
  assert.equal(data.ok, true);
  assert.equal(g.volani.length, 2);
  assert.ok(g.volani.every(v => v.metoda === 'POST' && v.url === EXEC_TEST_));
  assert.equal(JSON.parse(g.volani[1].telo).akce, 'events', 'opakuje se stejný POST');
  const g2 = kontextFetch_([404, 404, 200]);
  await assert.rejects(() => g2.gsrPresFetch_('apiEvents', ['Brno', true, 'rel-1']), /HTTP 404/);
  assert.equal(g2.volani.length, 2, 'jediné opakování');
});

test('v3.70: gsrPresFetch_ – odpověď s neplatnou relací předá poslanou relaci do priNeplatneRelaci_ a vrátí se beze změny', async () => {
  const odmitnuti = { ok: false, relace: 'neplatna', error: 'Přihlášení vypršelo' };
  const g = kontextFetch_([200], odmitnuti);
  const data = await g.gsrPresFetch_('apiToggle', ['akce-1', 'oblibene', 'rel-stara']);
  assert.equal(data, odmitnuti, 'volající dostane odpověď (vrátí optimistickou změnu)');
  shodneNapricRealmy(g.neplatneRelace, ['rel-stara']);
  assert.equal(g.volani.length, 1, 'akce se sama neopakuje');

  const ok = kontextFetch_([200], { ok: true });
  await ok.gsrPresFetch_('apiToggle', ['akce-1', 'oblibene', 'rel-1']);
  const jinaChyba = kontextFetch_([200], { ok: false, error: 'akce s tímto ID nebyla nalezena' });
  await jinaChyba.gsrPresFetch_('apiToggle', ['akce-1', 'oblibene', 'rel-1']);
  assert.equal(ok.neplatneRelace.length + jinaChyba.neplatneRelace.length, 0, 'jiné odpovědi přihlášení neruší');
});

/** Kontext priNeplatneRelaci_ se zachycenými odhlasit_ a otevritLogin. */
function kontextNeplatneRelace_(prihlaseny) {
  const g = nactiFrontendFunkce(['priNeplatneRelaci_']);
  g.prihlasenyUzivatel = prihlaseny;
  g.kroky = [];
  g.odhlasit_ = () => { g.kroky.push('odhlasit'); g.prihlasenyUzivatel = null; };
  g.otevritLogin = (duvod) => g.kroky.push('login: ' + duvod);
  return g;
}

test('v3.70: priNeplatneRelaci_ – odhlásí (anonymní zobrazení) a otevře login s důvodem', () => {
  const g = kontextNeplatneRelace_({ id: 'vojta', relace: 'rel-1' });
  g.priNeplatneRelaci_('rel-1');
  assert.equal(g.kroky.length, 2);
  assert.equal(g.kroky[0], 'odhlasit');
  assert.match(g.kroky[1], /^login: Přihlášení vypršelo/);
  assert.equal(g.prihlasenyUzivatel, null);
});

test('v3.70: priNeplatneRelaci_ – pozdní odpověď se starou relací nebo bez přihlášení nic nedělá', () => {
  const novy = kontextNeplatneRelace_({ id: 'vojta', relace: 'rel-nova' });
  novy.priNeplatneRelaci_('rel-stara');
  novy.priNeplatneRelaci_('');
  novy.priNeplatneRelaci_(undefined);
  assert.equal(novy.kroky.length, 0, 'nově přihlášený profil zůstává');
  const anonym = kontextNeplatneRelace_(null);
  anonym.priNeplatneRelaci_('rel-1');
  assert.equal(anonym.kroky.length, 0);
});

test('v3.70: Index.html – relace jen v paměti (ne localStorage, sessionStorage ani URL), žádný google.script.run', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Index.html'), 'utf8');
  assert.doesNotMatch(html, /(localStorage|sessionStorage)\.setItem\([^)]*relace/i);
  assert.doesNotMatch(html, /[?&]relace=/, 'relace nesmí do URL');
  assert.doesNotMatch(html, /[?&]uzivatel=/, 'GET bez parametru uzivatel');
  assert.doesNotMatch(html, /google\.script\.run\s*\./, 'větev pro Apps Script je pryč');
  assert.doesNotMatch(html, /JE_V_APPS_SCRIPTU/);
});

// ---------------------------------------------------------------------------
// v3.65: dvojité URL kódování profilu – města s diakritikou ukazovala 0 akcí
// (nalezeno 27. 10. 2026 při ověřování v3.64: Plzeň a Zlín prázdné, přestože
// API pro ně vrací akce; server dostal „Zl%C3%ADn“ místo „Zlín“)
// ---------------------------------------------------------------------------

function kontextApi_() {
  const g = nactiFrontendFunkce(['api', 'sestavFetchPozadavek_', 'relaceUzivatele_']);
  g.prihlasenyUzivatel = null;
  g.volani = [];
  g.gsr = (fn, ...args) => { g.volani.push({ fn, args }); return Promise.resolve({}); };
  return g;
}

test('v3.65: api – events pro město s diakritikou předá serveru čistý název (ne zakódovaný)', async () => {
  const g = kontextApi_();
  await g.api('events', 'profil=' + encodeURIComponent('Zlín'));
  assert.equal(g.volani[0].fn, 'apiEvents');
  assert.equal(g.volani[0].args[0], 'Zlín');
});

test('v3.65: api – places pro město s diakritikou předá čistý název', async () => {
  const g = kontextApi_();
  await g.api('places', 'profil=' + encodeURIComponent('České Budějovice'));
  assert.equal(g.volani[0].args[0], 'České Budějovice');
});

test('v3.65: api → sestavFetchPozadavek_ – v URL je profil zakódovaný právě jednou', async () => {
  const g = kontextApi_();
  await g.api('events', 'profil=' + encodeURIComponent('Plzeň'));
  const poz = g.sestavFetchPozadavek_('apiEvents', g.volani[0].args, 'https://x/exec');
  assert.match(poz.url, /profil=Plze%C5%88(&|$)/);
  assert.doesNotMatch(poz.url, /%25/, 'žádné dvojité kódování (%25)');
});

test('v3.70: api – events posílá relaci přihlášeného profilu (anonym prázdnou), ne jeho ID', async () => {
  const g = kontextApi_();
  await g.api('events', 'profil=Brno');
  g.prihlasenyUzivatel = { id: 'vojta', relace: 'rel-1' };
  await g.api('events', 'profil=Brno');
  shodneNapricRealmy(g.volani.map(v => v.args), [['Brno', true, ''], ['Brno', true, 'rel-1']]);
});

test('v3.65: api – město bez diakritiky a prázdný profil beze změny (regrese)', async () => {
  const g = kontextApi_();
  await g.api('events', 'profil=Brno');
  await g.api('places', '');
  assert.equal(g.volani[0].args[0], 'Brno');
  assert.equal(g.volani[1].args[0], '');
});

// ---------------------------------------------------------------------------
// v3.67: PWA (Cíl 2, Android) – manifest, ikony a odkazy jen mimo Apps Script
// ---------------------------------------------------------------------------

const PWA_ADR = path.join(__dirname, '..', 'apps-script', 'pwa');
/** Rozměry PNG z hlavičky IHDR (bajty 16–23), bez závislostí. */
function rozmeryPng_(soubor) {
  const b = fs.readFileSync(soubor);
  assert.equal(b.slice(1, 4).toString('latin1'), 'PNG', soubor + ' není PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

test('v3.67/v3.70 pwaOdkazy_: manifest a apple-touch-icon (větev pro Apps Script zrušena v3.70)', () => {
  const f = nactiFrontendFunkce(['pwaOdkazy_']);
  assert.deepEqual(JSON.parse(JSON.stringify(f.pwaOdkazy_())),
    [{ rel: 'manifest', href: '/manifest.webmanifest' }, { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' }]);
});

test('v3.67 manifest.webmanifest: povinná pole pro instalaci a ikony 192 a 512 včetně maskable', () => {
  const m = JSON.parse(fs.readFileSync(path.join(PWA_ADR, 'manifest.webmanifest'), 'utf8'));
  for (const k of ['name', 'short_name', 'start_url', 'display', 'icons']) assert.ok(m[k], 'chybí ' + k);
  assert.equal(m.display, 'standalone');
  assert.equal(m.start_url, '/');
  const velikosti = m.icons.map(i => i.sizes + ':' + (i.purpose || 'any'));
  assert.ok(velikosti.includes('192x192:any'));
  assert.ok(velikosti.includes('512x512:any'));
  assert.ok(velikosti.includes('512x512:maskable'));
});

test('v3.67 PWA ikony: každá ikona z manifestu i apple-touch-icon existuje a má deklarované rozměry', () => {
  const m = JSON.parse(fs.readFileSync(path.join(PWA_ADR, 'manifest.webmanifest'), 'utf8'));
  for (const i of m.icons) {
    const [w, h] = rozmeryPng_(path.join(PWA_ADR, i.src.replace(/^\//, '')));
    assert.equal(w + 'x' + h, i.sizes, i.src);
  }
  assert.deepEqual(rozmeryPng_(path.join(PWA_ADR, 'apple-touch-icon.png')), [180, 180]);
});

test('v3.71 náhled pro sociální sítě: og:image a twitter:image s absolutní URL, PNG 1200×630 sedí s meta tagy', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Index.html'), 'utf8');
  const hlavicka = html.slice(0, html.indexOf('</head>'));
  // Obsah meta tagu podle property (Open Graph) nebo name (Twitter); právě jeden výskyt.
  const meta = (atribut, nazev) => {
    const shody = [...hlavicka.matchAll(new RegExp('<meta ' + atribut + '="' + nazev.replace(/[.:]/g, '\\$&') + '" content="([^"]*)">', 'g'))];
    assert.equal(shody.length, 1, 'meta ' + nazev + ' má být v hlavičce právě jednou');
    return shody[0][1];
  };
  const URL_OBRAZKU = 'https://kulturniradar.cz/og-image.png';
  assert.equal(meta('property', 'og:image'), URL_OBRAZKU);
  assert.equal(meta('name', 'twitter:image'), URL_OBRAZKU);
  assert.equal(meta('name', 'twitter:card'), 'summary_large_image');
  assert.ok(meta('property', 'og:image:alt').trim(), 'og:image:alt je prázdný');
  // Build Pages kopíruje apps-script/pwa/ do kořene webu, /og-image.png je tedy pwa/og-image.png.
  const soubor = path.join(PWA_ADR, 'og-image.png');
  assert.equal(fs.readFileSync(soubor).slice(12, 16).toString('latin1'), 'IHDR', 'první blok PNG není IHDR');
  const [w, h] = rozmeryPng_(soubor);
  assert.deepEqual([w, h], [1200, 630]);
  assert.equal(meta('property', 'og:image:width'), String(w));
  assert.equal(meta('property', 'og:image:height'), String(h));
});

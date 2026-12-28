/**
 * Regresní jednotkové testy Kulturního radaru.
 * Spuštění:  node --test tests/
 *
 * Fixtures vycházejí ze SKUTEČNÝCH poruch zachycených při nočním ladění
 * 31. 7. – 1. 8. 2026 (viz Docs/CHANGELOG.md) – každý opravený bug tu má
 * svůj test, aby se nevrátil.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { nactiRadar } = require('./harness');

const r = nactiRadar();

/** Cross-realm porovnání: pole/objekty z vm sandboxu (harness.js) nejsou
 *  referenčně shodné s objekty testu i při identickém obsahu – deepEqual
 *  by padlo (viz SKILL.md, gotcha zapsaná 20. 8. 2026). Porovnáváme přes JSON. */
function shodneNapricRealmy(skutecne, ocekavane, zprava) {
  assert.equal(JSON.stringify(skutecne), JSON.stringify(ocekavane), zprava);
}

/** v3.69 (#99): platná relace profilu `id` ze ss (jako po úspěšném přihlášení PINem). */
function relaceTest_(ctx, ss, id, ted) {
  const uzivatel = ctx.readUzivatele_(ss).find(u => u.id === id);
  return ctx.vydatRelaci_(uzivatel, ted).relace;
}

// ---------------------------------------------------------------------------
// parseEvents_ – záložní textový parser (primární cesta je tool use)
// ---------------------------------------------------------------------------

const UDALOST = (id, extra = '') =>
  `{"id":"${id}","datum_od":"3. 8. 2026","nazev":"Akce ${id}","misto":"Brno"${extra}}`;

test('parseEvents_: čisté pole projde', () => {
  const ev = r.parseEvents_(`[${UDALOST('a')},${UDALOST('b')}]`);
  assert.equal(ev.length, 2);
});

test('parseEvents_: markdown ohrada ```json se odstraní', () => {
  const ev = r.parseEvents_('```json\n[' + UDALOST('a') + ']\n```');
  assert.equal(ev.length, 1);
});

test('parseEvents_: prázdné pole → []', () => {
  const ev = r.parseEvents_('[]');
  assert.ok(Array.isArray(ev));
  assert.equal(ev.length, 0);
});

test('BUG v1.7: useknutá odpověď → záchrana kompletních záznamů', () => {
  const text = 'Na základě dat sestavuji pole:\n```json\n[' +
    UDALOST('a') + ',' + UDALOST('b') + ',{"id":"c","datum_od":"5. 8';
  const ev = r.parseEvents_(text);
  assert.equal(ev.length, 2, 'zachrání právě 2 kompletní záznamy');
});

test('BUG v1.9→2.0: samotný komentář bez pole → null (spustí další vrstvu)', () => {
  assert.equal(r.parseEvents_('Štetl Fest začíná 26. 8. – mimo rozsah.'), null);
});

test('BUG v1.8: restartované pole při pause_turn → parsuje se to POSLEDNÍ', () => {
  const text = '[' + UDALOST('stare') + ',{"id":"utrz\n' +
    'Pokračuji znovu:\n[' + UDALOST('a') + ',' + UDALOST('b') + ']';
  const ev = r.parseEvents_(text);
  assert.equal(ev.length, 2);
  assert.equal(ev[0].id, 'a');
});

test('BUG v1.9: skutečný konec řádku uvnitř řetězce → sanitizace', () => {
  const text = '[{"id":"x","datum_od":"3. 8. 2026","nazev":"Prague\nPride","misto":"Praha"}]';
  const ev = r.parseEvents_(text);
  assert.equal(ev.length, 1);
  assert.match(ev[0].nazev, /Prague Pride/);
});

test('parseEvents_: čárka navíc před ] neshodí parsování', () => {
  const ev = r.parseEvents_('[' + UDALOST('a') + ',]');
  assert.equal(ev.length, 1);
});

// ---------------------------------------------------------------------------
// Deduplikace – fuzzy shoda názvů (reálné dvojice z nočních běhů)
// ---------------------------------------------------------------------------

const shoda = (a, b) => r.isSameName_(r.nazevTokens_(a), r.nazevTokens_(b));

test('BUG v1.2: Hradozámecká noc – dvě pojmenování téže akce → shoda', () => {
  assert.equal(shoda(
    'Hradozámecká noc – hrad Veveří 2026',
    'Hradozámecká noc 2026 – Veveří (NPÚ)'), true);
});

test('BUG v1.2: fragmenty Festivalu planet → shoda (3+ společná slova)', () => {
  assert.equal(shoda(
    'Festival planet Brno 2026 – srpnový běh (Gigalón – Jupiter)',
    'Festival planet Brno 2026 – zahájení srpnového běhu'), true);
});

test('deduplikace: podmnožina názvu → shoda (ŠTETL FEST)', () => {
  assert.equal(shoda('ŠTETL FEST 2026 – Návraty', 'ŠTETL FEST 2026'), true);
});

test('deduplikace: různé akce se NEslepí', () => {
  assert.equal(shoda('Pop Messe 2026', 'Maraton hudby Brno 2026'), false);
});

// ---------------------------------------------------------------------------
// Datumy
// ---------------------------------------------------------------------------

test('dateKey_: český zápis i Date dávají stejný klíč', () => {
  assert.equal(r.dateKey_('3. 8. 2026'), '2026-08-03');
  // Date je nutné vytvořit v realmu skriptu (viz poznámka v harness.js)
  assert.equal(r.dateKey_(new r.__Date(2026, 7, 3)), '2026-08-03');
});

test('parseCzDate_: neplatný vstup → null', () => {
  assert.equal(r.parseCzDate_('různé (dle programu)'), null);
});

test('parseCzDate_: mezera za tečkou může chybět i být jich víc (1.5.2026, 1.  5.  2026), datum se najde i v textu', () => {
  const ocekavane = new r.__Date(2026, 4, 1).getTime();
  ['1.5.2026', '1. 5. 2026', '1.  5.  2026', '1.5. 2026', '1. 5.2026', 'od 1.5.2026 do 3.5.2026'].forEach(text => {
    assert.equal(r.parseCzDate_(text).getTime(), ocekavane, text);
  });
});

// ---------------------------------------------------------------------------
// Notifikace – zkracování pro ntfy (BUG v2.6) a seskupení (v2.8)
// ---------------------------------------------------------------------------

test('BUG v2.6: dlouhé tělo se pro ntfy zkrátí, e-mail dostane plnou verzi', () => {
  const ctx = nactiRadar({ properties: {
    NTFY_TOPIC: 'testovaci-kanal', NOTIFY_EMAIL: 'test@example.com' } });
  const dlouhe = Array.from({ length: 300 }, (_, i) => `• Řádek číslo ${i} s diakritikou ěščřž`).join('\n');
  ctx.sendNotification_('Titulek', dlouhe);

  const maily = ctx.__odeslaneEmaily;
  assert.equal(maily.length, 2);
  const ntfy = maily.find(m => m.komu === 'ntfy-testovaci-kanal@ntfy.sh');
  const email = maily.find(m => m.komu === 'test@example.com');

  assert.ok(Buffer.byteLength(ntfy.telo, 'utf8') < 3700, 'ntfy pod limitem brány');
  assert.match(ntfy.telo, /zkráceno/, 'ntfy obsahuje dovětek o zkrácení');
  assert.equal(email.telo, dlouhe, 'e-mail nese plnou verzi');
  assert.match(email.predmet, /^\[Kulturní radar\] /);
});

test('sendNotification_: krátké tělo jde do ntfy beze změny', () => {
  const ctx = nactiRadar({ properties: { NTFY_TOPIC: 'k' } });
  ctx.sendNotification_('T', 'Krátká zpráva.');
  assert.equal(ctx.__odeslaneEmaily[0].telo, 'Krátká zpráva.');
});

test('v2.8: notifyOk_ seskupuje podle kategorií (česky abecedně) + odkaz', () => {
  const ctx = nactiRadar({ properties: { NOTIFY_EMAIL: 'test@example.com' } });
  const stats = {
    total: 3, nove: 2, zmenene: 0, zrusene: 0, bezZmeny: 1,
    noveNazvy: [
      { d: '2026-08-08', kat: 'koncerty', t: 'Balkan Night (8. 8. 2026)' },
      { d: '2026-08-07', kat: 'festivaly', t: 'Pop Messe (7. 8. 2026)' },
    ],
    zmeneneNazvy: [], zruseneNazvy: [],
    bezZmenyNazvy: [{ d: '2026-08-07', kat: 'výstavy', t: 'Mucha (7. 8. 2026)' }],
  };
  ctx.notifyOk_('mimořádná kontrola',
    { profil: 'Brno', rozsah: '7. 8.–9. 8. 2026', dojezd: '90 min', horizont: '2 týdny' },
    stats, new Date(2026, 7, 1, 21, 30));

  const telo = ctx.__odeslaneEmaily[0].telo;
  assert.match(telo, /Nové \(2\):/);
  assert.ok(telo.indexOf('Festivaly') < telo.indexOf('Koncerty'), 'kategorie česky abecedně');
  assert.ok(telo.indexOf('Festivaly') < telo.indexOf('• Pop Messe'), 'položka pod svým nadpisem');
  assert.match(telo, /Beze změny \(1\):/);
  assert.match(telo, /Kompletní přehled: https:\/\/sheet\.example\/test/);
});

const STATS_PRAZDNE_TEST = { total: 0, nove: 0, zmenene: 0, zrusene: 0, bezZmeny: 0, noveNazvy: [], zmeneneNazvy: [], zruseneNazvy: [], bezZmenyNazvy: [] };
const CFG_NOTIFY_TEST = { profil: 'Brno', rozsah: '7. 8.–9. 8. 2026', dojezd: '90 min', horizont: '2 týdny' };

test('v3.29: notifyOk_ – s emailTipyStats (celkem > 0) přidá sekci s rozpisem', () => {
  const ctx = nactiRadar({ properties: { NOTIFY_EMAIL: 'test@example.com' } });
  ctx.notifyOk_('denní kontrola', CFG_NOTIFY_TEST, STATS_PRAZDNE_TEST, new Date(2026, 7, 1, 8, 0),
    { celkem: 3, ok: 1, chyba: 1, nelzeOverit: 1 });
  const telo = ctx.__odeslaneEmaily[0].telo;
  assert.match(telo, /E-mailové tipy: 3 přišlo \(1 zpracováno, 1 nešlo ověřit, 1 chyba\)/);
});

test('v3.29: notifyOk_ – s emailTipyStats (celkem === 0) ukáže "0 přišlo" bez rozpisu v závorce', () => {
  const ctx = nactiRadar({ properties: { NOTIFY_EMAIL: 'test@example.com' } });
  ctx.notifyOk_('denní kontrola', CFG_NOTIFY_TEST, STATS_PRAZDNE_TEST, new Date(2026, 7, 1, 8, 0),
    { celkem: 0, ok: 0, chyba: 0, nelzeOverit: 0 });
  const telo = ctx.__odeslaneEmaily[0].telo;
  assert.match(telo, /E-mailové tipy: 0 přišlo$/m);
});

test('v3.29: notifyOk_ – bez emailTipyStats (mimořádná kontrola, sledované město…) sekci vůbec nepřidá', () => {
  const ctx = nactiRadar({ properties: { NOTIFY_EMAIL: 'test@example.com' } });
  ctx.notifyOk_('mimořádná kontrola', CFG_NOTIFY_TEST, STATS_PRAZDNE_TEST, new Date(2026, 7, 1, 8, 0));
  const telo = ctx.__odeslaneEmaily[0].telo;
  assert.doesNotMatch(telo, /E-mailové tipy/);
});

// ---------------------------------------------------------------------------
// v2.9: detektor vycpávkových názvů (datová hygiena)
// ---------------------------------------------------------------------------

test('jeVycpavka_: obecné souhrny z nočního běhu Ostravy → true', () => {
  assert.equal(r.jeVycpavka_('Letní kulturní akce Ostrava – 11. srpna'), true);
  assert.equal(r.jeVycpavka_('Festivalová víkendová akce Ostrava 14.–15. srpna'), true);
  assert.equal(r.jeVycpavka_('Letní vícedenní akce Ostrava 17.–21. srpna'), true);
});

test('jeVycpavka_: skutečné akce → false', () => {
  assert.equal(r.jeVycpavka_('Pop Messe 2026'), false);
  assert.equal(r.jeVycpavka_('Letní kino pod hvězdami – Poslední viking'), false);
  assert.equal(r.jeVycpavka_('Hradozámecká noc – hrad Veveří 2026'), false);
  assert.equal(r.jeVycpavka_(''), false);
});

// ---------------------------------------------------------------------------
// v3.5: cellText_ – tři podoby buňky (regrese bugů z 2. 8. 2026)
// ---------------------------------------------------------------------------

test('cellText_: Date objekt → "d. M. yyyy"', () => {
  assert.equal(r.cellText_(new r.__Date(2026, 7, 2)), '2. 8. 2026');
});

test('BUG v3.2: sériové číslo 46156 → "14. 5. 2026", ne surové číslo', () => {
  assert.equal(r.cellText_(46156), '14. 5. 2026');
});

test('BUG v3.2: čas uložený jako datum r. 1899 → "H:mm"', () => {
  assert.equal(r.cellText_(new r.__Date(1899, 11, 30, 18, 30)), '18:30');
});

test('cellText_: string projde beze změny (oříznutý)', () => {
  assert.equal(r.cellText_('  3. 8. 2026 '), '3. 8. 2026');
  assert.equal(r.cellText_('čtvrtky a soboty 18:00–22:00'), 'čtvrtky a soboty 18:00–22:00');
});

test('cellText_: null/undefined → prázdný řetězec; malé číslo zůstane textem', () => {
  assert.equal(r.cellText_(null), '');
  assert.equal(r.cellText_(undefined), '');
  assert.equal(r.cellText_(7), '7');
});

// ---------------------------------------------------------------------------
// v3.5: sklonuj_ – konec „Samotest: 1 problémů"
// ---------------------------------------------------------------------------

test('sklonuj_: 1 problém / 2–4 problémy / 0 a 5+ problémů', () => {
  const s = n => n + ' ' + r.sklonuj_(n, 'problém', 'problémy', 'problémů');
  assert.equal(s(1), '1 problém');
  assert.equal(s(2), '2 problémy');
  assert.equal(s(4), '4 problémy');
  assert.equal(s(5), '5 problémů');
  assert.equal(s(11), '11 problémů');
  assert.equal(s(0), '0 problémů');
});

// ---------------------------------------------------------------------------
// v3.5: fetchJson_ / weatherFor_ – odolnost vůči výpadku Open-Meteo
// ---------------------------------------------------------------------------

/** Stub UrlFetchApp.fetch: odbavuje frontu odpovědí; 'throw' simuluje síťovou chybu. */
function frontaFetchu(fronta, volane = []) {
  return (url) => {
    volane.push(url);
    const dalsi = fronta.shift();
    if (dalsi === undefined) throw new Error('Stub: fronta odpovědí je prázdná');
    if (dalsi === 'throw') throw new Error('síť spadla');
    return { getResponseCode: () => dalsi.code, getContentText: () => JSON.stringify(dalsi.body) };
  };
}

// ---------------------------------------------------------------------------
// v3.5: číslo verze má jediný zdroj pravdy (regrese: meta hlásila 3.4 u kódu 3.5)
// ---------------------------------------------------------------------------

test('BUG v3.5: konstanta VERZE souhlasí s hlavičkou souboru a meta ji používá', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const zdroj = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'kulturni_radar.gs'), 'utf8');
  const hlavicka = zdroj.match(/\* Verze: (\d+\.\d+)/);
  const konstanta = zdroj.match(/const VERZE = '([^']+)'/);
  assert.ok(hlavicka, 'hlavička obsahuje číslo verze');
  assert.ok(konstanta, 'existuje const VERZE');
  assert.equal(konstanta[1], hlavicka[1], 'const VERZE == verze v hlavičce');
  assert.ok(zdroj.includes('verze: VERZE'), 'meta API bere verzi z konstanty, ne z literálu');
  assert.ok(!/verze:\s*'\d/.test(zdroj), 'žádný natvrdo zapsaný literál verze v API');
});

// ---------------------------------------------------------------------------
// v3.6: renderery digestu – text (ntfy) a HTML (e-mail)
// ---------------------------------------------------------------------------

const BLOKY = [
  { nadpis: 'Divadlo', polozky: [
    { titulek: '3. 8. 2026 — Léto s operou 2026 – Špilberk', detaily: ['probíhá od 31. 7. 2026', 'čas: průběžně'] },
  ]},
  { nadpis: 'Stálá místa (8. 8. 2026)', polozky: [] },
  { nadpis: '· Zoo', polozky: [
    { titulek: 'Zoo Brno', detaily: ['otevřeno: 9:00–18:00', 'počasí (Brno): polojasno, max 27 °C'] },
  ]},
];

test('v3.6: renderDigestText_ – probíhá od má vlastní odsazený řádek', () => {
  const t = r.renderDigestText_('Brno · 3. 8.–9. 8.', BLOKY, 'https://tab.example');
  assert.ok(t.includes('• 3. 8. 2026 — Léto s operou 2026 – Špilberk\n   probíhá od 31. 7. 2026\n   čas: průběžně'));
  assert.ok(t.includes('Stálá místa (8. 8. 2026)\n'), 'hlavička míst bez dvojtečky, vlastní řádek');
  assert.ok(t.includes('· Zoo:'), 'typová podskupina míst');
  assert.ok(t.endsWith('Kompletní přehled: https://tab.example'));
});

test('v3.6: renderDigestHtml_ – odrážky s předsazením, detaily pod titulkem', () => {
  const h = r.renderDigestHtml_('Brno · 3. 8.–9. 8.', BLOKY, 'https://tab.example');
  assert.ok(h.includes('<ul style="margin:0;padding-left:20px">'));
  assert.ok(h.includes('<li style="margin:0 0 6px 0">3. 8. 2026 — Léto s operou 2026 – Špilberk<br>'));
  assert.ok(h.includes('>probíhá od 31. 7. 2026</span>'));
  assert.ok(h.includes('<strong>· Zoo</strong>'));
  assert.ok(h.includes('href="https://tab.example"'));
  assert.ok(!h.includes('undefined'));
});

test('v3.6: esc_ – HTML se v datech neinterpretuje', () => {
  assert.equal(r.esc_('Kino <Art> & "Scala"'), 'Kino &lt;Art&gt; &amp; &quot;Scala&quot;');
  assert.equal(r.esc_(null), '');
  const h = r.renderDigestHtml_('X', [{ nadpis: 'A<b>', polozky: [{ titulek: '1 < 2', detaily: [] }] }], 'u');
  assert.ok(h.includes('A&lt;b&gt;') && h.includes('1 &lt; 2'));
});

test('v3.6: sendNotification_ s HTML – e-mail dostane htmlBody, ntfy čistý text', () => {
  const ctx = nactiRadar({ properties: { NTFY_TOPIC: 'kanal', NOTIFY_EMAIL: 'ja@example.com' } });
  ctx.sendNotification_('Test', 'telo', '<b>telo</b>');
  const maily = ctx.__odeslaneEmaily;
  assert.equal(maily.length, 2);
  const ntfy = maily.find(m => m.komu.indexOf("ntfy-") === 0);
  const mail = maily.find(m => m.komu === "ja@example.com");
  assert.ok(ntfy && !ntfy.options, 'ntfy brána bez HTML');
  assert.ok(mail && mail.options && mail.options.htmlBody === '<b>telo</b>');
});

// ---------------------------------------------------------------------------
// v3.7: BUG „Brno bez času" – poslední kontrola profilu ztrácela čas
// ---------------------------------------------------------------------------

test('BUG v3.7: cellTextCas_ – Date s časem si čas nechá, půlnoc a stringy beze změny', () => {
  assert.equal(r.cellTextCas_(new r.__Date(2026, 7, 2, 8, 31)), '2. 8. 2026 8:31');
  assert.equal(r.cellTextCas_(new r.__Date(2026, 7, 2)), '2. 8. 2026');
  assert.equal(r.cellTextCas_('29. 7. 2026 22:49'), '29. 7. 2026 22:49');
  assert.equal(r.cellTextCas_(''), '');
});

// ---------------------------------------------------------------------------
// v3.8: BUG „Sat Dec 30 1899…" – readEventsInRange_ nepoužívala cellText_ pro čas
// ---------------------------------------------------------------------------

test('BUG v3.8: digest čte čas akce přes cellText_, ne přes syrové String(Date)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const zdroj = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'kulturni_radar.gs'), 'utf8');
  // readEventsInRange_ krmí digesty; readEventsApi_ krmí web – obě čtou čas ze
  // sloupce D (row[3]) a obě musí projít cellText_, jinak se u buňky typu
  // "jen čas" (Sheets ji interně ukládá jako Date epochy 30. 12. 1899) vypíše
  // syrové Date.toString() – přesně bug z 3. 8. 2026 v Balkan Night digestu.
  const start = zdroj.indexOf('function readEventsInRange_');
  assert.ok(start > -1, 'readEventsInRange_ existuje');
  const end = zdroj.indexOf('\n}', start);
  const telo = zdroj.slice(start, end);
  assert.ok(telo.includes('cas: cellText_(row[3])'), 'čas se čte přes cellText_');
  assert.ok(!/cas:\s*String\(row\[3\]/.test(telo), 'žádná regrese na syrové String(row[3])');
});

// ---------------------------------------------------------------------------
// v3.9: ⭐ Oblíbené + ✓ Navštívené – pure funkce nad OZNAČENÍM
// ---------------------------------------------------------------------------

test('oznaceniMapy_: sloučí oblíbené i navštívené pro stejné ID, ignoruje jiné ID', () => {
  const mapa = r.oznaceniMapy_([
    { id: '1', typ: 'oblibene', datum: '', nazev: '', misto: '' },
    { id: '1', typ: 'navstiveno', datum: '3. 8. 2026', nazev: '', misto: '' },
    { id: '2', typ: 'oblibene', datum: '', nazev: '', misto: '' },
  ]);
  // Objekty vznikají uvnitř vm sandboxu (jiný realm) – porovnávat po vlastnostech,
  // ne přes deepEqual/deepStrictEqual, který na cizí Object.prototype padá.
  assert.equal(mapa.get('1').oblibene, true);
  assert.equal(mapa.get('1').navstivenoDne, '3. 8. 2026');
  assert.equal(mapa.get('2').oblibene, true);
  assert.equal(mapa.get('2').navstivenoDne, null);
  assert.equal(mapa.get('3'), undefined);
});

test('toggleOznaceni_: přidá záznam, když ještě neexistuje (aktivni: true)', () => {
  const vysledek = r.toggleOznaceni_([], '42', 'oblibene', '3. 8. 2026', 'Balkan Night', 'Špilberk', 'vojta');
  assert.equal(vysledek.aktivni, true);
  assert.equal(vysledek.rows.length, 1);
  const zaznam = vysledek.rows[0];
  assert.equal(zaznam.id, '42');
  assert.equal(zaznam.typ, 'oblibene');
  assert.equal(zaznam.datum, '3. 8. 2026');
  assert.equal(zaznam.nazev, 'Balkan Night');
  assert.equal(zaznam.misto, 'Špilberk');
  assert.equal(zaznam.uzivatel, 'vojta');
});

test('toggleOznaceni_: odebere existující záznam (aktivni: false), nesahá na jiné typy/ID', () => {
  const rows = [
    { id: '42', typ: 'oblibene', datum: '1. 8. 2026', nazev: 'A', misto: 'X', uzivatel: 'vojta' },
    { id: '42', typ: 'navstiveno', datum: '2. 8. 2026', nazev: 'A', misto: 'X', uzivatel: 'vojta' },
    { id: '7', typ: 'oblibene', datum: '', nazev: 'B', misto: 'Y', uzivatel: 'vojta' },
  ];
  const vysledek = r.toggleOznaceni_(rows, '42', 'oblibene', '3. 8. 2026', 'A', 'X', 'vojta');
  assert.equal(vysledek.aktivni, false);
  assert.equal(vysledek.rows.length, 2);
  assert.ok(vysledek.rows.some(row => row.id === '42' && row.typ === 'navstiveno'), 'navstiveno u 42 zůstává');
  assert.ok(vysledek.rows.some(row => row.id === '7'), 'jiné ID nedotčeno');
});

test('toggleOznaceni_: dvojité přepnutí je idempotentní no-op (přidat pak odebrat → prázdno)', () => {
  const prvni = r.toggleOznaceni_([], '1', 'navstiveno', '3. 8. 2026', 'X', 'Y', 'vojta');
  const druhy = r.toggleOznaceni_(prvni.rows, '1', 'navstiveno', '4. 8. 2026', 'X', 'Y', 'vojta');
  assert.equal(druhy.aktivni, false);
  assert.equal(druhy.rows.length, 0);
});

test('sirotciOznaceni_: najde jen záznamy s ID mimo platnou množinu', () => {
  const rows = [
    { id: '1', typ: 'oblibene' }, { id: '2', typ: 'navstiveno' }, { id: '3', typ: 'oblibene' },
  ];
  const sirotci = r.sirotciOznaceni_(rows, new Set(['1', '3']));
  assert.equal(sirotci.length, 1);
  assert.equal(sirotci[0].id, '2');
});

test('sirotciOznaceni_: prázdné OZNAČENÍ → žádní sirotci', () => {
  assert.equal(r.sirotciOznaceni_([], new Set(['1'])).length, 0);
});

test('v3.9: apiToggle_ typová validace – neplatný typ i neexistující ID vrací ok:false', () => {
  // I/O (Sheets) záměrně nestubujeme (viz harness) – ověřuje se živě přes runSelfTest
  // a ruční klik ve webové aplikaci. Zde jen validace vstupu, která I/O nepotřebuje.
  const ctx = nactiRadar();
  const vysledekTyp = ctx.apiToggle_({ getSheetByName: () => null }, '99', 'neplatny-typ');
  assert.equal(vysledekTyp.ok, false);
  assert.match(vysledekTyp.error, /typ/);
});

// ---------------------------------------------------------------------------
// v3.10: met.no jako záložní zdroj počasí (Open-Meteo je ze sdílených IP
// přerušovaně nedostupné – viz diagnóza z 3. 8. 2026)
// ---------------------------------------------------------------------------

test('metNoTextFor_: mapování symbol_code na český popis, prázdné → proměnlivo', () => {
  assert.equal(r.metNoTextFor_('clearsky_day'), 'jasno');
  assert.equal(r.metNoTextFor_('fair_night'), 'skoro jasno');
  assert.equal(r.metNoTextFor_('partlycloudy_day'), 'polojasno');
  assert.equal(r.metNoTextFor_('cloudy'), 'zataženo');
  assert.equal(r.metNoTextFor_('rainshowers_day'), 'déšť');
  assert.equal(r.metNoTextFor_('heavyrainandthunder'), 'bouřky');
  assert.equal(r.metNoTextFor_('sleetshowers_day'), 'přeháňky');
  assert.equal(r.metNoTextFor_('snow'), 'sněžení');
  assert.equal(r.metNoTextFor_('fog'), 'mlha');
  assert.equal(r.metNoTextFor_(''), 'proměnlivo');
  assert.equal(r.metNoTextFor_(null), 'proměnlivo');
  assert.equal(r.metNoTextFor_('neznamy_kod'), 'proměnlivo');
});

const METNO_TIMESERIES = [
  { time: '2026-08-08T06:00:00Z', data: { instant: { details: { air_temperature: 18.2 } },
    next_1_hours: { summary: { symbol_code: 'fair_day' } } } },
  { time: '2026-08-08T12:00:00Z', data: { instant: { details: { air_temperature: 27.4 } },
    next_1_hours: { summary: { symbol_code: 'partlycloudy_day' } } } },
  { time: '2026-08-08T18:00:00Z', data: { instant: { details: { air_temperature: 23.0 } },
    next_6_hours: { summary: { symbol_code: 'cloudy' } } } },
  { time: '2026-08-09T06:00:00Z', data: { instant: { details: { air_temperature: 15.0 } },
    next_1_hours: { summary: { symbol_code: 'rain' } } } },
];

test('agregovatMetNoDen_: max teplota dne + symbol z okamžiku nejblíž poledni', () => {
  const den = r.agregovatMetNoDen_(METNO_TIMESERIES, '2026-08-08');
  assert.equal(den.maxTeplota, 27.4);          // ne 18.2 ani 23.0
  assert.equal(den.symbolCode, 'partlycloudy_day');  // 12:00 je nejblíž poledni, ne 06:00/18:00
});

test('agregovatMetNoDen_: jiný den ve stejné timeseries se nesmíchá', () => {
  const den = r.agregovatMetNoDen_(METNO_TIMESERIES, '2026-08-09');
  assert.equal(den.maxTeplota, 15.0);
  assert.equal(den.symbolCode, 'rain');
});

test('agregovatMetNoDen_: den mimo rozsah timeseries → null', () => {
  assert.equal(r.agregovatMetNoDen_(METNO_TIMESERIES, '2026-08-20'), null);
});

const METNO_FIXTURE = { code: 200, body: { properties: { timeseries: METNO_TIMESERIES } } };

// ---------------------------------------------------------------------------
// v3.64 (#81 krok 4): weatherFor_ a sonda samotestu bez Open-Meteo.
// Souřadnice obce z listu SOUŘADNICE (při chybění Nominatim), předpověď met.no.
// ---------------------------------------------------------------------------

/** Tabulka se SOUŘADNICEMI obce Brno (klíč obce jako v aktualizujPocasi_). */
const ssSBrnem_ = () => fakeSpreadsheet({ 'SOUŘADNICE': [[], [r.klicSouradnic_('', 'Brno'), 49.19, 16.61, '', '']] });
const NOMINATIM_BRNO_ = { code: 200, body: [{ lat: '49.19', lon: '16.61' }] };

test('v3.64: weatherFor_ – obec v SOUŘADNICÍCH → jen jedno volání met.no, žádné Open-Meteo', () => {
  const volane = [];
  const ctx = nactiRadar({ ss: ssSBrnem_(), urlFetch: frontaFetchu([METNO_FIXTURE], volane) });
  assert.equal(ctx.weatherFor_('Brno', new ctx.__Date(2026, 7, 8), {}), 'polojasno, max 27 °C');
  assert.equal(volane.length, 1);
  assert.match(volane[0], /^https:\/\/api\.met\.no\/.*lat=49\.19&lon=16\.61$/);
});

test('v3.64: weatherFor_ – obec bez souřadnic → Nominatim, zápis do SOUŘADNIC, pak met.no', () => {
  const volane = [];
  const ss = fakeSpreadsheet({});
  const ctx = nactiRadar({ ss, urlFetch: frontaFetchu([NOMINATIM_BRNO_, METNO_FIXTURE], volane) });
  assert.equal(ctx.weatherFor_('Brno', new ctx.__Date(2026, 7, 8), {}), 'polojasno, max 27 °C');
  assert.match(volane[0], /nominatim/);
  assert.match(volane[1], /api\.met\.no/);
  assert.equal(ss.getSheetByName('SOUŘADNICE').getLastRow(), 2, 'souřadnice obce se uloží pro příště');
});

test('v3.64: weatherFor_ – met.no přežije jeden výpadek (retry)', () => {
  const ctx = nactiRadar({ ss: ssSBrnem_(), urlFetch: frontaFetchu([{ code: 500, body: {} }, METNO_FIXTURE]) });
  assert.equal(ctx.weatherFor_('Brno', new ctx.__Date(2026, 7, 8), {}), 'polojasno, max 27 °C');
  assert.equal(ctx.__sleepMs.length, 1, 'mezi pokusy je právě jedna pauza');
});

test('v3.64: weatherFor_ – úplný výpadek met.no → prázdný řetězec a cache brání dalším pokusům', () => {
  const volane = [];
  const ctx = nactiRadar({ ss: ssSBrnem_(), urlFetch: frontaFetchu(['throw', 'throw'], volane) });
  const cache = {};
  assert.equal(ctx.weatherFor_('Brno', new ctx.__Date(2026, 7, 8), cache), '');
  assert.equal(ctx.weatherFor_('Brno', new ctx.__Date(2026, 7, 9), cache), '', 'druhé volání jde z cache');
  assert.equal(volane.length, 2, 'jen 2 pokusy, pak už nic');
});

test('v3.64: weatherFor_ – Nominatim obec nenajde → prázdný řetězec, met.no se nevolá', () => {
  const volane = [];
  const ctx = nactiRadar({ ss: fakeSpreadsheet({}), urlFetch: frontaFetchu([{ code: 200, body: [] }, { code: 200, body: [] }], volane) });
  assert.equal(ctx.weatherFor_('Neexistujícíobec', new ctx.__Date(2026, 7, 8), {}), '');
  assert.ok(volane.every(u => /nominatim/.test(u)), 'žádné volání met.no bez souřadnic');
});

test('v3.64: weatherFor_ – předpověď se stahuje jednou na obec, další den čerpá z cache', () => {
  const volane = [];
  const ctx = nactiRadar({ ss: ssSBrnem_(), urlFetch: frontaFetchu([METNO_FIXTURE], volane) });
  const cache = {};
  assert.equal(ctx.weatherFor_('Brno', new ctx.__Date(2026, 7, 8), cache), 'polojasno, max 27 °C');
  assert.equal(ctx.weatherFor_('Brno', new ctx.__Date(2026, 7, 9), cache), 'déšť, max 15 °C');
  assert.equal(ctx.weatherFor_('Brno', new ctx.__Date(2026, 7, 20), cache), '', 'den mimo dosah předpovědi');
  assert.equal(volane.length, 1);
});

test('v3.64: weatherFor_ – bez obce → prázdný řetězec bez volání', () => {
  const volane = [];
  const ctx = nactiRadar({ ss: ssSBrnem_(), urlFetch: frontaFetchu([], volane) });
  assert.equal(ctx.weatherFor_('', new ctx.__Date(2026, 7, 8), {}), '');
  assert.equal(volane.length, 0);
});

test('v3.64: weatherApiDostupne_ – sonda na met.no: true při odpovědi s předpovědí, false při výpadku', () => {
  const volane = [];
  const ok = nactiRadar({ urlFetch: frontaFetchu([METNO_FIXTURE], volane) });
  assert.equal(ok.weatherApiDostupne_(), true);
  assert.match(volane[0], /api\.met\.no/);
  const prazdne = nactiRadar({ urlFetch: frontaFetchu([{ code: 200, body: { properties: { timeseries: [] } } }]) });
  assert.equal(prazdne.weatherApiDostupne_(), false, 'odpověď bez předpovědi není dostupnost');
  const down = nactiRadar({ urlFetch: frontaFetchu([{ code: 503, body: {} }, 'throw']) });
  assert.equal(down.weatherApiDostupne_(), false);
});

// ---------------------------------------------------------------------------
// v3.10: zahrnoutAkciDoVysledku_ – filtr apiEvents vytažen z readEventsApi_
// (dřív testováno jen nepřímo přes RF proti produkci; teď přímo, všechny
// kombinace stav × datum × zahrnoutOznacene × jeOznaceno)
// ---------------------------------------------------------------------------

test('proběhlá + neoznačená → skrytá, ať už zahrnoutOznacene je cokoli', () => {
  const dnes = new r.__Date(2026, 7, 3);
  assert.equal(r.zahrnoutAkciDoVysledku_('proběhlo', null, dnes, false, false), false);
  assert.equal(r.zahrnoutAkciDoVysledku_('proběhlo', null, dnes, true, false), false,
    'BUG-past-guard: zahrnoutOznacene samo o sobě nestačí – akce musí být SKUTEČNĚ označená');
});

test('proběhlá + označená: zobrazí se JEN když volající výslovně požádal (zahrnoutOznacene)', () => {
  const dnes = new r.__Date(2026, 7, 3);
  assert.equal(r.zahrnoutAkciDoVysledku_('proběhlo', null, dnes, true, true), true);
  assert.equal(r.zahrnoutAkciDoVysledku_('proběhlo', null, dnes, false, true), false,
    'bez zahrnoutOznacene zůstává proběhlá akce skrytá i když je označená (běžný web ji nechce)');
});

test('stará (datumOd < dnes), aktivní stav, neoznačená → skrytá', () => {
  const dnes = new r.__Date(2026, 7, 3);
  const stare = new r.__Date(2026, 6, 1);
  assert.equal(r.zahrnoutAkciDoVysledku_('', stare, dnes, false, false), false);
});

test('stará + označená + zahrnoutOznacene → zobrazí se jako inspirace', () => {
  const dnes = new r.__Date(2026, 7, 3);
  const stare = new r.__Date(2026, 6, 1);
  assert.equal(r.zahrnoutAkciDoVysledku_('', stare, dnes, true, true), true);
});

test('stará + stav „zrušeno" → zobrazí se VŽDY, i bez označení (info pro uživatele)', () => {
  const dnes = new r.__Date(2026, 7, 3);
  const stare = new r.__Date(2026, 6, 1);
  assert.equal(r.zahrnoutAkciDoVysledku_('zrušeno', stare, dnes, false, false), true);
});

test('budoucí nebo dnešní datum + aktivní stav → vždy zobrazí, bez ohledu na označení', () => {
  const dnes = new r.__Date(2026, 7, 3);
  const budouci = new r.__Date(2026, 7, 10);
  assert.equal(r.zahrnoutAkciDoVysledku_('', budouci, dnes, false, false), true);
  assert.equal(r.zahrnoutAkciDoVysledku_('', dnes, dnes, false, false), true, 'dnešek se počítá jako "ne starý"');
});

test('nerozparsovatelné datum (null) + aktivní stav → zobrazí se (chová se jako "ne staré")', () => {
  const dnes = new r.__Date(2026, 7, 3);
  assert.equal(r.zahrnoutAkciDoVysledku_('', null, dnes, false, false), true);
});

// ---------------------------------------------------------------------------
// jeVycpavka_ / normNazev_ / nazevTokens_ / isSameName_ / najdiDuplicity_
// (jádro dedupikace a hygieny dat – existující čisté funkce, dosud bez testů)
// ---------------------------------------------------------------------------

test('jeVycpavka_: rozpozná obecné „vycpávkové" názvy bez vlastního jména', () => {
  assert.equal(r.jeVycpavka_('Kulturní akce'), true);
  assert.equal(r.jeVycpavka_('Víkendová akce'), true);
  assert.equal(r.jeVycpavka_('Letní akce'), true);
  assert.equal(r.jeVycpavka_('Vícedenní akce'), true);
});

test('jeVycpavka_: konkrétní název akce (má vlastní jméno) není vycpávka', () => {
  assert.equal(r.jeVycpavka_('Balkan Night: Fanfare Ciocărlia'), false);
  assert.equal(r.jeVycpavka_('35. Mezinárodní kytarový festival Brno'), false);
});

test('jeVycpavka_: prázdný/null název → false, nepadá', () => {
  assert.equal(r.jeVycpavka_(''), false);
  assert.equal(r.jeVycpavka_(null), false);
  assert.equal(r.jeVycpavka_(undefined), false);
});

test('normNazev_: odstraní diakritiku, čísla i interpunkci, sjednotí mezery', () => {
  assert.equal(r.normNazev_('35. Mezinárodní kytarový festival!'), 'mezinarodni kytarovy festival');
  assert.equal(r.normNazev_('Šlechta na cestách'), 'slechta na cestach');
  assert.equal(r.normNazev_('  Hodně   mezer  '), 'hodne mezer');
});

test('nazevTokens_: jen slova od 3 znaků, jako množina (klíče objektu)', () => {
  const t = r.nazevTokens_('Já a Ty na Hradě');
  assert.deepEqual(Object.keys(t), ['hrade']);   // „já/a/ty/na“ mají všechna < 3 znaky
});

test('isSameName_: podmnožina tokenů = stejná akce (zkrácený název)', () => {
  const a = r.nazevTokens_('Balkan Night Maraton hudby');
  const b = r.nazevTokens_('Balkan Night');
  assert.equal(r.isSameName_(a, b), true);
});

test('isSameName_: 3+ společných slov = stejná akce, i když žádná není podmnožinou druhé', () => {
  const a = r.nazevTokens_('Letní shakespearovské slavnosti Špilberk Brno');
  const b = r.nazevTokens_('Shakespearovské slavnosti Špilberk zahradní verze');
  assert.equal(r.isSameName_(a, b), true);
});

test('isSameName_: jen 1 společné slovo (a není podmnožina) = různé akce', () => {
  const a = r.nazevTokens_('Festival Uprostřed léto');
  const b = r.nazevTokens_('Festival planet Brno');
  assert.equal(r.isSameName_(a, b), false);
});

test('isSameName_: prázdné tokeny (žádné slovo 3+ znaky) nikdy neshodují', () => {
  assert.equal(r.isSameName_({}, r.nazevTokens_('Cokoli')), false);
});

// v3.35: stopwords + poměrový práh – viz BACKLOG.md, "Balkan Soirée" vs. "Balkan
// Night" (sdílená jen brandingová slova série "Maraton hudby", jinak různí umělci).

test('isSameName_: sdílená jen brandingová slova série ("maraton hudby") u jinak odlišných umělců = různé akce', () => {
  const a = r.nazevTokens_('Balkan Soirée – Dunja Knebl & Xanthoula Dakovanou (Maraton hudby)');
  const b = r.nazevTokens_('Balkan Night: Fanfare Ciocărlia + Džambo Aguševi Orchestra – Maraton hudby');
  assert.equal(r.isSameName_(a, b), false);
});

/** Minimální řádek AKCE pro najdiDuplicity_: jen sloupce, které funkce čte. */
function akceRadek({ nazev = '', profil = 'Brno', datumOd = '3. 8. 2026' } = {}) {
  const row = new Array(25).fill('');
  row[1] = datumOd; row[4] = nazev; row[24] = profil;
  return row;
}

test('najdiDuplicity_: druhý výskyt téhož názvu (stejný profil+den) je duplicita', () => {
  const data = [
    akceRadek({ nazev: 'Balkan Night' }),
    akceRadek({ nazev: 'Balkan Night' }),
  ];
  const dup = r.najdiDuplicity_(data);
  assert.equal(dup.length, 1);
  assert.equal(dup[0].keptRow, 2);   // první výskyt = řádek 2 (index 0 + 2)
  assert.equal(dup[0].rowNum, 3);    // druhý výskyt = řádek 3
});

test('v3.67: najdiDuplicity_ – konkrétní akce v sérii (za pomlčkou i v závorce) se sérií NENÍ duplicita', () => {
  // Falešné poplachy samotestu 22. 11. 2026 (NÁVRH DUPLICIT, ručně zamítnuto).
  const zaPomlckou = [
    akceRadek({ nazev: 'Kulturní léto na Poděbradech', datumOd: '7. 8. 2026' }),
    akceRadek({ nazev: 'Pražský výběr tribute – Kulturní léto na Poděbradech', datumOd: '7. 8. 2026' }),
  ];
  assert.equal(r.najdiDuplicity_(zaPomlckou).length, 0);
  const vZavorce = [
    akceRadek({ nazev: 'Vánoce Brno 2026', datumOd: '13. 11. 2026' }),
    akceRadek({ nazev: 'LUCIE – koncert (Vánoce Brno)', datumOd: '13. 11. 2026' }),
  ];
  assert.equal(r.najdiDuplicity_(vZavorce).length, 0);
});

test('v3.67: najdiDuplicity_ – série na začátku názvu s popisem za pomlčkou je pořád duplicita', () => {
  const data = [
    akceRadek({ nazev: 'Vánoce Brno 2026', datumOd: '13. 11. 2026' }),
    akceRadek({ nazev: 'Vánoce Brno 2026 – trhy na Zelném trhu', datumOd: '13. 11. 2026' }),
  ];
  assert.equal(r.najdiDuplicity_(data).length, 1, 'pojistka série nesmí potlačit skutečnou duplicitu');
});

test('najdiDuplicity_: stejný název, ale jiný profil → NENÍ duplicita', () => {
  const data = [
    akceRadek({ nazev: 'Balkan Night', profil: 'Brno' }),
    akceRadek({ nazev: 'Balkan Night', profil: 'Ostrava' }),
  ];
  assert.equal(r.najdiDuplicity_(data).length, 0);
});

test('najdiDuplicity_: stejný název, ale jiný den → NENÍ duplicita', () => {
  const data = [
    akceRadek({ nazev: 'Balkan Night', datumOd: '3. 8. 2026' }),
    akceRadek({ nazev: 'Balkan Night', datumOd: '10. 8. 2026' }),
  ];
  assert.equal(r.najdiDuplicity_(data).length, 0);
});

// v3.34: tolerance ±2 dny v datu – viz BACKLOG.md, případ "Light Up Tugendhat"
// (dva zdroje popsaly tutéž akci s datem_od posunutým o 1 den, 6.8. vs. 7.8.2026,
// takže přesná shoda data duplicitu přehlédla i při shodném/podobném názvu).

test('najdiDuplicity_: stejný název/profil, datum posunuté o 1 den → JE duplicita (tolerance ±2 dny)', () => {
  const data = [
    akceRadek({ nazev: 'Light Up Tugendhat', datumOd: '6. 8. 2026' }),
    akceRadek({ nazev: 'Light Up Tugendhat – 25 let UNESCO (součást Maratonu hudby)', datumOd: '7. 8. 2026' }),
  ];
  const dup = r.najdiDuplicity_(data);
  assert.equal(dup.length, 1);
  assert.equal(dup[0].keptRow, 2);
  assert.equal(dup[0].rowNum, 3);
});

test('najdiDuplicity_: stejný název, datum přesně na hraně okna (2 dny) → JE duplicita', () => {
  const data = [
    akceRadek({ nazev: 'Balkan Night', datumOd: '3. 8. 2026' }),
    akceRadek({ nazev: 'Balkan Night', datumOd: '5. 8. 2026' }),
  ];
  assert.equal(r.najdiDuplicity_(data).length, 1);
});

test('najdiDuplicity_: stejný název, datum těsně za oknem (3 dny) → NENÍ duplicita', () => {
  const data = [
    akceRadek({ nazev: 'Balkan Night', datumOd: '3. 8. 2026' }),
    akceRadek({ nazev: 'Balkan Night', datumOd: '6. 8. 2026' }),
  ];
  assert.equal(r.najdiDuplicity_(data).length, 0);
});

test('najdiDuplicity_: stejný název, blízké datum (1 den), ale jiný profil → NENÍ duplicita', () => {
  const data = [
    akceRadek({ nazev: 'Light Up Tugendhat', datumOd: '6. 8. 2026', profil: 'Brno' }),
    akceRadek({ nazev: 'Light Up Tugendhat', datumOd: '7. 8. 2026', profil: 'Ostrava' }),
  ];
  assert.equal(r.najdiDuplicity_(data).length, 0);
});

test('najdiDuplicity_: stejný název/profil, ale termín o měsíc jinam (jiný běh akce) → NENÍ duplicita', () => {
  // Zrcadlí reálný případ "Light Up Tugendhat" 7.-9. 9. 2026 vs. 7.-9. 8. 2026 –
  // stejná akce/místo, ale skutečně jiný termín, ne duplicitní zápis.
  const data = [
    akceRadek({ nazev: 'Light Up Tugendhat', datumOd: '7. 8. 2026' }),
    akceRadek({ nazev: 'Light Up Tugendhat', datumOd: '7. 9. 2026' }),
  ];
  assert.equal(r.najdiDuplicity_(data).length, 0);
});

// v3.35: stopwords + poměrový práh (isSameName_) – oba nové případy zrcadlí
// reálná chybná sloučení nalezená na produkci po nasazení v3.34 (viz BACKLOG.md).

test('najdiDuplicity_: různí umělci sdílející jen "Maraton hudby" branding → NENÍ duplicita', () => {
  const data = [
    akceRadek({ nazev: 'Balkan Soirée – Dunja Knebl & Xanthoula Dakovanou (Maraton hudby)', datumOd: '9. 8. 2026' }),
    akceRadek({ nazev: 'Balkan Night: Fanfare Ciocărlia + Džambo Aguševi Orchestra – Maraton hudby', datumOd: '7. 8. 2026' }),
  ];
  assert.equal(r.najdiDuplicity_(data).length, 0);
});

test('najdiDuplicity_: denní seriál se stejným obecným názvem (různé dny) → NENÍ duplicita', () => {
  const data = [
    akceRadek({ nazev: 'Letní kulturní program Ostrava', datumOd: '2. 8. 2026', profil: 'Ostrava' }),
    akceRadek({ nazev: 'Letní kulturní program Ostrava', datumOd: '8. 8. 2026', profil: 'Ostrava' }),
    akceRadek({ nazev: 'Letní kulturní program Ostrava', datumOd: '12. 8. 2026', profil: 'Ostrava' }),
    akceRadek({ nazev: 'Letní kulturní program Ostrava', datumOd: '13. 8. 2026', profil: 'Ostrava' }),
    akceRadek({ nazev: 'Letní kulturní program Ostrava', datumOd: '16. 8. 2026', profil: 'Ostrava' }),
  ];
  assert.equal(r.najdiDuplicity_(data).length, 0);
});

// v3.36: normNazev_/nazevTokens_ maže číslice úplně, takže denní seriál se
// SKUTEČNÝM formátem produkčního názvu ("… – N. srpna") měl po stopwords
// filtru na obou stranách identickou sadu tokenů {ostrava, srpna} – shoda
// procházela přes podmnožinovou větev (100 % z definice), která poměrový
// práh z v3.35 úplně obchází. denZeSerie_/ruznyDenSerie_ čte číslo dne
// PŘED normalizací (dokud číslice ještě nejsou smazané) jako samostatnou
// ranou kontrolu, viz BACKLOG.md.

test('najdiDuplicity_: denní seriál se SKUTEČNÝM formátem názvu z produkce ("– N. srpna") → NENÍ duplicita', () => {
  const data = [
    akceRadek({ nazev: 'Letní kulturní program Ostrava – 12. srpna', datumOd: '12. 8. 2026', profil: 'Ostrava' }),
    akceRadek({ nazev: 'Letní kulturní program Ostrava – 13. srpna', datumOd: '13. 8. 2026', profil: 'Ostrava' }),
  ];
  assert.equal(r.najdiDuplicity_(data).length, 0);
});

test('denZeSerie_: rozpozná "N. měsíc" v názvu, "25 let" (bez tečky/měsíce hned po čísle) nespustí', () => {
  assert.equal(r.denZeSerie_('Letní kulturní program Ostrava – 13. srpna'), 13);
  assert.equal(r.denZeSerie_('Light Up Tugendhat – 25 let UNESCO (součást Maratonu hudby)'), null);
  assert.equal(r.denZeSerie_('Balkan Night: Fanfare Ciocărlia'), null);
});

test('ruznyDenSerie_: stejné číslo dne (2× stejný den) → false, neblokuje skutečnou shodu', () => {
  assert.equal(r.ruznyDenSerie_(
    'Letní kulturní program Ostrava – 13. srpna',
    'Letní kulturní program Ostrava – 13. srpna'
  ), false);
});

test('najdiDuplicity_: mírně odlišné znění stejné akce se chytí (fuzzy shoda přes tokeny)', () => {
  const data = [
    akceRadek({ nazev: 'Balkan Night: Fanfare Ciocărlia + Džambo Aguševi Orchestra' }),
    akceRadek({ nazev: 'Balkan Night na Špilberku – Fanfare Ciocărlia' }),
  ];
  assert.equal(r.najdiDuplicity_(data).length, 1);
});

test('najdiDuplicity_: řádek bez názvu se ignoruje (nepadá, není falešná duplicita)', () => {
  const data = [akceRadek({ nazev: '' }), akceRadek({ nazev: '' })];
  assert.equal(r.najdiDuplicity_(data).length, 0);
});

test('najdiDuplicity_: tři různé akce ve stejný den = žádná duplicita', () => {
  const data = [
    akceRadek({ nazev: 'Festival planet Brno' }),
    akceRadek({ nazev: 'Léto na Zelňáku' }),
    akceRadek({ nazev: 'Výstava Fotografie' }),
  ];
  assert.equal(r.najdiDuplicity_(data).length, 0);
});

// ---------------------------------------------------------------------------
// v3.12: BUG „Tue Aug 04 2026 00:00:00 GMT…" – readOznaceni_ nepoužívala
// cellText_ pro sloupec Datum označení (stejný vzorec jako bug v3.8)
// ---------------------------------------------------------------------------

test('BUG v3.12: readOznaceni_ čte datum přes cellText_, ne přes syrové String(Date)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const zdroj = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'kulturni_radar.gs'), 'utf8');
  const start = zdroj.indexOf('function readOznaceni_');
  const end = zdroj.indexOf('\n}', start);
  const telo = zdroj.slice(start, end);
  assert.ok(telo.includes('datum: cellText_(r[2])'), 'datum se čte přes cellText_');
  assert.ok(!/datum:\s*String\(r\[2\]/.test(telo), 'žádná regrese na syrové String(r[2])');
});

// ---------------------------------------------------------------------------
// parseEvents_ – záchranný parser textové odpovědi modelu (fallback, když
// model navzdory instrukcím nezavolá nástroj report_events strukturovaně).
// V provozu se spouští zřídka, ale právě proto je důležité mít ho testovaný –
// je to jediné místo, které chytá skutečně pokažené/nedokončené odpovědi AI.
// ---------------------------------------------------------------------------

const AKCE_MINI = '{"id":"2026-08-06-test","datum_od":"6. 8. 2026","nazev":"Test akce","misto":"Sál","obec":"Brno","kategorie":"koncerty","stav":"potvrzeno"}';

test('parseEvents_: čisté validní JSON pole se naparsuje přímo', () => {
  const text = '[' + AKCE_MINI + ']';
  const ev = r.parseEvents_(text);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].nazev, 'Test akce');
});

test('parseEvents_: prázdné pole [] je platný výsledek (0 akcí), ne selhání', () => {
  const ev = r.parseEvents_('[]');
  assert.ok(Array.isArray(ev));
  assert.equal(ev.length, 0);
});

test('parseEvents_: markdown ```json ohraničení se odstraní', () => {
  const text = '```json\n[' + AKCE_MINI + ']\n```';
  const ev = r.parseEvents_(text);
  assert.equal(ev.length, 1);
});

test('parseEvents_: komentář modelu před i za polem se ignoruje', () => {
  const text = 'Zde jsou nalezené akce:\n[' + AKCE_MINI + ']\nDoufám, že to pomůže!';
  const ev = r.parseEvents_(text);
  assert.equal(ev.length, 1);
});

test('parseEvents_: čárka navíc před ] nebo } se opraví (běžná chyba modelů)', () => {
  const text = '[' + AKCE_MINI.slice(0, -1) + ',},]';   // čárka před } i před ]
  const ev = r.parseEvents_(text);
  assert.equal(ev.length, 1);
});

test('parseEvents_: syrové konce řádků uvnitř textové hodnoty se sanitizují', () => {
  const rozbite = '[{"id":"x","datum_od":"6. 8. 2026","nazev":"Akce s\nnovým řádkem",' +
    '"misto":"Sál","obec":"Brno","kategorie":"koncerty","stav":"potvrzeno"}]';
  const ev = r.parseEvents_(rozbite);
  assert.equal(ev.length, 1);
  assert.ok(ev[0].nazev.includes('Akce s'));
});

test('parseEvents_: pause_turn restart – model vypíše pole dvakrát, vyhraje POSLEDNÍ kompletní', () => {
  const nedokoncene = '[{"id":"stary","nazev":"Neúplný pokus","datum_od":"';   // uťaté uprostřed
  const kompletni = '[' + AKCE_MINI + ']';
  const text = nedokoncene + '\n\n' + kompletni;
  const ev = r.parseEvents_(text);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].nazev, 'Test akce');   // ne "Neúplný pokus"
});

test('parseEvents_: useknutá odpověď (max_tokens) – zachrání kompletní záznamy, zahodí rozbitý poslední', () => {
  const druhaAkce = '{"id":"2026-08-07-x","datum_od":"7. 8. 2026","nazev":"Druhá akce",' +
    '"misto":"Y","obec":"Brno","kategorie":"divadlo","stav":"potvrzeno"}';
  const utata = '{"id":"2026-08-08-y","datum_od":"8. 8. 2026","nazev":"Uťatá tře';   // konec chybí
  const text = '[' + AKCE_MINI + ',' + druhaAkce + ',' + utata;   // bez uzavírací ] i }
  const ev = r.parseEvents_(text);
  assert.equal(ev.length, 2, 'zachrání jen 2 kompletní záznamy, uťatý třetí zahodí');
  assert.equal(ev[1].nazev, 'Druhá akce');
});

test('parseEvents_: žádná otevírací [ v textu → null (ne pád)', () => {
  assert.equal(r.parseEvents_('Omlouvám se, nic jsem nenašel.'), null);
});

test('parseEvents_: prázdný/undefined vstup → null', () => {
  assert.equal(r.parseEvents_(''), null);
  assert.equal(r.parseEvents_(undefined), null);
  assert.equal(r.parseEvents_(null), null);
});

test('parseEvents_: zcela nezáchranný text (jen otevírací [, nic rozumného za ní) → null', () => {
  assert.equal(r.parseEvents_('text [ dalsi text bez zavorky nebo objektu'), null);
});

test('parseEvents_: víc akcí v poli se zachová v pořadí', () => {
  const b = '{"id":"b","datum_od":"7. 8. 2026","nazev":"B","misto":"X","obec":"Brno","kategorie":"divadlo","stav":"potvrzeno"}';
  const ev = r.parseEvents_('[' + AKCE_MINI + ',' + b + ']');
  assert.equal(ev.length, 2);
  assert.equal(ev[0].nazev, 'Test akce');
  assert.equal(ev[1].nazev, 'B');
});

// ---------------------------------------------------------------------------
// eventToRow_ – mapování akce z API na řádek tabulky AKCE (sloupce A–V)
// ---------------------------------------------------------------------------

test('eventToRow_: kompletní akce se namapuje na 22 sloupců ve správném pořadí', () => {
  const ev = {
    id: 'x', datum_od: '6. 8. 2026', datum_do: '', cas: '20:00', nazev: 'Test',
    misto: 'Sál', obec: 'Brno', dojezd: '10 min', kategorie: 'koncerty',
    podkategorie: '', cena: 'zdarma', popis: 'Popis', skore: 8, stav: 'potvrzeno',
    primarni_zdroj: 'web', url: 'https://x.cz', dalsi_zdroj: '', poznamka: '',
  };
  const row = r.eventToRow_(ev, '4. 8. 2026');
  assert.equal(row.length, 22);
  assert.equal(row[0], 'x');
  assert.equal(row[4], 'Test');
  assert.equal(row[13], 'potvrzeno');
  assert.equal(row[16], '4. 8. 2026');   // Q: První nález = injektované "today"
  assert.equal(row[17], '4. 8. 2026');   // R: Poslední kontrola
});

test('eventToRow_: chybějící stav dostane výchozí "potvrzeno"; chybějící pole prázdný řetězec', () => {
  const row = r.eventToRow_({ id: 'x', nazev: 'Test' }, '4. 8. 2026');
  assert.equal(row[13], 'potvrzeno');
  assert.equal(row[1], '');    // datum_od chybí → ''
  assert.equal(row[7], '');    // dojezd chybí → ''
});

test('eventToRow_: nová akce vždy start "NE"/"NE" pro Novinka/Změna (upsert je pak přepíše)', () => {
  const row = r.eventToRow_({ id: 'x' }, '4. 8. 2026');
  assert.equal(row[14], 'NE');
  assert.equal(row[15], 'NE');
});

test('eventToRow_: pole podkategorií (nový AI výstup) se do sloupce J spojí středníkem', () => {
  const row = r.eventToRow_({ id: 'x', podkategorie: ['jazz/blues', 'klasika'] }, '4. 8. 2026');
  assert.equal(row[9], 'jazz/blues;klasika');
});

test('eventToRow_: prázdné pole podkategorií → prázdný sloupec J', () => {
  const row = r.eventToRow_({ id: 'x', podkategorie: [] }, '4. 8. 2026');
  assert.equal(row[9], '');
});

// ---------------------------------------------------------------------------
// v3.28: Podkategorie – folklorniRegion_ (programový region) a
// vypoctiPodkategorii_ (validace sloupce J proti PODKATEGORIE_SLOVNIK)
// ---------------------------------------------------------------------------

test('folklorniRegion_: Brno → Slovácko/Podluží', () => {
  assert.equal(r.folklorniRegion_('Brno'), 'Slovácko/Podluží');
});

test('folklorniRegion_: Zlín → Valašsko/Luhačovicko', () => {
  assert.equal(r.folklorniRegion_('Zlín'), 'Valašsko/Luhačovicko');
});

test('folklorniRegion_: Olomouc → Haná', () => {
  assert.equal(r.folklorniRegion_('Olomouc'), 'Haná');
});

test('folklorniRegion_: neznámý/prázdný profil → "jiný region"', () => {
  assert.equal(r.folklorniRegion_('Znojmo'), 'jiný region');
  assert.equal(r.folklorniRegion_(''), 'jiný region');
});

test('folklorniRegion_: case-insensitive a netrimované mezery (norm_)', () => {
  assert.equal(r.folklorniRegion_('brno'), 'Slovácko/Podluží');
  assert.equal(r.folklorniRegion_('  ZLÍN  '), 'Valašsko/Luhačovicko');
});

test('vypoctiPodkategorii_: platné hodnoty ze sloupce J (středníkem oddělené) projdou', () => {
  const out = r.vypoctiPodkategorii_(['koncerty'], 'jazz/blues; klasika', 'Praha');
  shodneNapricRealmy(out.sort(), ['jazz/blues', 'klasika']);
});

test('vypoctiPodkategorii_: legacy volný text mimo slovník (ověření 20. 8. 2026) se tiše zahodí', () => {
  const out = r.vypoctiPodkategorii_(
    ['festivaly'], 'brazilský karneval, samba, capoeira, gastronomie, taneční show', 'Brno');
  shodneNapricRealmy(out, []);
});

test('vypoctiPodkategorii_: částečně platný text – jen platné hodnoty projdou, zbytek se zahodí', () => {
  const out = r.vypoctiPodkategorii_(['koncerty'], 'klasika;Trautenberk;MIG 21', 'Brno');
  shodneNapricRealmy(out, ['klasika']);
});

test('vypoctiPodkategorii_: prázdný/chybějící sloupec J → prázdné pole', () => {
  shodneNapricRealmy(r.vypoctiPodkategorii_(['divadlo'], '', 'Praha'), []);
  shodneNapricRealmy(r.vypoctiPodkategorii_(['divadlo'], undefined, 'Praha'), []);
});

test('vypoctiPodkategorii_: kategorie "folklor" → programový region, sloupec J se ignoruje úplně', () => {
  const out = r.vypoctiPodkategorii_(['folklor'], 'cokoliv v J', 'Olomouc');
  shodneNapricRealmy(out, ['Haná']);
});

test('vypoctiPodkategorii_: kombinace folklor + jiná kategorie → jen region (rozhodnutí 20. 8. 2026, ne sjednocení s J)', () => {
  const out = r.vypoctiPodkategorii_(['folklor', 'festivaly'], 'hudební', 'Brno');
  shodneNapricRealmy(out, ['Slovácko/Podluží']);
});

// ---------------------------------------------------------------------------
// v3.14: Souřadnice akcí (Nominatim) – cache + geokódování na pozadí
// ---------------------------------------------------------------------------

test('klicSouradnic_: stejné misto+obec dá stejný klíč bez ohledu na velikost písmen', () => {
  assert.equal(r.klicSouradnic_('Zelný trh', 'Brno'), r.klicSouradnic_('zelný trh', 'BRNO'));
});

test('klicSouradnic_: různá místa dají různý klíč; klíč je vždy neprázdný řetězec', () => {
  assert.notEqual(r.klicSouradnic_('Zelný trh', 'Brno'), r.klicSouradnic_('Špilberk', 'Brno'));
  assert.equal(typeof r.klicSouradnic_('', ''), 'string');
});

test('sestavDotazGeokodovani_: misto+obec spojené čárkou, vždy s „Česko“', () => {
  assert.equal(r.sestavDotazGeokodovani_('Zelný trh', 'Brno'), 'Zelný trh, Brno, Česko');
});

test('sestavDotazGeokodovani_: jen obec (misto chybí) funguje taky', () => {
  assert.equal(r.sestavDotazGeokodovani_('', 'Brno'), 'Brno, Česko');
});

test('sestavDotazGeokodovani_: oboje prázdné → prázdný dotaz (nevolat Nominatim)', () => {
  assert.equal(r.sestavDotazGeokodovani_('', ''), '');
});

test('souradniceMapy_: pole řádků → Map podle klíče', () => {
  const mapa = r.souradniceMapy_([
    { klic: 'brno|zelny trh', lat: 49.19, lng: 16.61 },
    { klic: 'brno|spilberk', lat: 49.195, lng: 16.6 },
  ]);
  assert.equal(mapa.get('brno|zelny trh').lat, 49.19);
  assert.equal(mapa.size, 2);
});

const NOMINATIM_HIT = { code: 200, body: [{ lat: '49.1925', lon: '16.6087', display_name: 'Zelný trh, Brno' }] };
const NOMINATIM_PRAZDNO = { code: 200, body: [] };

test('geocodovatNominatim_: úspěšná shoda vrátí {lat, lng} jako čísla', () => {
  const ctx = nactiRadar({ urlFetch: frontaFetchu([NOMINATIM_HIT]) });
  const v = ctx.geocodovatNominatim_('Zelný trh, Brno, Česko');
  assert.equal(v.lat, 49.1925);
  assert.equal(v.lng, 16.6087);
});

test('geocodovatNominatim_: prázdný výsledek (nejednoznačný/nenalezený text) → null, ne pád', () => {
  const ctx = nactiRadar({ urlFetch: frontaFetchu([NOMINATIM_PRAZDNO]) });
  assert.equal(ctx.geocodovatNominatim_('nesmysl xyz, Česko'), null);
});

test('geocodovatNominatim_: prázdný dotaz → null bez síťového volání', () => {
  const volane = [];
  const ctx = nactiRadar({ urlFetch: frontaFetchu([], volane) });
  assert.equal(ctx.geocodovatNominatim_(''), null);
  assert.equal(volane.length, 0);
});

test('geocodovatNominatim_: výpadek Nominatim (retry z fetchJson_ vyčerpán) → null, ne pád', () => {
  const ctx = nactiRadar({ urlFetch: frontaFetchu(['throw', 'throw']) });
  assert.equal(ctx.geocodovatNominatim_('cokoli, Česko'), null);
});

test('geocodovatNominatim_: v URL je countrycodes=cz a dotaz je escapovaný', () => {
  const volane = [];
  const ctx = nactiRadar({ urlFetch: frontaFetchu([NOMINATIM_HIT], volane) });
  ctx.geocodovatNominatim_('Zelný trh, Brno, Česko');
  assert.ok(volane[0].includes('countrycodes=cz'));
  assert.ok(volane[0].includes(encodeURIComponent('Zelný trh, Brno, Česko')));
});

// ---------------------------------------------------------------------------
// v3.15: explicitní rubrika pro AI skóre (dřív jen "číslo 1–10" bez kritérií –
// viz zpětná vazba/rozhovor 4. 8. 2026 o významu čísla u hvězdičky)
// ---------------------------------------------------------------------------

test('BUG-vylepseni v3.15: prompt pro akce obsahuje konkrétní rubriku skóre, ne jen "číslo 1–10"', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const zdroj = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'kulturni_radar.gs'), 'utf8');
  const start = zdroj.indexOf('function callAnthropic_');
  const end = zdroj.indexOf('\nfunction ', start + 10);
  const telo = zdroj.slice(start, end);
  assert.ok(telo.includes('9–10'), 'rubrika definuje horní pásmo (9–10)');
  assert.ok(telo.includes('1–2'), 'rubrika definuje dolní pásmo (1–2)');
  assert.ok(!/skore = číslo 1–10;/.test(telo), 'starý holý popis bez rubriky už tam nesmí zůstat');
});

test('v3.15: prompt pro místa má taky rubriku skóre, ne jen "(atraktivita pro rodinu)"', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const zdroj = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'kulturni_radar.gs'), 'utf8');
  const start = zdroj.indexOf('function callAnthropicPlaces_');
  const end = zdroj.indexOf('\nfunction ', start + 10);
  const telo = zdroj.slice(start, end);
  assert.ok(telo.includes('9–10'));
  assert.ok(telo.includes('1–2'));
});

// ---------------------------------------------------------------------------
// callAnthropic_ – retry smyčka (pause_turn, end_turn, max_tokens), záchranné
// dovolání, chybové stavy. Dosud netestováno (jediné skutečné síťové jádro),
// teď otestovatelné díky stejnému UrlFetchApp stubu jako weatherFor_/Nominatim.
// ---------------------------------------------------------------------------

const CFG_TEST = { profil: 'Brno', rozsah: '3.–9. 8. 2026', dojezd: '90 min', kategorie: 'vše', maleAkce: 'ano', detske: 'ano' };
const ZDROJE_TEST = [{ nazev: 'Web města', priorita: 'vysoká', url: 'https://brno.cz' }];

function anthropicResp(data, code = 200) { return { code, body: data }; }

const AKCE_REPORT = { id: 'x', datum_od: '6. 8. 2026', nazev: 'Test', misto: 'Sál', obec: 'Brno', kategorie: 'koncerty', stav: 'potvrzeno' };

test('callAnthropic_: chybí ANTHROPIC_API_KEY → chyba hned, žádný síťový dotaz', () => {
  const volane = [];
  const ctx = nactiRadar({ properties: {}, urlFetch: frontaFetchu([], volane) });
  assert.throws(() => ctx.callAnthropic_(CFG_TEST, ZDROJE_TEST, 'denní kontrola'), /ANTHROPIC_API_KEY/);
  assert.equal(volane.length, 0);
});

test('callAnthropic_: model rovnou zavolá report_events → akce se vrátí přímo, 1 dotaz', () => {
  const volane = [];
  const resp = anthropicResp({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'report_events', input: { events: [AKCE_REPORT] } }],
  });
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'test-key' }, urlFetch: frontaFetchu([resp], volane) });
  const events = ctx.callAnthropic_(CFG_TEST, ZDROJE_TEST, 'denní kontrola');
  assert.equal(events.length, 1);
  assert.equal(events[0].nazev, 'Test');
  assert.equal(volane.length, 1);
});

// v3.39: DOPORUCENE_ZDROJE_NAPOVEDA – cílené doporučení konkrétního zdroje
// v promptu pro konkrétní profil (Olomouc), viz BACKLOG.md diagnostika
// 31. 8. 2026 (olomouckadrbna.cz se nikdy nevybral jako primarni_zdroj).

/** Stub UrlFetchApp.fetch, co si navíc pamatuje POSLANÝ payload (na rozdíl
 *  od sdíleného frontaFetchu výš, který zaznamenává jen URL) – potřeba pro
 *  ověření obsahu promptu, ne jen počtu/URL volání. */
function frontaFetchuSPayloadem_(fronta) {
  const zachycene = [];
  const fetch = (url, options) => {
    zachycene.push(options);
    const dalsi = fronta.shift();
    if (dalsi === undefined) throw new Error('Stub: fronta odpovědí je prázdná');
    return { getResponseCode: () => dalsi.code, getContentText: () => JSON.stringify(dalsi.body) };
  };
  fetch.zachycene = zachycene;
  return fetch;
}

test('callAnthropic_: profil Olomouc → prompt obsahuje doporučení olomouckadrbna.cz', () => {
  const resp = anthropicResp({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'report_events', input: { events: [] } }],
  });
  const fetchStub = frontaFetchuSPayloadem_([resp]);
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: fetchStub });
  ctx.callAnthropic_(Object.assign({}, CFG_TEST, { profil: 'Olomouc' }), ZDROJE_TEST, 'sledované město');
  const payload = JSON.parse(fetchStub.zachycene[0].payload);
  assert.match(payload.messages[0].content, /olomouckadrbna\.cz/);
});

test('callAnthropic_: jiný profil (Brno) → prompt NEOBSAHUJE olomouckou nápovědu (zásah je cílený)', () => {
  const resp = anthropicResp({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'report_events', input: { events: [] } }],
  });
  const fetchStub = frontaFetchuSPayloadem_([resp]);
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: fetchStub });
  ctx.callAnthropic_(CFG_TEST, ZDROJE_TEST, 'denní kontrola');   // CFG_TEST.profil === 'Brno'
  const payload = JSON.parse(fetchStub.zachycene[0].payload);
  assert.doesNotMatch(payload.messages[0].content, /olomouckadrbna\.cz/);
});

test('callAnthropic_: pause_turn pokračuje druhým dotazem, report_events přijde až tam', () => {
  const pauza = anthropicResp({ stop_reason: 'pause_turn', content: [{ type: 'text', text: 'hledám dál…' }] });
  const finale = anthropicResp({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'report_events', input: { events: [AKCE_REPORT] } }],
  });
  const volane = [];
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([pauza, finale], volane) });
  const events = ctx.callAnthropic_(CFG_TEST, ZDROJE_TEST, 'denní kontrola');
  assert.equal(events.length, 1);
  assert.equal(volane.length, 2, 'dva dotazy – pauza + pokračování');
});

test('callAnthropic_: end_turn bez nástroje vyžádá odevzdání, uspěje na druhý pokus', () => {
  const bezNastroje = anthropicResp({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tady jsou akce…' }] });
  const finale = anthropicResp({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'report_events', input: { events: [AKCE_REPORT] } }],
  });
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([bezNastroje, finale]) });
  const events = ctx.callAnthropic_(CFG_TEST, ZDROJE_TEST, 'denní kontrola');
  assert.equal(events.length, 1);
});

test('callAnthropic_: max_tokens useknutí – bez nástroje, ale text obsahuje platné JSON pole → zachráněno parseEvents_', () => {
  const utata = anthropicResp({
    stop_reason: 'max_tokens',
    content: [{ type: 'text', text: 'Nalezené akce:\n[' + JSON.stringify(AKCE_REPORT) + ']' }],
  });
  const volane = [];
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([utata], volane) });
  const events = ctx.callAnthropic_(CFG_TEST, ZDROJE_TEST, 'denní kontrola');
  assert.equal(events.length, 1);
  assert.equal(volane.length, 1, 'zachráněno z první odpovědi, žádné další dovolání netřeba');
});

test('callAnthropic_: nerozparsovatelný text → druhé (formátovací) dovolání zachrání JSON', () => {
  const nesrozumitelne = anthropicResp({
    stop_reason: 'stop_sequence',
    content: [{ type: 'text', text: 'Omlouvám se, mám technické potíže s formátem odpovědi.' }],
  });
  const formatovaci = anthropicResp({
    content: [{ type: 'text', text: '[' + JSON.stringify(AKCE_REPORT) + ']' }],
  });
  const volane = [];
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([nesrozumitelne, formatovaci], volane) });
  const events = ctx.callAnthropic_(CFG_TEST, ZDROJE_TEST, 'denní kontrola');
  assert.equal(events.length, 1);
  assert.equal(volane.length, 2, 'hlavní dotaz + formátovací záchrana');
});

test('callAnthropic_: selže i formátovací dovolání → vyhodí chybu, ne pád na undefined', () => {
  const nesrozumitelne = anthropicResp({ stop_reason: 'stop_sequence', content: [{ type: 'text', text: 'nic použitelného' }] });
  const formatovaciTakySelze = anthropicResp({ content: [{ type: 'text', text: 'pořád nic' }] });
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([nesrozumitelne, formatovaciTakySelze]) });
  assert.throws(() => ctx.callAnthropic_(CFG_TEST, ZDROJE_TEST, 'denní kontrola'), /nepodařilo naparsovat/);
});

test('callAnthropic_: HTTP chyba (ne 200) vyhodí čitelnou chybu hned, bez další smyčky', () => {
  const chyba = anthropicResp({ error: { message: 'overloaded' } }, 529);
  const volane = [];
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([chyba], volane) });
  assert.throws(() => ctx.callAnthropic_(CFG_TEST, ZDROJE_TEST, 'denní kontrola'), /529/);
  assert.equal(volane.length, 1, 'na HTTP chybu se nezkouší další pokus');
});

test('callAnthropic_: prázdný seznam akcí ([]) je platný výsledek, ne chyba', () => {
  const prazdne = anthropicResp({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'report_events', input: { events: [] } }],
  });
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([prazdne]) });
  const events = ctx.callAnthropic_(CFG_TEST, ZDROJE_TEST, 'denní kontrola');
  assert.ok(Array.isArray(events));
  assert.equal(events.length, 0);
});

// ---------------------------------------------------------------------------
// v3.27: Haiku experiment (měření kvality 20.–27. 8. 2026) – jen 'denní
// kontrola' běží na Haiku, všechno ostatní zůstává na Sonnetu.
// ---------------------------------------------------------------------------

test('v3.47: vyberModelProKontrolu_ – všechny typy běhů na Sonnet 5.5 (Haiku pro denní kontrolu ukončen)', () => {
  const ctx = nactiRadar({});
  ['denní kontrola', 'mimořádná kontrola', 'mimořádná kontrola (menu)', 'sledované město',
    'osobní hledání (Vojta)', 'email-tip'].forEach(typ => {
    assert.equal(ctx.vyberModelProKontrolu_(typ), 'claude-sonnet-5-5', typ);
  });
});

function frontaFetchuSPayloadem(fronta, payloady = []) {
  return (url, options) => {
    payloady.push(JSON.parse(options.payload));
    const dalsi = fronta.shift();
    if (dalsi === undefined) throw new Error('Stub: fronta odpovědí je prázdná');
    return { getResponseCode: () => dalsi.code, getContentText: () => JSON.stringify(dalsi.body) };
  };
}

test('v3.47: callAnthropic_: "denní kontrola" pošle v payloadu model claude-sonnet-5-5', () => {
  const resp = anthropicResp({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'report_events', input: { events: [AKCE_REPORT] } }],
  });
  const payloady = [];
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchuSPayloadem([resp], payloady) });
  ctx.callAnthropic_(CFG_TEST, ZDROJE_TEST, 'denní kontrola');
  assert.equal(payloady[0].model, 'claude-sonnet-5-5');
});

test('v3.47: callAnthropic_: "mimořádná kontrola" pošle v payloadu model claude-sonnet-5-5', () => {
  const resp = anthropicResp({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'report_events', input: { events: [AKCE_REPORT] } }],
  });
  const payloady = [];
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchuSPayloadem([resp], payloady) });
  ctx.callAnthropic_(CFG_TEST, ZDROJE_TEST, 'mimořádná kontrola');
  assert.equal(payloady[0].model, 'claude-sonnet-5-5');
});

test('logKontrola_: zapíše skutečně použitý model, ne globální konstantu', () => {
  const ss = fakeSpreadsheet({ KONTROLY: [[]] });
  const stats = { total: 5, nove: 1, zmenene: 0, zrusene: 0, bezZmeny: 4 };
  const ctx = nactiRadar({});
  ctx.logKontrola_(ss, 'denní kontrola', CFG_TEST, stats, 2, 'claude-haiku-4-5');
  const kontroly = ss.getSheetByName('KONTROLY');
  assert.match(kontroly.rows[1][10], /claude-haiku-4-5/);
  assert.doesNotMatch(kontroly.rows[1][10], /claude-sonnet-4-6/);
});

// ---------------------------------------------------------------------------
// v3.29: callAnthropicEmailTip_ – ověření jednoho e-mailového tipu (jiný
// prompt než callAnthropic_, ale sdílená retry smyčka volatAnthropicSTool_)
// ---------------------------------------------------------------------------

const EMAIL_TIP_TEXT_TEST = 'Zítra je v parku jarmark od 10 do 18 hodin.';

test('callAnthropicEmailTip_: chybí ANTHROPIC_API_KEY → chyba hned, žádný síťový dotaz', () => {
  const volane = [];
  const ctx = nactiRadar({ properties: {}, urlFetch: frontaFetchu([], volane) });
  assert.throws(() => ctx.callAnthropicEmailTip_(EMAIL_TIP_TEXT_TEST), /ANTHROPIC_API_KEY/);
  assert.equal(volane.length, 0);
});

test('v3.47: callAnthropicEmailTip_: pošle Sonnet 5.5', () => {
  const resp = anthropicResp({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'report_events', input: { events: [AKCE_REPORT] } }],
  });
  const payloady = [];
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchuSPayloadem([resp], payloady) });
  ctx.callAnthropicEmailTip_(EMAIL_TIP_TEXT_TEST);
  assert.equal(payloady[0].model, 'claude-sonnet-5-5');
});

test('callAnthropicEmailTip_: model rovnou zavolá report_events → akce se vrátí přímo', () => {
  const resp = anthropicResp({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'report_events', input: { events: [AKCE_REPORT] } }],
  });
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([resp]) });
  const events = ctx.callAnthropicEmailTip_(EMAIL_TIP_TEXT_TEST);
  assert.equal(events.length, 1);
  assert.equal(events[0].nazev, 'Test');
});

test('callAnthropicEmailTip_: prázdný seznam (events: []) je platný výsledek – "nešlo ověřit", ne chyba', () => {
  const resp = anthropicResp({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'report_events', input: { events: [] } }],
  });
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([resp]) });
  const events = ctx.callAnthropicEmailTip_(EMAIL_TIP_TEXT_TEST);
  assert.ok(Array.isArray(events));
  assert.equal(events.length, 0);
});

test('callAnthropicEmailTip_: system prompt posílá syrový text tipu a instrukci k folkloru/podkategoriím', () => {
  const resp = anthropicResp({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'report_events', input: { events: [] } }],
  });
  const payloady = [];
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchuSPayloadem([resp], payloady) });
  ctx.callAnthropicEmailTip_(EMAIL_TIP_TEXT_TEST);
  assert.match(payloady[0].system, /folklor.*neurčuj/s);
  assert.match(payloady[0].system, /jazz\/blues/);   // slovník podkategorií je součástí promptu
  assert.match(payloady[0].messages[0].content, new RegExp(EMAIL_TIP_TEXT_TEST.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

// ---------------------------------------------------------------------------
// v3.16: Sledovaná města – tiché doplnění dat pro města mimo domácí profil
// ---------------------------------------------------------------------------

test('cfgProMesto_: přepíše jen profil, ostatní kritéria (dojezd, horizont…) beze změny', () => {
  const zaklad = { profil: 'Brno', dojezd: '90 min', horizont: '2 týdny', kategorie: 'vše', maleAkce: 'ano', detske: 'ano' };
  const cfg = r.cfgProMesto_(zaklad, 'Znojmo');
  assert.equal(cfg.profil, 'Znojmo');
  assert.equal(cfg.dojezd, '90 min');
  assert.equal(cfg.horizont, '2 týdny');
  assert.equal(cfg.maleAkce, 'ano');
});

test('cfgProMesto_: nemutuje původní zakladniCfg objekt (nový objekt pokaždé)', () => {
  const zaklad = { profil: 'Brno', dojezd: '90 min' };
  const cfg1 = r.cfgProMesto_(zaklad, 'Praha');
  const cfg2 = r.cfgProMesto_(zaklad, 'Plzeň');
  assert.equal(zaklad.profil, 'Brno', 'původní objekt zůstal nedotčený');
  assert.equal(cfg1.profil, 'Praha');
  assert.equal(cfg2.profil, 'Plzeň');
});

// ---------------------------------------------------------------------------
// v3.18: BUG oprava - zpracovatSledovanaMesta přeskakuje dnes už hotová města
// (dřív začínalo pokaždé od začátku seznamu, druhé spuštění nikdy nepokročilo)
// ---------------------------------------------------------------------------

test('jeDnesJizZpracovano_: dnešní datum → true', () => {
  const dnes = new r.__Date(2026, 7, 5, 14, 0);
  assert.equal(r.jeDnesJizZpracovano_('5. 8. 2026 18:45', dnes), true);
});

test('jeDnesJizZpracovano_: včerejší datum → false (má se zpracovat)', () => {
  const dnes = new r.__Date(2026, 7, 5, 14, 0);
  assert.equal(r.jeDnesJizZpracovano_('4. 8. 2026 20:00', dnes), false);
});

test('jeDnesJizZpracovano_: prázdné/nerozparsovatelné → false (nikdy nezpracováno)', () => {
  const dnes = new r.__Date(2026, 7, 5);
  assert.equal(r.jeDnesJizZpracovano_('', dnes), false);
  assert.equal(r.jeDnesJizZpracovano_(undefined, dnes), false);
});

test('jeDnesJizZpracovano_: přesně půlnoc dneška se počítá jako dnešek (>=, ne >)', () => {
  const dnes = new r.__Date(2026, 7, 5, 23, 0);
  assert.equal(r.jeDnesJizZpracovano_('5. 8. 2026 0:00', dnes), true);
});

/** "Dnes" v českém formátu "d. M. yyyy" (jeDnesJizZpracovano_/parseCzDate_
 *  regex akceptuje 1-2místné den/měsíc bez nutnosti nul navíc) –
 *  zpracovatSledovanaMesta nemá injektované "dnes" (stejně jako
 *  sendUserNotifications_), používá reálné new Date(). */
function dnesCz_() {
  const d = new Date();
  return d.getDate() + '. ' + (d.getMonth() + 1) + '. ' + d.getFullYear();
}

// ---------------------------------------------------------------------------
// v3.38: serazenaSledovanaMesta_ – řazení podle stáří poslední kontroly
// (oprava mezery, kdy město na konci seznamu SLEDOVANÁ MĚSTA se nemuselo
// dostat na řadu nikdy – jeDnesJizZpracovano_ nepomáhá napříč RŮZNÝMI dny,
// viz BACKLOG.md, diagnostika 31. 8. 2026: Třinec 0 běhů za 11 dní).
// ---------------------------------------------------------------------------

test('serazenaSledovanaMesta_: seřadí města podle stáří poslední kontroly, nejstarší první', () => {
  const kontroly = new Map([
    [r.norm_('Olomouc'), '30. 8. 2026'],
    [r.norm_('Plzeň'), '20. 8. 2026'],
    [r.norm_('Třinec'), '5. 8. 2026'],
  ]);
  const serazene = r.serazenaSledovanaMesta_(['Olomouc', 'Plzeň', 'Třinec'], kontroly);
  shodneNapricRealmy(serazene, ['Třinec', 'Plzeň', 'Olomouc']);
});

test('serazenaSledovanaMesta_: nikdy nekontrolované město (chybí v mapě) se řadí úplně první', () => {
  const kontroly = new Map([
    [r.norm_('Olomouc'), '30. 8. 2026'],
    [r.norm_('Plzeň'), '20. 8. 2026'],
    // 'Třinec' v mapě vůbec není – nikdy nekontrolováno
  ]);
  const serazene = r.serazenaSledovanaMesta_(['Olomouc', 'Plzeň', 'Třinec'], kontroly);
  shodneNapricRealmy(serazene, ['Třinec', 'Plzeň', 'Olomouc']);
});

test('serazenaSledovanaMesta_: nerozparsovatelný text v mapě se chová jako nikdy nekontrolované', () => {
  const kontroly = new Map([
    [r.norm_('Olomouc'), '30. 8. 2026'],
    [r.norm_('Plzeň'), ''],   // prázdný text, jako u profilu bez historie v LOKALITY
  ]);
  const serazene = r.serazenaSledovanaMesta_(['Olomouc', 'Plzeň'], kontroly);
  shodneNapricRealmy(serazene, ['Plzeň', 'Olomouc']);
});

test('serazenaSledovanaMesta_: nemutuje vstupní pole', () => {
  const puvodni = ['Olomouc', 'Plzeň'];
  const kontroly = new Map([[r.norm_('Olomouc'), '1. 8. 2026'], [r.norm_('Plzeň'), '2. 8. 2026']]);
  r.serazenaSledovanaMesta_(puvodni, kontroly);
  shodneNapricRealmy(puvodni, ['Olomouc', 'Plzeň'], 'původní pole se nezměnilo');
});

test('v3.56 (testovací dluh, krok 2 auditu): zpracovatSledovanaMesta – přeskočí dnes už zpracované město, AI se zavolá jen pro nezpracované', () => {
  // Regresní test na WIRING orchestrátoru (ne jen na jeDnesJizZpracovano_
  // samotné výš) – i kdyby se pure funkce kdykoli v budoucnu porouchala
  // jinak, tenhle test ověřuje, že se skip logika ve smyčce SKUTEČNĚ volá
  // a ovlivňuje, jestli se AI zavolá, ne jen že existuje.
  const volaneUrl = [];
  const ctx = nactiRadar({
    properties: { ANTHROPIC_API_KEY: 'test-key' },
    urlFetch: frontaFetchu([anthropicResp({
      stop_reason: 'tool_use',
      content: [{ type: 'tool_use', name: 'report_events', input: { events: [] } }],
    })], volaneUrl),
  });
  ctx.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) };

  const ss = fakeSpreadsheet({
    'KRITÉRIA': fakeKriteria_({ B2: 'Brno', B3: '90 min', B4: '2', B5: 'vše', B6: 'ano', B7: 'ano' }),
    'SLEDOVANÁ MĚSTA': new MemSheet([['Město'], ['Praha'], ['Ostrava']]),
    // Praha: sloupec H (poslední kontrola) = dnešek → má se PŘESKOČIT.
    // Ostrava: sloupec H prázdný → nikdy nezpracována → má se ZPRACOVAT.
    LOKALITY: new MemSheet([
      [], ['id1', 'Praha', '', '', '', '', '', dnesCz_()], ['id2', 'Ostrava', '', '', '', '', '', ''],
    ]),
    ZDROJE: new MemSheet([['Název', 'URL', 'Profil', 'Priorita']]),   // jen hlavička → readSources_ vrátí []
    AKCE: new MemSheet([[]]),
    KONTROLY: new MemSheet([[]]),
  });
  ctx.SpreadsheetApp.getActiveSpreadsheet = () => ss;

  ctx.zpracovatSledovanaMesta();

  assert.equal(volaneUrl.length, 1, 'AI se má zavolat přesně jednou (jen pro Ostravu, ne pro Prahu)');
});

// ---------------------------------------------------------------------------
// v3.51 (#49): rozpočet běhu podle délky města, počasí před smyčkou,
// záznam přerušení do KONTROL. Limit 330 s, minimální odhad města 150 s.
// ---------------------------------------------------------------------------

const S_ = 1000;   // ms v sekundě, ať jsou hranice čitelné

test('v3.51 (#49): smiZacitDalsiMesto_ – první město (nic změřeno) začne při uplynulo 179 s', () => {
  assert.equal(r.smiZacitDalsiMesto_(179 * S_, []), true, '179 + 150 = 329 s < 330 s');
  assert.equal(r.smiZacitDalsiMesto_(0, undefined), true);
});

test('v3.51 (#49): smiZacitDalsiMesto_ – první město (nic změřeno) nezačne při uplynulo 180 s, odhad je 150 s', () => {
  assert.equal(r.smiZacitDalsiMesto_(180 * S_, []), false, '180 + 150 = 330 s, ne méně');
  assert.equal(r.smiZacitDalsiMesto_(400 * S_, []), false);
});

test('v3.51 (#49): smiZacitDalsiMesto_ – hranice limitu 330 s: těsně pod začne, přesně na limitu a nad ne', () => {
  // odhad = nejdelší město 150 s (rovno minimu), uplynulo + 150 s < 330 s
  assert.equal(r.smiZacitDalsiMesto_(179 * S_ + 999, [150 * S_]), true, '329,999 s < 330 s');
  assert.equal(r.smiZacitDalsiMesto_(180 * S_, [150 * S_]), false, 'přesně 330 s už ne (přísně menší)');
  assert.equal(r.smiZacitDalsiMesto_(200 * S_, [150 * S_]), false);
});

test('v3.51 (#49): smiZacitDalsiMesto_ – odhad se bere z nejdelšího dosavadního města', () => {
  const delky = [100 * S_, 200 * S_, 120 * S_];   // nejdelší 200 s
  assert.equal(r.smiZacitDalsiMesto_(129 * S_ + 999, delky), true, '129,999 + 200 < 330');
  assert.equal(r.smiZacitDalsiMesto_(130 * S_, delky), false, '130 + 200 = 330, ne méně');
});

test('v3.51 (#49): smiZacitDalsiMesto_ – odhad je nejméně 150 s i když byla dosavadní města kratší', () => {
  // kdyby se minimum nepoužilo, 180 + 60 = 240 < 330 by začalo
  assert.equal(r.smiZacitDalsiMesto_(180 * S_, [60 * S_]), false);
  assert.equal(r.smiZacitDalsiMesto_(179 * S_, [60 * S_]), true);
});

test('v3.51 (#49): sestavRadekPreruseniSledovanychMest_ – typ, počty a uplynulý čas v řádku', () => {
  const radek = r.sestavRadekPreruseniSledovanychMest_(2, 3, 244800);
  assert.equal(radek.typ, 'sledovaná města přerušena');
  assert.equal(radek.rozsah, 'Zpracováno měst: 2, zbývá: 3');
  assert.match(radek.poznamka, /po 245 s/);
  assert.match(radek.poznamka, /rozpočet 330 s/);
});

/** Spustí zpracovatSledovanaMesta se zadanými městy (všechna nikdy nezpracovaná)
 *  a řízenými hodinami: každé volání AI posune čas o `delkaMestaMs`, počasí o
 *  `delkaPocasiMs`. Vrací {ctx, ss, poradi, volaneAi}. */
function spustitSledovanaMestaSHodinami_(mesta, delkaMestaMs, delkaPocasiMs, extraProps = {}) {
  let cas = 0;
  const poradi = [];
  const odpovedi = mesta.map(() => anthropicResp({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'report_events', input: { events: [] } }],
  }));
  const zaklad = frontaFetchu(odpovedi);
  const ctx = nactiRadar({
    properties: Object.assign({ ANTHROPIC_API_KEY: 'test-key' }, extraProps),
    urlFetch: (url) => { poradi.push('ai'); cas += delkaMestaMs; return zaklad(url); },
  });
  ctx.__Date.now = () => cas;
  ctx.aktualizujPocasi_ = () => { poradi.push('pocasi'); cas += delkaPocasiMs; };
  ctx.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) };
  const ss = fakeSpreadsheet({
    'KRITÉRIA': fakeKriteria_({ B2: 'Brno', B3: '90 min', B4: '2', B5: 'vše', B6: 'ano', B7: 'ano' }),
    'SLEDOVANÁ MĚSTA': new MemSheet([['Město']].concat(mesta.map(m => [m]))),
    LOKALITY: new MemSheet([[]].concat(mesta.map((m, i) => ['id' + i, m, '', '', '', '', '', '']))),
    ZDROJE: new MemSheet([['Název', 'URL', 'Profil', 'Priorita']]),
    AKCE: new MemSheet([[]]),
    KONTROLY: new MemSheet([[]]),
  });
  ctx.SpreadsheetApp.getActiveSpreadsheet = () => ss;
  ctx.zpracovatSledovanaMesta();
  return { ctx, ss, poradi };
}

test('v3.59 (#81): zpracovatSledovanaMesta – počasí se nevolá, rozpočet je celý pro města: při 120 s na město projdou 2 města', () => {
  // dřív (v3.51) počasí 100 s + město 120 s → jen 1 město. Teď: po 1. městě 120 s,
  // 120 + 150 < 330 → 2. město; po něm 240 s, 240 + 150 > 330 → konec.
  const v = spustitSledovanaMestaSHodinami_(['Praha', 'Ostrava', 'Plzeň'], 120 * S_, 100 * S_);
  assert.equal(v.poradi.includes('pocasi'), false, 'počasí má vlastní trigger');
  assert.equal(v.poradi.filter(x => x === 'ai').length, 2, 'propustnost 2 města za běh');
  const kontroly = v.ss.getSheetByName('KONTROLY').rows.filter(rad => rad[1] === 'sledovaná města přerušena');
  assert.equal(kontroly.length, 1, 'právě jeden řádek o přerušení');
  assert.equal(kontroly[0][2], 'Zpracováno měst: 2, zbývá: 1');
});

test('v3.59 (#81): prepocitatPocasi – přepočítá počasí nad aktivní tabulkou a uvolní zámek', () => {
  const ss = fakeSpreadsheet({});
  const ctx = nactiRadar({ ss, zamek: true });
  const volane = [];
  ctx.aktualizujPocasi_ = (t) => { volane.push(t); };
  ctx.prepocitatPocasi();
  assert.equal(volane.length, 1);
  assert.equal(volane[0], ss, 'nad aktivní tabulkou');
  assert.equal(ctx.__zamek.uvolneno, 1);
});

test('v3.59 (#81): prepocitatPocasi – obsazený zámek → počasí se nepřepočítá, zámek se neuvolňuje', () => {
  const ctx = nactiRadar({ ss: fakeSpreadsheet({}), zamek: false });
  const volane = [];
  ctx.aktualizujPocasi_ = () => { volane.push(1); };
  ctx.prepocitatPocasi();
  assert.equal(volane.length, 0);
  assert.equal(ctx.__zamek.uvolneno, 0);
  assert.ok(ctx.__zamek.tryLock[0] >= 30000, 'čeká aspoň 30 s, než to vzdá');
});

test('v3.59 (#81): prepocitatPocasi – výjimka v přepočtu zámek přesto uvolní', () => {
  const ctx = nactiRadar({ ss: fakeSpreadsheet({}), zamek: true });
  ctx.aktualizujPocasi_ = () => { throw new Error('met.no nedostupné'); };
  assert.throws(() => ctx.prepocitatPocasi(), /met.no/);
  assert.equal(ctx.__zamek.uvolneno, 1);
});

// ---------------------------------------------------------------------------
// v3.61 (#81 krok 3, varianta D z #49): záznam o tvrdém ukončení limitem.
// ---------------------------------------------------------------------------

test('v3.61: sHlidanimUkonceni_ – bez značky: běh proběhne, značka existuje jen během běhu, nic se nehlásí', () => {
  const ss = fakeSpreadsheet({ KONTROLY: [[]] });
  const ctx = nactiRadar({ ss, properties: { NOTIFY_EMAIL: 'a@example.com' } });
  let behem = null;
  const vysledek = ctx.sHlidanimUkonceni_(ss, 'TEST', 'test', () => { behem = ctx.__props.BEH_TEST; return 42; });
  assert.equal(vysledek, 42, 'návratová hodnota projde');
  assert.ok(Number(behem) > 0, 'během běhu je značka se startem');
  assert.equal('BEH_TEST' in ctx.__props, false, 'po doběhnutí značka zmizí');
  assert.equal(ss.getSheetByName('KONTROLY').getLastRow(), 1);
  assert.equal(ctx.__odeslaneEmaily.length, 0);
});

test('v3.61: sHlidanimUkonceni_ – značka z předchozího běhu → řádek „běh ukončen limitem“ a notifikace, nový běh proběhne', () => {
  const ss = fakeSpreadsheet({ KONTROLY: [[]] });
  const start = new Date(2026, 10, 19, 10, 0).getTime();
  const ctx = nactiRadar({ ss, properties: { NOTIFY_EMAIL: 'a@example.com', BEH_TEST: String(start) } });
  let probehl = false;
  ctx.sHlidanimUkonceni_(ss, 'TEST', 'sledovaná města', () => { probehl = true; });
  assert.ok(probehl);
  const radek = ss.getSheetByName('KONTROLY').rows[1];
  assert.equal(radek[1], 'běh ukončen limitem');
  assert.equal(radek[2], 'sledovaná města');
  assert.match(radek[10], /^Předchozí běh \(sledovaná města\) začal 19\. ?11\. ?2026 10:00 a nedoběhl/);
  assert.equal(ctx.__odeslaneEmaily.length, 1);
  assert.match(ctx.__odeslaneEmaily[0].predmet, /Běh nedoběhl: sledovaná města/);
  assert.equal('BEH_TEST' in ctx.__props, false);
});

test('v3.61: sHlidanimUkonceni_ – výjimka není tvrdé ukončení: značka se smaže, výjimka projde', () => {
  const ss = fakeSpreadsheet({ KONTROLY: [[]] });
  const ctx = nactiRadar({ ss });
  assert.throws(() => ctx.sHlidanimUkonceni_(ss, 'TEST', 'test', () => { throw new Error('chyba'); }), /chyba/);
  assert.equal('BEH_TEST' in ctx.__props, false, 'příští běh nesmí hlásit falešné tvrdé ukončení');
});

test('v3.61: prepocitatPocasi – nedoběhnutý předchozí přepočet se nahlásí', () => {
  const ss = fakeSpreadsheet({ KONTROLY: [[]] });
  const ctx = nactiRadar({ ss, zamek: true, properties: { BEH_POCASI: String(Date.now() - 400000) } });
  ctx.aktualizujPocasi_ = () => {};
  ctx.prepocitatPocasi();
  assert.equal(ss.getSheetByName('KONTROLY').rows[1][2], 'přepočet počasí');
  assert.equal('BEH_POCASI' in ctx.__props, false);
});

test('v3.61: zpracovatSledovanaMesta – nedoběhnutý předchozí běh se nahlásí, města se pak zpracují', () => {
  const v = spustitSledovanaMestaSHodinami_(['Praha'], 60 * S_, 0, { BEH_SLEDOVANA_MESTA: '1' });
  const radky = v.ss.getSheetByName('KONTROLY').rows.filter(rad => rad[1] === 'běh ukončen limitem');
  assert.equal(radky.length, 1);
  assert.equal(radky[0][2], 'sledovaná města');
  assert.equal(v.poradi.filter(x => x === 'ai').length, 1, 'nový běh normálně zpracuje město');
  assert.equal('BEH_SLEDOVANA_MESTA' in v.ctx.__props, false);
});

test('v3.51 (#49): zpracovatSledovanaMesta – odhad z naměřené délky města: město 170 s zastaví druhé město (s minimem 150 s by začalo)', () => {
  // po 1. městě uplynulo 170 s: 170 + naměřených 170 = 340 > 330, ale 170 + 150 = 320 < 330
  const v = spustitSledovanaMestaSHodinami_(['Praha', 'Ostrava'], 170 * S_, 0);
  assert.equal(v.poradi.filter(x => x === 'ai').length, 1, 'druhé město se nezačne');
  const radek = v.ss.getSheetByName('KONTROLY').rows.find(rad => rad[1] === 'sledovaná města přerušena');
  assert.equal(radek[2], 'Zpracováno měst: 1, zbývá: 1');
});

test('v3.51 (#49): zpracovatSledovanaMesta – když se všechna města vejdou, nic se nepřeruší a řádek do KONTROL nevznikne', () => {
  // město 60 s, počasí 10 s: po 2 městech 130 s, odhad 150 → 280 < 330, takže začne i 3.
  const v = spustitSledovanaMestaSHodinami_(['Praha', 'Ostrava', 'Plzeň'], 60 * S_, 10 * S_);
  assert.equal(v.poradi.filter(x => x === 'ai').length, 3);
  const preruseni = v.ss.getSheetByName('KONTROLY').rows.filter(rad => rad[1] === 'sledovaná města přerušena');
  assert.equal(preruseni.length, 0);
});

test('v3.51 (#49): zpracovatSledovanaMesta – reálný případ z 29. 10.: město 130 s zastaví třetí město před limitem', () => {
  // dvě města po 130 s = 260 s; 3. město by potřebovalo 260 + 150 = 410 > 330
  const v = spustitSledovanaMestaSHodinami_(['Třinec', 'Olomouc', 'Plzeň'], 130 * S_, 5 * S_);
  assert.equal(v.poradi.filter(x => x === 'ai').length, 2, 'třetí město se nezačne');
  const radek = v.ss.getSheetByName('KONTROLY').rows.find(rad => rad[1] === 'sledovaná města přerušena');
  assert.ok(radek, 'řádek o přerušení existuje');
  assert.equal(radek[2], 'Zpracováno měst: 2, zbývá: 1');
});

// ---------------------------------------------------------------------------
// v3.19: Víkendové tipy – volitelný druhý příjemce (NOTIFY_EMAIL_VIKEND)
// ---------------------------------------------------------------------------

test('spojitPrijemce_: oba zadané → spojí čárkou', () => {
  assert.equal(r.spojitPrijemce_('vojta@example.com', 'monika@example.com'),
    'vojta@example.com,monika@example.com');
});

test('spojitPrijemce_: jen základní → vrátí jen jeho', () => {
  assert.equal(r.spojitPrijemce_('vojta@example.com', ''), 'vojta@example.com');
  assert.equal(r.spojitPrijemce_('vojta@example.com', null), 'vojta@example.com');
  assert.equal(r.spojitPrijemce_('vojta@example.com', undefined), 'vojta@example.com');
});

test('spojitPrijemce_: jen extra (základní chybí) → vrátí jen jeho', () => {
  assert.equal(r.spojitPrijemce_('', 'monika@example.com'), 'monika@example.com');
  assert.equal(r.spojitPrijemce_(null, 'monika@example.com'), 'monika@example.com');
});

test('spojitPrijemce_: oba prázdné → prázdný řetězec (žádný e-mail se neposílá)', () => {
  assert.equal(r.spojitPrijemce_('', ''), '');
  assert.equal(r.spojitPrijemce_(null, undefined), '');
});

test('spojitPrijemce_: stejná adresa dvakrát → nezdvojí se', () => {
  assert.equal(r.spojitPrijemce_('vojta@example.com', 'vojta@example.com'), 'vojta@example.com');
});

test('spojitPrijemce_: mezery kolem adres se ořežou', () => {
  assert.equal(r.spojitPrijemce_('  vojta@example.com  ', ' monika@example.com '),
    'vojta@example.com,monika@example.com');
});

test('v3.19: sendNotification_ s extraEmail pošle e-mail oběma adresám najednou', () => {
  const ctx = nactiRadar({ properties: { NOTIFY_EMAIL: 'vojta@example.com' } });
  ctx.sendNotification_('Víkendové tipy', 'telo', null, 'monika@example.com');
  const mail = ctx.__odeslaneEmaily.find(m => m.komu === 'vojta@example.com,monika@example.com');
  assert.ok(mail, 'e-mail šel na oba adresáty najednou v jednom volání MailApp');
});

test('v3.19: sendNotification_ beze extraEmail (jiné notifikace) se chová jako dřív', () => {
  const ctx = nactiRadar({ properties: { NOTIFY_EMAIL: 'vojta@example.com' } });
  ctx.sendNotification_('Denní kontrola', 'telo');
  const mail = ctx.__odeslaneEmaily.find(m => m.komu === 'vojta@example.com');
  assert.ok(mail, 'bez extraEmail jde pořád jen na základní adresu');
});

// ---------------------------------------------------------------------------
// v3.20: Uživatelské profily – osobní oblíbené/navštívené, PIN, osobní filtry
// ---------------------------------------------------------------------------

test('v3.20: toggleOznaceni_ – stejná akce+typ pro DVA uživatele = dva nezávislé záznamy', () => {
  const prvni = r.toggleOznaceni_([], '42', 'oblibene', '7. 8. 2026', 'A', 'X', 'vojta');
  const druhy = r.toggleOznaceni_(prvni.rows, '42', 'oblibene', '7. 8. 2026', 'A', 'X', 'monika');
  assert.equal(druhy.aktivni, true, 'pro Moniku je to nový záznam, ne toggle Vojtova');
  assert.equal(druhy.rows.length, 2);
});

test('v3.20: toggleOznaceni_ – odebrání jednoho uživatele nesmaže záznam druhého', () => {
  const rows = [
    { id: '42', typ: 'oblibene', datum: '1. 8. 2026', nazev: 'A', misto: 'X', uzivatel: 'vojta' },
    { id: '42', typ: 'oblibene', datum: '2. 8. 2026', nazev: 'A', misto: 'X', uzivatel: 'monika' },
  ];
  const vysledek = r.toggleOznaceni_(rows, '42', 'oblibene', '7. 8. 2026', 'A', 'X', 'vojta');
  assert.equal(vysledek.aktivni, false);
  assert.equal(vysledek.rows.length, 1);
  assert.equal(vysledek.rows[0].uzivatel, 'monika', 'Moničin záznam přežil Vojtovo odebrání');
});

test('v3.20: oznaceniMapy_ nad předfiltrovanými řádky jednoho uživatele', () => {
  const vsechny = [
    { id: '1', typ: 'oblibene', datum: '', nazev: '', misto: '', uzivatel: 'vojta' },
    { id: '1', typ: 'navstiveno', datum: '5. 8. 2026', nazev: '', misto: '', uzivatel: 'monika' },
  ];
  const mapaVojta = r.oznaceniMapy_(vsechny.filter(x => x.uzivatel === 'vojta'));
  assert.equal(mapaVojta.get('1').oblibene, true);
  assert.equal(mapaVojta.get('1').navstivenoDne, null, 'Moničino navštíveno do Vojtovy mapy neprosákne');
});

test('v3.20: hashPin_ je deterministický pro stejnou sůl, různá sůl → různý hash', () => {
  const a = r.hashPin_('1234', 'sul-a');
  assert.equal(a, r.hashPin_('1234', 'sul-a'), 'stejný PIN + stejná sůl = stejný hash');
  assert.notEqual(a, r.hashPin_('1234', 'sul-b'), 'jiná sůl = jiný hash (dva stejné PINy nejsou v tabulce poznat)');
  assert.match(a, /^sul-a\$[0-9a-f]{64}$/, 'formát "sůl$sha256hex"');
});

test('v3.20: overitPin_ přijme správný PIN, odmítne špatný i poškozený hash', () => {
  const ulozeny = r.hashPin_('1234', 'nahodna-sul');
  assert.equal(r.overitPin_('1234', ulozeny), true);
  assert.equal(r.overitPin_('9999', ulozeny), false);
  assert.equal(r.overitPin_('1234', 'hash-bez-dolaru'), false, 'poškozený formát bez $ → false, ne výjimka');
  assert.equal(r.overitPin_('1234', ''), false);
  assert.equal(r.overitPin_('1234', null), false);
});

test('v3.20: apiToggle_ bez uzivatelId vrací ok:false (přihlášení je povinné)', () => {
  const vysledek = r.apiToggle_({ getSheetByName: () => null }, '99', 'oblibene', '');
  assert.equal(vysledek.ok, false);
  assert.match(vysledek.error, /profil/);
});

// ---------------------------------------------------------------------------
// v3.26: Oblíbená místa – oblibenaMistaSety_, apiToggleMisto_
// ---------------------------------------------------------------------------

test('v3.26: oblibenaMistaSety_ vrátí Set klíčů míst typu oblibene_misto, ignoruje jiné typy', () => {
  const sada = r.oblibenaMistaSety_([
    { id: r.klicSouradnic_('Špilberk', 'Brno'), typ: 'oblibene_misto', datum: '', nazev: '', misto: '', uzivatel: 'vojta' },
    { id: '42', typ: 'oblibene', datum: '', nazev: '', misto: '', uzivatel: 'vojta' },
  ]);
  assert.equal(sada.size, 1);
  assert.equal(sada.has(r.klicSouradnic_('Špilberk', 'Brno')), true);
  assert.equal(sada.has(r.klicSouradnic_('špilberk', 'BRNO')), true, 'klíč je normalizovaný, case-insensitive');
});

test('v3.26: oblibenaMistaSety_ na prázdném poli vrací prázdný Set', () => {
  assert.equal(r.oblibenaMistaSety_([]).size, 0);
});

test('v3.26: apiToggleMisto_ bez místa/uzivatelId vrací ok:false', () => {
  const bezMista = r.apiToggleMisto_({ getSheetByName: () => null }, '', 'Brno', 'vojta');
  assert.equal(bezMista.ok, false);
  assert.match(bezMista.error, /místo/);

  const bezUzivatele = r.apiToggleMisto_({ getSheetByName: () => null }, 'Špilberk', 'Brno', '');
  assert.equal(bezUzivatele.ok, false);
  assert.match(bezUzivatele.error, /profil/);
});

test('v3.26: apiToggleMisto_ přidá a znovu odebere oblíbené místo (plný cyklus přes fake Sheets)', () => {
  // fakeSpreadsheet/MemSheet definované níže (v3.22 sekce) – function/class
  // deklarace na modulové úrovni se vykonají dřív, než node:test spustí
  // callback tohoto testu, takže jsou tu dostupné i přes pořadí v souboru.
  const ss = fakeSpreadsheet({});
  const prvni = r.apiToggleMisto_(ss, 'Špilberk', 'Brno', 'vojta');
  assert.equal(prvni.ok, true);
  assert.equal(prvni.oblibene, true);

  const oznaceniSheet = ss.__sheets['OZNAČENÍ'];
  assert.equal(oznaceniSheet.getLastRow(), 2, 'hlavička + jeden nový řádek');
  const zapsanyRadek = oznaceniSheet.getRange(2, 1, 1, 6).getValues()[0];
  assert.equal(zapsanyRadek[0], r.klicSouradnic_('Špilberk', 'Brno'), 'sloupec "ID akce" nese klíč místa');
  assert.equal(zapsanyRadek[1], 'oblibene_misto');
  assert.equal(zapsanyRadek[3], 'Špilberk (Brno)', 'sloupec "Název" čitelný pro člověka');
  assert.equal(zapsanyRadek[4], 'Špilberk (Brno)', 'sloupec "Místo" duplicitně stejný, ne prázdný');

  const druhy = r.apiToggleMisto_(ss, 'Špilberk', 'Brno', 'vojta');
  assert.equal(druhy.ok, true);
  assert.equal(druhy.oblibene, false, 'druhé volání je toggle off');
});

// ---------------------------------------------------------------------------
// v3.24/v3.25: apiKontakt_ – kontaktní formulář (dostupný i bez přihlášení)
// Signatura: apiKontakt_(jmeno, zprava, email, uzivatelId)
// ---------------------------------------------------------------------------

test('v3.24: apiKontakt_ – prázdná zpráva (i jen bílé znaky) vrací ok:false, e-mail se neodešle', () => {
  const ctx = nactiRadar();
  assert.equal(ctx.apiKontakt_('Vojta', '', '', 'vojta').ok, false);
  assert.equal(ctx.apiKontakt_('Vojta', '   ', '', 'vojta').ok, false);
  assert.equal(ctx.__odeslaneEmaily.length, 0);
});

test('v3.24: apiKontakt_ – zpráva nad limit délky vrací ok:false, e-mail se neodešle', () => {
  const ctx = nactiRadar();
  const dlouha = 'a'.repeat(2001);
  const vysledek = ctx.apiKontakt_('Vojta', dlouha, '', 'vojta');
  assert.equal(vysledek.ok, false);
  assert.match(vysledek.error, /dlouhá/);
  assert.equal(ctx.__odeslaneEmaily.length, 0);
});

test('v3.24: apiKontakt_ – zpráva přesně na limitu (2000 znaků) ještě projde', () => {
  const ctx = nactiRadar();
  const naLimitu = 'a'.repeat(2000);
  const vysledek = ctx.apiKontakt_('Vojta', naLimitu, '', 'vojta');
  assert.equal(vysledek.ok, true);
  assert.equal(ctx.__odeslaneEmaily.length, 1);
});

test('v3.24: apiKontakt_ – OK případ pošle e-mail na info@kulturniradar.cz s jménem, profilem a zprávou v těle', () => {
  const ctx = nactiRadar();
  const vysledek = ctx.apiKontakt_('Vojta', 'Tip: přidejte akci XY.', '', 'vojta');
  assert.equal(vysledek.ok, true);
  assert.equal(ctx.__odeslaneEmaily.length, 1);
  const mail = ctx.__odeslaneEmaily[0];
  assert.equal(mail.komu, 'info@kulturniradar.cz');
  assert.equal(mail.predmet, '[Kulturní radar] Zpráva od Vojta', 'předmět musí nést jméno, ať je zpráva poznat v Gmailu bez otevírání');
  assert.match(mail.telo, /Jméno: Vojta/);
  assert.match(mail.telo, /Uživatelský profil: vojta/);
  assert.match(mail.telo, /Tip: přidejte akci XY\./);
});

test('v3.24: apiKontakt_ – funguje i bez přihlášení (prázdné jméno i uzivatelId)', () => {
  const ctx = nactiRadar();
  const vysledek = ctx.apiKontakt_('', 'Anonymní tip na akci.', '', '');
  assert.equal(vysledek.ok, true);
  const mail = ctx.__odeslaneEmaily[0];
  assert.equal(mail.predmet, '[Kulturní radar] Zpráva od anonym');
  assert.match(mail.telo, /Jméno: \(neuvedeno\)/);
  assert.match(mail.telo, /Uživatelský profil: \(anonymní\)/);
});

test('v3.24: apiKontakt_ – druhé odeslání hned po prvním narazí na cooldown', () => {
  const ctx = nactiRadar();
  const prvni = ctx.apiKontakt_('Vojta', 'První zpráva.', '', 'vojta');
  const druhy = ctx.apiKontakt_('Vojta', 'Druhá zpráva hned potom.', '', 'vojta');
  assert.equal(prvni.ok, true);
  assert.equal(druhy.ok, false);
  assert.match(druhy.error, /rodiny/, 'hláška má vysvětlit, že "poslední" odeslání mohl spustit kdokoli jiný z rodiny');
  assert.equal(ctx.__odeslaneEmaily.length, 1, 'druhý pokus se vůbec neodeslal');
});

test('v3.24: apiKontakt_ – selhání MailApp.sendEmail vrátí ok:false a nenastaví cooldown', () => {
  const ctx = nactiRadar();
  ctx.MailApp.sendEmail = () => { throw new Error('kvóta vyčerpána'); };
  const selhany = ctx.apiKontakt_('Vojta', 'Zpráva, co neprojde.', '', 'vojta');
  assert.equal(selhany.ok, false);
  assert.match(selhany.error, /později/);

  // Cooldown se nesmí nastavit na neúspěšném pokusu – hned další volání
  // (tentokrát s funkčním MailApp) musí projít, ne narazit na "zkus to za chvíli".
  ctx.MailApp.sendEmail = (komu, predmet, telo, options) => ctx.__odeslaneEmaily.push({ komu, predmet, telo, options });
  const dalsi = ctx.apiKontakt_('Vojta', 'Zkouším to znovu.', '', 'vojta');
  assert.equal(dalsi.ok, true);
  assert.equal(ctx.__odeslaneEmaily.length, 1);
});

test('v3.25: apiKontakt_ – vyplněný e-mail jde do replyTo a do těla zprávy', () => {
  const ctx = nactiRadar();
  const vysledek = ctx.apiKontakt_('Vojta', 'Tip s kontaktem.', 'vojta@example.com', 'vojta');
  assert.equal(vysledek.ok, true);
  const mail = ctx.__odeslaneEmaily[0];
  // Cross-realm past (SKILL.md): options vzniká uvnitř vm sandboxu, deepEqual
  // na celém objektu by padal i při shodném obsahu – porovnat jen vlastnost.
  assert.equal(Object.keys(mail.options).length, 1, 'options nesmí nést nic navíc kromě replyTo');
  assert.equal(mail.options.replyTo, 'vojta@example.com');
  assert.match(mail.telo, /Email pro odpověď: vojta@example\.com/);
});

test('v3.25: apiKontakt_ – e-mail s bílými znaky okolo se ořeže i pro replyTo', () => {
  const ctx = nactiRadar();
  ctx.apiKontakt_('Vojta', 'Tip s kontaktem.', '  vojta@example.com  ', 'vojta');
  const mail = ctx.__odeslaneEmaily[0];
  assert.equal(mail.options.replyTo, 'vojta@example.com');
  assert.match(mail.telo, /Email pro odpověď: vojta@example\.com/);
});

test('v3.25: apiKontakt_ – bez e-mailu se replyTo vůbec nepředá a v těle je "(neuveden)"', () => {
  const ctx = nactiRadar();
  ctx.apiKontakt_('Vojta', 'Tip bez kontaktu.', '', 'vojta');
  const mail = ctx.__odeslaneEmaily[0];
  assert.equal(mail.options, undefined, 'options se vůbec nesmí předat, ne jen prázdný replyTo');
  assert.match(mail.telo, /Email pro odpověď: \(neuveden\)/);
});

test('v3.25: apiKontakt_ – formát e-mailu se nevaliduje, i "cokoliv" projde do replyTo', () => {
  const ctx = nactiRadar();
  const vysledek = ctx.apiKontakt_('Vojta', 'Tip.', 'neplatny-format', 'vojta');
  assert.equal(vysledek.ok, true);
  assert.equal(ctx.__odeslaneEmaily[0].options.replyTo, 'neplatny-format');
});

test('v3.20: apiPrihlaseniUzivatele_ – správný PIN vrací jméno a filtry, nikdy pinHash', () => {
  const ctx = nactiRadar();
  const hash = ctx.hashPin_('1234', 'sul-x');
  // Stub sheetu UŽIVATELÉ: getRange().getValues() vrací jeden řádek profilu.
  const ss = { getSheetByName: (n) => n === 'UŽIVATELÉ' ? {
    getLastRow: () => 2,
    getRange: () => ({ getValues: () => [['vojta', 'Vojta', hash, '{"dojezd":"60 min"}', '7. 8. 2026']] }),
  } : null };
  const okVysledek = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '1234');
  assert.equal(okVysledek.ok, true);
  assert.equal(okVysledek.jmeno, 'Vojta');
  assert.equal(okVysledek.filtry.dojezd, '60 min');
  assert.equal('pinHash' in okVysledek, false, 'hash se NIKDY neposílá na frontend');

  const spatny = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '0000');
  assert.equal(spatny.ok, false);
  assert.match(spatny.error, /PIN/);

  const neznamy = ctx.apiPrihlaseniUzivatele_(ss, 'nikdo', '1234');
  assert.equal(neznamy.ok, false);
});

test('v3.20: apiPrihlaseniUzivatele_ – rozbité JSON filtry nezpůsobí pád, vrátí {}', () => {
  const ctx = nactiRadar();
  const hash = ctx.hashPin_('1234', 's');
  const ss = { getSheetByName: (n) => n === 'UŽIVATELÉ' ? {
    getLastRow: () => 2,
    getRange: () => ({ getValues: () => [['vojta', 'Vojta', hash, '{rozbite json', '']] }),
  } : null };
  const vysledek = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '1234');
  assert.equal(vysledek.ok, true);
  assert.equal(Object.keys(vysledek.filtry).length, 0);
});

test('v3.20: apiSeznamUzivatelu_ vrací jen id+jméno, žádné PIN hashe', () => {
  const ctx = nactiRadar();
  const ss = { getSheetByName: (n) => n === 'UŽIVATELÉ' ? {
    getLastRow: () => 3,
    getRange: () => ({ getValues: () => [
      ['vojta', 'Vojta', 'sul$hash1', '{}', ''],
      ['monika', 'Monika', 'sul$hash2', '{}', ''],
    ] }),
  } : null };
  const seznam = ctx.apiSeznamUzivatelu_(ss);
  assert.equal(seznam.length, 2);
  assert.equal(seznam[0].id, 'vojta');
  assert.equal(seznam[0].jmeno, 'Vojta');
  assert.equal('pinHash' in seznam[0], false);
  assert.equal('filtry' in seznam[0], false, 'ani filtry se v přihlašovacím seznamu neexponují');
});

// ---------------------------------------------------------------------------
// v3.30: NOTIFIKACE – validace + uložení osobního nastavení doručování
// (kanál/frekvence/obsah), viz BACKLOG.md „Notifikace o akcích" kroky A–B.
// (MemSheet/fakeSpreadsheet jsou definované níže v souboru, ale test()
// callbacky se spouští až po dokončení celého synchronního načtení modulu,
// takže pořadí definice v souboru tu nehraje roli.)
// ---------------------------------------------------------------------------

test('v3.30: validovatNotifikace_ – prázdné kanaly (vypnuto) projdou bez dalších podmínek', () => {
  assert.equal(r.validovatNotifikace_({ kanaly: [] }).ok, true);
  assert.equal(r.validovatNotifikace_({ kanaly: [], email: '', frekvenceDny: 0 }).ok, true);
});

test('v3.30: validovatNotifikace_ – kanál email vyžaduje platnou adresu', () => {
  const spatny = r.validovatNotifikace_({ kanaly: ['email'], email: 'neplatne', frekvenceDny: 7 });
  assert.equal(spatny.ok, false);
  assert.match(spatny.error, /e-mail/);
  const ok = r.validovatNotifikace_({ kanaly: ['email'], email: 'a@b.cz', frekvenceDny: 7 });
  assert.equal(ok.ok, true);
});

test('v3.30: validovatNotifikace_ – kanál ntfy vyžaduje už vygenerované téma', () => {
  const spatny = r.validovatNotifikace_({ kanaly: ['ntfy'], ntfyTema: '', frekvenceDny: 7 });
  assert.equal(spatny.ok, false);
  assert.match(spatny.error, /ntfy/);
  const ok = r.validovatNotifikace_({ kanaly: ['ntfy'], ntfyTema: 'radar-abc', frekvenceDny: 7 });
  assert.equal(ok.ok, true);
});

test('v3.32: validovatNotifikace_ – frekvence mimo rozsah 1–30 dní se odmítne (sníženo z 1–90, viz krok D)', () => {
  assert.equal(r.validovatNotifikace_({ kanaly: ['ntfy'], ntfyTema: 'x', frekvenceDny: 0 }).ok, false);
  assert.equal(r.validovatNotifikace_({ kanaly: ['ntfy'], ntfyTema: 'x', frekvenceDny: 31 }).ok, false);
  assert.equal(r.validovatNotifikace_({ kanaly: ['ntfy'], ntfyTema: 'x', frekvenceDny: 1 }).ok, true);
  assert.equal(r.validovatNotifikace_({ kanaly: ['ntfy'], ntfyTema: 'x', frekvenceDny: 30 }).ok, true);
});

test('v3.30: novaNtfyTema_ – formát "radar-" + 32 hex znaků, dvě volání dají různá témata', () => {
  const tema1 = r.novaNtfyTema_();
  const tema2 = r.novaNtfyTema_();
  assert.match(tema1, /^radar-[0-9a-f]{32}$/);
  assert.notEqual(tema1, tema2, 'negenerovatelné/neuhodnutelné téma – musí být pokaždé jiné');
});

test('v3.30: apiSetNotifikace_ – bez uzivatelId nebo s neznámým profilem vrací ok:false', () => {
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ 'UŽIVATELÉ': [[], ['vojta', 'Vojta', 'h', '{}', '', '{}']] });
  assert.equal(ctx.apiSetNotifikace_(ss, '', { kanaly: [] }).ok, false);
  assert.equal(ctx.apiSetNotifikace_(ss, 'nikdo', { kanaly: [] }).ok, false);
});

test('v3.30: apiSetNotifikace_ – validní uložení zapíše JSON do sloupce F (6)', () => {
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ 'UŽIVATELÉ': [[], ['vojta', 'Vojta', 'h', '{}', '', '{}']] });
  const vysledek = ctx.apiSetNotifikace_(ss, 'vojta',
    { kanaly: ['email'], email: 'a@b.cz', frekvenceDny: 7, obsah: ['kategorie'] });
  assert.equal(vysledek.ok, true);
  const ulozeno = JSON.parse(ss.__sheets['UŽIVATELÉ'].rows[1][5]);
  assert.deepEqual(ulozeno.kanaly, ['email']);
  assert.equal(ulozeno.email, 'a@b.cz');
  assert.equal(ulozeno.frekvenceDny, 7);
  assert.deepEqual(ulozeno.obsah, ['kategorie']);
});

test('v3.30: apiSetNotifikace_ – nevalidní nastavení se nezapíše (sloupec zůstane beze změny)', () => {
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ 'UŽIVATELÉ': [[], ['vojta', 'Vojta', 'h', '{}', '', '{}']] });
  const vysledek = ctx.apiSetNotifikace_(ss, 'vojta', { kanaly: ['email'], email: 'neplatne', frekvenceDny: 7 });
  assert.equal(vysledek.ok, false);
  assert.equal(ss.__sheets['UŽIVATELÉ'].rows[1][5], '{}', 'nevalidní pokus nesmí přepsat uložený stav');
});

test('v3.30: apiSetNotifikace_ – neznámé hodnoty kanaly/obsah se tiše odfiltrují, ne chyba', () => {
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ 'UŽIVATELÉ': [[], ['vojta', 'Vojta', 'h', '{}', '', '{}']] });
  const vysledek = ctx.apiSetNotifikace_(ss, 'vojta',
    { kanaly: ['email', 'sms'], email: 'a@b.cz', frekvenceDny: 7, obsah: ['kategorie', 'doporuceni'] });
  assert.equal(vysledek.ok, true);
  const ulozeno = JSON.parse(ss.__sheets['UŽIVATELÉ'].rows[1][5]);
  assert.deepEqual(ulozeno.kanaly, ['email']);
  assert.deepEqual(ulozeno.obsah, ['kategorie'], '"doporuceni" zatím není povolený obsah (odloženo, viz BACKLOG.md)');
});

test('v3.30: apiSetNotifikace_ – klient nikdy nesmí nastavit ntfyTema/posledniOdeslano přímo', () => {
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ 'UŽIVATELÉ': [[], ['vojta', 'Vojta', 'h', '{}', '', '{}']] });
  // Pokus propašovat vlastní téma spolu s kanálem 'ntfy' – bez PŘEDCHOZÍHO
  // vygenerování (apiVygenerovatNtfyTema_) musí selhat validace, ne přijmout
  // klientovu hodnotu.
  const pokus = ctx.apiSetNotifikace_(ss, 'vojta',
    { kanaly: ['ntfy'], ntfyTema: 'vojta-uhodnutelne-tema', frekvenceDny: 7 });
  assert.equal(pokus.ok, false);
  assert.match(pokus.error, /ntfy/);

  // I kdyby uživatel poslal posledniOdeslano, uložený stav ho ignoruje – jen
  // budoucí odesílací job (krok D) smí tohle pole nastavit.
  ctx.apiVygenerovatNtfyTema_(ss, 'vojta');
  const ok = ctx.apiSetNotifikace_(ss, 'vojta',
    { kanaly: ['ntfy'], posledniOdeslano: '2020-01-01T00:00:00.000Z', frekvenceDny: 7 });
  assert.equal(ok.ok, true);
  const ulozeno = JSON.parse(ss.__sheets['UŽIVATELÉ'].rows[1][5]);
  assert.equal(ulozeno.posledniOdeslano, '', 'klientův pokus nastavit posledniOdeslano se ignoruje');
});

test('v3.30: apiVygenerovatNtfyTema_ – vygeneruje a uloží téma, zachová ostatní pole při rotaci', () => {
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ 'UŽIVATELÉ': [[], ['vojta', 'Vojta', 'h', '{}', '',
    JSON.stringify({ kanaly: ['email'], email: 'a@b.cz', frekvenceDny: 7, obsah: [] })]] });
  const prvni = ctx.apiVygenerovatNtfyTema_(ss, 'vojta');
  assert.equal(prvni.ok, true);
  assert.match(prvni.ntfyTema, /^radar-[0-9a-f]{32}$/);

  const druhy = ctx.apiVygenerovatNtfyTema_(ss, 'vojta');
  assert.notEqual(druhy.ntfyTema, prvni.ntfyTema, 'rotace musí dát nové téma');

  const ulozeno = JSON.parse(ss.__sheets['UŽIVATELÉ'].rows[1][5]);
  assert.equal(ulozeno.ntfyTema, druhy.ntfyTema);
  assert.equal(ulozeno.email, 'a@b.cz', 'ostatní pole zůstávají zachovaná při rotaci tématu');
});

test('v3.30: apiVygenerovatNtfyTema_ – bez uzivatelId nebo neznámý profil vrací ok:false', () => {
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ 'UŽIVATELÉ': [[], ['vojta', 'Vojta', 'h', '{}', '', '{}']] });
  assert.equal(ctx.apiVygenerovatNtfyTema_(ss, '').ok, false);
  assert.equal(ctx.apiVygenerovatNtfyTema_(ss, 'nikdo').ok, false);
});

test('v3.30: apiPrihlaseniUzivatele_ – vrací i notifikace (validní JSON, rozbité JSON i chybějící sloupec)', () => {
  const ctx = nactiRadar();
  const hash = ctx.hashPin_('1234', 'sul-n');
  const ssOk = { getSheetByName: (n) => n === 'UŽIVATELÉ' ? {
    getLastRow: () => 2,
    getRange: () => ({ getValues: () => [['vojta', 'Vojta', hash, '{}', '', '{"kanaly":["ntfy"]}']] }),
  } : null };
  const vysledek = ctx.apiPrihlaseniUzivatele_(ssOk, 'vojta', '1234');
  shodneNapricRealmy(vysledek.notifikace.kanaly, ['ntfy']);

  const ssRozbite = { getSheetByName: (n) => n === 'UŽIVATELÉ' ? {
    getLastRow: () => 2,
    getRange: () => ({ getValues: () => [['vojta', 'Vojta', hash, '{}', '', '{rozbite']] }),
  } : null };
  const vysledek2 = ctx.apiPrihlaseniUzivatele_(ssRozbite, 'vojta', '1234');
  assert.equal(Object.keys(vysledek2.notifikace).length, 0);

  const ssChybi = { getSheetByName: (n) => n === 'UŽIVATELÉ' ? {
    getLastRow: () => 2,
    getRange: () => ({ getValues: () => [['vojta', 'Vojta', hash, '{}', '']] }),   // starý řádek, jen 5 sloupců
  } : null };
  const vysledek3 = ctx.apiPrihlaseniUzivatele_(ssChybi, 'vojta', '1234');
  assert.equal(Object.keys(vysledek3.notifikace).length, 0);
});

test('v3.30: routePost_ – akce "set-notifikace"/"vygenerovat-ntfy-tema" se routují správně', () => {
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ 'UŽIVATELÉ': [[], ['vojta', 'Vojta', 'h', '{}', '', '{}']] });
  const relace = relaceTest_(ctx, ss, 'vojta');
  const nastaveno = ctx.routePost_(
    { akce: 'set-notifikace', relace, notifikace: { kanaly: [] } }, ss);
  assert.equal(nastaveno.ok, true);

  const tema = ctx.routePost_({ akce: 'vygenerovat-ntfy-tema', relace }, ss);
  assert.equal(tema.ok, true);
  assert.match(tema.ntfyTema, /^radar-/);
});

// ---------------------------------------------------------------------------
// v3.31: NOTIFIKACE krok C – digestProUzivatele_ (obsah „podle kategorií")
// + regresní test, že digestRange_ po extrakci sestavBlokyAkci_ dává
// STEJNÝ výstup jako dřív (MemSheet/fakeSpreadsheet/fakeKriteria_ jsou
// definované níže v souboru, viz poznámka u NOTIFIKACE testů výš).
// ---------------------------------------------------------------------------

/** Sestaví jeden řádek AKCE (25 sloupců, jen podstatné vyplněné) pro testy
 *  digestu – obec záměrně '' (weatherFor_ se pak vrátí hned bez fetch). */
function akceRadekDigest_(id, datumOd, nazev, kategorie, stav, profil) {
  const row = new Array(25).fill('');
  row[0] = id; row[1] = datumOd; row[2] = datumOd; row[3] = '20:00';
  row[4] = nazev; row[6] = ''; row[8] = kategorie;
  row[13] = stav || 'potvrzeno';
  row[24] = profil;
  return row;
}

function digestSs_(uzivateleRows, akceRows) {
  return fakeSpreadsheet({
    'UŽIVATELÉ': new MemSheet([[]].concat(uzivateleRows)),
    'KRITÉRIA': fakeKriteria_({ B2: 'Brno' }),
    AKCE: new MemSheet([[]].concat(akceRows)),
  });
}

test('v3.31: digestProUzivatele_ – uživatel s nastavenými kategoriemi vidí jen svoje', () => {
  const ctx = nactiRadar();
  const ss = digestSs_(
    [['vojta', 'Vojta', 'h', '{"kategorie":"koncerty"}', '']],
    [
      akceRadekDigest_('a1', '25. 8. 2026', 'Koncert Kabátů', 'koncerty', 'potvrzeno', 'Brno'),
      akceRadekDigest_('a2', '26. 8. 2026', 'Hamlet', 'divadlo', 'potvrzeno', 'Brno'),
    ]);
  const from = new Date(2026, 7, 24), to = new Date(2026, 7, 30);
  const vysledek = ctx.digestProUzivatele_(ss, 'vojta', from, to);
  assert.equal(vysledek.ok, true);
  assert.equal(vysledek.pocetAkci, 1);
  assert.ok(vysledek.text.includes('Koncert Kabátů'));
  assert.ok(!vysledek.text.includes('Hamlet'), 'divadlo není v uživatelových kategoriích – nesmí se objevit');
});

test('v3.31: digestProUzivatele_ – uživatel bez nastavených kategorií vidí vše (žádný filtr)', () => {
  const ctx = nactiRadar();
  const ss = digestSs_(
    [['vojta', 'Vojta', 'h', '{}', '']],
    [
      akceRadekDigest_('a1', '25. 8. 2026', 'Koncert Kabátů', 'koncerty', 'potvrzeno', 'Brno'),
      akceRadekDigest_('a2', '26. 8. 2026', 'Hamlet', 'divadlo', 'potvrzeno', 'Brno'),
    ]);
  const from = new Date(2026, 7, 24), to = new Date(2026, 7, 30);
  const vysledek = ctx.digestProUzivatele_(ss, 'vojta', from, to);
  assert.equal(vysledek.ok, true);
  assert.equal(vysledek.pocetAkci, 2);
  assert.ok(vysledek.text.includes('Koncert Kabátů'));
  assert.ok(vysledek.text.includes('Hamlet'));
});

test('v3.31: digestProUzivatele_ – žádné akce v období → ok:true, pocetAkci:0, rozumný prázdný text', () => {
  const ctx = nactiRadar();
  const ss = digestSs_([['vojta', 'Vojta', 'h', '{}', '']], []);
  const from = new Date(2026, 7, 24), to = new Date(2026, 7, 30);
  const vysledek = ctx.digestProUzivatele_(ss, 'vojta', from, to);
  assert.equal(vysledek.ok, true);
  assert.equal(vysledek.pocetAkci, 0);
  assert.match(vysledek.text, /žádné akce/);
});

test('v3.31: digestProUzivatele_ – bez uzivatelId nebo neznámý profil vrací ok:false', () => {
  const ctx = nactiRadar();
  const ss = digestSs_([['vojta', 'Vojta', 'h', '{}', '']], []);
  const from = new Date(2026, 7, 24), to = new Date(2026, 7, 30);
  assert.equal(ctx.digestProUzivatele_(ss, '', from, to).ok, false);
  assert.equal(ctx.digestProUzivatele_(ss, 'nikdo', from, to).ok, false);
});

test('v3.31: digestRange_ po extrakci sestavBlokyAkci_ – REGRESE: stejný obsah jako dřív', () => {
  const ctx = nactiRadar({ properties: { NOTIFY_EMAIL: 'rodina@example.com' } });
  const ss = digestSs_([], [
    akceRadekDigest_('a1', '25. 8. 2026', 'Koncert Kabátů', 'koncerty', 'potvrzeno', 'Brno'),
    akceRadekDigest_('a2', '26. 8. 2026', 'Hamlet', 'divadlo', 'potvrzeno', 'Brno'),
  ]);
  // digestRange_ bere ss přes SpreadsheetApp.getActiveSpreadsheet(), ne jako
  // parametr (na rozdíl od digestProUzivatele_) – přepsat stub jen pro tenhle test.
  ctx.SpreadsheetApp.getActiveSpreadsheet = () => ss;
  const from = new Date(2026, 7, 24), to = new Date(2026, 7, 30);
  ctx.digestRange_('Týdenní přehled', from, to);

  const mail = ctx.__odeslaneEmaily.find(m => m.komu === 'rodina@example.com');
  assert.ok(mail, 'e-mail se odeslal na NOTIFY_EMAIL');
  // Přesně stejná struktura jako před refaktorem: hlavička s profilem a
  // obdobím, kategorie seřazené abecedně (Divadlo před Koncerty), datum +
  // název u každé položky, odkaz na konci.
  assert.ok(mail.telo.startsWith('Brno · 24. 8. 2026–30. 8. 2026'));
  assert.ok(mail.telo.indexOf('Divadlo') < mail.telo.indexOf('Koncerty'), 'kategorie abecedně (cs)');
  assert.ok(mail.telo.includes('26. 8. 2026 — Hamlet'));
  assert.ok(mail.telo.includes('25. 8. 2026 — Koncert Kabátů'));
  assert.ok(mail.telo.endsWith('Kompletní přehled: https://sheet.example/test'));
  assert.ok(mail.options.htmlBody.includes('<strong>Divadlo</strong>'));
  assert.ok(mail.options.htmlBody.includes('<strong>Koncerty</strong>'));
});

// ---------------------------------------------------------------------------
// v3.32: NOTIFIKACE krok D – jeDueNaNotifikaci_/planNotifikaceUzivatele_
// (čistá logika, pevná data) + sendUserNotifications_ (orchestrátor,
// odeslatNotifikaci_ regrese už pokrytá existujícími sendNotification_
// testy výš – po extrakci beze změny chování, 412/412 beze změny).
// ---------------------------------------------------------------------------

const DNES_D = new Date(2026, 7, 21);   // "dnes" pro pevné testy kroku D

test('v3.32: jeDueNaNotifikaci_ – prázdné posledniOdeslano = due okamžitě', () => {
  assert.equal(r.jeDueNaNotifikaci_({ posledniOdeslano: '', frekvenceDny: 30 }, DNES_D), true);
});

test('v3.32: jeDueNaNotifikaci_ – dost starý posledniOdeslano (>= frekvence) = due', () => {
  const pred7dny = new Date(DNES_D.getTime() - 7 * 86400000).toISOString();
  assert.equal(r.jeDueNaNotifikaci_({ posledniOdeslano: pred7dny, frekvenceDny: 7 }, DNES_D), true);
});

test('v3.32: jeDueNaNotifikaci_ – nedávný posledniOdeslano (< frekvence) = ještě ne', () => {
  const pred1dnem = new Date(DNES_D.getTime() - 1 * 86400000).toISOString();
  assert.equal(r.jeDueNaNotifikaci_({ posledniOdeslano: pred1dnem, frekvenceDny: 7 }, DNES_D), false);
});

test('v3.32: planNotifikaceUzivatele_ – due + kanály + kategorie v obsah → posli:true', () => {
  const plan = r.planNotifikaceUzivatele_(
    { kanaly: ['email'], obsah: ['kategorie'], frekvenceDny: 7, posledniOdeslano: '' }, DNES_D);
  assert.equal(plan.posli, true);
  assert.equal(plan.duvod, null);
});

test('v3.32: planNotifikaceUzivatele_ – ještě není čas → posli:false, důvod zmiňuje frekvenci', () => {
  const nedavno = new Date(DNES_D.getTime() - 1 * 86400000).toISOString();
  const plan = r.planNotifikaceUzivatele_(
    { kanaly: ['email'], obsah: ['kategorie'], frekvenceDny: 7, posledniOdeslano: nedavno }, DNES_D);
  assert.equal(plan.posli, false);
  assert.match(plan.duvod, /frekvence/);
});

test('v3.32: planNotifikaceUzivatele_ – prázdné kanály (vypnuto) → posli:false', () => {
  const plan = r.planNotifikaceUzivatele_(
    { kanaly: [], obsah: ['kategorie'], frekvenceDny: 7, posledniOdeslano: '' }, DNES_D);
  assert.equal(plan.posli, false);
  assert.match(plan.duvod, /kanál/);
});

test('v3.32: planNotifikaceUzivatele_ – obsah bez "kategorie" → posli:false', () => {
  const plan = r.planNotifikaceUzivatele_(
    { kanaly: ['email'], obsah: [], frekvenceDny: 7, posledniOdeslano: '' }, DNES_D);
  assert.equal(plan.posli, false);
  assert.match(plan.duvod, /obsah/);
});

/** notifikace JSON builder pro orchestrátor testy – frekvenceDny/posledniOdeslano
 *  relativní ke skutečnému `new Date()` (sendUserNotifications_ nemá injektované
 *  "dnes", na rozdíl od jeDueNaNotifikaci_/planNotifikaceUzivatele_ výš). */
function notifikaceRadek_(kanaly, obsah, frekvenceDny, dniZpetPosledni, extra) {
  const posledni = dniZpetPosledni == null ? '' : new Date(Date.now() - dniZpetPosledni * 86400000).toISOString();
  return JSON.stringify(Object.assign({
    kanaly, obsah, frekvenceDny, posledniOdeslano: posledni,
    email: kanaly.indexOf('email') !== -1 ? 'uzivatel@example.com' : '',
    ntfyTema: kanaly.indexOf('ntfy') !== -1 ? 'radar-test123' : '',
  }, extra || {}));
}

function zitraDatum_() {
  const d = new Date(); d.setDate(d.getDate() + 1);
  return d.getDate() + '. ' + (d.getMonth() + 1) + '. ' + d.getFullYear();
}

test('v3.32: sendUserNotifications_ – due/not-due/prázdné kanály/obsah bez kategorie rozliší správně', () => {
  const ctx = nactiRadar();
  const ss = digestSs_(
    [
      ['due', 'Due', 'h', '{}', '', notifikaceRadek_(['email'], ['kategorie'], 7, null)],
      ['notdue', 'NotDue', 'h', '{}', '', notifikaceRadek_(['email'], ['kategorie'], 30, 1)],
      ['vypnuto', 'Vypnuto', 'h', '{}', '', notifikaceRadek_([], ['kategorie'], 7, null)],
      ['bezobsahu', 'BezObsahu', 'h', '{}', '', notifikaceRadek_(['email'], [], 7, null)],
    ],
    [akceRadekDigest_('a1', zitraDatum_(), 'Koncert', 'koncerty', 'potvrzeno', 'Brno')]);
  ctx.SpreadsheetApp.getActiveSpreadsheet = () => ss;

  const vysledky = ctx.sendUserNotifications_(true);
  const podleId = {};
  vysledky.forEach(v => { podleId[v.uzivatelId] = v; });

  assert.equal(podleId.due.posli, true);
  assert.equal(podleId.due.pocetAkci, 1);
  assert.equal(podleId.notdue.posli, false);
  assert.match(podleId.notdue.duvod, /frekvence/);
  assert.equal(podleId.vypnuto.posli, false);
  assert.match(podleId.vypnuto.duvod, /kanál/);
  assert.equal(podleId.bezobsahu.posli, false);
  assert.match(podleId.bezobsahu.duvod, /obsah/);
});

test('v3.32: sendUserNotifications_ – dry-run neposílá e-mail a nezapisuje posledniOdeslano', () => {
  const ctx = nactiRadar();
  const ss = digestSs_(
    [['due', 'Due', 'h', '{}', '', notifikaceRadek_(['email'], ['kategorie'], 7, null)]],
    [akceRadekDigest_('a1', zitraDatum_(), 'Koncert', 'koncerty', 'potvrzeno', 'Brno')]);
  ctx.SpreadsheetApp.getActiveSpreadsheet = () => ss;

  const vysledky = ctx.sendUserNotifications_(true);
  assert.equal(vysledky[0].posli, true);
  assert.equal(ctx.__odeslaneEmaily.length, 0, 'dry-run nesmí nic odeslat');
  const ulozeno = JSON.parse(ss.__sheets['UŽIVATELÉ'].rows[1][5]);
  assert.equal(ulozeno.posledniOdeslano, '', 'dry-run nesmí zapsat posledniOdeslano');
});

test('v3.32: sendUserNotifications_ – reálné odeslání pošle e-mail a zapíše posledniOdeslano jako ISO string', () => {
  const ctx = nactiRadar();
  const ss = digestSs_(
    [['due', 'Due', 'h', '{}', '', notifikaceRadek_(['email'], ['kategorie'], 7, null)]],
    [akceRadekDigest_('a1', zitraDatum_(), 'Koncert', 'koncerty', 'potvrzeno', 'Brno')]);
  ctx.SpreadsheetApp.getActiveSpreadsheet = () => ss;

  const vysledky = ctx.sendUserNotifications_(false);
  assert.equal(vysledky[0].posli, true);
  assert.equal(ctx.__odeslaneEmaily.length, 1, 'reálný běh musí odeslat e-mail');
  assert.equal(ctx.__odeslaneEmaily[0].komu, 'uzivatel@example.com');
  const ulozeno = JSON.parse(ss.__sheets['UŽIVATELÉ'].rows[1][5]);
  assert.match(ulozeno.posledniOdeslano, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'ISO 8601, ne Sheets Date');
});

test('v3.20: sirotci s neexistujícím uživatelem – filtr nad řádky OZNAČENÍ', () => {
  // Logika ze samotestu: záznam s uzivatel mimo platnou množinu je sirotek;
  // prázdný uzivatel (historický formát) se za sirotka nepovažuje.
  const rows = [
    { id: '1', typ: 'oblibene', uzivatel: 'vojta' },
    { id: '2', typ: 'oblibene', uzivatel: 'smazany-profil' },
    { id: '3', typ: 'oblibene', uzivatel: '' },
  ];
  const platni = new Set(['vojta', 'monika']);
  const sirotci = rows.filter(x => x.uzivatel && !platni.has(x.uzivatel));
  assert.equal(sirotci.length, 1);
  assert.equal(sirotci[0].id, '2');
});

// ---------------------------------------------------------------------------
// v3.21: routePost_ – HTTP směrování pro statický frontend (GitHub Pages)
// ---------------------------------------------------------------------------

test('v3.21: routePost_ – neznámá/chybějící akce vrací ok:false, žádný pád', () => {
  assert.equal(r.routePost_({}, null).ok, false);
  assert.equal(r.routePost_({ akce: 'neexistuje' }, null).ok, false);
  assert.equal(r.routePost_(null, null).ok, false, 'null body nesmí shodit doPost');
});

test('v3.21: routePost_ run – špatný token je odmítnut (WEB_TOKEN nenastaven → vždy odmítne)', () => {
  const vysledek = r.routePost_({ akce: 'run', token: 'cokoli' }, null);
  assert.equal(vysledek.ok, false);
  assert.match(vysledek.error, /token/i);
});

test('v3.21: routePost_ login – správný PIN projde přes POST routu (stejná logika jako gsr cesta)', () => {
  const ctx = nactiRadar();
  const hash = ctx.hashPin_('1234', 'sul-r');
  const ss = { getSheetByName: (n) => n === 'UŽIVATELÉ' ? {
    getLastRow: () => 2,
    getRange: () => ({ getValues: () => [['vojta', 'Vojta', hash, '{}', '']] }),
  } : null };
  const okVysledek = ctx.routePost_({ akce: 'login', uzivatelId: 'vojta', pin: '1234' }, ss);
  assert.equal(okVysledek.ok, true);
  assert.equal(okVysledek.jmeno, 'Vojta');
  const spatny = ctx.routePost_({ akce: 'login', uzivatelId: 'vojta', pin: '9999' }, ss);
  assert.equal(spatny.ok, false);
});

test('v3.21/v3.69: routePost_ toggle – bez relace vrací ok:false s relace „neplatna“ (přihlášení povinné i přes HTTP)', () => {
  const vysledek = r.routePost_({ akce: 'toggle', id: '42', typ: 'oblibene', uzivatelId: 'vojta' },
    { getSheetByName: () => null });
  assert.equal(vysledek.ok, false);
  assert.equal(vysledek.relace, 'neplatna');
  assert.match(vysledek.error, /přihlas se/);
});

test('v3.21/v3.69: routePost_ najdi – s platnou relací špatný WEB_TOKEN odmítnut PŘED jakoukoli dražší operací, bez relace odmítnuto dřív', () => {
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ 'UŽIVATELÉ': [[], ['vojta', 'Vojta', 'sul$h', '{}', '', '{}']] });
  const vysledek = ctx.routePost_({ akce: 'najdi', relace: relaceTest_(ctx, ss, 'vojta'), token: 'spatny' }, ss);
  assert.equal(vysledek.ok, false);
  assert.match(vysledek.error, /token/i);
  const bezRelace = ctx.routePost_({ akce: 'najdi', uzivatelId: 'vojta', token: 'spatny' }, ss);
  assert.equal(bezRelace.relace, 'neplatna');
});

// ---------------------------------------------------------------------------
// v3.22: POČASÍ u akce – metNoTextNaKod_, vyhodnotPocasiUdalosti_ (čistá logika)
// ---------------------------------------------------------------------------

test('v3.22: metNoTextNaKod_ – zná hlavní kategorie z metNoTextFor_', () => {
  assert.equal(r.metNoTextNaKod_('jasno'), 0);
  assert.equal(r.metNoTextNaKod_('zataženo'), 3);
  assert.equal(r.metNoTextNaKod_('déšť'), 61);
  assert.equal(r.metNoTextNaKod_('bouřky'), 95);
});

test('v3.22: metNoTextNaKod_ – neznámý text nespadne, vrátí rozumný výchozí kód', () => {
  assert.equal(r.metNoTextNaKod_('nesmysl'), 2);
});

test('v3.22: vyhodnotPocasiUdalosti_ – chybějící souřadnice (ještě negeokódováno) → NA', () => {
  const v = r.vyhodnotPocasiUdalosti_(null, { maxTeplota: 20, symbolCode: 'fair_day' }, null);
  assert.equal(v.stav, 'NA');
  assert.equal(v.kod, '');
  assert.equal(v.teplota, '');
});

test('v3.22/v3.65: vyhodnotPocasiUdalosti_ – met.no má datum akce → OK přes metNoTextNaKod_, teplota zaokrouhlená', () => {
  const metNoDenni = { maxTeplota: 22.7, symbolCode: 'rain' };
  const v = r.vyhodnotPocasiUdalosti_({ lat: 49.1, lng: 16.6 }, metNoDenni, null);
  assert.equal(v.stav, 'OK');
  assert.equal(v.kod, r.metNoTextNaKod_('déšť'));
  assert.equal(v.teplota, 23);
});

test('v3.22/v3.65: vyhodnotPocasiUdalosti_ – met.no selhal, dřív existovala hodnota → CHYBA se zachovanou hodnotou', () => {
  const stary = { stav: 'OK', kod: 3, teplota: 19 };
  const v = r.vyhodnotPocasiUdalosti_({ lat: 49.1, lng: 16.6 }, null, stary);
  assert.equal(v.stav, 'CHYBA');
  assert.equal(v.kod, 3);
  assert.equal(v.teplota, 19);
});

test('v3.22/v3.65: vyhodnotPocasiUdalosti_ – met.no selhal a žádná předchozí hodnota → CHYBA prázdná (ne NA)', () => {
  const v = r.vyhodnotPocasiUdalosti_({ lat: 49.1, lng: 16.6 }, null, null);
  assert.equal(v.stav, 'CHYBA');
  assert.equal(v.kod, '');
  assert.equal(v.teplota, '');
});

// ---------------------------------------------------------------------------
// v3.22: aktualizujPocasi_ – end-to-end přes fake Sheets + urlFetch stub
// (mock Sheets: minimální in-memory Range/Sheet, stejná technika jako
// fake ss v testech routePost_/apiPrihlaseniUzivatele_ výš, jen s podporou
// zápisu potřebnou pro POČASÍ full-rewrite).
// ---------------------------------------------------------------------------

class MemSheet {
  constructor(rows = []) { this.rows = rows.map(r => r.slice()); }
  getLastRow() { return this.rows.length; }
  getRange(row, col, numRows = 1, numCols = 1) {
    // Skutečné Sheets házejí chybu u prázdného rozsahu (dávka 3a, mutační testování #13).
    if (numRows < 1) throw new Error('The number of rows in the range must be at least 1.');
    if (numCols < 1) throw new Error('The number of columns in the range must be at least 1.');
    const self = this;
    return {
      getValues() {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const rowArr = self.rows[row - 1 + r] || [];
          const line = [];
          for (let c = 0; c < numCols; c++) line.push(rowArr[col - 1 + c] === undefined ? '' : rowArr[col - 1 + c]);
          out.push(line);
        }
        return out;
      },
      getValue() { return this.getValues()[0][0]; },
      setValue(v) { return this.setValues([[v]]); },
      setValues(vals) {
        vals.forEach((line, r) => {
          const rowIdx = row - 1 + r;
          while (self.rows.length <= rowIdx) self.rows.push([]);
          line.forEach((v, c) => { self.rows[rowIdx][col - 1 + c] = v; });
        });
        return this;
      },
      clearContent() {
        for (let r = 0; r < numRows; r++) {
          const rowIdx = row - 1 + r;
          if (self.rows[rowIdx]) self.rows[rowIdx] = [];
        }
      },
      setFontWeight() { return this; },
      setBackground() { return this; },
      setFontColor() { return this; },
    };
  }
  appendRow(vals) { this.rows.push(vals.slice()); }
  setFrozenRows() {}
  // v3.56: getDataRange (readSources_/ZDROJE – dřív nikdy testováno).
  getDataRange() { return { getValues: () => this.rows.map(r => r.slice()) }; }
  // v3.37: deleteRow (smazatPotvrzeneDuplicity_ – 1-indexované číslo řádku
  // v CELÉM listu, včetně hlavičky, stejně jako skutečný Apps Script Sheet).
  deleteRow(rowNum) { this.rows.splice(rowNum - 1, 1); }
}

function fakeSpreadsheet(pocatecni) {
  const sheets = {};
  Object.keys(pocatecni || {}).forEach(n => {
    const hodnota = pocatecni[n];
    // v3.26: umožní předat i už sestavený (např. počítající) sheet objekt,
    // ne jen syrová data – zpětně kompatibilní s dřívějším voláním.
    // v3.29: rozšířeno z instanceof MemSheet na obecnou duck-type kontrolu
    // (getRange existuje), ať jde předat i jiné minimální fake sheety, např.
    // fakeKriteria_ (čte přes A1 adresy, ne přes numerický getRange).
    sheets[n] = (hodnota && typeof hodnota.getRange === 'function') ? hodnota : new MemSheet(hodnota);
  });
  return {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => { const sh = new MemSheet(); sheets[n] = sh; return sh; },
    getUrl: () => 'https://sheet.example/test',
    __sheets: sheets,
  };
}

function pridatDny_(zaklad, n) { const d = new Date(zaklad); d.setDate(d.getDate() + n); return d; }
function czDatum_(d) { return d.getDate() + '. ' + (d.getMonth() + 1) + '. ' + d.getFullYear(); }
function isoDatum_(d) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
/** v3.60: odpověď met.no s jedním polednim záznamem pro daný den. */
function metNoPoledne_(d, teplota, symbol = 'cloudy') {
  return { code: 200, body: { properties: { timeseries: [
    { time: isoDatum_(d) + 'T12:00:00Z', data: { instant: { details: { air_temperature: teplota } },
      next_1_hours: { summary: { symbol_code: symbol } } } },
  ] } } };
}

test('v3.22/v3.60: aktualizujPocasi_ – tři budoucí akce → OK / NA (mimo dosah met.no) / CHYBA (výpadek met.no), Open-Meteo se nevolá', () => {
  const dnes = new Date(); dnes.setHours(0, 0, 0, 0);
  const zitra = pridatDny_(dnes, 1);          // v dosahu met.no (~9 dní)
  const zaHranici = pridatDny_(dnes, 40);     // daleko mimo dosah
  const poslezitri = pridatDny_(dnes, 2);     // v dosahu, ale API selže

  const AKCE_ROWS = [
    [],   // hlavička (obsah nepodstatný, čte se od řádku 2)
    ['ev-a', czDatum_(zitra), '', '', 'Akce A', 'Místo A', 'Obec A', '', '', '', '', '', '', ''],
    ['ev-b', czDatum_(zaHranici), '', '', 'Akce B', 'Místo B', 'Obec B', '', '', '', '', '', '', ''],
    ['ev-c', czDatum_(poslezitri), '', '', 'Akce C', 'Místo C', 'Obec C', '', '', '', '', '', '', ''],
  ];
  const klicA = r.klicSouradnic_('Místo A', 'Obec A');
  const klicB = r.klicSouradnic_('Místo B', 'Obec B');
  const klicC = r.klicSouradnic_('Místo C', 'Obec C');
  const SOURADNICE_ROWS = [
    [],
    [klicA, 49.1, 16.6, '', ''],
    [klicB, 49.2, 16.7, '', ''],
    [klicC, 49.3, 16.8, '', ''],
  ];

  // v3.60 (#81 krok 2): jediný zdroj je met.no. Odpověď B je „úspěšná“, ale
  // neobsahuje datum akce B (40 dní napřed, mimo dosah) – NA, ne CHYBA.
  const volane = [];
  const ctx = nactiRadar({ urlFetch: frontaFetchu([
    metNoPoledne_(zitra, 18.6),   // A: met.no uspěje napoprvé
    metNoPoledne_(dnes, 22.0),    // B: met.no uspěje, ale bez hledaného data
    'throw', 'throw',             // C: met.no selže (2 pokusy)
  ], volane) });

  const ss = fakeSpreadsheet({
    AKCE: AKCE_ROWS,
    SOUŘADNICE: SOURADNICE_ROWS,
    KONTROLY: [[]],
  });

  ctx.aktualizujPocasi_(ss);

  const pocasi = ctx.readPocasi_(ss);
  const mapa = new Map(pocasi.map(p => [p.id, p]));

  assert.equal(mapa.get('ev-a').stav, 'OK');
  assert.equal(mapa.get('ev-a').kod, r.metNoTextNaKod_(r.metNoTextFor_('cloudy')));
  assert.equal(mapa.get('ev-a').teplota, 19);
  assert.equal(volane.length, 4);
  assert.ok(volane.every(u => /api\.met\.no/.test(u)), 'v3.60: jen met.no, žádné Open-Meteo');

  assert.equal(mapa.get('ev-b').stav, 'NA');
  assert.equal(mapa.get('ev-b').kod, '');
  assert.equal(mapa.get('ev-b').teplota, '');

  assert.equal(mapa.get('ev-c').stav, 'CHYBA');
  assert.equal(mapa.get('ev-c').kod, '');
  assert.equal(mapa.get('ev-c').teplota, '');

  // CHYBA se zaloguje do KONTROL, stejně jako jiné API chyby v projektu.
  const kontroly = ss.getSheetByName('KONTROLY');
  assert.equal(kontroly.getLastRow(), 2, 'přibyl jeden řádek s chybou počasí');
  assert.match(kontroly.rows[1][1], /počasí/);
  assert.match(kontroly.rows[1][2], /^CHYBA u 1 .*; met\.no selhalo 1× \(síť ×1\)$/);
  assert.doesNotMatch(kontroly.rows[1][2], /Open-Meteo/);
});

test('v3.22: aktualizujPocasi_ – při CHYBA se zachová poslední známá hodnota z předchozího běhu', () => {
  const dnes = new Date(); dnes.setHours(0, 0, 0, 0);
  const zitra = pridatDny_(dnes, 1);
  const klic = r.klicSouradnic_('Místo D', 'Obec D');

  const AKCE_ROWS = [[], ['ev-d', czDatum_(zitra), '', '', 'Akce D', 'Místo D', 'Obec D', '', '', '', '', '', '', '']];
  const SOURADNICE_ROWS = [[], [klic, 49.1, 16.6, '', '']];
  const POCASI_ROWS = [[], ['ev-d', '1. 8. 2026', 'OK', 61, 14]];

  const ctx = nactiRadar({ urlFetch: frontaFetchu(['throw', 'throw', 'throw', 'throw']) });
  const ss = fakeSpreadsheet({
    AKCE: AKCE_ROWS, SOUŘADNICE: SOURADNICE_ROWS, POČASÍ: POCASI_ROWS, KONTROLY: [[]],
  });

  ctx.aktualizujPocasi_(ss);

  const zaznam = ctx.readPocasi_(ss).find(p => p.id === 'ev-d');
  assert.equal(zaznam.stav, 'CHYBA');
  assert.equal(zaznam.kod, 61, 'poslední známý kód zůstal zachovaný, ne smazaný');
  assert.equal(zaznam.teplota, 14);
});

test('v3.22: aktualizujPocasi_ – zrušené/proběhlé a minulé akce se nezpracovávají', () => {
  const dnes = new Date(); dnes.setHours(0, 0, 0, 0);
  const vcera = pridatDny_(dnes, -1);
  const zitra = pridatDny_(dnes, 1);
  const AKCE_ROWS = [
    [],
    ['ev-e', czDatum_(zitra), '', '', 'Zrušená', 'Místo E', 'Obec E', '', '', '', '', '', '', 'zrušeno'],
    ['ev-f', czDatum_(vcera), '', '', 'Minulá', 'Místo F', 'Obec F', '', '', '', '', '', '', ''],
  ];
  const ctx = nactiRadar({ urlFetch: frontaFetchu([], []) });   // fronta by spadla na prázdno, kdyby se volalo
  const ss = fakeSpreadsheet({ AKCE: AKCE_ROWS, SOUŘADNICE: [[]], KONTROLY: [[]] });

  ctx.aktualizujPocasi_(ss);

  assert.equal(ctx.readPocasi_(ss).length, 0, 'žádná akce nesplňuje podmínku budoucí+neproběhlá/nezrušená');
});

// ---------------------------------------------------------------------------
// v3.26: Cache apiEvents – sestavKlicCacheEventu_, fail-open, cache-hit/miss
// ---------------------------------------------------------------------------

test('v3.26: sestavKlicCacheEventu_ – stejné vstupy dají stejný klíč', () => {
  const a = r.sestavKlicCacheEventu_('42', 'Brno', 'vojta', true);
  const b = r.sestavKlicCacheEventu_('42', 'Brno', 'vojta', true);
  assert.equal(a, b);
});

test('v3.26: sestavKlicCacheEventu_ – různý profil/uživatel/verze/zahrnoutOznacene dá různý klíč', () => {
  const zaklad = r.sestavKlicCacheEventu_('1', 'Brno', 'vojta', true);
  assert.notEqual(zaklad, r.sestavKlicCacheEventu_('2', 'Brno', 'vojta', true), 'jiná verze');
  assert.notEqual(zaklad, r.sestavKlicCacheEventu_('1', 'Praha', 'vojta', true), 'jiný profil');
  assert.notEqual(zaklad, r.sestavKlicCacheEventu_('1', 'Brno', 'monika', true), 'jiný uživatel');
  assert.notEqual(zaklad, r.sestavKlicCacheEventu_('1', 'Brno', 'vojta', false), 'jiné zahrnoutOznacene');
});

test('v3.26: sestavKlicCacheEventu_ – profil/uživatel se normalizují (case-insensitive)', () => {
  assert.equal(
    r.sestavKlicCacheEventu_('1', 'Brno', 'Vojta', true),
    r.sestavKlicCacheEventu_('1', 'BRNO', 'vojta', true));
});

test('v3.26: ziskatVerziCacheEventu_ – bez předchozí invalidace vrátí "0"', () => {
  const ctx = nactiRadar();
  assert.equal(ctx.ziskatVerziCacheEventu_(), '0');
});

test('v3.26: invalidovatCacheEventu_ posune verzi – další ziskatVerziCacheEventu_ ji vidí', () => {
  const ctx = nactiRadar();
  const puvodni = ctx.ziskatVerziCacheEventu_();
  ctx.invalidovatCacheEventu_();
  const nova = ctx.ziskatVerziCacheEventu_();
  assert.notEqual(nova, puvodni);
});

test('v3.26: ziskatVerziCacheEventu_ – fail-open (CacheService nedostupný) vrátí "0", nespadne', () => {
  const ctx = nactiRadar({ cacheThrows: true });
  assert.equal(ctx.ziskatVerziCacheEventu_(), '0');
});

test('v3.26: invalidovatCacheEventu_ – fail-open (CacheService nedostupný) nevyhodí výjimku', () => {
  const ctx = nactiRadar({ cacheThrows: true });
  assert.doesNotThrow(() => ctx.invalidovatCacheEventu_());
});

test('v3.26: nactiZCacheEventu_/ulozitDoCacheEventu_ – round-trip uloží a přečte stejný objekt', () => {
  const ctx = nactiRadar();
  const klic = ctx.sestavKlicCacheEventu_('0', 'Brno', '', false);
  assert.equal(ctx.nactiZCacheEventu_(klic), null, 'zatím nic uloženo – miss');
  const data = { ok: true, profil: 'Brno', akce: [{ id: 'x' }] };
  ctx.ulozitDoCacheEventu_(klic, data);
  // Cross-realm past (viz SKILL.md): `data` je z realmu testu, přečtená
  // hodnota prošla JSON.parse uvnitř vm sandboxu → jiný Object.prototype,
  // deepStrictEqual by padlo i při identickém obsahu. Porovnat přes JSON.
  assert.equal(JSON.stringify(ctx.nactiZCacheEventu_(klic)), JSON.stringify(data));
});

test('v3.26: nactiZCacheEventu_ – fail-open (CacheService nedostupný) vrátí null, nespadne', () => {
  const ctx = nactiRadar({ cacheThrows: true });
  assert.equal(ctx.nactiZCacheEventu_('cokoli'), null);
});

test('v3.26: ulozitDoCacheEventu_ – fail-open (CacheService nedostupný) nevyhodí výjimku', () => {
  const ctx = nactiRadar({ cacheThrows: true });
  assert.doesNotThrow(() => ctx.ulozitDoCacheEventu_('cokoli', { a: 1 }));
});

/** Sheet, co si počítá, kolikrát se na něj zavolalo getRange – aby šlo
 *  přímo dokázat, že cache-hit AKCE vůbec nečte (a invalidace ji donutí
 *  přečíst znovu), ne jen že vrací "nějaká" data. */
class PocitaciMemSheet extends MemSheet {
  constructor(rows) { super(rows); this.pocetGetRange = 0; }
  getRange(...args) { this.pocetGetRange++; return super.getRange(...args); }
}

test('v3.26: readEventsApi_ – cache hit nečte AKCE znovu; invalidace vynutí nové čtení', () => {
  const zitra = pridatDny_(new Date(), 1);
  const akceSheet = new PocitaciMemSheet([
    [],
    ['ev-1', czDatum_(zitra), '', '', 'Akce', 'Místo', 'Brno', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'Brno'],
  ]);
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ AKCE: akceSheet });

  const prvni = ctx.readEventsApi_(ss, 'Brno', false, '');
  assert.equal(prvni.akce.length, 1);
  assert.equal(akceSheet.pocetGetRange, 1, 'první volání musí přečíst AKCE');

  const druhy = ctx.readEventsApi_(ss, 'Brno', false, '');
  assert.deepEqual(druhy, prvni, 'z cache musí přijít identická odpověď');
  assert.equal(akceSheet.pocetGetRange, 1, 'druhé volání (cache hit) AKCE znovu nečte');

  ctx.invalidovatCacheEventu_();   // simulace zápisu jinde (upsertEvents_/apiToggle_/…)
  const treti = ctx.readEventsApi_(ss, 'Brno', false, '');
  assert.equal(treti.akce.length, 1);
  assert.equal(akceSheet.pocetGetRange, 2, 'po invalidaci se musí AKCE přečíst znovu');
});

test('v3.26: readEventsApi_ – různí uživatelé nedostanou data z cache toho druhého', () => {
  const zitra = pridatDny_(new Date(), 1);
  const akceSheet = new PocitaciMemSheet([
    [],
    ['ev-1', czDatum_(zitra), '', '', 'Akce', 'Místo', 'Brno', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'Brno'],
  ]);
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ AKCE: akceSheet });

  ctx.readEventsApi_(ss, 'Brno', true, 'vojta');
  assert.equal(akceSheet.pocetGetRange, 1);
  ctx.readEventsApi_(ss, 'Brno', true, 'monika');
  assert.equal(akceSheet.pocetGetRange, 2, 'jiný uzivatelId = jiný cache klíč = znovu čte AKCE');
});

test('v3.26: readEventsApi_ – funguje i s nedostupným CacheService (fail-open, žádný pád)', () => {
  const zitra = pridatDny_(new Date(), 1);
  const akceSheet = new PocitaciMemSheet([
    [],
    ['ev-1', czDatum_(zitra), '', '', 'Akce', 'Místo', 'Brno', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'Brno'],
  ]);
  const ctx = nactiRadar({ cacheThrows: true });
  const ss = fakeSpreadsheet({ AKCE: akceSheet });

  const prvni = ctx.readEventsApi_(ss, 'Brno', false, '');
  assert.equal(prvni.akce.length, 1);
  const druhy = ctx.readEventsApi_(ss, 'Brno', false, '');
  assert.equal(druhy.akce.length, 1);
  assert.equal(akceSheet.pocetGetRange, 2, 'bez funkční cache se AKCE čte při každém volání znovu – správně, ne pád');
});

// ---------------------------------------------------------------------------
// v3.28: readEventsApi_ – podkategorie v odpovědi (sloupec J → pole `podkategorie`)
// ---------------------------------------------------------------------------

test('v3.28: readEventsApi_ – validní podkategorie ze sloupce J se objeví v odpovědi', () => {
  const zitra = pridatDny_(new Date(), 1);
  const akceSheet = new MemSheet([
    [],
    ['ev-1', czDatum_(zitra), '', '', 'Koncert', 'Sál', 'Brno', '', 'koncerty', 'jazz/blues;klasika',
      '', '', '', 'potvrzeno', '', '', '', '', '', '', '', '', '', '', 'Brno'],
  ]);
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ AKCE: akceSheet });
  const vysledek = ctx.readEventsApi_(ss, 'Brno', false, '');
  shodneNapricRealmy(vysledek.akce[0].podkategorie.sort(), ['jazz/blues', 'klasika']);
});

test('v3.28: readEventsApi_ – kategorie folklor: sloupec J se ignoruje, použije se folklorniRegion_(profil)', () => {
  const zitra = pridatDny_(new Date(), 1);
  const akceSheet = new MemSheet([
    [],
    ['ev-2', czDatum_(zitra), '', '', 'Slavnost', 'Náměstí', 'Olomouc', '', 'folklor', 'text, co tam AI nemela psat',
      '', '', '', 'potvrzeno', '', '', '', '', '', '', '', '', '', '', 'Olomouc'],
  ]);
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ AKCE: akceSheet });
  const vysledek = ctx.readEventsApi_(ss, 'Olomouc', false, '');
  shodneNapricRealmy(vysledek.akce[0].podkategorie, ['Haná']);
});

// ---------------------------------------------------------------------------
// v3.29: EMAIL_TIPY – ensureEmailTipySheet_, apiEmailTip_ (webhook příjem)
// ---------------------------------------------------------------------------

test('v3.29: ensureEmailTipySheet_ – vytvoří list s hlavičkou, pokud chybí', () => {
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({});
  const sh = ctx.ensureEmailTipySheet_(ss);
  // Pozn.: top-level `const EMAIL_TIPY_HLAVICKA` není v cross-realm ctx
  // dosažitelná (jen function-deklarace jsou vlastnostmi globálu, viz
  // SKILL.md) – očekávaná hlavička je proto vypsaná doslova, ne přes ctx.
  shodneNapricRealmy(sh.getRange(1, 1, 1, 9).getValues()[0],
    ['ID', 'Přijato', 'Odesílatel', 'Předmět', 'Text', 'Stav', 'ID akce', 'Zpracováno kdy', 'Poznámka']);
});

test('v3.29: ensureEmailTipySheet_ – existující list se znovu nevytváří (data zůstanou)', () => {
  const ctx = nactiRadar();
  const existujici = new MemSheet([['ID', 'Přijato', 'Odesílatel', 'Předmět', 'Text', 'Stav', 'ID akce', 'Zpracováno kdy', 'Poznámka'], ['x', '', '', '', '', '', '', '', '']]);
  const ss = fakeSpreadsheet({ EMAIL_TIPY: existujici });
  const sh = ctx.ensureEmailTipySheet_(ss);
  assert.equal(sh.getLastRow(), 2, 'existující řádek se nesmí ztratit');
});

test('v3.29: apiEmailTip_ – chybí nastavený token na appce → ok:false, žádný zápis', () => {
  const ctx = nactiRadar();   // bez properties = EMAIL_WEBHOOK_TOKEN není nastaven
  const ss = fakeSpreadsheet({});
  const vysledek = ctx.apiEmailTip_(ss, 'cokoliv', 'a@b.cz', 'Předmět', 'Text tipu.');
  assert.equal(vysledek.ok, false);
  assert.equal(ss.getSheetByName('EMAIL_TIPY'), null, 'list se nemá vytvořit, když se rovnou zamítne na tokenu');
});

test('v3.29: apiEmailTip_ – špatný token → ok:false', () => {
  const ctx = nactiRadar({ properties: { EMAIL_WEBHOOK_TOKEN: 'spravny-token' } });
  const ss = fakeSpreadsheet({});
  const vysledek = ctx.apiEmailTip_(ss, 'spatny-token', 'a@b.cz', 'Předmět', 'Text tipu.');
  assert.equal(vysledek.ok, false);
  assert.match(vysledek.error, /token/i);
});

test('v3.29: apiEmailTip_ – prázdný text (i jen bílé znaky) → ok:false', () => {
  const ctx = nactiRadar({ properties: { EMAIL_WEBHOOK_TOKEN: 'tok' } });
  const ss = fakeSpreadsheet({});
  assert.equal(ctx.apiEmailTip_(ss, 'tok', 'a@b.cz', 'X', '').ok, false);
  assert.equal(ctx.apiEmailTip_(ss, 'tok', 'a@b.cz', 'X', '   ').ok, false);
});

test('v3.29: apiEmailTip_ – text nad limit délky (5000 znaků) → ok:false, žádný zápis', () => {
  const ctx = nactiRadar({ properties: { EMAIL_WEBHOOK_TOKEN: 'tok' } });
  const ss = fakeSpreadsheet({});
  const dlouhy = 'a'.repeat(5001);
  const vysledek = ctx.apiEmailTip_(ss, 'tok', 'a@b.cz', 'X', dlouhy);
  assert.equal(vysledek.ok, false);
  assert.equal(ss.getSheetByName('EMAIL_TIPY'), null);
});

test('v3.29: apiEmailTip_ – text přesně na limitu (5000 znaků) ještě projde', () => {
  const ctx = nactiRadar({ properties: { EMAIL_WEBHOOK_TOKEN: 'tok' } });
  const ss = fakeSpreadsheet({});
  const naLimitu = 'a'.repeat(5000);
  const vysledek = ctx.apiEmailTip_(ss, 'tok', 'a@b.cz', 'X', naLimitu);
  assert.equal(vysledek.ok, true);
});

test('v3.29: apiEmailTip_ – OK případ zapíše řádek se stavem "nové" a vrátí id', () => {
  const ctx = nactiRadar({ properties: { EMAIL_WEBHOOK_TOKEN: 'tajny-token' } });
  const ss = fakeSpreadsheet({});
  const vysledek = ctx.apiEmailTip_(ss, 'tajny-token', 'pratele@example.com', 'Tip na akci', 'Zítra je v parku jarmark.');
  assert.equal(vysledek.ok, true);
  assert.equal(typeof vysledek.id, 'string');
  assert.ok(vysledek.id.length > 0);

  const sh = ss.getSheetByName('EMAIL_TIPY');
  const radek = sh.getRange(2, 1, 1, 9).getValues()[0];
  assert.equal(radek[0], vysledek.id);          // ID
  assert.equal(radek[2], 'pratele@example.com'); // Odesílatel
  assert.equal(radek[3], 'Tip na akci');         // Předmět
  assert.equal(radek[4], 'Zítra je v parku jarmark.'); // Text
  assert.equal(radek[5], 'nové');                // Stav
  assert.equal(radek[6], '');                    // ID akce – zatím prázdné
});

test('v3.29: apiEmailTip_ – from/subject se ořežou o bílé znaky, chybějící pole nespadnou', () => {
  const ctx = nactiRadar({ properties: { EMAIL_WEBHOOK_TOKEN: 'tok' } });
  const ss = fakeSpreadsheet({});
  const vysledek = ctx.apiEmailTip_(ss, 'tok', '  a@b.cz  ', undefined, 'Text.');
  assert.equal(vysledek.ok, true);
  const radek = ss.getSheetByName('EMAIL_TIPY').getRange(2, 1, 1, 9).getValues()[0];
  assert.equal(radek[2], 'a@b.cz');
  assert.equal(radek[3], '');
});

test('v3.29: routePost_ – akce "email-tip" se routuje na apiEmailTip_', () => {
  const ctx = nactiRadar({ properties: { EMAIL_WEBHOOK_TOKEN: 'tok' } });
  const ss = fakeSpreadsheet({});
  const vysledek = ctx.routePost_({ akce: 'email-tip', token: 'tok', from: 'a@b.cz', subject: 'X', text: 'Text tipu.' }, ss);
  assert.equal(vysledek.ok, true);
  assert.equal(ss.getSheetByName('EMAIL_TIPY').getLastRow(), 2);
});

// ---------------------------------------------------------------------------
// v3.29: nazvyProfiluLokalit_, zpracovatEmailTipy_ – zpracování fronty
// EMAIL_TIPY (AI ověření webem + zápis do AKCE, viz krok B)
// ---------------------------------------------------------------------------

test('nazvyProfiluLokalit_: seznam názvů ze sloupce B, prázdné řádky vynechá', () => {
  const lok = new MemSheet([[], ['id1', 'Brno'], ['id2', ''], ['id3', 'Znojmo']]);
  const ss = fakeSpreadsheet({ LOKALITY: lok });
  const ctx = nactiRadar();
  shodneNapricRealmy(ctx.nazvyProfiluLokalit_(ss), ['Brno', 'Znojmo']);
});

test('nazvyProfiluLokalit_: chybějící list LOKALITY → prázdné pole, nespadne', () => {
  const ss = fakeSpreadsheet({});
  const ctx = nactiRadar();
  shodneNapricRealmy(ctx.nazvyProfiluLokalit_(ss), []);
});

/** Minimální fake KRITÉRIA sheet pro readCriteria_ (čte přes A1 adresy a
 *  getDisplayValue, ne přes numerické getRange jako MemSheet). */
function fakeKriteria_(cells) {
  return { getRange: (a1) => ({ getDisplayValue: () => String((cells && cells[a1]) || '') }) };
}

const EMAIL_TIPY_HLAVICKA_TEST = ['ID', 'Přijato', 'Odesílatel', 'Předmět', 'Text', 'Stav', 'ID akce', 'Zpracováno kdy', 'Poznámka'];

/** Sestaví jeden řádek EMAIL_TIPY ve zvoleném stavu (výchozí "nové"). */
function emailTipRadek_(id, text, stav) {
  return [id, '19. 8. 2026 10:00', 'pratele@example.com', 'Tip', text, stav || 'nové', '', '', ''];
}

function zakladniSs_(emailTipyRows, akceRows) {
  return fakeSpreadsheet({
    EMAIL_TIPY: new MemSheet([EMAIL_TIPY_HLAVICKA_TEST].concat(emailTipyRows)),
    LOKALITY: new MemSheet([[], ['id1', 'Brno'], ['id2', 'Olomouc']]),
    'KRITÉRIA': fakeKriteria_({ B2: 'Brno', B3: '90 min', B4: '2', B5: 'vše', B6: 'ano', B7: 'ano' }),
    AKCE: new MemSheet(akceRows || [[]]),
    KONTROLY: new MemSheet([[]]),
  });
}

const EMAIL_TIP_EVENT = { id: 'et-jarmark', datum_od: '10. 8. 2026', nazev: 'Jarmark', misto: 'Park', obec: 'Brno', kategorie: 'jarmarky', stav: 'potvrzeno' };

test('zpracovatEmailTipy_: chybějící list EMAIL_TIPY → nulové stats, žádný pád', () => {
  const ss = fakeSpreadsheet({});
  const ctx = nactiRadar();
  const stats = ctx.zpracovatEmailTipy_(ss);
  shodneNapricRealmy(stats, { celkem: 0, ok: 0, chyba: 0, nelzeOverit: 0 });
});

test('zpracovatEmailTipy_: prázdný EMAIL_TIPY (jen hlavička) → nulové stats', () => {
  const ss = zakladniSs_([]);
  const ctx = nactiRadar();
  const stats = ctx.zpracovatEmailTipy_(ss);
  shodneNapricRealmy(stats, { celkem: 0, ok: 0, chyba: 0, nelzeOverit: 0 });
});

test('zpracovatEmailTipy_: řádky mimo stav "nové" se přeskočí beze změny', () => {
  const ss = zakladniSs_([
    emailTipRadek_('a', 'text a', 'zpracováno-ok'),
    emailTipRadek_('b', 'text b', 'zpracováno-chyba'),
  ]);
  const ctx = nactiRadar();
  const stats = ctx.zpracovatEmailTipy_(ss);
  shodneNapricRealmy(stats, { celkem: 0, ok: 0, chyba: 0, nelzeOverit: 0 });
  const radky = ss.getSheetByName('EMAIL_TIPY').getRange(2, 1, 2, 9).getValues();
  assert.equal(radky[0][5], 'zpracováno-ok', 'stav se nemá přepsat');
});

test('zpracovatEmailTipy_: AI nenajde/neověří akci (prázdné events) → "nelze-ověřit"', () => {
  const ss = zakladniSs_([emailTipRadek_('a', 'nesmyslný text')]);
  const resp = anthropicResp({ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'report_events', input: { events: [] } }] });
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([resp]) });
  const stats = ctx.zpracovatEmailTipy_(ss);
  shodneNapricRealmy(stats, { celkem: 1, ok: 0, chyba: 0, nelzeOverit: 1 });
  const radek = ss.getSheetByName('EMAIL_TIPY').getRange(2, 1, 1, 9).getValues()[0];
  assert.equal(radek[5], 'nelze-ověřit');
  assert.match(radek[8], /nena[šs]la|nenaslo|neověřila/i);
});

test('zpracovatEmailTipy_: obec mimo pokryté profily → "nelze-ověřit" s poznámkou, nezapíše do AKCE', () => {
  const ss = zakladniSs_([emailTipRadek_('a', 'akce v neznámém městě')]);
  const mimoProfil = Object.assign({}, EMAIL_TIP_EVENT, { obec: 'Nikde nad Nislou' });
  const resp = anthropicResp({ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'report_events', input: { events: [mimoProfil] } }] });
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([resp]) });
  const stats = ctx.zpracovatEmailTipy_(ss);
  shodneNapricRealmy(stats, { celkem: 1, ok: 0, chyba: 0, nelzeOverit: 1 });
  const radek = ss.getSheetByName('EMAIL_TIPY').getRange(2, 1, 1, 9).getValues()[0];
  assert.equal(radek[5], 'nelze-ověřit');
  assert.match(radek[8], /Nikde nad Nislou/);
  assert.equal(ss.getSheetByName('AKCE').getLastRow(), 1, 'do AKCE se nic nezapsalo (jen hlavička)');
});

// Prázdný Nominatim výsledek (žádná shoda) – použito jako stub odpověď pro
// geokódování, které zajistitSouradniceProAkce_ vyvolá po KAŽDÉM úspěšně
// upsertnutém tipu (samostatný fetch navíc, mimo AI ověření). Zajišťuje čistý
// null bez výjimky, ať zůstane fronta odpovědí v testech správně zarovnaná.
const GEOKOD_PRAZDNY = { code: 200, body: [] };

test('zpracovatEmailTipy_: ověřená akce se zapíše do AKCE, řádek dostane "zpracováno-ok" + ID akce', () => {
  const ss = zakladniSs_([emailTipRadek_('a', 'zítra jarmark v Brně')]);
  const resp = anthropicResp({ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'report_events', input: { events: [EMAIL_TIP_EVENT] } }] });
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([resp, GEOKOD_PRAZDNY]) });
  const stats = ctx.zpracovatEmailTipy_(ss);
  shodneNapricRealmy(stats, { celkem: 1, ok: 1, chyba: 0, nelzeOverit: 0 });

  const radek = ss.getSheetByName('EMAIL_TIPY').getRange(2, 1, 1, 9).getValues()[0];
  assert.equal(radek[5], 'zpracováno-ok');
  assert.equal(radek[6], 'et-jarmark');

  const akce = ss.getSheetByName('AKCE').getRange(2, 1, 1, 25).getValues()[0];
  assert.equal(akce[4], 'Jarmark');       // E: název
  assert.equal(akce[6], 'Brno');          // G: obec
  assert.equal(akce[24], 'Brno');         // Y: profil – podle obce, ne podle "aktivního" profilu
  assert.match(akce[18], /e-mailový tip/); // S: primarni_zdroj dostal fallback tag
});

test('zpracovatEmailTipy_: chyba při volání AI (výpadek sítě) → "zpracováno-chyba" s chybovou zprávou', () => {
  const ss = zakladniSs_([emailTipRadek_('a', 'text')]);
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu(['throw']) });
  const stats = ctx.zpracovatEmailTipy_(ss);
  shodneNapricRealmy(stats, { celkem: 1, ok: 0, chyba: 1, nelzeOverit: 0 });
  const radek = ss.getSheetByName('EMAIL_TIPY').getRange(2, 1, 1, 9).getValues()[0];
  assert.equal(radek[5], 'zpracováno-chyba');
  assert.match(radek[8], /síť spadla/);
});

test('zpracovatEmailTipy_: víc řádků – zpracují se jen ty "nové", stats sečtou všechny výsledky', () => {
  const ss = zakladniSs_([
    emailTipRadek_('a', 'ok tip'),
    emailTipRadek_('b', 'uz hotovo', 'zpracováno-ok'),
    emailTipRadek_('c', 'nejde overit'),
  ]);
  const respOk = anthropicResp({ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'report_events', input: { events: [EMAIL_TIP_EVENT] } }] });
  const respPrazdne = anthropicResp({ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'report_events', input: { events: [] } }] });
  // Pořadí ve frontě musí sedět s pořadím zpracování řádků: řádek 'a' (ok tip)
  // vyvolá AI dotaz + navazující geokódování (viz GEOKOD_PRAZDNY výš), teprve
  // pak přijde na řadu řádek 'c' (nejde ověřit, jen AI dotaz, bez geokódování).
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([respOk, GEOKOD_PRAZDNY, respPrazdne]) });
  const stats = ctx.zpracovatEmailTipy_(ss);
  shodneNapricRealmy(stats, { celkem: 2, ok: 1, chyba: 0, nelzeOverit: 1 });
});

// ---------------------------------------------------------------------------
// v3.37: navrhniDuplicity_ / smazatPotvrzeneDuplicity_ – "Odstranit duplicity"
// nahrazeno režimem návrhu k ručnímu schválení (viz BACKLOG.md – tři po sobě
// jdoucí kola false positive nálezů u automatického mazání, v3.34–v3.36).
// ---------------------------------------------------------------------------

/** Plný (25sloupcový) řádek AKCE s ID – na rozdíl od akceRadek() výš (jen
 *  sloupce pro najdiDuplicity_) potřebujeme ID pro najdiAkciPodleId_. */
function akceRadekId_({ id, nazev = '', datumOd = '3. 8. 2026', profil = 'Brno', misto = '' } = {}) {
  const row = new Array(25).fill('');
  row[0] = id; row[1] = datumOd; row[4] = nazev; row[5] = misto; row[13] = 'potvrzeno'; row[24] = profil;
  return row;
}

// Lokální kopie – `const` z .gs sandboxu se (na rozdíl od `function`) na ctx
// nepřenáší, stejný gotcha jako EMAIL_TIPY_HLAVICKA_TEST výš v souboru.
const NAVRH_DUPLICIT_HLAVICKA_TEST = ['Datum návrhu', 'ID (ponechat)', 'Název (ponechat)',
  'ID (smazat)', 'Název (smazat)', 'Datum od (obou)', 'Profil', 'Stav', 'Poznámka'];
const NAVRH_DUPLICIT_STAV_TEST = {
  POTVRZENO: 'Potvrzeno ke smazání',
  ZAMITNUTO: 'Zamítnuto',
  SMAZANO: 'Smazáno',
  CHYBA: 'Chyba: řádek nenalezen',
};

test('navrhniDuplicity_: najde kandidáty a zapíše je do NÁVRH DUPLICIT, AKCE zůstane beze změny', () => {
  const akce = [
    akceRadekId_({ id: 'a1', nazev: 'Balkan Night', datumOd: '7. 8. 2026' }),
    akceRadekId_({ id: 'a2', nazev: 'Balkan Night', datumOd: '8. 8. 2026' }),
  ];
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat(akce)), KONTROLY: new MemSheet([[]]) });
  const ctx = nactiRadar();
  const vysledek = ctx.navrhniDuplicity_(ss);
  assert.equal(vysledek.navrzeno, 1);

  const navrhSh = ss.getSheetByName('NÁVRH DUPLICIT');
  assert.ok(navrhSh, 'list NÁVRH DUPLICIT se má vytvořit');
  const radek = navrhSh.getRange(2, 1, 1, 9).getValues()[0];
  assert.equal(radek[1], 'a1');   // ID (ponechat)
  assert.equal(radek[3], 'a2');   // ID (smazat)
  assert.equal(radek[7], '');     // Stav prázdný – čeká na rozhodnutí

  const akceData = ss.getSheetByName('AKCE').getRange(2, 1, 2, 25).getValues();
  assert.equal(akceData.length, 2, 'AKCE si zachovalo oba řádky – nic se nesmazalo');
  assert.equal(akceData[1][0], 'a2', 'druhý řádek (kandidát na smazání) v AKCE pořád existuje');
});

test('navrhniDuplicity_: pár už v NÁVRH DUPLICIT existuje (i s prázdným Stav) → znovu nepřidá', () => {
  const akce = [
    akceRadekId_({ id: 'a1', nazev: 'Balkan Night', datumOd: '7. 8. 2026' }),
    akceRadekId_({ id: 'a2', nazev: 'Balkan Night', datumOd: '8. 8. 2026' }),
  ];
  const ctx = nactiRadar();
  const existujiciRadek = ['31. 8. 2026', 'a1', 'Balkan Night', 'a2', 'Balkan Night', '7. 8. 2026 / 8. 8. 2026', 'Brno', '', ''];
  const ss = fakeSpreadsheet({
    AKCE: new MemSheet([[]].concat(akce)),
    'NÁVRH DUPLICIT': new MemSheet([NAVRH_DUPLICIT_HLAVICKA_TEST, existujiciRadek]),
    KONTROLY: new MemSheet([[]]),
  });
  const vysledek = ctx.navrhniDuplicity_(ss);
  assert.equal(vysledek.navrzeno, 0);
  assert.equal(ss.getSheetByName('NÁVRH DUPLICIT').getLastRow(), 2, 'zůstal jen ten jeden existující řádek');
});

// v3.40: auditDat_ nemá znovu hlásit jako problém páry, které už byly
// ručně posouzené v NÁVRH DUPLICIT (bez ohledu na Stav) – viz BACKLOG.md.
test('auditDat_: pár už posouzený v NÁVRH DUPLICIT (Stav "Zamítnuto") se znovu nehlásí jako problém', () => {
  const akce = [
    akceRadekId_({ id: 'a1', nazev: 'Balkan Night', datumOd: '7. 8. 2026' }),
    akceRadekId_({ id: 'a2', nazev: 'Balkan Night', datumOd: '8. 8. 2026' }),
  ];
  const zamitnutyRadek = ['31. 8. 2026', 'a1', 'Balkan Night', 'a2', 'Balkan Night',
    '7. 8. 2026 / 8. 8. 2026', 'Brno', NAVRH_DUPLICIT_STAV_TEST.ZAMITNUTO, ''];
  const ss = fakeSpreadsheet({
    AKCE: new MemSheet([[]].concat(akce)),
    'NÁVRH DUPLICIT': new MemSheet([NAVRH_DUPLICIT_HLAVICKA_TEST, zamitnutyRadek]),
    KONTROLY: new MemSheet([[]]),
  });
  const ctx = nactiRadar();
  const vysledek = ctx.auditDat_(ss);
  assert.equal(vysledek.duplicity.length, 0, 'zamítnutý pár se nemá hlásit jako problém');
});

test('auditDat_: zcela nový, dosud neznámý pár duplicit se pořád správně hlásí', () => {
  const akce = [
    akceRadekId_({ id: 'b1', nazev: 'Nová akce X', datumOd: '10. 9. 2026' }),
    akceRadekId_({ id: 'b2', nazev: 'Nová akce X', datumOd: '10. 9. 2026' }),
  ];
  const ss = fakeSpreadsheet({
    AKCE: new MemSheet([[]].concat(akce)),
    KONTROLY: new MemSheet([[]]),
  });
  const ctx = nactiRadar();
  const vysledek = ctx.auditDat_(ss);
  assert.equal(vysledek.duplicity.length, 1, 'nový pár se má pořád hlásit');
});

test('smazatPotvrzeneDuplicity_: smaže jen řádky se Stav "Potvrzeno ke smazání", ostatní ignoruje', () => {
  const akce = [
    akceRadekId_({ id: 'a1', nazev: 'Balkan Night', datumOd: '7. 8. 2026' }),
    akceRadekId_({ id: 'a2', nazev: 'Balkan Night', datumOd: '8. 8. 2026' }),
    akceRadekId_({ id: 'a3', nazev: 'Jiná akce', datumOd: '9. 8. 2026' }),
    akceRadekId_({ id: 'a4', nazev: 'Jiná akce 2', datumOd: '9. 8. 2026' }),
  ];
  const ctx = nactiRadar();
  const navrh = [
    NAVRH_DUPLICIT_HLAVICKA_TEST,
    ['31. 8. 2026', 'a1', 'Balkan Night', 'a2', 'Balkan Night', '...', 'Brno', NAVRH_DUPLICIT_STAV_TEST.POTVRZENO, ''],
    ['31. 8. 2026', 'a3', 'Jiná akce', 'a4', 'Jiná akce 2', '...', 'Brno', NAVRH_DUPLICIT_STAV_TEST.ZAMITNUTO, ''],
  ];
  const ss = fakeSpreadsheet({
    AKCE: new MemSheet([[]].concat(akce)),
    'NÁVRH DUPLICIT': new MemSheet(navrh),
    KONTROLY: new MemSheet([[]]),
  });
  const vysledek = ctx.smazatPotvrzeneDuplicity_(ss);
  assert.equal(vysledek.smazano, 1);

  const akceIds = ss.getSheetByName('AKCE').getRange(2, 1, 3, 25).getValues().map(r => r[0]);
  shodneNapricRealmy(akceIds, ['a1', 'a3', 'a4']);   // a2 smazáno, ostatní zůstaly

  const navrhStavy = ss.getSheetByName('NÁVRH DUPLICIT').getRange(2, 8, 2, 1).getValues().map(r => r[0]);
  assert.equal(navrhStavy[0], NAVRH_DUPLICIT_STAV_TEST.SMAZANO);
  assert.equal(navrhStavy[1], NAVRH_DUPLICIT_STAV_TEST.ZAMITNUTO, 'zamítnutý řádek zůstal beze změny');
});

test('smazatPotvrzeneDuplicity_: najde řádek podle ID správně i po posunu pořadí v AKCE (ne podle uloženého čísla řádku)', () => {
  // Simulace: mezi navrhniDuplicity_ a potvrzením přibyl na začátek nový
  // řádek, takže se všechno posunulo o 1 – identifikace musí jít přes ID,
  // ne přes dřív zapamatované/domnělé číslo řádku.
  const akce = [
    akceRadekId_({ id: 'novy', nazev: 'Něco úplně jiného', datumOd: '1. 8. 2026' }),
    akceRadekId_({ id: 'a1', nazev: 'Balkan Night', datumOd: '7. 8. 2026' }),
    akceRadekId_({ id: 'a2', nazev: 'Balkan Night', datumOd: '8. 8. 2026' }),
  ];
  const ctx = nactiRadar();
  const navrh = [
    NAVRH_DUPLICIT_HLAVICKA_TEST,
    ['31. 8. 2026', 'a1', 'Balkan Night', 'a2', 'Balkan Night', '...', 'Brno', NAVRH_DUPLICIT_STAV_TEST.POTVRZENO, ''],
  ];
  const ss = fakeSpreadsheet({
    AKCE: new MemSheet([[]].concat(akce)),
    'NÁVRH DUPLICIT': new MemSheet(navrh),
    KONTROLY: new MemSheet([[]]),
  });
  const vysledek = ctx.smazatPotvrzeneDuplicity_(ss);
  assert.equal(vysledek.smazano, 1);
  const akceIds = ss.getSheetByName('AKCE').getRange(2, 1, 2, 25).getValues().map(r => r[0]);
  shodneNapricRealmy(akceIds, ['novy', 'a1']);   // a2 smazáno, ne 'a1' ani 'novy' omylem
});

test('smazatPotvrzeneDuplicity_: potvrzený řádek, jehož ID už v AKCE neexistuje → označí Chyba, nespadne', () => {
  const akce = [akceRadekId_({ id: 'a1', nazev: 'Balkan Night', datumOd: '7. 8. 2026' })];
  const ctx = nactiRadar();
  const navrh = [
    NAVRH_DUPLICIT_HLAVICKA_TEST,
    ['31. 8. 2026', 'a1', 'Balkan Night', 'uz-nexistuje', 'Něco', '...', 'Brno', NAVRH_DUPLICIT_STAV_TEST.POTVRZENO, ''],
  ];
  const ss = fakeSpreadsheet({
    AKCE: new MemSheet([[]].concat(akce)),
    'NÁVRH DUPLICIT': new MemSheet(navrh),
    KONTROLY: new MemSheet([[]]),
  });
  const vysledek = ctx.smazatPotvrzeneDuplicity_(ss);
  assert.equal(vysledek.smazano, 0);
  const stav = ss.getSheetByName('NÁVRH DUPLICIT').getRange(2, 8, 1, 1).getValues()[0][0];
  assert.equal(stav, NAVRH_DUPLICIT_STAV_TEST.CHYBA);
});

test('smazatPotvrzeneDuplicity_: chybějící list NÁVRH DUPLICIT → nulový výsledek, nespadne', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]]) });
  const ctx = nactiRadar();
  const vysledek = ctx.smazatPotvrzeneDuplicity_(ss);
  assert.equal(vysledek.smazano, 0);
});

// ---------------------------------------------------------------------------
// v3.41: upsertEvents_ – audit log fuzzy sloučení (sloupec Z), viz BACKLOG.md
// "K PROŠETŘENÍ" (31. 8. 2026) – upsertEvents_ sdílí isSameName_/
// nazevTokens_/ruznyDenSerie_ s najdiDuplicity_, ale narozdíl od
// najdiDuplicity_ (přes navrhniDuplicity_, v3.37 – návrh k ručnímu
// schválení) sám automaticky přepisuje řádek existující akce, bez lidské
// kontroly. Log NEMĚNÍ chování, jen dělá tiché přepsání viditelným.
// ---------------------------------------------------------------------------

/** Plný (25sloupcový) řádek AKCE se všemi poli potřebnými pro test fuzzy
 *  sloučení – na rozdíl od akceRadek()/akceRadekId_() výš (jen sloupce pro
 *  najdiDuplicity_) potřebujeme i misto/kategorii/cenu/popis/datum_do, ať
 *  jde ověřit, co přesně upsertEvents_ tiše přepíše. */
function akceRadekFuzzy_({ id, nazev, datumOd, datumDo, misto, kategorie, cena, popis, stav = 'potvrzeno', profil = 'Brno' }) {
  const row = new Array(25).fill('');
  row[0] = id; row[1] = datumOd; row[2] = datumDo; row[4] = nazev; row[5] = misto;
  row[8] = kategorie; row[10] = cena; row[11] = popis; row[13] = stav;
  row[14] = 'NE'; row[15] = 'NE'; row[16] = '1. 6. 2026'; row[17] = '1. 6. 2026';
  row[24] = profil;
  return row;
}

/** Existující řádek: bezpříznaková "deštníková" položka série (krátký
 *  název, jen 2 významové tokeny po odečtení stopwordu "kulturni") –
 *  archetyp "kategorie D" z BACKLOG.md (v3.37): série vs. konkrétní akce. */
function existujiciAkceFuzzy_(overrides = {}) {
  return akceRadekFuzzy_(Object.assign({
    id: 'stary-1', datumOd: '15. 6. 2026', datumDo: '15. 6. 2026',
    nazev: 'Kulturní léto na Poděbradech', misto: 'Poděbradské nábřeží',
    kategorie: 'ostatní', cena: 'zdarma', popis: 'Celoletní kulturní program města.',
  }, overrides));
}

/** Nová akce (z AI vyhledávání téhož běhu) – jiné ID, stejné profil+datum_od
 *  (nutná podmínka fuzzy větve v upsertEvents_), ale jinak jiná KONKRÉTNÍ
 *  akce, jejíž název pouze OBSAHUJE název existujícího řádku jako
 *  podřetězec → isSameName_ podmnožinová větev shodu potvrdí bez ohledu na
 *  poměrový práh z v3.35 (ten chrání jen druhou, neporomnožinovou větev). */
const NOVA_AKCE_FUZZY_ = {
  id: 'novy-2', datum_od: '15. 6. 2026', datum_do: '16. 6. 2026',
  nazev: 'Divadelní představení – Kulturní léto na Poděbradech',
  misto: 'Zámecká zahrada', obec: 'Poděbrady', kategorie: 'divadlo',
  cena: '150 Kč', popis: 'Divadlo Continuo uvádí pohádku pro děti.',
  stav: 'potvrzeno',
};

/** v3.62: varianta NOVA_AKCE_FUZZY_, která je tatáž akce (série na začátku,
 *  za pomlčkou jen popis), takže ji pojistka jeAkceVSerii_ nezastaví. */
const NOVA_AKCE_FUZZY_TAZ_ = Object.assign({}, NOVA_AKCE_FUZZY_, { nazev: 'Kulturní léto na Poděbradech – letní program' });

test('v3.62: upsertEvents_ – původní fixture (konkrétní představení vs. série) se už nespáruje, představení je nový řádek', () => {
  // Do v3.61 tenhle případ dokumentoval fuzzy shodu, která tiše přepsala celý
  // řádek série daty představení. Byla to falešná shoda, od v3.62 ji zastaví
  // jeAkceVSerii_ (série za pomlčkou).
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciAkceFuzzy_()])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [NOVA_AKCE_FUZZY_]);
  assert.equal(stats.nove, 1);
  assert.equal(ss.getSheetByName('AKCE').getRange(2, 5, 1, 1).getValues()[0][0], 'Kulturní léto na Poděbradech');
});

test('upsertEvents_: fuzzy shoda názvu (podmnožinová větev isSameName_) se změnou termínu přepíše CELÝ obsah řádku, ne jen datum_do/stav', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciAkceFuzzy_()])) });
  const ctx = nactiRadar();
  const NOVA_AKCE_FUZZY_ = NOVA_AKCE_FUZZY_TAZ_;   // v3.62: tatáž akce, ne představení v sérii
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [NOVA_AKCE_FUZZY_]);

  assert.equal(stats.zmenene, 1);
  assert.equal(stats.nove, 0, 'nesmí založit nový řádek – musí najít existující fuzzy shodou');

  const row = ss.getSheetByName('AKCE').getRange(2, 1, 1, 25).getValues()[0];
  assert.equal(row[0], 'stary-1', 'ID zůstává původní (fuzzy merge do existujícího řádku, ne nová akce)');
  assert.equal(row[4], NOVA_AKCE_FUZZY_.nazev, 'název tiše přepsán novým');
  assert.equal(row[5], NOVA_AKCE_FUZZY_.misto, 'místo tiše přepsáno – ne jen datum_do/stav, jak by se dalo čekat');
  assert.equal(row[8], NOVA_AKCE_FUZZY_.kategorie, 'kategorie tiše přepsána');
  assert.equal(row[10], NOVA_AKCE_FUZZY_.cena, 'cena tiše přepsána');
  assert.equal(row[11], NOVA_AKCE_FUZZY_.popis, 'popis tiše přepsán');
  assert.equal(row[2], NOVA_AKCE_FUZZY_.datum_do);
  assert.equal(row[14], 'NE', 'Novinka zůstává zachovaná z původního řádku');
});

test('upsertEvents_: při fuzzy merge s přepsáním obsahu zapíše do sloupce Z (26) audit log se starým i novým názvem', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciAkceFuzzy_()])) });
  const ctx = nactiRadar();
  ctx.upsertEvents_(ss, { profil: 'Brno' }, [NOVA_AKCE_FUZZY_TAZ_]);   // v3.62: tatáž akce

  const hlavicka = ss.getSheetByName('AKCE').getRange(1, 26, 1, 1).getValues()[0][0];
  assert.equal(hlavicka, 'Log sloučení (fuzzy)');

  const log = ss.getSheetByName('AKCE').getRange(2, 26, 1, 1).getValues()[0][0];
  assert.match(log, /^\[fuzzy merge \d{1,2}\.\s?\d{1,2}\.\s?\d{4} \d{1,2}:\d{2}\] "Kulturní léto na Poděbradech" → "Kulturní léto na Poděbradech – letní program"; přepsáno: /);
  assert.match(log, /datum do/);
  assert.match(log, /místo/);
  assert.match(log, /kategorie/);
  assert.match(log, /cena/);
  assert.match(log, /popis/);
});

test('upsertEvents_: update přes PŘESNOU shodu ID (ne fuzzy) nezapisuje žádný log do sloupce Z', () => {
  const existujici = existujiciAkceFuzzy_({ id: 'a1', nazev: 'Normální akce' });
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujici])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'a1', datum_od: '15. 6. 2026', datum_do: '17. 6. 2026',   // posun termínu → changed=true
    nazev: 'Normální akce', misto: 'Poděbradské nábřeží', obec: 'Poděbrady',
    kategorie: 'ostatní', cena: 'zdarma', popis: 'Celoletní kulturní program města.',
    stav: 'potvrzeno',
  }]);

  assert.equal(stats.zmenene, 1);
  const log = ss.getSheetByName('AKCE').getRange(2, 26, 1, 1).getValues()[0][0];
  assert.equal(log, '', 'přesná shoda ID – žádný fuzzy log, i když se obsah legitimně změnil');
});

// ---------------------------------------------------------------------------
// v3.42: upsertEvents_ – `changed` se pro FUZZY větev počítá šířeji (přes
// zjistiZmenenaPole_/POLE_PRO_FUZZY_LOG_, i misto/kategorie/cena/popis), ne
// jen datum_od/datum_do/stav jako u přesné shody ID/klíče. Řeší BACKLOG.md
// "K PROŠETŘENÍ" (9. 9. 2026) – tiché ZAHOZENÍ dat jiné konkrétní akce, když
// fuzzy kandidát měl náhodou/strukturálně stejné datum_do+stav (u
// jednodenních akcí se stejným datem časté, ne vzácné). Přesná shoda ID/
// klíče zůstává na PŮVODNÍ užší definici – viz test níže, který chrání
// tenhle vědomý záměr z v2.8 (ignorovat kosmetickou přeformulaci AI) před
// regresí.
// ---------------------------------------------------------------------------

test('upsertEvents_: PŘESNÁ shoda ID, jen kosmetická přeformulace popisu/ceny (žádná změna data/stavu) → changed=false JAKO DOSUD', () => {
  const existujici = existujiciAkceFuzzy_({ id: 'a1', nazev: 'Normální akce' });
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujici])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'a1', datum_od: '15. 6. 2026', datum_do: '15. 6. 2026', stav: 'potvrzeno',   // beze změny
    nazev: 'Normální akce', misto: 'Poděbradské nábřeží', obec: 'Poděbrady', kategorie: 'ostatní',
    cena: 'zdarma (vstup volný)',                                    // AI přeformulovala cenu
    popis: 'Bohatý kulturní program po celé léto.',                  // AI přeformulovala popis
  }]);

  assert.equal(stats.bezZmeny, 1, 'exaktní ID shoda ignoruje kosmetickou přeformulaci textu – beze změny, jako od v2.8');
  assert.equal(stats.zmenene, 0);
  const row = ss.getSheetByName('AKCE').getRange(2, 1, 1, 25).getValues()[0];
  assert.equal(row[10], 'zdarma', 'cena zůstává PŮVODNÍ – exaktní shoda nová textová pole nepřebírá');
  assert.equal(row[11], 'Celoletní kulturní program města.', 'popis zůstává PŮVODNÍ ze stejného důvodu');
});

test('upsertEvents_: série vs. konkrétní akce téhož dne („Divadelní představení – Kulturní léto…“) → nespárují se, akce je nový řádek a série zůstává (v3.62, dřív v3.42)', () => {
  // v3.42 tenhle případ řešila širokou definicí změny: nejistá fuzzy shoda
  // přepsala řádek série daty konkrétní akce a zalogovala to. Od v3.62 se
  // dvojice série a akce v ní vůbec nespáruje (jeAkceVSerii_, série za
  // pomlčkou), takže žádná z obou akcí nezmizí.
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciAkceFuzzy_()])) });
  const ctx = nactiRadar();
  const nova = {
    id: 'jiny-id', datum_od: '15. 6. 2026', datum_do: '15. 6. 2026', stav: 'potvrzeno',
    nazev: 'Divadelní představení – Kulturní léto na Poděbradech',
    misto: 'Zámecká zahrada', kategorie: 'divadlo',
    cena: '150 Kč', popis: 'Divadlo Continuo uvádí pohádku pro děti.',
  };
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [nova]);

  assert.equal(stats.nove, 1, 'konkrétní akce v sérii je samostatný řádek');
  assert.equal(stats.zmenene, 0);
  const sh = ss.getSheetByName('AKCE');
  assert.equal(sh.getRange(2, 5, 1, 1).getValues()[0][0], 'Kulturní léto na Poděbradech', 'řádek série se nepřepíše');
  assert.equal(sh.getRange(3, 5, 1, 1).getValues()[0][0], nova.nazev);
  assert.equal(sh.getRange(2, 26, 1, 1).getValues()[0][0], '', 'žádné sloučení, žádný log');
});

test('upsertEvents_: FUZZY shoda, ÚPLNĚ stejný obsah (i misto/kategorie/cena/popis) → changed=false, žádný log, žádná zbytečná notifikace', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciAkceFuzzy_()])) });
  const ctx = nactiRadar();
  // Název musí být JINÝ, aby se vynechala přesná shoda klíče (dedupKey_ zahrnuje
  // název), ale pořád musí projít isSameName_ (podmnožinová větev – přidané slovo
  // navíc). Misto/kategorie/cena/popis/datum_do/stav jsou beze změny.
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'jiny-id-2', datum_od: '15. 6. 2026', datum_do: '15. 6. 2026', stav: 'potvrzeno',
    nazev: 'Kulturní léto na Poděbradech – zahájení',
    misto: 'Poděbradské nábřeží', kategorie: 'ostatní',   // obec záměrně vynechána – shodná (blank) s existujícím řádkem
    cena: 'zdarma', popis: 'Celoletní kulturní program města.',
  }]);

  assert.equal(stats.bezZmeny, 1, 'zjistiZmenenaPole_ správně vrátí prázdno – žádné obsahové pole se neliší');
  assert.equal(stats.zmenene, 0);
  const log = ss.getSheetByName('AKCE').getRange(2, 26, 1, 1).getValues()[0][0];
  assert.equal(log, '', 'beze změny obsahu se neloguje, i když šlo o fuzzy shodu (jiné ID/mírně jiný název)');
});

// ---------------------------------------------------------------------------
// v3.56 (#71 krok 1, #73): fuzzy shoda s prakticky shodným názvem je jistá
// shoda – změna jen posun termínu nebo stav, bez logu sloučení. Produkční
// případ: Comic-Con Brno & Junior hlášen jako změněný 1., 2. a 9. 11. 2026,
// protože AI posílá pokaždé jiné ID a jinak popsané místo.
// ---------------------------------------------------------------------------

test('v3.56: jePraktickyShodnyNazev_ – shoda přes velikost písmen, diakritiku, interpunkci a letopočet', () => {
  assert.equal(r.jePraktickyShodnyNazev_('Festival Janáček Brno', 'FESTIVAL JANACEK BRNO 2026'), true);
  assert.equal(r.jePraktickyShodnyNazev_('Comic-Con Brno & Junior', 'Comic Con Brno – Junior'), true);
  assert.equal(r.jePraktickyShodnyNazev_('Brnohraní 2026', 'Brnohraní'), true);
});

test('v3.56: jePraktickyShodnyNazev_ – negativní případy (jiné číslo, jiný den série, jiný text, prázdno)', () => {
  assert.equal(r.jePraktickyShodnyNazev_('Prohlídka 1', 'Prohlídka 2'), false, 'jiné číslo než letopočet zůstává rozlišující');
  assert.equal(r.jePraktickyShodnyNazev_('Letní program Ostrava – 13. srpna', 'Letní program Ostrava – 14. srpna'), false, 'různé dny série');
  assert.equal(r.jePraktickyShodnyNazev_('Festival Janáček Brno', 'Janáček Brno 2026 – mezinárodní operní a hudební festival'), false, 'přeformulovaný název řeší krok (3), ne jistá shoda');
  assert.equal(r.jePraktickyShodnyNazev_('Kulturní léto na Poděbradech', 'Divadelní představení – Kulturní léto na Poděbradech'), false, 'série vs. konkrétní akce');
  assert.equal(r.jePraktickyShodnyNazev_('', ''), false, 'prázdný název nikdy neshoduje');
  assert.equal(r.jePraktickyShodnyNazev_('2026', '2025'), false, 'po odečtení letopočtu prázdno');
});

/** Existující řádek Comic-Conu tak, jak ho zapsal dřívější běh. */
function existujiciComicCon_(overrides = {}) {
  return akceRadekFuzzy_(Object.assign({
    id: 'cc-1', datumOd: '13. 11. 2026', datumDo: '15. 11. 2026',
    nazev: 'Comic-Con Brno & Junior', misto: 'Výstaviště Brno, pavilon P',
    kategorie: 'zábava', cena: 'od 390 Kč', popis: 'Festival popkultury, cosplay a komiksů.',
  }, overrides));
}

test('v3.56: upsertEvents_ – jistá shoda (jiné ID, jinak popsané místo, cena a popis) → beze změny, bez logu, původní data zůstávají (#73)', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciComicCon_()])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'cc-2', datum_od: '13. 11. 2026', datum_do: '15. 11. 2026', stav: 'potvrzeno',
    nazev: 'COMIC-CON Brno & Junior 2026', misto: 'BVV, pavilon P', kategorie: 'zábava',
    cena: '390–590 Kč', popis: 'Největší popkulturní festival na Moravě.',
  }]);

  assert.equal(stats.bezZmeny, 1, 'tatáž akce jen s jiným ID a přeformulovaným textem se nehlásí jako změněná');
  assert.equal(stats.zmenene, 0);
  assert.equal(stats.nove, 0, 'nesmí vzniknout duplicitní řádek');
  const row = ss.getSheetByName('AKCE').getRange(2, 1, 1, 25).getValues()[0];
  assert.equal(row[0], 'cc-1', 'ID zůstává původní');
  assert.equal(row[5], 'Výstaviště Brno, pavilon P', 'místo se nepřepíše, stejně jako u přesné shody ID');
  assert.equal(row[11], 'Festival popkultury, cosplay a komiksů.');
  const log = ss.getSheetByName('AKCE').getRange(2, 26, 1, 1).getValues()[0][0];
  assert.equal(log, '', 'jistá shoda nepřidává záznam do logu sloučení (metrika fuzzy sloučení se nenafukuje)');
});

test('v3.56: upsertEvents_ – jistá shoda s posunem konce → změněná, data převzata, ID zachováno, bez logu', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciComicCon_()])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'cc-3', datum_od: '13. 11. 2026', datum_do: '16. 11. 2026', stav: 'potvrzeno',
    nazev: 'Comic-Con Brno & Junior', misto: 'BVV', kategorie: 'zábava', cena: 'od 390 Kč',
    popis: 'Festival popkultury, cosplay a komiksů.',
  }]);

  assert.equal(stats.zmenene, 1, 'posun termínu je skutečná změna');
  const row = ss.getSheetByName('AKCE').getRange(2, 1, 1, 25).getValues()[0];
  assert.equal(row[0], 'cc-1', 'ID zůstává původní');
  assert.equal(row[15], 'ANO', 'příznak Změna');
  const log = ss.getSheetByName('AKCE').getRange(2, 26, 1, 1).getValues()[0][0];
  assert.equal(log, '', 'ani změna přes jistou shodu se nezapisuje do logu nejistých sloučení');
});

// ---------------------------------------------------------------------------
// v3.57 (#71 krok 2): vícedenní akce se párují i podle stejného konce.
// Produkční případ: Festival Janáček Brno ve třech řádcích se začátkem
// 13. 10., 15. 10. a 13. 11., vždy s koncem 17. 11. (analýza 16. 11. 2026).
// ---------------------------------------------------------------------------

test('v3.57: jeVicedenni_ a jePodmnozinaNazvu_ – hranice', () => {
  assert.equal(r.jeVicedenni_('13. 10. 2026', '17. 11. 2026'), true);
  assert.equal(r.jeVicedenni_('17. 11. 2026', '17. 11. 2026'), false, 'jednodenní');
  assert.equal(r.jeVicedenni_('13. 10. 2026', ''), false, 'bez konce');
  assert.equal(r.jeVicedenni_('neuvedeno', '17. 11. 2026'), false, 'nerozpoznaný začátek');
  const t = r.nazevTokens_;
  assert.equal(r.jePodmnozinaNazvu_(t('Festival Janáček Brno'), t('Janáček Brno 2026 – mezinárodní operní a hudební festival')), true);
  assert.equal(r.jePodmnozinaNazvu_(t('Výstava Bauhaus – Moravská galerie'), t('Výstava Secese – Moravská galerie')), false, 'poměrová shoda nestačí');
  assert.equal(r.jePodmnozinaNazvu_(t('Brno'), t('Festival Brno')), false, 'jeden token nestačí');
});

/** Existující řádek vícedenního festivalu tak, jak ho zapsal dřívější běh. */
function existujiciJanacek_(overrides = {}) {
  return akceRadekFuzzy_(Object.assign({
    id: 'jb-1', datumOd: '13. 10. 2026', datumDo: '17. 11. 2026',
    nazev: 'Festival Janáček Brno', misto: 'Janáčkovo divadlo',
    kategorie: 'hudba', cena: 'od 300 Kč', popis: 'Mezinárodní operní festival.',
  }, overrides));
}

test('v3.57: upsertEvents_ – stejný konec, jiný začátek, prakticky shodný název → žádný nový řádek, beze změny, začátek původní', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciJanacek_()])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'jb-2', datum_od: '13. 11. 2026', datum_do: '17. 11. 2026', stav: 'potvrzeno',
    nazev: 'Festival Janáček Brno 2026', misto: 'Národní divadlo Brno', kategorie: 'hudba',
    cena: '300–1500 Kč', popis: 'Opera a koncerty.',
  }]);

  assert.equal(stats.nove, 0, 'nesmí vzniknout druhý řádek festivalu');
  assert.equal(stats.bezZmeny, 1, 'jiný začátek u probíhající akce není změna');
  const sh = ss.getSheetByName('AKCE');
  assert.equal(sh.getLastRow(), 2);
  const row = sh.getRange(2, 1, 1, 25).getValues()[0];
  assert.equal(row[0], 'jb-1');
  assert.equal(row[1], '13. 10. 2026', 'začátek zůstává původní');
});

test('v3.57/v3.62: upsertEvents_ – stejný konec, přeformulovaný název (podmnožina) → sloučeno, jiný popis od v3.62 není změna, žádný log', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciJanacek_()])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'jb-3', datum_od: '15. 10. 2026', datum_do: '17. 11. 2026', stav: 'potvrzeno',
    nazev: 'Janáček Brno 2026 – mezinárodní operní a hudební festival', misto: 'Janáčkovo divadlo',
    kategorie: 'hudba', cena: 'od 300 Kč', popis: 'Bienále opery a hudby.',
  }]);

  assert.equal(stats.nove, 0, 'přeformulovaný název téhož festivalu se nesmí přidat jako nový');
  assert.equal(stats.bezZmeny, 1, 'v3.62: jiný popis u nejisté shody není změna (dřív široká definice z v3.42)');
  const row = ss.getSheetByName('AKCE').getRange(2, 1, 1, 25).getValues()[0];
  assert.equal(row[1], '13. 10. 2026', 'začátek zůstává');
  assert.equal(row[11], 'Mezinárodní operní festival.', 'popis se nepřepíše');
  assert.equal(ss.getSheetByName('AKCE').getRange(2, 26, 1, 1).getValues()[0][0], '', 'bez změny se neloguje');
});

test('v3.62: upsertEvents_ – nejistá shoda podle konce se změnou stavu → změněná, log bez „datum od“', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciJanacek_()])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'jb-4', datum_od: '15. 10. 2026', datum_do: '17. 11. 2026', stav: 'zrušeno',
    nazev: 'Janáček Brno 2026 – mezinárodní operní a hudební festival', misto: 'Janáčkovo divadlo',
    kategorie: 'hudba', cena: 'od 300 Kč', popis: 'Bienále opery a hudby.',
  }]);
  assert.equal(stats.zrusene, 1, 'změna stavu je skutečná změna');
  const row = ss.getSheetByName('AKCE').getRange(2, 1, 1, 25).getValues()[0];
  assert.equal(row[1], '13. 10. 2026', 'začátek se ani při změně nepřepíše');
  const log = ss.getSheetByName('AKCE').getRange(2, 26, 1, 1).getValues()[0][0];
  assert.match(log, /přepsáno: popis, stav$/, 'v logu změněná pole, ne datum od');
});

test('v3.57: upsertEvents_ – negativní: dvě výstavy se stejným koncem a podobným názvem se nesloučí', () => {
  const vystava = akceRadekFuzzy_({
    id: 'mg-1', datumOd: '1. 9. 2026', datumDo: '31. 12. 2026', nazev: 'Výstava Bauhaus – Moravská galerie',
    misto: 'Pražákův palác', kategorie: 'výstava', cena: '150 Kč', popis: 'Design meziválečné éry.',
  });
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([vystava])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'mg-2', datum_od: '15. 10. 2026', datum_do: '31. 12. 2026', stav: 'potvrzeno',
    nazev: 'Výstava Secese – Moravská galerie', misto: 'Uměleckoprůmyslové muzeum',
    kategorie: 'výstava', cena: '150 Kč', popis: 'Secesní sklo a nábytek.',
  }]);
  assert.equal(stats.nove, 1, 'jiná výstava téže galerie zůstává samostatná');
  assert.equal(ss.getSheetByName('AKCE').getRange(2, 5, 1, 1).getValues()[0][0], 'Výstava Bauhaus – Moravská galerie');
});

test('v3.57: upsertEvents_ – negativní: jednodenní akce v den konce deštníkové série se nespáruje se sérií', () => {
  const serie = existujiciAkceFuzzy_({ id: 'kl-1', datumOd: '1. 7. 2026', datumDo: '31. 8. 2026' });
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([serie])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [Object.assign({}, NOVA_AKCE_FUZZY_, {
    id: 'kl-2', datum_od: '31. 8. 2026', datum_do: '31. 8. 2026',
  })]);
  assert.equal(stats.nove, 1, 'párování podle konce platí jen pro vícedenní akci na obou stranách');
});

test('v3.57: upsertEvents_ – negativní: vícedenní série se nespáruje s existující jednodenní akcí v den svého konce', () => {
  const jednodenni = akceRadekFuzzy_({
    id: 'dp-1', datumOd: '31. 8. 2026', datumDo: '31. 8. 2026',
    nazev: 'Divadelní představení – Kulturní léto na Poděbradech', misto: 'Zámecká zahrada',
    kategorie: 'divadlo', cena: '150 Kč', popis: 'Pohádka pro děti.',
  });
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([jednodenni])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'kl-3', datum_od: '1. 7. 2026', datum_do: '31. 8. 2026', stav: 'potvrzeno',
    nazev: 'Kulturní léto na Poděbradech', misto: 'Poděbradské nábřeží', kategorie: 'ostatní',
  }]);
  assert.equal(stats.nove, 1, 'jednodenní řádek se do indexu podle konce nezařazuje');
  assert.equal(ss.getSheetByName('AKCE').getRange(2, 5, 1, 1).getValues()[0][0], 'Divadelní představení – Kulturní léto na Poděbradech');
});

// v3.63: negativní testy párování podle konce bez dvojice série. Testy výš
// (v3.57) od v3.62 zastaví už pojistka jeAkceVSerii_, takže kontrolu
// „jen vícedenní na obou stranách“ (jeVicedenni_ v indexu i u nové akce)
// samy neověřují. Názvy jsou podmnožinou, spojila by je jen ta kontrola.
test('v3.63: upsertEvents_ – negativní: existující vícedenní festival a nová jednodenní akce se stejným koncem → nový řádek', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciJanacek_()])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'jb-den', datum_od: '17. 11. 2026', datum_do: '17. 11. 2026', stav: 'potvrzeno',
    nazev: 'Janáček Brno festival', misto: 'Mahenovo divadlo', kategorie: 'hudba',
  }]);
  assert.equal(stats.nove, 1, 'jednodenní akce se podle konce s vícedenní nepáruje');
  assert.equal(ss.getSheetByName('AKCE').getRange(2, 5, 1, 1).getValues()[0][0], 'Festival Janáček Brno', 'festival se nepřejmenuje');
});

test('v3.63: upsertEvents_ – negativní: existující jednodenní akce a nový vícedenní festival se stejným koncem → nový řádek', () => {
  const jednodenni = existujiciJanacek_({ id: 'jb-den', datumOd: '17. 11. 2026', datumDo: '17. 11. 2026', nazev: 'Janáček Brno festival' });
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([jednodenni])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'jb-fest', datum_od: '13. 10. 2026', datum_do: '17. 11. 2026', stav: 'potvrzeno',
    nazev: 'Festival Janáček Brno', misto: 'Janáčkovo divadlo', kategorie: 'hudba',
  }]);
  assert.equal(stats.nove, 1, 'jednodenní řádek se do indexu podle konce nezařazuje');
  assert.equal(ss.getSheetByName('AKCE').getRange(2, 5, 1, 1).getValues()[0][0], 'Janáček Brno festival', 'jednodenní akce se nepřejmenuje');
});

// ---------------------------------------------------------------------------
// v3.62 (#71 krok 3, #73): rotující název, série a základ názvu bez závorek.
// Produkční případy z 19. 11. 2026 (export AKCE, log sloučení).
// ---------------------------------------------------------------------------

test('v3.62: zakladNazvu_ a jeAkceVSerii_ – reálné dvojice z produkce', () => {
  assert.equal(r.zakladNazvu_('Brněnské Vánoce (nám. Svobody, Dominikánské nám.)'), 'Brněnské Vánoce');
  assert.equal(r.zakladNazvu_('Bez závorky'), 'Bez závorky');
  assert.equal(r.jeAkceVSerii_('LUCIE – koncert (Vánoce Brno)', 'Vánoce Brno 2026'), true, 'série v závorce');
  assert.equal(r.jeAkceVSerii_('Vánoce Brno 2026', 'LUCIE – koncert (Vánoce Brno)'), true, 'symetricky');
  assert.equal(r.jeAkceVSerii_('Divadelní představení – Kulturní léto na Poděbradech', 'Kulturní léto na Poděbradech'), true, 'série za pomlčkou');
  assert.equal(r.jeAkceVSerii_('Vánoce Brno – trhy na Zelném trhu a Moravském náměstí', 'Vánoce Brno 2026'), false, 'část před pomlčkou je táž akce s popisem');
  assert.equal(r.jeAkceVSerii_('Vánoce Brno 2026', 'Vánoce Brno (Zelný trh, Moravské náměstí)'), false, 'místo v závorce není série');
  assert.equal(r.jeAkceVSerii_('Festival Janáček Brno', 'Janáček Brno 2026 – mezinárodní operní a hudební festival'), false);
  assert.equal(r.jeAkceVSerii_('Comic-Con Brno & Junior', 'COMIC-CON Brno & Junior 2026'), false, 'pomlčka bez mezer není oddělovač');
});

/** Řádek „Vánoce Brno“ tak, jak ho v produkci držel běh 18. 11. 2026. */
function existujiciVanoceBrno_(overrides = {}) {
  return akceRadekFuzzy_(Object.assign({
    id: 'vb-1', datumOd: '13. 11. 2026', datumDo: '31. 12. 2026', nazev: 'Vánoce Brno 2026',
    misto: 'Zelný trh, Moravské náměstí', kategorie: 'jarmarky', cena: 'zdarma', popis: 'Vánoční trhy v centru.',
  }, overrides));
}

test('v3.62: upsertEvents_ – rotující varianta názvu (#73) → spárováno, beze změny, žádný log', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciVanoceBrno_()])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'vb-2', datum_od: '13. 11. 2026', datum_do: '31. 12. 2026', stav: 'potvrzeno',
    nazev: 'Vánoce Brno – trhy na Zelném trhu a Moravském náměstí', misto: 'Zelný trh, Moravské náměstí, Kapucínské nám.',
    kategorie: 'jarmarky', cena: 'vstup volný', popis: 'Trhy, program a svařák.', dojezd: '15 min',
  }]);
  assert.equal(stats.nove, 0);
  assert.equal(stats.zmenene, 0, 'jiná formulace místa, ceny, popisu a dojezdu není změna');
  assert.equal(stats.bezZmeny, 1);
  assert.equal(ss.getSheetByName('AKCE').getRange(2, 26, 1, 1).getValues()[0][0], '', 'log sloučení se nenafukuje');
});

test('v3.62: upsertEvents_ – koncert v sérii (falešné sloučení 11. 11.) → koncert zůstane, série je nový řádek', () => {
  const koncert = akceRadekFuzzy_({
    id: 'lu-1', datumOd: '13. 11. 2026', datumDo: '13. 11. 2026', nazev: 'LUCIE – koncert (Vánoce Brno)',
    misto: 'Zelný trh', kategorie: 'koncerty', cena: 'zdarma', popis: 'Koncert na zahájení.',
  });
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([koncert])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'vb-3', datum_od: '13. 11. 2026', datum_do: '31. 12. 2026', stav: 'potvrzeno',
    nazev: 'Vánoce Brno 2026', misto: 'centrum', kategorie: 'jarmarky',
  }]);
  assert.equal(stats.nove, 1, 'série se přidá jako vlastní řádek');
  assert.equal(ss.getSheetByName('AKCE').getRange(2, 5, 1, 1).getValues()[0][0], 'LUCIE – koncert (Vánoce Brno)', 'koncert se nepřejmenuje');
});

test('v3.62: upsertEvents_ – pojistka série platí i pro párování podle konce (vícedenní festival v rámci série)', () => {
  const serie = existujiciAkceFuzzy_({ id: 'kl-9', datumOd: '1. 7. 2026', datumDo: '31. 8. 2026' });
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([serie])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'df-1', datum_od: '20. 8. 2026', datum_do: '31. 8. 2026', stav: 'potvrzeno',
    nazev: 'Divadelní festival – Kulturní léto na Poděbradech', misto: 'Zámecká zahrada', kategorie: 'divadlo',
  }]);
  assert.equal(stats.nove, 1, 'festival v sérii se stejným koncem nepohltí sérii');
  assert.equal(ss.getSheetByName('AKCE').getRange(2, 5, 1, 1).getValues()[0][0], 'Kulturní léto na Poděbradech');
});

test('v3.62: upsertEvents_ – shodný základ názvu bez závorek a stejný začátek i konec → táž akce', () => {
  const brv = akceRadekFuzzy_({
    id: 'bv-1', datumOd: '27. 11. 2026', datumDo: '23. 12. 2026', nazev: 'Brněnské Vánoce (nám. Svobody, Dominikánské nám., Stará radnice)',
    misto: 'nám. Svobody', kategorie: 'jarmarky', cena: 'zdarma', popis: 'Vánoční trhy.',
  });
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([brv])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'bv-2', datum_od: '27. 11. 2026', datum_do: '23. 12. 2026', stav: 'potvrzeno',
    nazev: 'Brněnské Vánoce 2026 (rozsvícení stromu 27. 11.)', misto: 'náměstí Svobody', kategorie: 'jarmarky',
  }]);
  assert.equal(stats.nove, 0, 'isSameName_ má jen 2 společná slova z 4 a 7, spáruje je až základ názvu');
  assert.equal(stats.bezZmeny, 1);
});

test('v3.62: upsertEvents_ – negativní: shodný základ názvu, ale jiný konec → nespárují se', () => {
  const brv = akceRadekFuzzy_({
    id: 'bv-1', datumOd: '27. 11. 2026', datumDo: '23. 12. 2026', nazev: 'Brněnské Vánoce (nám. Svobody)',
    misto: 'nám. Svobody', kategorie: 'jarmarky', cena: 'zdarma', popis: 'Vánoční trhy.',
  });
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([brv])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'bv-3', datum_od: '27. 11. 2026', datum_do: '27. 11. 2026', stav: 'potvrzeno',
    nazev: 'Brněnské Vánoce 2026 (rozsvícení stromu)', misto: 'náměstí Svobody', kategorie: 'jarmarky',
  }]);
  assert.equal(stats.nove, 1, 'jednodenní rozsvícení není celé trhy, tolerance základu názvu chce shodný i konec');
});

// ---------------------------------------------------------------------------
// v3.66: aliasy velkých akcí (list ALIASY), BACKLOG Cíl 3. Produkční případ
// 19. 11. 2026: brněnské vánoční trhy pod třemi názvy s různými daty.
// ---------------------------------------------------------------------------

const ALIASY_VANOCE_ = [['Klíčová slova', 'Jednotný název', 'Profil', 'Poznámka'], ['vánoce brn*', 'Vánoce v Brně', '', 'trhy na více místech']];

/** Existující řádek vánočních trhů tak, jak zůstal po ručním úklidu 19. 11. 2026. */
function existujiciTrhy_(overrides = {}) {
  return akceRadekFuzzy_(Object.assign({
    id: 'vb-trhy', datumOd: '13. 11. 2026', datumDo: '31. 12. 2026',
    nazev: 'Vánoce Brno – trhy na Zelném trhu a Moravském náměstí',
    misto: 'Zelný trh', kategorie: 'jarmarky', cena: 'zdarma', popis: 'Vánoční trhy.',
  }, overrides));
}

test('v3.66: parsovatVzorAliasu_ – oddělovače, diakritika, velikost písmen a hvězdička', () => {
  assert.equal(JSON.stringify(r.parsovatVzorAliasu_('Vánoce + Brn*, 2026')), JSON.stringify([
    { prefix: false, slovo: 'vanoce' }, { prefix: true, slovo: 'brn' },
  ]), 'číslo samo o sobě se zahodí, „+“ a čárka oddělují');
  assert.equal(JSON.stringify(r.parsovatVzorAliasu_('Ignis  Brunensis')), JSON.stringify([
    { prefix: false, slovo: 'ignis' }, { prefix: false, slovo: 'brunensis' },
  ]));
  assert.equal(JSON.stringify(r.parsovatVzorAliasu_('')), JSON.stringify([]));
  assert.equal(JSON.stringify(r.parsovatVzorAliasu_(null)), JSON.stringify([]));
  assert.equal(JSON.stringify(r.parsovatVzorAliasu_('**')), JSON.stringify([]), 'samotná hvězdička není slovo');
});

test('v3.66: najdiAlias_ – varianty z produkce dostanou jednotný název, akce v sérii a jiné akce ne', () => {
  const al = [{ vzor: r.parsovatVzorAliasu_('vánoce brn*'), nazev: 'Vánoce v Brně', profil: '' }];
  assert.equal(r.najdiAlias_(al, 'Brno', 'Vánoce Brno – trhy na Zelném trhu a Moravském náměstí'), 'Vánoce v Brně');
  assert.equal(r.najdiAlias_(al, 'Brno', 'Brněnské Vánoce (nám. Svobody, Dominikánské nám., Stará radnice)'), 'Vánoce v Brně');
  assert.equal(r.najdiAlias_(al, 'Brno', 'Vánoce Brno 2026 (zahájení na Moravském náměstí)'), 'Vánoce v Brně');
  assert.equal(r.najdiAlias_(al, 'Brno', 'LUCIE – koncert (Vánoce Brno)'), '', 'série v závorce: koncert zůstane koncertem');
  assert.equal(r.najdiAlias_(al, 'Brno', 'Koncert – Vánoce v Brně'), '', 'série za pomlčkou');
  assert.equal(r.najdiAlias_(al, 'Brno', 'Vánoční trhy Brno'), '', 'bez hvězdičky jen celé slovo (vánoce ≠ vánoční)');
  const ignis = [{ vzor: r.parsovatVzorAliasu_('ignis'), nazev: 'Ignis Brunensis', profil: '' }];
  assert.equal(r.najdiAlias_(ignis, 'Brno', 'Ignisfest Brno'), '', 'bez hvězdičky nestačí, že slovo jen začíná stejně');
  assert.equal(r.najdiAlias_(ignis, 'Brno', 'Ignis Brunensis 2027'), 'Ignis Brunensis');
  assert.equal(r.najdiAlias_(al, 'Brno', 'Ostravské Vánoce'), '', 'všechna klíčová slova musí sedět');
  assert.equal(r.najdiAlias_([], 'Brno', 'Brněnské Vánoce'), '');
  assert.equal(r.najdiAlias_(null, 'Brno', 'Brněnské Vánoce'), '');
});

test('v3.66: najdiAlias_ – profil aliasu omezí použití, prázdný profil platí všude, vyhraje první shoda', () => {
  const vzor = r.parsovatVzorAliasu_('vánoce brn*');
  assert.equal(r.najdiAlias_([{ vzor, nazev: 'X', profil: 'Ostrava' }], 'Brno', 'Brněnské Vánoce'), '');
  assert.equal(r.najdiAlias_([{ vzor, nazev: 'X', profil: 'brno' }], 'Brno', 'Brněnské Vánoce'), 'X', 'profil bez ohledu na velikost písmen');
  assert.equal(r.najdiAlias_([{ vzor, nazev: 'První', profil: '' }, { vzor, nazev: 'Druhý', profil: '' }], 'Brno', 'Brněnské Vánoce'), 'První');
});

test('v3.66: readAliasy_ – bez listu žádné aliasy, prázdné a neúplné řádky se přeskočí', () => {
  assert.equal(r.readAliasy_(fakeSpreadsheet({})).length, 0);
  assert.equal(r.readAliasy_(fakeSpreadsheet({ ALIASY: [ALIASY_VANOCE_[0]] })).length, 0, 'jen hlavička');
  const ss = fakeSpreadsheet({ ALIASY: ALIASY_VANOCE_.concat([['', 'Bez vzoru', '', ''], ['ignis', '', '', ''], ['ignis brunensis', ' Ignis Brunensis ', 'Brno', '']]) });
  const al = r.readAliasy_(ss);
  assert.equal(al.length, 2);
  assert.equal(al[0].nazev, 'Vánoce v Brně');
  assert.equal(al[1].nazev, 'Ignis Brunensis', 'název se ořízne');
  assert.equal(al[1].profil, 'Brno');
});

test('v3.66: upsertEvents_ – jiná varianta s jinými daty se spáruje přes alias: beze změny, řádek přejmenovaný, termín zůstane', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciTrhy_()])), ALIASY: ALIASY_VANOCE_ });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'bv-1', datum_od: '27. 11. 2026', datum_do: '23. 12. 2026', stav: 'potvrzeno',
    nazev: 'Brněnské Vánoce (nám. Svobody, Dominikánské nám., Stará radnice)', misto: 'nám. Svobody', kategorie: 'jarmarky',
  }]);
  assert.equal(stats.nove, 0, 'žádná nová duplicita');
  assert.equal(stats.zmenene, 0, 'jiný termín varianty není změna');
  assert.equal(stats.bezZmeny, 1);
  const row = ss.getSheetByName('AKCE').getRange(2, 1, 1, 26).getValues()[0];
  assert.equal(row[4], 'Vánoce v Brně', 'starý řádek dostane jednotný název');
  assert.equal(row[1], '13. 11. 2026');
  assert.equal(row[2], '31. 12. 2026');
  assert.equal(row[25], '', 'žádný log sloučení');
});

test('v3.66: upsertEvents_ – alias se změnou stavu: zrušeno se hlásí, termín řádku zůstane', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciTrhy_()])), ALIASY: ALIASY_VANOCE_ });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'bv-2', datum_od: '27. 11. 2026', datum_do: '23. 12. 2026', stav: 'zrušeno',
    nazev: 'Brněnské Vánoce', misto: 'nám. Svobody', kategorie: 'jarmarky',
  }]);
  assert.equal(stats.zrusene, 1);
  const row = ss.getSheetByName('AKCE').getRange(2, 1, 1, 26).getValues()[0];
  assert.equal(row[4], 'Vánoce v Brně');
  assert.equal(row[1], '13. 11. 2026', 'ani při změně stavu se termín nepřepíše');
  assert.equal(row[2], '31. 12. 2026');
  assert.equal(row[13], 'zrušeno');
  assert.equal(row[25], '', 'shoda přes alias je jistá, neloguje se');
});

test('v3.66: upsertEvents_ – nová akce s aliasem má jednotný název a druhá varianta v témže běhu se k ní přidá', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]]), ALIASY: ALIASY_VANOCE_ });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [
    { id: 'a', datum_od: '13. 11. 2026', datum_do: '31. 12. 2026', stav: 'potvrzeno', nazev: 'Vánoce Brno – trhy', misto: 'Zelný trh', kategorie: 'jarmarky' },
    { id: 'b', datum_od: '27. 11. 2026', datum_do: '23. 12. 2026', stav: 'potvrzeno', nazev: 'Brněnské Vánoce', misto: 'nám. Svobody', kategorie: 'jarmarky' },
  ]);
  assert.equal(stats.nove, 1);
  assert.equal(stats.bezZmeny, 1);
  const sh = ss.getSheetByName('AKCE');
  assert.equal(sh.getLastRow(), 2, 'jediný řádek');
  assert.equal(sh.getRange(2, 5, 1, 1).getValues()[0][0], 'Vánoce v Brně');
  assert.equal(sh.getRange(2, 2, 1, 1).getValues()[0][0], '13. 11. 2026', 'termín z první varianty');
});

test('v3.66: upsertEvents_ – bez listu ALIASY se nic nemění (varianta s jinými daty je nový řádek)', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciTrhy_()])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'bv-3', datum_od: '27. 11. 2026', datum_do: '23. 12. 2026', stav: 'potvrzeno',
    nazev: 'Brněnské Vánoce', misto: 'nám. Svobody', kategorie: 'jarmarky',
  }]);
  assert.equal(stats.nove, 1);
  assert.equal(ss.getSheetByName('AKCE').getRange(2, 5, 1, 1).getValues()[0][0], 'Vánoce Brno – trhy na Zelném trhu a Moravském náměstí', 'bez aliasu se nepřejmenuje');
});

test('v3.66: upsertEvents_ – koncert v sérii alias nedostane a zůstane samostatnou akcí', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciTrhy_()])), ALIASY: ALIASY_VANOCE_ });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'lu-2', datum_od: '15. 11. 2026', datum_do: '15. 11. 2026', stav: 'potvrzeno',
    nazev: 'Žlutý pes – koncert (Vánoce Brno)', misto: 'Zelný trh', kategorie: 'koncerty',
  }]);
  assert.equal(stats.nove, 1);
  assert.equal(ss.getSheetByName('AKCE').getRange(3, 5, 1, 1).getValues()[0][0], 'Žlutý pes – koncert (Vánoce Brno)');
});

test('v3.66: upsertEvents_ – alias jiného profilu se nepoužije', () => {
  const aliasyOstrava = [ALIASY_VANOCE_[0], ['vánoce brn*', 'Vánoce v Brně', 'Ostrava', '']];
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciTrhy_()])), ALIASY: aliasyOstrava });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'bv-4', datum_od: '27. 11. 2026', datum_do: '23. 12. 2026', stav: 'potvrzeno',
    nazev: 'Brněnské Vánoce', misto: 'nám. Svobody', kategorie: 'jarmarky',
  }]);
  assert.equal(stats.nove, 1);
});

test('v3.66: upsertEvents_ – shoda přes alias má přednost před ID jiné akce', () => {
  const jina = akceRadekFuzzy_({ id: 'jina-akce', datumOd: '27. 11. 2026', datumDo: '27. 11. 2026', nazev: 'Adventní koncert', misto: 'Katedrála', kategorie: 'koncerty', cena: '', popis: '' });
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciTrhy_(), jina])), ALIASY: ALIASY_VANOCE_ });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'jina-akce', datum_od: '27. 11. 2026', datum_do: '23. 12. 2026', stav: 'potvrzeno',
    nazev: 'Brněnské Vánoce', misto: 'nám. Svobody', kategorie: 'jarmarky',
  }]);
  assert.equal(stats.bezZmeny, 1);
  const sh = ss.getSheetByName('AKCE');
  assert.equal(sh.getRange(2, 5, 1, 1).getValues()[0][0], 'Vánoce v Brně');
  assert.equal(sh.getRange(3, 5, 1, 1).getValues()[0][0], 'Adventní koncert', 'cizí řádek s ID se nepřepíše');
});

test('v3.66: upsertEvents_ – jednotný název bez společného slova se starým názvem: řádek se nepřiřadí kontrolou ID jinam', () => {
  // Kontrola ID z v3.58 (jeKompatibilniNazevProId_) by shodu zahodila, protože
  // „Advent v centru“ nesdílí se starým názvem řádku žádné slovo; u aliasu neplatí.
  const aliasy = [ALIASY_VANOCE_[0], ['vánoce brn*', 'Advent v centru', '', '']];
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciTrhy_()])), ALIASY: aliasy });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'vb-trhy', datum_od: '27. 11. 2026', datum_do: '23. 12. 2026', stav: 'potvrzeno',
    nazev: 'Brněnské Vánoce', misto: 'nám. Svobody', kategorie: 'jarmarky',
  }]);
  assert.equal(stats.nove, 0);
  assert.equal(stats.bezZmeny, 1);
  assert.equal(ss.getSheetByName('AKCE').getRange(2, 5, 1, 1).getValues()[0][0], 'Advent v centru');
});

test('v3.66: upsertEvents_ – dva různé aliasy v jednom běhu se nepomíchají (klíč aliasu obsahuje jednotný název)', () => {
  const aliasy = ALIASY_VANOCE_.concat([['ignis', 'Ignis Brunensis', '', '']]);
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciTrhy_()])), ALIASY: aliasy });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'ig-1', datum_od: '28. 5. 2027', datum_do: '28. 5. 2027', stav: 'potvrzeno',
    nazev: 'Ignis Brunensis 2027', misto: 'Brněnská přehrada', kategorie: 'festivaly',
  }]);
  assert.equal(stats.nove, 1, 'ohňostroje nejsou vánoční trhy');
  const sh = ss.getSheetByName('AKCE');
  assert.equal(sh.getRange(2, 5, 1, 1).getValues()[0][0], 'Vánoce Brno – trhy na Zelném trhu a Moravském náměstí', 'řádek trhů se nepřejmenuje');
  assert.equal(sh.getRange(3, 5, 1, 1).getValues()[0][0], 'Ignis Brunensis');
});

test('v3.66: upsertEvents_ – řádek, který už jednotný název má, se znovu nepřejmenovává (žádný zápis do sloupce názvu)', () => {
  const akce = new MemSheet([[]].concat([existujiciTrhy_({ nazev: 'Vánoce v Brně' })]));
  const zapisyNazvu = [];
  const puvodni = akce.getRange.bind(akce);
  akce.getRange = (row, col, ...zbytek) => {
    const rozsah = puvodni(row, col, ...zbytek);
    if (col === 5) {
      const setValue = rozsah.setValue.bind(rozsah);
      rozsah.setValue = v => { zapisyNazvu.push(v); return setValue(v); };
    }
    return rozsah;
  };
  const ss = fakeSpreadsheet({ AKCE: akce, ALIASY: ALIASY_VANOCE_ });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'bv-5', datum_od: '27. 11. 2026', datum_do: '23. 12. 2026', stav: 'potvrzeno',
    nazev: 'Brněnské Vánoce', misto: 'nám. Svobody', kategorie: 'jarmarky',
  }]);
  assert.equal(stats.bezZmeny, 1);
  assert.equal(zapisyNazvu.length, 0, 'zbytečný zápis při každém běhu by zpomaloval');
});

test('v3.66: upsertEvents_ – dva staré řádky téže akce: páruje se k prvnímu, druhý zůstane (úklid ručně)', () => {
  const druhy = existujiciTrhy_({ id: 'vb-2026', nazev: 'Vánoce Brno 2026 (zahájení na Moravském náměstí)' });
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([existujiciTrhy_(), druhy])), ALIASY: ALIASY_VANOCE_ });
  const ctx = nactiRadar();
  ctx.upsertEvents_(ss, { profil: 'Brno' }, [{
    id: 'x', datum_od: '27. 11. 2026', datum_do: '23. 12. 2026', stav: 'potvrzeno', nazev: 'Brněnské Vánoce', misto: '', kategorie: 'jarmarky',
  }]);
  const sh = ss.getSheetByName('AKCE');
  assert.equal(sh.getRange(2, 5, 1, 1).getValues()[0][0], 'Vánoce v Brně');
  assert.equal(sh.getRange(3, 5, 1, 1).getValues()[0][0], 'Vánoce Brno 2026 (zahájení na Moravském náměstí)');
});

test('v3.57: upsertEvents_ – dvě varianty festivalu v témže běhu skončí v jednom řádku', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]]) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [
    { id: 'a', datum_od: '13. 10. 2026', datum_do: '17. 11. 2026', nazev: 'Festival Janáček Brno', misto: 'Janáčkovo divadlo', stav: 'potvrzeno' },
    { id: 'b', datum_od: '15. 10. 2026', datum_do: '17. 11. 2026', nazev: 'Festival Janáček Brno 2026', misto: 'Mahenovo divadlo', stav: 'potvrzeno' },
  ]);
  assert.equal(stats.nove, 1);
  assert.equal(ss.getSheetByName('AKCE').getLastRow(), 2, 'nově přidaná vícedenní akce se registruje i do indexu podle konce');
});

// ---------------------------------------------------------------------------
// v3.58 (#71 krok 4): znovu použité ID jiné akce. Produkční případ (analýza
// 16. 11.): řádek „Caravaning – doprovodný program“ přejmenován přes shodu ID
// na „Brnohraní 2026“, které už v AKCE bylo, takže Brnohraní bylo 2×.
// ---------------------------------------------------------------------------

test('v3.58: jeKompatibilniNazevProId_ – společné slovo, prakticky shodný název, prázdno ano; bez společného slova a jiný den série ne', () => {
  assert.equal(r.jeKompatibilniNazevProId_('Dýňobraní 2026', 'Dýňobraní v Zoo Brno'), true);
  assert.equal(r.jeKompatibilniNazevProId_('Brnohraní 2026', 'BRNOHRANÍ'), true);
  assert.equal(r.jeKompatibilniNazevProId_('', 'Cokoli'), true, 'řádek bez názvu ID neblokuje');
  assert.equal(r.jeKompatibilniNazevProId_('U2', 'U2 2026'), true, 'krátký název bez významových slov: rozhodne prakticky shodný název');
  assert.equal(r.jeKompatibilniNazevProId_('Caravaning – doprovodný program', 'Brnohraní 2026'), false);
  assert.equal(r.jeKompatibilniNazevProId_('Letní program Ostrava – 13. srpna', 'Letní program Ostrava – 14. srpna'), false);
});

/** Dva řádky téhož dne: Caravaning a Brnohraní, každý s vlastním ID. */
function caravaningABrnohrani_() {
  return [
    akceRadekFuzzy_({ id: 'cv-1', datumOd: '6. 11. 2026', datumDo: '8. 11. 2026', nazev: 'Caravaning – doprovodný program',
      misto: 'Výstaviště Brno', kategorie: 'zábava', cena: 'v ceně vstupného', popis: 'Program pro rodiny.' }),
    akceRadekFuzzy_({ id: 'bh-1', datumOd: '6. 11. 2026', datumDo: '6. 11. 2026', nazev: 'Brnohraní 2026',
      misto: 'Výstaviště Brno, pavilon F', kategorie: 'hry', cena: '100 Kč', popis: 'Festival deskových her.' }),
  ];
}

test('v3.58: upsertEvents_ – znovu použité ID jiné akce: Caravaning zůstane, Brnohraní se spáruje se svým řádkem, žádný nový', () => {
  const { stats, sh } = upsertBeh_(caravaningABrnohrani_(), [{
    id: 'cv-1', datum_od: '6. 11. 2026', datum_do: '6. 11. 2026', cas: '10:00–18:00', stav: 'potvrzeno',
    nazev: 'Brnohraní 2026', misto: 'BVV', kategorie: 'hry', cena: '100 Kč', popis: 'Deskové hry.',
  }]);

  assert.equal(stats.nove, 0, 'Brnohraní už existuje, nesmí vzniknout další řádek');
  assert.equal(sh.getLastRow(), 3);
  assert.equal(sh.rows[1][4], 'Caravaning – doprovodný program', 'řádek Caravaningu se nepřejmenuje');
  assert.equal(sh.rows[1][2], '8. 11. 2026', 'ani nepřesune');
  assert.equal(sh.rows[2][0], 'bh-1', 'Brnohraní zůstává ve svém řádku');
});

test('v3.58: upsertEvents_ – znovu použité ID a akce jinde neexistuje → nový řádek, původní nedotčený', () => {
  const { stats, sh } = upsertBeh_([caravaningABrnohrani_()[0]], [{
    id: 'cv-1', datum_od: '20. 11. 2026', datum_do: '20. 11. 2026', stav: 'potvrzeno',
    nazev: 'Večer deskovek', misto: 'Klub Hráčů', kategorie: 'hry',
  }]);

  assert.equal(stats.nove, 1);
  assert.equal(sh.getLastRow(), 3);
  assert.equal(sh.rows[1][4], 'Caravaning – doprovodný program');
  assert.equal(sh.rows[1][1], '6. 11. 2026');
});

test('v3.58: upsertEvents_ – jednoslovný prakticky shodný název téhož dne (jiné ID, místo i čas) se spáruje, ne nový řádek', () => {
  const { stats, sh } = upsertBeh_([caravaningABrnohrani_()[1]], [{
    id: 'bh-2', datum_od: '6. 11. 2026', datum_do: '6. 11. 2026', cas: '10:00', stav: 'potvrzeno',
    nazev: 'BRNOHRANÍ', misto: 'BVV', kategorie: 'hry', cena: '100 Kč', popis: 'Hry.',
  }]);

  assert.equal(stats.nove, 0, 'isSameName_ jeden token nespáruje, prakticky shodný název ano');
  assert.equal(stats.bezZmeny, 1, 'jistá shoda: jiný čas, místo a popis nejsou změna');
  assert.equal(sh.getLastRow(), 2);
});

// ---------------------------------------------------------------------------
// v3.43: parseCzDate_ a sériové číslo data (živá kontrola 26. 10. 2026:
// API vracelo akce dávno po skončení – Vavřinecké hody do 9. 8., Znojmo 5/6
// akcí z července/srpna. Buňka s datem jako sériové číslo prošla cellText_
// (web ukázal „8. 8. 2026“), ale parseCzDate_ vrátila null → filtr
// proběhlých, markPastEvents, počasí, digesty i dedup ji neviděly jako datum.)
// ---------------------------------------------------------------------------

/** Sériové číslo Sheets pro dané místní datum (dny od 30. 12. 1899). */
function serioveCislo_(d) {
  return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000);
}

test('v3.43: serioveCisloNaDatum_ – 46242 → 8. 8. 2026; mimo rozsah a nečísla → null', () => {
  const d = r.serioveCisloNaDatum_(46242);
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 7);
  assert.equal(d.getDate(), 8);
  assert.equal(d.getHours(), 0, 'půlnoc místního času – porovnání s `dnes` musí sedět');
  assert.equal(r.serioveCisloNaDatum_(12), null, 'malé číslo (např. počet) není datum');
  assert.equal(r.serioveCisloNaDatum_(99999), null);
  assert.equal(r.serioveCisloNaDatum_('46242'), null, 'text čísla se nepřevádí – to je věc regexu');
  assert.equal(r.serioveCisloNaDatum_(null), null);
});

test('v3.43: serioveCisloNaDatum_ – hranice rozsahu: 30000 a 80000 už datum nejsou, 30001 a 79999 ještě ano', () => {
  assert.equal(r.serioveCisloNaDatum_(30000), null);
  assert.equal(r.serioveCisloNaDatum_(80000), null);
  assert.notEqual(r.serioveCisloNaDatum_(30001), null);
  assert.notEqual(r.serioveCisloNaDatum_(79999), null);
});

test('v3.43: parseCzDate_ – sériové číslo dá stejné datum jako český text', () => {
  const zCisla = r.parseCzDate_(46242);
  const zTextu = r.parseCzDate_('8. 8. 2026');
  assert.equal(zCisla.getTime(), zTextu.getTime());
});

test('v3.43: cellText_ a parseCzDate_ se na sériovém čísle shodnou (regresní pojistka)', () => {
  assert.equal(r.cellText_(46242), '8. 8. 2026');
  assert.equal(r.parseCzDate_(r.cellText_(46242)).getTime(), r.parseCzDate_(46242).getTime());
});

test('v3.43: dateKey_ – sériové číslo dá ISO klíč (dřív "46242" → nesedělo s textovým zápisem v dedup)', () => {
  assert.equal(r.dateKey_(46242), '2026-08-08');
  assert.equal(r.dateKey_(46242), r.dateKey_('8. 8. 2026'));
});

test('v3.43: readEventsApi_ – proběhlá akce se sériovým datem se do API nevrátí, budoucí ano', () => {
  const dnes = new Date(); dnes.setHours(0, 0, 0, 0);
  const pred80 = pridatDny_(dnes, -80), pred79 = pridatDny_(dnes, -79), zitra = pridatDny_(dnes, 1);
  const prazdne = Array(17).fill('');
  const akceSheet = new MemSheet([
    [],
    ['ev-stara', serioveCislo_(pred80), serioveCislo_(pred79), '', 'Hody', 'Areál', 'Brno', '', '', '', '', '', '', 'potvrzeno', ...prazdne.slice(0, 10), 'Brno'],
    ['ev-nova', serioveCislo_(zitra), '', '', 'Koncert', 'Sál', 'Brno', '', '', '', '', '', '', 'potvrzeno', ...prazdne.slice(0, 10), 'Brno'],
  ]);
  const ctx = nactiRadar();
  const vysledek = ctx.readEventsApi_(fakeSpreadsheet({ AKCE: akceSheet }), 'Brno', false, '');
  assert.equal(vysledek.akce.length, 1, 'proběhlá akce (sériové datum) musí být odfiltrovaná');
  assert.equal(vysledek.akce[0].id, 'ev-nova');
  assert.equal(vysledek.akce[0].datumOd, czDatum_(zitra), 'budoucí sériové datum se na webu ukáže česky');
});

test('v3.43: markPastEvents – sériové „Datum do“ v minulosti → stav „proběhlo“; budoucí zůstane', () => {
  const dnes = new Date(); dnes.setHours(0, 0, 0, 0);
  const akceSheet = new MemSheet([
    [],
    ['ev-stara', serioveCislo_(pridatDny_(dnes, -80)), serioveCislo_(pridatDny_(dnes, -79)), '', 'Hody', '', '', '', '', '', '', '', '', 'potvrzeno'],
    ['ev-jen-od', serioveCislo_(pridatDny_(dnes, -5)), '', '', 'Jednodenní', '', '', '', '', '', '', '', '', 'potvrzeno'],
    ['ev-nova', serioveCislo_(pridatDny_(dnes, 3)), '', '', 'Budoucí', '', '', '', '', '', '', '', '', 'potvrzeno'],
  ]);
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ AKCE: akceSheet });
  ctx.SpreadsheetApp = { getActiveSpreadsheet: () => ss };   // markPastEvents si ss bere sama
  ctx.markPastEvents();
  assert.equal(akceSheet.rows[1][13], 'proběhlo', 'sériové „Datum do“ v minulosti');
  assert.equal(akceSheet.rows[2][13], 'proběhlo', 'bez „Datum do“ rozhoduje sériové „Datum od“');
  assert.equal(akceSheet.rows[3][13], 'potvrzeno', 'budoucí akce se nesmí označit');
});

// ---------------------------------------------------------------------------
// v3.44: počasí a souřadnice (živá kontrola 26. 10. 2026: ~polovina akcí bez
// souřadnic, CHYBA u akcí mimo dosah met.no, KONTROLY bez HTTP kódů)
// ---------------------------------------------------------------------------

const NOMINATIM_NIC = { code: 200, body: [] };
const NOMINATIM_BOD = (lat, lon) => ({ code: 200, body: [{ lat: String(lat), lon: String(lon) }] });

test('v3.44: sestavZjednodusenyDotazGeokodovani_ – první část místa před čárkou/pomlčkou/závorkou + obec', () => {
  assert.equal(r.sestavZjednodusenyDotazGeokodovani_('Fléda, Štefánikova 266/24, Brno', 'Brno'), 'Fléda, Brno, Česko');
  assert.equal(r.sestavZjednodusenyDotazGeokodovani_('Zelný trh \u2013 horní část', 'Brno'), 'Zelný trh, Brno, Česko');
  assert.equal(r.sestavZjednodusenyDotazGeokodovani_('Muzeum (MZM)', 'Brno'), 'Muzeum, Brno, Česko');
  assert.equal(r.sestavZjednodusenyDotazGeokodovani_('BVV, pavilon E', 'Brno'), 'BVV, Brno, Česko');
});

test('v3.44: sestavZjednodusenyDotazGeokodovani_ – nejde zjednodušit → prázdný řetězec', () => {
  assert.equal(r.sestavZjednodusenyDotazGeokodovani_('Jurkovičova vila', 'Brno'), '', 'bez oddělovače');
  assert.equal(r.sestavZjednodusenyDotazGeokodovani_('Brno-Komín', 'Brno'), '', 'spojovník bez mezer není oddělovač');
  assert.equal(r.sestavZjednodusenyDotazGeokodovani_('ZŠ, Pastviny', 'Brno'), '', 'první část kratší než 3 znaky');
  assert.equal(r.sestavZjednodusenyDotazGeokodovani_('', 'Brno'), '');
});

test('v3.44: zajistitSouradnice_ – plný text neprojde, zjednodušený ano → uloží se pod PŮVODNÍ klíč', () => {
  const volane = [];
  const ctx = nactiRadar({ urlFetch: frontaFetchu([NOMINATIM_NIC, NOMINATIM_BOD(49.2, 16.6)], volane) });
  const ss = fakeSpreadsheet({ SOUŘADNICE: [[]] });
  const cache = new Map();
  const vysledek = ctx.zajistitSouradnice_(ss, 'Fléda, Štefánikova 266/24, Brno', 'Brno', cache);
  assert.equal(vysledek.lat, 49.2);
  assert.equal(volane.length, 2, 'plný dotaz + zjednodušený');
  assert.match(decodeURIComponent(volane[1]), /q=Fléda, Brno, Česko/);
  const ulozene = ctx.readSouradnice_(ss);
  assert.equal(ulozene.length, 1);
  assert.equal(ulozene[0].klic, r.klicSouradnic_('Fléda, Štefánikova 266/24, Brno', 'Brno'));
  assert.equal(ss.getSheetByName('SOUŘADNICE').rows[1][3], 'Fléda, Brno, Česko', 'zdrojový text = skutečně použitý dotaz');
});

test('v3.44: zajistitSouradnice_ – místo nejde zjednodušit → jen jeden dotaz, null, nic se neuloží', () => {
  const volane = [];
  const ctx = nactiRadar({ urlFetch: frontaFetchu([NOMINATIM_NIC], volane) });
  const ss = fakeSpreadsheet({ SOUŘADNICE: [[]] });
  assert.equal(ctx.zajistitSouradnice_(ss, 'Jurkovičova vila', 'Brno', new Map()), null);
  assert.equal(volane.length, 1);
  assert.equal(ctx.readSouradnice_(ss).length, 0);
});

test('v3.44/v3.65: vyhodnotPocasiUdalosti_ – met.no odpověděl bez data akce → NA (ne CHYBA), i když existuje stará hodnota', () => {
  const souradnice = { lat: 49.1, lng: 16.6 };
  const stary = { stav: 'OK', kod: 3, teplota: 12 };
  const v = r.vyhodnotPocasiUdalosti_(souradnice, null, stary, true);
  assert.equal(v.stav, 'NA');
  assert.equal(v.kod, '');
});

test('v3.44/v3.65: vyhodnotPocasiUdalosti_ – bez příznaku metNoOdpovedel → CHYBA', () => {
  const v = r.vyhodnotPocasiUdalosti_({ lat: 49.1, lng: 16.6 }, null, null);
  assert.equal(v.stav, 'CHYBA');
});

test('v3.44: shrnoutKodySelhani_ – seskupí, seřadí podle četnosti, čísla jako „HTTP N“', () => {
  assert.equal(r.shrnoutKodySelhani_([429, 'síť', 429, 503, 429]), 'HTTP 429 ×3, HTTP 503 ×1, síť ×1');
  assert.equal(r.shrnoutKodySelhani_([]), '');
  assert.equal(r.shrnoutKodySelhani_(undefined), '');
});

test('v3.44: fetchJsonSKodem_ – vrací skutečný důvod selhání (HTTP kód / síť), úspěch po retry', () => {
  let ctx = nactiRadar({ urlFetch: frontaFetchu([{ code: 429, body: {} }, { code: 429, body: {} }]) });
  let odp = ctx.fetchJsonSKodem_('https://x');
  assert.equal(odp.data, null);
  assert.equal(odp.kod, 429);

  ctx = nactiRadar({ urlFetch: frontaFetchu(['throw', 'throw']) });
  assert.equal(ctx.fetchJsonSKodem_('https://x').kod, 'síť');

  ctx = nactiRadar({ urlFetch: frontaFetchu([{ code: 500, body: {} }, { code: 200, body: { a: 1 } }]) });
  odp = ctx.fetchJsonSKodem_('https://x');
  assert.equal(odp.kod, 200);
  assert.equal(odp.data.a, 1);
  assert.equal(ctx.fetchJson_ === undefined, false, 'fetchJson_ dál existuje (obal)');
});

test('v3.44/v3.60: aktualizujPocasi_ – met.no odpoví bez data akce (za 12 dní) → NA, bez řádku v KONTROLÁCH', () => {
  const dnes = new Date(); dnes.setHours(0, 0, 0, 0);
  const za12 = pridatDny_(dnes, 12);
  const klic = r.klicSouradnic_('Výstaviště', 'Brno');
  const METNO_BEZ_DATA = { code: 200, body: { properties: { timeseries: [
    { time: isoDatum_(dnes) + 'T12:00:00Z', data: { instant: { details: { air_temperature: 10 } } } },
  ] } } };
  const ctx = nactiRadar({ urlFetch: frontaFetchu([METNO_BEZ_DATA]) });
  const ss = fakeSpreadsheet({
    AKCE: [[], ['ev-g', czDatum_(za12), '', '', 'Caravaning', 'Výstaviště', 'Brno', '', '', '', '', '', '', '']],
    SOUŘADNICE: [[], [klic, 49.18, 16.58, '', '']],
    KONTROLY: [[]],
  });
  ctx.aktualizujPocasi_(ss);
  assert.equal(ctx.readPocasi_(ss).find(p => p.id === 'ev-g').stav, 'NA');
  assert.equal(ss.getSheetByName('KONTROLY').getLastRow(), 1, 'dosah předpovědi není chyba, nic se neloguje');
});

test('v3.60: aktualizujPocasi_ – met.no 429 → CHYBA a v KONTROLÁCH důvod „HTTP 429“', () => {
  const dnes = new Date(); dnes.setHours(0, 0, 0, 0);
  const zitra = pridatDny_(dnes, 1);
  const klic = r.klicSouradnic_('Výstaviště', 'Brno');
  const ctx = nactiRadar({ urlFetch: frontaFetchu([{ code: 429, body: {} }, { code: 429, body: {} }]) });
  const ss = fakeSpreadsheet({
    AKCE: [[], ['ev-i', czDatum_(zitra), '', '', 'Caravaning', 'Výstaviště', 'Brno', '', '', '', '', '', '', '']],
    SOUŘADNICE: [[], [klic, 49.18, 16.58, '', '']],
    KONTROLY: [[]],
  });
  ctx.aktualizujPocasi_(ss);
  assert.equal(ctx.readPocasi_(ss).find(p => p.id === 'ev-i').stav, 'CHYBA');
  const kontroly = ss.getSheetByName('KONTROLY');
  assert.equal(kontroly.getLastRow(), 2);
  assert.equal(kontroly.rows[1][2], 'CHYBA u 1 akc(í/e); met.no selhalo 1× (HTTP 429 ×1)');
});

test('v3.44: aktualizujPocasi_ – místo bez souřadnic → počasí podle obce, pin (klíč místa) nevznikne', () => {
  const dnes = new Date(); dnes.setHours(0, 0, 0, 0);
  const zitra = pridatDny_(dnes, 1);
  const volane = [];
  const ctx = nactiRadar({ urlFetch: frontaFetchu([
    NOMINATIM_BOD(49.19, 16.61),   // geokódování obce „Brno“
    metNoPoledne_(zitra, 9.6),     // v3.60: počasí z met.no
  ], volane) });
  const ss = fakeSpreadsheet({
    AKCE: [[], ['ev-h', czDatum_(zitra), '', '', 'Akce', 'areál ZŠ Pastviny a Komín', 'Brno', '', '', '', '', '', '', '']],
    SOUŘADNICE: [[]],
    KONTROLY: [[]],
  });
  ctx.aktualizujPocasi_(ss);
  const zaznam = ctx.readPocasi_(ss).find(p => p.id === 'ev-h');
  assert.equal(zaznam.stav, 'OK');
  assert.equal(zaznam.teplota, 10);
  assert.match(decodeURIComponent(volane[0]), /q=Brno, Česko/, 'geokóduje se jen obec');
  const klice = ctx.readSouradnice_(ss).map(x => x.klic);
  assert.equal(klice.length, 1);
  assert.equal(klice[0], r.klicSouradnic_('', 'Brno'));
  assert.equal(klice.includes(r.klicSouradnic_('areál ZŠ Pastviny a Komín', 'Brno')), false,
    'souřadnice obce se neukládají pod klíč místa – na mapě nevznikne zavádějící pin');
});

test('v3.44: vyberLokalityBezSouradnic_ – jen budoucí/probíhající bez cache, bez duplicit, od nejbližší', () => {
  const dnes = new r.__Date(2026, 9, 26);
  const d = (den, mesic) => (den + '. ' + mesic + '. 2026');
  const data = [
    ['a', d(10, 11), '', '', '', 'Místo Pozdě', 'Brno', '', '', '', '', '', '', ''],
    ['b', d(28, 10), '', '', '', 'Místo Brzy', 'Brno', '', '', '', '', '', '', ''],
    ['c', d(29, 10), '', '', '', 'Místo Brzy', 'Brno', '', '', '', '', '', '', ''],          // duplicitní lokalita
    ['d', d(1, 10), d(30, 11), '', '', 'Místo Probíhá', 'Brno', '', '', '', '', '', '', ''],
    ['e', d(1, 8), d(9, 8), '', '', 'Místo Minulé', 'Brno', '', '', '', '', '', '', ''],
    ['f', d(30, 10), '', '', '', 'Místo Zrušené', 'Brno', '', '', '', '', '', '', 'zrušeno'],
    ['g', d(30, 10), '', '', '', 'Místo Známé', 'Brno', '', '', '', '', '', '', ''],
  ];
  const cache = new Map([[r.klicSouradnic_('Místo Známé', 'Brno'), { lat: 1, lng: 1 }]]);
  const vysledek = r.vyberLokalityBezSouradnic_(data, cache, dnes).map(k => k.misto);
  assert.equal(JSON.stringify(vysledek), JSON.stringify(['Místo Probíhá', 'Místo Brzy', 'Místo Pozdě']));
});

test('v3.44: doplnitChybejiciSouradnice_ – respektuje limit, vrátí počet doplněných', () => {
  const dnes = new Date(); dnes.setHours(0, 0, 0, 0);
  const radek = (id, misto, posun) => [id, czDatum_(pridatDny_(dnes, posun)), '', '', '', misto, 'Brno', '', '', '', '', '', '', ''];
  const volane = [];
  const ctx = nactiRadar({ urlFetch: frontaFetchu([NOMINATIM_BOD(49.1, 16.1), NOMINATIM_BOD(49.2, 16.2)], volane) });
  const ss = fakeSpreadsheet({
    AKCE: [[], radek('x', 'Sál X', 3), radek('y', 'Sál Y', 1), radek('z', 'Sál Z', 5)],
    SOUŘADNICE: [[]],
  });
  assert.equal(ctx.doplnitChybejiciSouradnice_(ss, 2), 2);
  assert.equal(volane.length, 2, 'třetí lokalita se v tomhle běhu už nezkouší');
  assert.match(decodeURIComponent(volane[0]), /Sál Y/, 'nejbližší akce první');
});

test('v3.44: doplnitChybejiciSouradnice_ – chyba uvnitř neshodí denní kontrolu (vrátí 0)', () => {
  const ctx = nactiRadar();
  const rozbite = { getSheetByName: () => { throw new Error('Sheets nedostupné'); } };
  assert.equal(ctx.doplnitChybejiciSouradnice_(rozbite, 10), 0);
});

// ---------------------------------------------------------------------------
// v3.45: limit pokusů na PIN (nález z přípravy quality checku 7.–8. 10. 2026:
// 4místný PIN šlo hádat bez omezení) + doplnění testů větví přihlášení
// ---------------------------------------------------------------------------

/** Sheet UŽIVATELÉ s jedním profilem „vojta“ (PIN 1234). */
function ssSProfilem_(ctx) {
  const hash = ctx.hashPin_('1234', 'sul-x');
  return { getSheetByName: (n) => n === 'UŽIVATELÉ' ? {
    getLastRow: () => 2,
    getRange: () => ({ getValues: () => [['vojta', 'Vojta', hash, '{}', '7. 8. 2026', '{}']] }),
  } : null };
}
const T0 = Date.UTC(2026, 9, 26, 20, 0, 0);
const MIN = 60 * 1000;

test('v3.45: přihlášení – chybí profil nebo PIN → přesná chybová hláška (dřív bez testu)', () => {
  const ctx = nactiRadar();
  const ss = ssSProfilem_(ctx);
  assert.equal(ctx.apiPrihlaseniUzivatele_(ss, '', '1234').error, 'chybí profil nebo PIN');
  assert.equal(ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '').error, 'chybí profil nebo PIN');
  assert.equal(ctx.apiPrihlaseniUzivatele_(ss, undefined, undefined).error, 'chybí profil nebo PIN');
});

test('v3.45: přihlášení – neexistující profil → „profil nenalezen“ a žádný stav v úložišti', () => {
  const ctx = nactiRadar();
  const v = ctx.apiPrihlaseniUzivatele_(ssSProfilem_(ctx), 'nikdo', '1234', T0);
  assert.equal(v.ok, false);
  assert.equal(v.error, 'profil nenalezen', 'zpřísněná aserce – dřív se ověřovalo jen ok:false');
  assert.equal(Object.keys(ctx.__props).filter(k => k !== 'RELACE_TAJEMSTVI').length, 0, 'vymyšlená ID nesmí plnit Script Properties');
});

test('v3.45: delkaZamkuPinu_ – 0 pod limitem a mezi násobky, 15/30/60 min, strop 24 h', () => {
  assert.equal(r.delkaZamkuPinu_(4), 0);
  assert.equal(r.delkaZamkuPinu_(5), 15 * MIN);
  assert.equal(r.delkaZamkuPinu_(6), 0, 'mezi násobky limitu se nezamyká');
  assert.equal(r.delkaZamkuPinu_(10), 30 * MIN);
  assert.equal(r.delkaZamkuPinu_(15), 60 * MIN);
  assert.equal(r.delkaZamkuPinu_(5 * 20), 24 * 60 * MIN, 'strop 24 h');
});

test('v3.45: 4 chybné pokusy → bez zámku; 5. chybný → zámek 15 min s hláškou', () => {
  const ctx = nactiRadar();
  const ss = ssSProfilem_(ctx);
  for (let i = 0; i < 4; i++) {
    const v = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '0000', T0 + i * 1000);
    assert.equal(v.error, 'nesprávný PIN');
    assert.equal(v.zamceno, undefined);
  }
  const paty = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '0000', T0 + 5000);
  assert.equal(paty.ok, false);
  assert.equal(paty.zamceno, true);
  assert.match(paty.error, /zkus to znovu za 15 min/);
});

test('v3.45: během zámku se odmítne i SPRÁVNÝ PIN a pokus se nepočítá', () => {
  const ctx = nactiRadar();
  const ss = ssSProfilem_(ctx);
  for (let i = 0; i < 5; i++) ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '0000', T0);
  const stavPred = ctx.__props['pin_pokusy_vojta'];
  const v = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '1234', T0 + 10 * MIN);
  assert.equal(v.ok, false, 'odpověď nesmí prozradit, že PIN byl správný');
  assert.equal(v.zamceno, true);
  assert.match(v.error, /za 5 min/);
  assert.equal(ctx.__props['pin_pokusy_vojta'], stavPred, 'pokus během zámku se nezapočítá');
});

test('v3.45: po vypršení zámku správný PIN projde a počítadlo se vynuluje', () => {
  const ctx = nactiRadar();
  const ss = ssSProfilem_(ctx);
  for (let i = 0; i < 5; i++) ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '0000', T0);
  const v = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '1234', T0 + 15 * MIN + 1000);
  assert.equal(v.ok, true);
  assert.equal('pin_pokusy_vojta' in ctx.__props, false, 'úspěch smaže stav pokusů');
});

test('v3.45: po vypršení zámku dalších 5 chyb bez úspěchu → zámek 30 min (zdvojení)', () => {
  const ctx = nactiRadar();
  const ss = ssSProfilem_(ctx);
  for (let i = 0; i < 5; i++) ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '0000', T0);
  const poZamku = T0 + 16 * MIN;
  let v;
  for (let i = 0; i < 5; i++) v = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '0000', poZamku);
  assert.equal(v.zamceno, true);
  assert.match(v.error, /za 30 min/);
});

test('v3.45: úspěch před dosažením limitu vynuluje počítadlo (chyby se nesčítají přes úspěch)', () => {
  const ctx = nactiRadar();
  const ss = ssSProfilem_(ctx);
  for (let i = 0; i < 4; i++) ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '0000', T0);
  assert.equal(ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '1234', T0).ok, true);
  for (let i = 0; i < 4; i++) {
    assert.equal(ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '0000', T0).zamceno, undefined);
  }
});

test('v3.45/v3.69: výpadek PropertiesService → limit PINu fail-open (špatný PIN jen „nesprávný PIN“), ale bez tajemství relace se správný PIN nepřihlásí (#99)', () => {
  const ctx = nactiRadar({ propertiesThrows: true });
  const ss = ssSProfilem_(ctx);
  const spravny = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '1234', T0);
  assert.equal(spravny.ok, false, 'bez tajemství nejde vydat relaci, přihlášení bez relace by k ničemu nebylo');
  assert.match(spravny.error, /nepodařilo/);
  assert.equal('relace' in spravny, false);
  assert.equal(ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '0000', T0).error, 'nesprávný PIN');
});

test('v3.45: odemknoutVsechnyProfily – smaže jen stav pokusů, ostatní Script Properties nechá', () => {
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' } });
  const ss = ssSProfilem_(ctx);
  for (let i = 0; i < 5; i++) ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '0000', T0);
  assert.equal(ctx.odemknoutVsechnyProfily(), 1);
  assert.equal(ctx.__props.ANTHROPIC_API_KEY, 'k');
  assert.equal(ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '1234', T0 + MIN).ok, true, 'po odemčení hned projde');
});

// ---------------------------------------------------------------------------
// v3.46: duplicity stálých míst (AI při měsíční aktualizaci vymýšlí jiné ID
// a mírně jiný název; párování přes přesné ID/název vytvářelo nové řádky)
// ---------------------------------------------------------------------------

test('v3.46: klicMista_ – „a“ vs. „&“ dá stejný klíč (Macocha)', () => {
  assert.equal(
    r.klicMista_('Punkevní jeskyně a propast Macocha', 'Blansko (Moravský kras)'),
    r.klicMista_('Punkevní jeskyně & propast Macocha', 'Blansko (Moravský kras)'));
});

test('v3.46: klicMista_ – název obce v názvu, velikost písmen, interpunkce a pořadí slov nevadí (VIDA!)', () => {
  const k = r.klicMista_('VIDA! science centrum', 'Brno');
  assert.equal(r.klicMista_('VIDA! Science Centrum Brno', 'Brno'), k);
  assert.equal(r.klicMista_('Science centrum VIDA', 'Brno'), k, 'jiné pořadí slov');
});

test('v3.46: klicMista_ – různá místa zůstanou různá', () => {
  const k = (n, o) => r.klicMista_(n, o);
  assert.notEqual(k('Zoo Brno', 'Brno'), k('Zoo Hodonín', 'Hodonín'), 'jiná obec');
  assert.notEqual(k('Technické muzeum Brno', 'Brno'), k('Moravské zemské muzeum', 'Brno'));
  assert.notEqual(k('Státní zámek Lednice', 'Lednice'), k('Státní zámek Valtice', 'Valtice'));
  assert.notEqual(k('Kateřinská jeskyně', 'Blansko (Moravský kras)'), k('Jeskyně Balcarka', 'Blansko (Moravský kras)'));
});

test('v3.46: klicMista_ – název tvořený jen obcí se nevyprázdní', () => {
  assert.equal(r.klicMista_('Brno', 'Brno'), 'brno|brno');
});

/** Řádek listu MÍSTA (15 sloupců A–O). */
const radekMista_ = (id, nazev, obec, aktualizace, skore = 5) =>
  [id, nazev, 'jeskyně', obec, '', '', '', '', '', skore, 'aktivní', '', '', aktualizace, 'Brno'];

test('v3.46: deduplikovatMista_ – z duplicit nechá řádek s nejnovější aktualizací, jiná místa nedotkne', () => {
  const radky = [
    radekMista_('punkevni-jeskyne-macocha', 'Punkevní jeskyně a propast Macocha', 'Blansko (Moravský kras)', '1. 9. 2026 6:01'),
    radekMista_('zoo-brno', 'Zoo Brno', 'Brno', '1. 10. 2026 6:01'),
    radekMista_('punkevni-jeskyne-moravsky-kras', 'Punkevní jeskyně & propast Macocha', 'Blansko (Moravský kras)', '1. 10. 2026 6:01'),
  ];
  const vysledek = r.deduplikovatMista_(radky).map(x => x[0]);
  assert.equal(JSON.stringify(vysledek), JSON.stringify(['zoo-brno', 'punkevni-jeskyne-moravsky-kras']));
});

test('v3.46: deduplikovatMista_ – starší řádek níž v listu se neprosadí přes novější výš', () => {
  const radky = [
    radekMista_('nova', 'VIDA! Science Centrum Brno', 'Brno', '1. 10. 2026 6:01'),
    radekMista_('stara', 'VIDA! science centrum', 'Brno', '1. 8. 2026 22:00'),
  ];
  assert.equal(JSON.stringify(r.deduplikovatMista_(radky).map(x => x[0])), JSON.stringify(['nova']));
});

test('v3.46: readMista_ – na webu i v digestech se duplicita zobrazí jen jednou', () => {
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ MÍSTA: [
    [],
    radekMista_('vida-science-centrum-brno', 'VIDA! science centrum', 'Brno', '1. 8. 2026 22:00', 9),
    radekMista_('science-centrum-vida-brno', 'VIDA! Science Centrum Brno', 'Brno', '1. 10. 2026 6:01', 9),
    radekMista_('zoo-brno', 'Zoo Brno', 'Brno', '1. 10. 2026 6:01', 8),
  ] });
  const mista = ctx.readMista_(ss, 'Brno');
  assert.equal(mista.length, 2);
  assert.equal(mista.filter(m => /VIDA/.test(m.nazev)).length, 1);
  assert.equal(mista.find(m => /VIDA/.test(m.nazev)).nazev, 'VIDA! Science Centrum Brno', 'zobrazí se novější verze');
});

test('v3.46: upsertMista_ – stejné místo s jiným ID a „&“ místo „a“ aktualizuje řádek, nepřidá nový', () => {
  const ctx = nactiRadar();
  const ss = fakeSpreadsheet({ MÍSTA: [
    [],
    radekMista_('punkevni-jeskyne-macocha', 'Punkevní jeskyně a propast Macocha', 'Blansko (Moravský kras)', '1. 9. 2026 6:01'),
  ] });
  const stats = ctx.upsertMista_(ss, { profil: 'Brno' }, [{
    id: 'punkevni-jeskyne-moravsky-kras', nazev: 'Punkevní jeskyně & propast Macocha',
    typ: 'jeskyně', obec: 'Blansko (Moravský kras)', skore: 9, stav: 'aktivní',
  }]);
  assert.equal(stats.nove, 0);
  assert.equal(stats.aktualizovane, 1);
  const sh = ss.getSheetByName('MÍSTA');
  assert.equal(sh.getLastRow(), 2, 'pořád jen hlavička + jeden řádek');
  assert.equal(sh.rows[1][1], 'Punkevní jeskyně & propast Macocha', 'řádek převzal novou verzi');
});

// ---------------------------------------------------------------------------
// v3.47: spotřeba tokenů v KONTROLY + týdenní report kvality hledání
// (poučení ze srpna 2026: Haiku se hodnotil jen podle „nalezeno celkem“,
// propad NOVÝCH akcí zůstal přehlédnutý až do živé kontroly 26. 10.)
// ---------------------------------------------------------------------------

const USAGE = (vstup, vystup, hledani, cache = 0) => ({
  input_tokens: vstup, output_tokens: vystup, cache_read_input_tokens: cache,
  server_tool_use: { web_search_requests: hledani },
});

test('v3.47: zapocitatSpotrebu_ – sčítá vstup (vč. cache), výstup a vyhledávání; odebratSpotrebu_ vynuluje', () => {
  const ctx = nactiRadar();
  ctx.zapocitatSpotrebu_({ usage: USAGE(1000, 200, 2, 500) });
  ctx.zapocitatSpotrebu_({ usage: USAGE(300, 50, 1) });
  ctx.zapocitatSpotrebu_({});   // odpověď bez usage nesmí spadnout
  const s = ctx.odebratSpotrebu_();
  assert.equal(s.vstup, 1800);
  assert.equal(s.vystup, 250);
  assert.equal(s.hledani, 3);
  assert.equal(ctx.odebratSpotrebu_().vstup, 0, 'druhé odebrání je prázdné');
});

test('v3.47: callAnthropic_ + logKontrola_ – spotřeba celé smyčky (pause_turn + tool_use) skončí v M–O, pak se vynuluje', () => {
  const pauza = anthropicResp({ stop_reason: 'pause_turn', content: [{ type: 'text', text: 'hledám' }], usage: USAGE(4000, 300, 2) });
  const hotovo = anthropicResp({
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', name: 'report_events', input: { events: [AKCE_REPORT] } }],
    usage: USAGE(6000, 700, 1),
  });
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([pauza, hotovo]) });
  ctx.callAnthropic_(CFG_TEST, ZDROJE_TEST, 'denní kontrola');
  const ss = fakeSpreadsheet({ KONTROLY: [[]] });
  const stats = { total: 1, nove: 1, zmenene: 0, zrusene: 0, bezZmeny: 0 };
  ctx.logKontrola_(ss, 'denní kontrola', CFG_TEST, stats, 2, 'claude-sonnet-5-5');
  const sh = ss.getSheetByName('KONTROLY');
  assert.equal(sh.rows[1][12], 10000, 'tokeny vstup za obě volání');
  assert.equal(sh.rows[1][13], 1000);
  assert.equal(sh.rows[1][14], 3);
  assert.equal(sh.rows[0][12], 'Tokeny vstup', 'hlavička M–O se doplní');
  ctx.logKontrola_(ss, 'email-tip', CFG_TEST, stats, 0, 'claude-sonnet-5-5');
  assert.equal(sh.rows[2][12], 0, 'další zápis nezdědí spotřebu předchozího běhu');
});

test('v3.47: odhadCenyUsd_ – Sonnet 5.5 $2/$10 za MTok; neznámý model → null', () => {
  assert.equal(r.odhadCenyUsd_('claude-sonnet-5-5', 1e6, 1e6), 12);
  assert.equal(r.odhadCenyUsd_('claude-haiku-4-5', 2e6, 0), 2);
  assert.equal(r.odhadCenyUsd_('neznamy-model', 1e6, 1e6), null);
});

/** Řádek KONTROLY: [datum, typ, rozsah, nalezeno, nové, ..., K=poznámka, L, M, N, O]. */
const radekKontroly_ = (datum, typ, nalezeno, nove, model = 'claude-sonnet-5-5', vstup = '', vystup = '', hledani = '') =>
  [datum, typ, 'Brno; …', nalezeno, nove, 0, 0, 0, 0, 16,
    'Automatický běh přes Anthropic API (' + model + ').', 'Apps Script automatizace', vstup, vystup, hledani];

const TED_KVALITA = () => new r.__Date(2026, 10, 8, 18, 0);   // neděle 8. 11. 2026 18:00

test('v3.47: hodnotitKvalituHledani_ – zářijový vzorec Haiku (nuly) spustí poplach', () => {
  // týden reportu z neděle 8. 11. = 2.–8. 11. (7 kalendářních dní včetně dneška)
  const radky = [2, 3, 4, 5, 6, 7, 8].map(d => radekKontroly_(d + '. 11. 2026 8:13', 'denní kontrola', d <= 5 ? 0 : 3, d <= 5 ? 0 : 1));
  const h = r.hodnotitKvalituHledani_(radky, TED_KVALITA());
  assert.equal(h.typy['denní kontrola'].aktualni.behu, 7);
  assert.equal(h.typy['denní kontrola'].aktualni.nul, 4);
  assert.ok(h.poplachy.some(p => /4 z 7 běhů/.test(p)), 'poplach na nulové běhy');
  assert.ok(h.poplachy.some(p => /průměr nových akcí 0\.4/.test(p)), 'týden s nulami má zároveň málo nových (3 nové / 7 běhů)');
});

test('v3.47: hodnotitKvalituHledani_ – málo nových akcí (0,3 na běh, jako srpnový Haiku) spustí poplach i bez nul', () => {
  const radky = [2, 3, 4, 5, 6, 7, 8].map(d => radekKontroly_(d + '. 11. 2026 8:13', 'denní kontrola', 5, d <= 3 ? 1 : 0));
  const h = r.hodnotitKvalituHledani_(radky, TED_KVALITA());
  assert.equal(h.poplachy.length, 1);
  assert.match(h.poplachy[0], /průměr nových akcí 0\.3/);
});

test('v3.47: hodnotitKvalituHledani_ – zdravý týden (jako srpnový Sonnet) poplach nespustí', () => {
  const radky = [2, 3, 4, 5, 6, 7, 8].map(d => radekKontroly_(d + '. 11. 2026 8:13', 'denní kontrola', 4, d === 3 ? 0 : 2));
  assert.equal(r.hodnotitKvalituHledani_(radky, TED_KVALITA()).poplachy.length, 0);
});

test('v3.47: hodnotitKvalituHledani_ – méně než 3 běhy za týden poplach nespouští (málo dat)', () => {
  const radky = [radekKontroly_('7. 11. 2026 8:13', 'denní kontrola', 0, 0), radekKontroly_('6. 11. 2026 8:13', 'denní kontrola', 0, 0)];
  assert.equal(r.hodnotitKvalituHledani_(radky, TED_KVALITA()).poplachy.length, 0);
});

test('v3.47: hodnotitKvalituHledani_ – okna 7/14 dní, jiné typy a staré řádky se nezapočítají, cena z tokenů', () => {
  const radky = [
    radekKontroly_('5. 11. 2026 8:13', 'denní kontrola', 3, 2, 'claude-sonnet-5-5', 100000, 10000, 3),
    radekKontroly_('29. 10. 2026 8:13', 'denní kontrola', 1, 0, 'claude-haiku-4-5'),          // předchozí týden, bez tokenů
    radekKontroly_('15. 10. 2026 8:13', 'denní kontrola', 9, 9),                              // starší než 14 dní
    radekKontroly_('4. 11. 2026 20:22', 'sledované město', 15, 12, 'claude-sonnet-5-5', 200000, 20000, 3),
    radekKontroly_('4. 11. 2026 20:30', 'aktualizace počasí', 0, 0),
  ];
  const h = r.hodnotitKvalituHledani_(radky, TED_KVALITA());
  const d = h.typy['denní kontrola'];
  assert.equal(d.aktualni.behu, 1);
  assert.equal(d.predchozi.behu, 1);
  assert.equal(d.predchozi.behuSTokeny, 0, 'staré řádky bez tokenů nemají cenu');
  assert.equal(d.aktualni.cena, 0.3, '100k × $2 + 10k × $10 za MTok');
  assert.equal(h.typy['sledované město'].aktualni.nove, 12);
  assert.equal(h.typy['sledované město'].aktualni.cena, 0.6);
});

test('v3.47: hodnotitKvalituHledani_ – hranice okna: 7 kalendářních dní včetně dneška, nezávisle na hodině', () => {
  const radky = [
    radekKontroly_('1. 11. 2026 23:59', 'denní kontrola', 1, 1),   // 7 dní zpět → předchozí týden
    radekKontroly_('2. 11. 2026 0:01', 'denní kontrola', 1, 1),    // 6 dní zpět → aktuální
    radekKontroly_('8. 11. 2026 8:13', 'denní kontrola', 1, 1),    // dnes ráno → aktuální
    // Date s časem (Sheets ho tak často vrací): 1. 11. 20:00 je 6 dní 22 h před
    // reportem – hodinové okno by ho bralo do aktuálního týdne, po dnech patří do předchozího
    radekKontroly_(new r.__Date(2026, 10, 1, 20, 0), 'denní kontrola', 1, 1),
  ];
  const h = r.hodnotitKvalituHledani_(radky, TED_KVALITA());
  assert.equal(h.typy['denní kontrola'].aktualni.behu, 2);
  assert.equal(h.typy['denní kontrola'].predchozi.behu, 2);
});

test('v3.47: sestavReportKvality_ – oba typy, průměr nových, cena a „žádný běh“', () => {
  const radky = [radekKontroly_('5. 11. 2026 8:13', 'denní kontrola', 3, 2, 'claude-sonnet-5-5', 100000, 10000, 3)];
  const text = r.sestavReportKvality_(r.hodnotitKvalituHledani_(radky, TED_KVALITA()));
  assert.match(text, /denní kontrola: 1 běhů, nové ø 2\.0, nulových 0, ~\$0\.30 \(100k\/10k tokenů, 3 vyhledávání\)/);
  assert.match(text, /sledované město: žádný běh/);
  assert.match(text, /bez poplatků za webové vyhledávání/);
});

// ---------------------------------------------------------------------------
// v3.48: akce bez rozpoznatelného data (AI místo data poslalo „neuvedeno“ –
// 5 takových akcí bylo 26. 10. 2026 na webu, srpnový Youngfest dodnes)
// ---------------------------------------------------------------------------

const AKCE_S_DATEM_ = { id: 'ok-1', datum_od: '14. 11. 2026', nazev: 'Svatomartinský košt', misto: 'Sál', obec: 'Brno', kategorie: 'vinařské/gastro kulturní akce', stav: 'potvrzeno' };
const AKCE_BEZ_DATA_ = { id: '2026-10-mineral-expo-zlin', datum_od: 'neuvedeno', nazev: 'Mineral-Expo Zlín 2026', misto: 'Výstaviště', obec: 'Zlín', kategorie: 'výstavy', stav: 'potvrzeno' };

test('v3.48: upsertEvents_ – akce s datem „neuvedeno“ se nezapíše, započítá se jako vyřazená', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]]) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [AKCE_S_DATEM_, AKCE_BEZ_DATA_]);
  assert.equal(stats.total, 2, 'nalezeno celkem = vše, co AI vrátilo');
  assert.equal(stats.bezData, 1);
  assert.equal(stats.nove, 1);
  const sh = ss.getSheetByName('AKCE');
  assert.equal(sh.getLastRow(), 2, 'jen hlavička + akce s datem');
  assert.equal(sh.rows[1][0], 'ok-1');
});

test('v3.48: upsertEvents_ – prázdné datum i text bez čísel se vyřadí, sériové číslo projde (v3.43)', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]]) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [
    Object.assign({}, AKCE_S_DATEM_, { id: 'a', datum_od: '' }),
    Object.assign({}, AKCE_S_DATEM_, { id: 'b', datum_od: 'říjen 2026' }),
    Object.assign({}, AKCE_S_DATEM_, { id: 'c', nazev: 'Jiná akce', datum_od: 46340 }),
  ]);
  assert.equal(stats.bezData, 2);
  assert.equal(stats.nove, 1);
});

test('v3.48: logKontrola_ – poznámka nese počet vyřazených bez data; bez vyřazených beze změny', () => {
  const ss = fakeSpreadsheet({ KONTROLY: [[]] });
  const ctx = nactiRadar();
  const zaklad = { total: 3, nove: 1, zmenene: 0, zrusene: 0, bezZmeny: 1 };
  ctx.logKontrola_(ss, 'sledované město', CFG_TEST, Object.assign({ bezData: 1 }, zaklad), 5, 'claude-sonnet-5-5');
  ctx.logKontrola_(ss, 'sledované město', CFG_TEST, zaklad, 5, 'claude-sonnet-5-5');
  const sh = ss.getSheetByName('KONTROLY');
  assert.match(sh.rows[1][10], /\(claude-sonnet-5-5\)\. Vyřazeno bez data: 1\./);
  assert.doesNotMatch(sh.rows[2][10], /Vyřazeno/);
});

test('v3.48: readEventsApi_ – stávající řádek s datem „neuvedeno“ se na web nedostane', () => {
  const zitra = pridatDny_(new Date(), 1);
  const prazdne = Array(10).fill('');
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([
    [],
    ['ok', czDatum_(zitra), '', '', 'Akce s datem', 'Sál', 'Zlín', '', '', '', '', '', '', 'potvrzeno', ...prazdne, 'Zlín'],
    ['bez', 'neuvedeno', '', '', 'Mineral-Expo', 'Výstaviště', 'Zlín', '', '', '', '', '', '', 'potvrzeno', ...prazdne, 'Zlín'],
  ]) });
  const vysledek = nactiRadar().readEventsApi_(ss, 'Zlín', false, '');
  assert.equal(JSON.stringify(vysledek.akce.map(a => a.id)), JSON.stringify(['ok']));
});

test('v3.48: auditDat_ – samotest hlásí aktivní řádky bez rozpoznatelného data, proběhlé ne', () => {
  const zitra = pridatDny_(new Date(), 1);
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([
    [],
    ['ok', czDatum_(zitra), '', '', 'Akce s datem', 'Sál', 'Zlín', '', '', '', '', '', '', 'potvrzeno', '', '', '', '', '', 'https://x'],
    ['bez', 'neuvedeno', '', '', 'Mineral-Expo', 'Výstaviště', 'Zlín', '', '', '', '', '', '', 'potvrzeno'],
    ['stara', 'neuvedeno', '', '', 'Stará bez data', 'Sál', 'Zlín', '', '', '', '', '', '', 'proběhlo'],
  ]) });
  const audit = nactiRadar().auditDat_(ss);
  assert.equal(JSON.stringify(audit.bezData), JSON.stringify(['Mineral-Expo']));
});

test('v3.48: prompt denní/mimořádné kontroly zakazuje odevzdat akci bez konkrétního data', () => {
  const resp = anthropicResp({ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'report_events', input: { events: [] } }] });
  const fetchStub = frontaFetchuSPayloadem_([resp]);
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: fetchStub });
  ctx.callAnthropic_(CFG_TEST, ZDROJE_TEST, 'denní kontrola');
  assert.match(fetchStub.zachycene[0].payload, /bez konkrétního data začátku/);
});

// ---------------------------------------------------------------------------
// v3.49: označení testovacích profilů v seznamu pro přihlašovací obrazovku
// ---------------------------------------------------------------------------

test('v3.49: jeTestovaciProfil_ – jen ID začínající „rf-“ (bez ohledu na velikost písmen)', () => {
  assert.equal(r.jeTestovaciProfil_('rf-test'), true);
  assert.equal(r.jeTestovaciProfil_('RF-druhy'), true);
  assert.equal(r.jeTestovaciProfil_('vojta'), false);
  assert.equal(r.jeTestovaciProfil_('surf-klub'), false, 'rf uprostřed ID se nepočítá');
  assert.equal(r.jeTestovaciProfil_(''), false);
  assert.equal(r.jeTestovaciProfil_(null), false);
});

test('v3.49: apiSeznamUzivatelu_ – testovací profil dostane testovaci:true, ostatní false; PIN dál nikde', () => {
  const ctx = nactiRadar();
  const ss = { getSheetByName: (n) => n === 'UŽIVATELÉ' ? {
    getLastRow: () => 3,
    getRange: () => ({ getValues: () => [
      ['vojta', 'Vojta', 'sul$hash1', '{}', ''],
      ['rf-test', 'RF Test', 'sul$hash2', '{}', ''],
    ] }),
  } : null };
  const seznam = ctx.apiSeznamUzivatelu_(ss);
  assert.equal(seznam[0].testovaci, false);
  assert.equal(seznam[1].testovaci, true);
  assert.equal('pinHash' in seznam[1], false);
});

// ---------------------------------------------------------------------------
// v3.50: počet fuzzy sloučení (sloupec Z AKCE) v týdenním reportu kvality
// (uzavření „kategorie D“ 27. 10. 2026: ponechat chování, sledovat počet)
// ---------------------------------------------------------------------------

test('v3.50: spocitatFuzzySlouceni_ – počítá záznamy v okně 7 + 7 dní, i víc záznamů v jedné buňce', () => {
  const bunky = [
    '[fuzzy merge 5. 11. 2026 8:13] "A" → "A 2026"; přepsáno: čas',
    '[fuzzy merge 3. 11. 2026 8:13] "B" → "B2"; přepsáno: místo\n[fuzzy merge 7. 11. 2026 8:13] "B2" → "B3"; přepsáno: popis',
    '[fuzzy merge 30. 10. 2026 20:22] "C" → "C2"; přepsáno: cena',   // předchozí týden
    '[fuzzy merge 10. 10. 2026 8:12] "D" → "D2"; přepsáno: url',     // starší než 14 dní
    '',
    null,
  ];
  const v = r.spocitatFuzzySlouceni_(bunky, TED_KVALITA());
  assert.equal(v.aktualni, 3);
  assert.equal(v.predchozi, 1);
});

test('v3.50: spocitatFuzzySlouceni_ – hranice okna po kalendářních dnech (2. 11. aktuální, 1. 11. předchozí)', () => {
  const v = r.spocitatFuzzySlouceni_(['[fuzzy merge 2. 11. 2026 0:01] x', '[fuzzy merge 1. 11. 2026 23:59] y'], TED_KVALITA());
  assert.equal(v.aktualni, 1);
  assert.equal(v.predchozi, 1);
});

test('v3.50: sestavReportKvality_ – řádek s počtem fuzzy sloučení, jen když je k dispozici', () => {
  const h = r.hodnotitKvalituHledani_([], TED_KVALITA());
  assert.doesNotMatch(r.sestavReportKvality_(h), /fuzzy/);
  h.fuzzy = { aktualni: 4, predchozi: 2 };
  assert.match(r.sestavReportKvality_(h), /fuzzy sloučení v AKCE: 4 \| dříve: 2/);
});

// ---------------------------------------------------------------------------
// #35 dávka 1: rozšíření harnessu (volby ss, zamek, triggery), setupTriggers,
// watchdogDailyCheck
// ---------------------------------------------------------------------------

test('#35 harness: výchozí stav – ScriptApp a LockService dál vyhazují, getActiveSpreadsheet vrací jen minimální stub', () => {
  const ctx = nactiRadar();
  assert.throws(() => ctx.ScriptApp.getProjectTriggers(), /ScriptApp/);
  assert.throws(() => ctx.LockService.getScriptLock(), /LockService/);
  assert.equal(ctx.SpreadsheetApp.getActiveSpreadsheet().getUrl(), 'https://sheet.example/test');
  assert.equal(ctx.__triggery.vytvorene.length, 0);
  assert.equal(ctx.__zamek.uvolneno, 0);
});

test('#35 harness: volby ss, zamek a triggery zapnou stuby a zaznamenávají volání', () => {
  const ss = fakeSpreadsheet({});
  const stary = { id: 'stary' };
  const ctx = nactiRadar({ ss, zamek: false, triggery: [stary] });
  assert.equal(ctx.SpreadsheetApp.getActiveSpreadsheet(), ss, 'vrací předanou tabulku');

  const zamek = ctx.LockService.getScriptLock();
  assert.equal(zamek.tryLock(5000), false, 'tryLock vrací zadanou hodnotu');
  zamek.releaseLock();
  assert.equal(ctx.__zamek.tryLock[0], 5000);
  assert.equal(ctx.__zamek.uvolneno, 1);

  assert.equal(ctx.ScriptApp.getProjectTriggers().length, 1);
  ctx.ScriptApp.deleteTrigger(stary);
  ctx.ScriptApp.newTrigger('f').timeBased().onWeekDay(ctx.ScriptApp.WeekDay.SUNDAY).atHour(20).create();
  assert.equal(ctx.__triggery.smazane[0], stary);
  const z = ctx.__triggery.vytvorene[0];
  assert.equal(`${z.funkce}|${z.typ}|${z.den}|${z.hodina}`, 'f|cas|SUNDAY|20');
});

// Změna rozvrhu triggerů musí jít ruku v ruce s Docs/aplikace/PROVOZ.md (tabulka
// triggerů) a s kontrolou souběhu s cronem RF testů v GitHub Actions
// (rf-tests.yml, UTC bez letního času, dnes neděle 20:20 UTC = 21:20 SEČ
// / 22:20 SELČ, tedy po nedělním zpracovatSledovanaMesta ve 20:00).
const OCEKAVANE_TRIGGERY = [
  // funkce | typ | událost | den | hodina | den v měsíci | každých dní
  'onEditInstallable|tabulka|onEdit|-|-|-|-',
  'dailyCheck|cas|-|-|8|-|1',
  'sendUserNotifications|cas|-|-|9|-|1',
  'weeklyDigest|cas|-|MONDAY|7|-|-',
  'weekendDigest|cas|-|THURSDAY|16|-|-',
  'updateMista|cas|-|-|6|1|-',
  'runSelfTest|cas|-|SUNDAY|18|-|-',
  'watchdogDailyCheck|cas|-|-|20|-|1',
  'zpracovatSledovanaMesta|cas|-|SUNDAY|20|-|-',
  'zpracovatSledovanaMesta|cas|-|THURSDAY|10|-|-',
  // v3.59 (#81): počasí samostatně. Neděle 22:00 může v létě (SELČ) běžet
  // souběžně s RF během (22:20); počasí jen přepisuje list POČASÍ, RF čte API.
  'prepocitatPocasi|cas|-|SUNDAY|22|-|-',
  'prepocitatPocasi|cas|-|THURSDAY|11|-|-',
];
const popisTriggeru_ = (z) => [z.funkce, z.typ, z.udalost, z.den, z.hodina, z.denVMesici, z.kazdychDni]
  .map(v => (v === null ? '-' : v)).join('|');

test('#35 setupTriggers: přesný rozvrh všech 12 triggerů podle tabulky (včetně sledovaných měst a počasí v neděli a ve čtvrtek)', () => {
  const ss = fakeSpreadsheet({});
  const ctx = nactiRadar({ ss, triggery: [] });
  ctx.setupTriggers();
  assert.equal(ctx.__triggery.vytvorene.length, 12);
  assert.equal(ctx.__triggery.vytvorene.map(popisTriggeru_).join('\n'), OCEKAVANE_TRIGGERY.join('\n'));
  assert.equal(ctx.__triggery.vytvorene[0].tabulka, ss, 'onEdit trigger je navázaný na aktivní tabulku');
});

test('#35 setupTriggers: idempotence – staré triggery se smažou, nové se založí jednou', () => {
  const stare = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const ctx = nactiRadar({ ss: fakeSpreadsheet({}), triggery: stare });
  ctx.setupTriggers();
  assert.equal(ctx.__triggery.smazane.length, 3, 'všechny dosavadní triggery smazány');
  assert.equal(ctx.__triggery.vytvorene.length, 12, 'nových přesně 12, žádné navíc');
  const funkce = ctx.__triggery.vytvorene.map(z => z.funkce);
  assert.equal(funkce.filter(f => f === 'zpracovatSledovanaMesta').length, 2);
  assert.equal(funkce.filter(f => f === 'prepocitatPocasi').length, 2);
  assert.equal(new Set(funkce).size, 10, '10 různých funkcí');
});

/** Tabulka s listem KONTROLY (hlavička + zadané řádky [datum, typ]). */
function kontrolyProWatchdog_(radky) {
  return fakeSpreadsheet({ KONTROLY: new MemSheet([['Datum', 'Typ']].concat(radky)) });
}
const dnesCasText_ = () => dnesCz_() + ' 8:13';   // produkční tvar formatDate_

test('#35 watchdogDailyCheck: dnešní denní kontrola (datum jako text) → žádná notifikace', () => {
  const ctx = nactiRadar({ ss: kontrolyProWatchdog_([[dnesCasText_(), 'denní kontrola']]), properties: { NTFY_TOPIC: 't' } });
  ctx.watchdogDailyCheck();
  assert.equal(ctx.__odeslaneEmaily.length, 0);
});

test('#35 watchdogDailyCheck: dnešní denní kontrola (datum jako objekt Date) → žádná notifikace', () => {
  const ss = kontrolyProWatchdog_([]);
  const ctx = nactiRadar({ ss, properties: { NTFY_TOPIC: 't' } });
  // Date musí vzniknout ve stejném realmu jako skript (viz cross-realm past), proto až po načtení ctx
  ss.getSheetByName('KONTROLY').appendRow([new ctx.__Date(), 'Denní kontrola']);
  ctx.watchdogDailyCheck();
  assert.equal(ctx.__odeslaneEmaily.length, 0);
});

test('#35 watchdogDailyCheck: chybí dnešní denní kontrola → notifikace s předmětem a odkazem na tabulku', () => {
  // včerejší denní kontrola + dnešní JINÝ typ (sledované město) nestačí
  const ctx = nactiRadar({
    ss: kontrolyProWatchdog_([
      ['1. 1. 2020 8:13', 'denní kontrola'],
      [dnesCasText_(), 'sledované město'],
    ]),
    properties: { NTFY_TOPIC: 't' },
  });
  ctx.watchdogDailyCheck();
  assert.equal(ctx.__odeslaneEmaily.length, 1);
  const m = ctx.__odeslaneEmaily[0];
  assert.equal(m.komu, 'ntfy-t@ntfy.sh');
  assert.equal(m.predmet, 'Watchdog: denní kontrola dnes neproběhla');
  assert.match(m.telo, /chybí dnešní záznam denní kontroly/);
  assert.match(m.telo, /https:\/\/sheet\.example\/test/);
});

test('#35 watchdogDailyCheck: prázdný list KONTROLY (jen hlavička) i chybějící list → nic se neodešle', () => {
  const prazdny = nactiRadar({ ss: kontrolyProWatchdog_([]), properties: { NTFY_TOPIC: 't' } });
  prazdny.watchdogDailyCheck();
  const bezListu = nactiRadar({ ss: fakeSpreadsheet({}), properties: { NTFY_TOPIC: 't' } });
  bezListu.watchdogDailyCheck();
  assert.equal(prazdny.__odeslaneEmaily.length, 0);
  assert.equal(bezListu.__odeslaneEmaily.length, 0);
});

test('#35 watchdogDailyCheck: chyba čtení tabulky se nepropustí jako výjimka', () => {
  const ctx = nactiRadar({ properties: { NTFY_TOPIC: 't' } });
  // Ruční přepis místo volby ss: volba ss vrací hotovou tabulku, výjimku z
  // getActiveSpreadsheet() (výpadek služby) neumí simulovat.
  ctx.SpreadsheetApp.getActiveSpreadsheet = () => { throw new Error('tabulka nedostupná'); };
  assert.doesNotThrow(() => ctx.watchdogDailyCheck());
  assert.equal(ctx.__odeslaneEmaily.length, 0);
});

// ---------------------------------------------------------------------------
// #35 dávka 2: platba AI v runCheck_ a dailyCheck (zámek, zápis do AKCE a KONTROL,
// notifikace, chyby, deduplikace s produkčními tvary dat). Fronta fetchů
// obsahuje jen odpovědi AI: jakékoli další volání sítě (Nominatim, počasí) by
// ve frontě chybělo a test by ho zachytil počtem volání (zajistitSouradnice_
// chyby polyká, proto se kontroluje počet, ne jen výjimka).
// ---------------------------------------------------------------------------

/** Stub UrlFetchApp.fetch se záznamem URL a payloadu; prázdná fronta vyhodí výjimku. */
function fetchSZaznamem_(fronta, volane) {
  return (url, options) => {
    volane.push({ url, payload: options && options.payload ? JSON.parse(options.payload) : null });
    const d = fronta.shift();
    if (d === undefined) throw new Error('Stub: neočekávané volání sítě: ' + url);
    return { getResponseCode: () => d.code, getContentText: () => JSON.stringify(d.body) };
  };
}

const USAGE_AI = { input_tokens: 1000, output_tokens: 200, server_tool_use: { web_search_requests: 3 } };
const odpovedAi_ = (events) => anthropicResp({
  stop_reason: 'tool_use',
  content: [{ type: 'tool_use', name: 'report_events', input: { events } }],
  usage: USAGE_AI,
});
const AKCE_RC = { id: 'x', datum_od: '6. 8. 2026', nazev: 'Test', misto: 'Sál', obec: 'Brno', kategorie: 'koncerty', stav: 'potvrzeno' };
const SERIAL_6_8_2026 = Math.round((Date.UTC(2026, 7, 6) - Date.UTC(1899, 11, 30)) / 86400000);

/** Tabulka KRITÉRIA se zápisem: čtení přes getDisplayValue, B11/B12 přes getValue/setValue. */
function fakeKriteriaZapis_(cells) {
  return { cells, getRange: (a1) => ({
    getDisplayValue: () => String(cells[a1] === undefined ? '' : cells[a1]),
    getValue: () => cells[a1],
    setValue: (v) => { cells[a1] = v; },
  }) };
}

/** Existující řádek AKCE (25 sloupců) s daným datem začátku. */
function radekAkce_(datumOd) {
  const r = Array(25).fill('');
  r[0] = 'stare-id'; r[1] = datumOd; r[4] = 'Test'; r[5] = 'Sál'; r[6] = 'Brno'; r[13] = 'potvrzeno'; r[24] = 'Brno';
  return r;
}

/** Fixture: tabulka se všemi listy, které runCheck_/dailyCheck potřebují, souřadnice
 *  pro Sál/Brno předvyplněné (žádné geokódování), zdroje pro Brno, zámek a fronta AI. */
function pripravKontrolu_(v = {}) {
  const volane = [];
  const fronta = (v.fronta || []).slice();
  const krit = fakeKriteriaZapis_({ B2: 'Brno', B3: '90 min', B4: '2 týdny', B5: 'vše', B6: 'ano', B7: 'ano',
    B8: 'ČR', B9: '', B11: v.checkbox === undefined ? true : v.checkbox, B12: '' });
  const listy = {
    'KRITÉRIA': krit,
    ZDROJE: [['Název', 'URL', 'Profil', 'Priorita']].concat(v.zdroje === undefined ? [['Web', 'https://example.org', 'Brno', 'A']] : v.zdroje),
    AKCE: [Array.from({ length: 25 }, (_, i) => 'sl' + i)].concat(v.akce || []),
    KONTROLY: [[]],
    LOKALITY: [[], ['id1', 'Brno', '', '', '', '', 'čeká na naplnění', '']],
    'SOUŘADNICE': [['Klíč', 'Lat', 'Lng', 'Zdrojový text', 'Zjištěno'], ['sál|brno', 49.19, 16.61, 'Sál, Brno', '']],
  };
  if (v.emailTipy) listy.EMAIL_TIPY = [['ID', 'Přijato', 'Odesílatel', 'Předmět', 'Text', 'Stav', 'ID akce', 'Zpracováno kdy', 'Poznámka']].concat(v.emailTipy);
  Object.assign(listy, v.extraListy || {});   // další listy (MÍSTA, UŽIVATELÉ…)
  const ss = fakeSpreadsheet(listy);
  const ctx = nactiRadar({
    ss, zamek: v.zamek === undefined ? true : v.zamek,
    urlFetch: fetchSZaznamem_(fronta, volane),
    properties: v.properties || { ANTHROPIC_API_KEY: 'test-key', NTFY_TOPIC: 't' },
  });
  return { ctx, ss, krit, volane, fronta, akce: ss.getSheetByName('AKCE'), kontroly: ss.getSheetByName('KONTROLY') };
}

const jenAiVolani_ = (volane, pocet) => {
  assert.equal(volane.length, pocet, 'počet volání sítě (jen AI, žádné Nominatim ani počasí)');
  volane.forEach(c => assert.equal(c.url, 'https://api.anthropic.com/v1/messages'));
};

// --- runCheck_ ---

test('#35 runCheck_: zámek obsazený → AI se nezavolá, do AKCE ani KONTROL se nic nezapíše', () => {
  const f = pripravKontrolu_({ zamek: false, fronta: [odpovedAi_([AKCE_RC])] });
  f.ctx.runCheck_('denní kontrola');
  assert.equal(f.volane.length, 0);
  assert.equal(f.fronta.length, 1, 'fronta odpovědí nedotčená');
  assert.equal(f.akce.rows.length, 1, 'v AKCE jen hlavička');
  assert.equal(f.kontroly.rows.length, 1, 'v KONTROLÁCH jen hlavička');
  assert.equal(f.ctx.__odeslaneEmaily.length, 0);
  assert.equal(f.ctx.__zamek.uvolneno, 0, 'nezískaný zámek se neuvolňuje');
});

test('#35 runCheck_: úspěch → nová akce v AKCE, řádek v KONTROLÁCH (počty, model, tokeny M–O), LOKALITY, notifikace, zámek uvolněn', () => {
  const f = pripravKontrolu_({ fronta: [odpovedAi_([AKCE_RC])] });
  f.ctx.runCheck_('denní kontrola');

  jenAiVolani_(f.volane, 1);
  assert.equal(f.volane[0].payload.model, 'claude-sonnet-5-5');
  assert.match(f.volane[0].payload.messages[0].content, /Profil lokality \(střed hledání\): Brno/);
  assert.match(f.volane[0].payload.messages[0].content, /Typ běhu: denní kontrola/);

  assert.equal(f.akce.rows.length, 2);
  const a = f.akce.rows[1];
  assert.equal([a[0], a[1], a[4], a[5], a[6], a[8], a[13], a[14], a[24]].join('|'),
    'x|6. 8. 2026|Test|Sál|Brno|koncerty|potvrzeno|ANO|Brno');

  const k = f.kontroly.rows[1];
  assert.equal(k[1], 'denní kontrola');
  assert.match(k[2], /^Brno; .+; do 90 min; 2 týdny$/);
  assert.equal([k[3], k[4], k[5], k[6], k[8], k[9]].join('|'), '1|1|0|0|0|1', 'nalezeno|nové|změněné|zrušené|beze změny|zdroje');
  assert.match(k[10], /claude-sonnet-5-5/);
  assert.equal([k[12], k[13], k[14]].join('|'), '1000|200|3', 'tokeny vstup|výstup|hledání (M–O)');

  const lok = f.ss.getSheetByName('LOKALITY').rows[1];
  assert.ok(String(lok[7]).startsWith(dnesCz_()), 'poslední kontrola profilu = dnes');
  assert.equal(lok[6], 'základ naplněn');

  assert.equal(f.ctx.__odeslaneEmaily.length, 1);
  const m = f.ctx.__odeslaneEmaily[0];
  assert.equal(m.komu, 'ntfy-t@ntfy.sh');
  assert.equal(m.predmet, 'Denní kontrola dokončena');
  assert.match(m.telo, /Nové \(1\):/);
  assert.match(m.telo, /Test \(6\. 8\. 2026\)/);

  assert.equal(f.ctx.__zamek.tryLock[0], 5000);
  assert.equal(f.ctx.__zamek.uvolneno, 1);
});

test('#35 runCheck_: chyba AI (HTTP 500) → výjimka, AKCE a KONTROLY beze změny, žádná notifikace z runCheck_, zámek uvolněn', () => {
  const f = pripravKontrolu_({ fronta: [anthropicResp({ error: 'boom' }, 500)] });
  assert.throws(() => f.ctx.runCheck_('denní kontrola'), /Anthropic API vrátilo 500/);
  jenAiVolani_(f.volane, 1);
  assert.equal(f.akce.rows.length, 1);
  assert.equal(f.kontroly.rows.length, 1);
  assert.equal(f.ctx.__odeslaneEmaily.length, 0, 'hlášení selhání dělá až volající (dailyCheck, onEditInstallable)');
  assert.equal(f.ctx.__zamek.uvolneno, 1, 'zámek uvolněn ve finally i při výjimce');
});

test('#35 runCheck_: chybějící ANTHROPIC_API_KEY nebo žádné zdroje → výjimka bez volání AI, zámek uvolněn', () => {
  const bezKlice = pripravKontrolu_({ properties: { NTFY_TOPIC: 't' }, fronta: [odpovedAi_([AKCE_RC])] });
  assert.throws(() => bezKlice.ctx.runCheck_('denní kontrola'), /ANTHROPIC_API_KEY/);
  assert.equal(bezKlice.volane.length, 0);
  assert.equal(bezKlice.ctx.__zamek.uvolneno, 1);

  const bezZdroju = pripravKontrolu_({ zdroje: [], fronta: [odpovedAi_([AKCE_RC])] });
  assert.throws(() => bezZdroju.ctx.runCheck_('denní kontrola'),
    { message: 'Pro profil "Brno" nejsou v ZDROJÍCH žádné zdroje (ani VŠECHNY).' });
  assert.equal(bezZdroju.volane.length, 0);
  assert.equal(bezZdroju.ctx.__zamek.uvolneno, 1);
});

test('#35 runCheck_: zaškrtávátko a čas poslední mimořádné kontroly v KRITÉRIÍCH podle typu běhu', () => {
  const spusteno = (typ, checkbox) => {
    const f = pripravKontrolu_({ checkbox, fronta: [odpovedAi_([AKCE_RC])] });
    f.ctx.runCheck_(typ);
    return f;
  };
  // mimořádná kontrola: políčko je nutná podmínka (ochrana proti dvojkliku)
  const vypnuta = spusteno('mimořádná kontrola', false);
  assert.equal(vypnuta.volane.length, 0, 'bez zaškrtnutého políčka se nic nespustí');
  assert.equal(vypnuta.akce.rows.length, 1);
  assert.equal(vypnuta.krit.cells.B11, false);
  assert.equal(vypnuta.krit.cells.B12, '');
  assert.equal(vypnuta.ctx.__zamek.uvolneno, 1, 'zámek se uvolní i při předčasném návratu');

  // se zaškrtnutým políčkem proběhne, zapíše čas a políčko vypne
  const zapnuta = spusteno('mimořádná kontrola', true);
  jenAiVolani_(zapnuta.volane, 1);
  assert.equal(zapnuta.krit.cells.B11, false, 'políčko se po běhu vypne');
  assert.ok(String(zapnuta.krit.cells.B12).startsWith(dnesCz_()), 'čas poslední mimořádné kontroly = dnes');

  // mimořádná kontrola z menu políčko nevyžaduje, ale čas zapíše a políčko vypne stejně
  const zMenu = spusteno('mimořádná kontrola (menu)', false);
  jenAiVolani_(zMenu.volane, 1);
  assert.equal(zMenu.krit.cells.B11, false);
  assert.ok(String(zMenu.krit.cells.B12).startsWith(dnesCz_()));

  // denní kontrola políčko nevyžaduje a KRITÉRIA nechá být
  const denni = spusteno('denní kontrola', false);
  jenAiVolani_(denni.volane, 1);
  assert.equal(denni.akce.rows.length, 2);
  assert.equal(denni.krit.cells.B11, false);
  assert.equal(denni.krit.cells.B12, '', 'denní kontrola nezapisuje čas poslední mimořádné kontroly');
  const denniSPolickem = spusteno('denní kontrola', true);
  assert.equal(denniSPolickem.krit.cells.B11, true, 'denní kontrola políčko nevypíná');
  assert.equal(denniSPolickem.krit.cells.B12, '');
});

test('#35 runCheck_: po zápisu akcí se zajistí souřadnice míst z nálezů (až když jsou akce v AKCE)', () => {
  const f = pripravKontrolu_({ fronta: [odpovedAi_([AKCE_RC])] });
  const volani = [];
  const puvodni = f.ctx.zajistitSouradniceProAkce_;
  f.ctx.zajistitSouradniceProAkce_ = (ss, events) => {
    volani.push({ ss, nazvy: events.map(e => e.nazev).join('|'), radkuAkce: f.akce.rows.length });
    return puvodni(ss, events);
  };
  f.ctx.runCheck_('denní kontrola');
  assert.equal(volani.length, 1);
  assert.equal(volani[0].ss, f.ss);
  assert.equal(volani[0].nazvy, 'Test');
  assert.equal(volani[0].radkuAkce, 2, 'AKCE už obsahuje nově nalezenou akci');
});

test('#35 runCheck_: po zápisu akcí se zneplatní cache apiEvents', () => {
  const f = pripravKontrolu_({ fronta: [odpovedAi_([AKCE_RC])] });
  f.ctx.__cacheStore.events_cache_verze = 'puvodni';
  f.ctx.runCheck_('denní kontrola');
  assert.match(f.ctx.__cacheStore.events_cache_verze, /^\d+$/);
});

test('#35 runCheck_: existující akce s datem jako sériové číslo (produkční tvar, #17) se pozná, duplicita nevznikne', () => {
  const f = pripravKontrolu_({ akce: [radekAkce_(SERIAL_6_8_2026)], fronta: [odpovedAi_([AKCE_RC])] });
  f.ctx.runCheck_('denní kontrola');
  assert.equal(f.akce.rows.length, 2, 'beze změny počtu řádků: žádná duplicita');
  const k = f.kontroly.rows[1];
  assert.equal([k[3], k[4], k[8]].join('|'), '1|0|1', 'nalezeno 1, nové 0, beze změny 1');
});

test('#35 runCheck_: existující akce s datem jako objekt Date (produkční tvar) se pozná, duplicita nevznikne', () => {
  const f = pripravKontrolu_({ fronta: [odpovedAi_([AKCE_RC])] });
  f.akce.rows.push(radekAkce_(new f.ctx.__Date(2026, 7, 6)));
  f.ctx.runCheck_('denní kontrola');
  assert.equal(f.akce.rows.length, 2);
  const k = f.kontroly.rows[1];
  assert.equal([k[3], k[4], k[8]].join('|'), '1|0|1');
});

// --- mimořádná kontrola (onEditInstallable) ---

const udalostB11_ = (a1 = 'B11', nazevListu = 'KRITÉRIA', hodnota = true) => ({
  range: { getSheet: () => ({ getName: () => nazevListu }), getA1Notation: () => a1, getValue: () => hodnota },
});

test('#35 onEditInstallable: úspěch → checkbox B11 se vypne, B12 dostane čas, notifikace „Mimořádná kontrola dokončena“', () => {
  const f = pripravKontrolu_({ fronta: [odpovedAi_([AKCE_RC])] });
  f.ctx.onEditInstallable(udalostB11_());
  jenAiVolani_(f.volane, 1);
  assert.equal(f.krit.cells.B11, false);
  assert.ok(String(f.krit.cells.B12).startsWith(dnesCz_()));
  assert.equal(f.ctx.__odeslaneEmaily[0].predmet, 'Mimořádná kontrola dokončena');
  assert.match(f.volane[0].payload.messages[0].content, /Typ běhu: mimořádná kontrola/);
});

test('#35 onEditInstallable: selhání AI → checkbox B11 zůstane zaškrtnutý, notifikace „Mimořádná kontrola selhala“, výjimka se propustí', () => {
  const f = pripravKontrolu_({ fronta: [anthropicResp({ error: 'boom' }, 500)] });
  assert.throws(() => f.ctx.onEditInstallable(udalostB11_()), /Anthropic API vrátilo 500/);
  assert.equal(f.krit.cells.B11, true, 'schválně se nevypíná (PROVOZ.md)');
  assert.equal(f.krit.cells.B12, '');
  assert.equal(f.ctx.__odeslaneEmaily.length, 1);
  assert.equal(f.ctx.__odeslaneEmaily[0].predmet, 'Mimořádná kontrola selhala');
  assert.match(f.ctx.__odeslaneEmaily[0].telo, /^Chyba: Anthropic API vrátilo 500/);
  assert.equal(f.ctx.__zamek.uvolneno, 1);
});

test('#35 onEditInstallable: jiná buňka, jiný list, odškrtnutí nebo už vypnutý checkbox → AI se nezavolá (ochrana proti platbě navíc)', () => {
  const f = pripravKontrolu_({ fronta: [odpovedAi_([AKCE_RC])] });
  f.ctx.onEditInstallable(udalostB11_('B10'));
  f.ctx.onEditInstallable(udalostB11_('B11', 'AKCE'));
  f.ctx.onEditInstallable(udalostB11_('B11', 'KRITÉRIA', false));
  f.ctx.onEditInstallable(undefined);
  assert.equal(f.volane.length, 0);
  // dvojklik: událost říká TRUE, ale B11 v tabulce už mezitím někdo vypnul
  f.krit.cells.B11 = false;
  f.ctx.onEditInstallable(udalostB11_());
  assert.equal(f.volane.length, 0);
  assert.equal(f.ctx.__odeslaneEmaily.length, 0);
});

// --- dailyCheck ---

const EMAIL_TIP_RC = { id: 'tip-1', datum_od: '7. 8. 2026', nazev: 'Tip koncert', misto: 'Sál', obec: 'Brno', kategorie: 'koncerty', stav: 'potvrzeno' };

test('#35 dailyCheck: pořadí (proběhlé, e-mailové tipy, runCheck_, souřadnice) a statistiky tipů v notifikaci', () => {
  const prosla = radekAkce_('1. 1. 2020'); prosla[0] = 'stara'; prosla[4] = 'Stará akce';
  const f = pripravKontrolu_({
    akce: [prosla],
    emailTipy: [['t1', '', 'a@b.cz', 'Předmět', 'Koncert v Brně', 'nové', '', '', '']],
    fronta: [odpovedAi_([EMAIL_TIP_RC]), odpovedAi_([AKCE_RC])],
  });
  const poradi = [];
  ['markPastEvents', 'zpracovatEmailTipy_', 'runCheck_', 'doplnitChybejiciSouradnice_'].forEach(n => {
    const puvodni = f.ctx[n];
    f.ctx[n] = (...a) => { poradi.push(n); return puvodni(...a); };
  });

  f.ctx.dailyCheck();

  assert.equal(poradi.join(' > '), 'markPastEvents > zpracovatEmailTipy_ > runCheck_ > doplnitChybejiciSouradnice_');
  jenAiVolani_(f.volane, 2);   // 1× e-mailový tip, 1× denní kontrola
  assert.equal(f.akce.rows[1][13], 'proběhlo', 'proběhlá akce označena');
  assert.equal(f.ss.getSheetByName('EMAIL_TIPY').rows[1][5], 'zpracováno-ok');
  const reporty = f.ctx.__odeslaneEmaily.filter(m => m.predmet === 'Denní kontrola dokončena');
  assert.equal(reporty.length, 1, 'jediný report, ne dva');
  assert.match(reporty[0].telo, /E-mailové tipy: 1 přišlo \(1 zpracováno, 0 nešlo ověřit, 0 chyba\)/);
  assert.equal(f.ctx.__zamek.uvolneno, 1);
});

test('#35 dailyCheck: selhání uvnitř → notifikace „Denní kontrola selhala“ s textem chyby, výjimka se propustí, souřadnice se nedoplňují', () => {
  const f = pripravKontrolu_({ fronta: [anthropicResp({ error: 'boom' }, 500)] });
  const poradi = [];
  const puvodni = f.ctx.doplnitChybejiciSouradnice_;
  f.ctx.doplnitChybejiciSouradnice_ = (...a) => { poradi.push('souradnice'); return puvodni(...a); };

  assert.throws(() => f.ctx.dailyCheck(), /Anthropic API vrátilo 500/);

  assert.equal(f.ctx.__odeslaneEmaily.length, 1);
  assert.equal(f.ctx.__odeslaneEmaily[0].predmet, 'Denní kontrola selhala');
  assert.match(f.ctx.__odeslaneEmaily[0].telo, /^Chyba: Anthropic API vrátilo 500/);
  assert.equal(poradi.length, 0);
  assert.equal(f.akce.rows.length, 1);
  assert.equal(f.ctx.__zamek.uvolneno, 1);
});

test('#35 dailyCheck: zámek obsazený → bez AI a bez notifikace, ostatní kroky (označení proběhlých, souřadnice) proběhnou', () => {
  const prosla = radekAkce_('1. 1. 2020'); prosla[0] = 'stara';
  const f = pripravKontrolu_({ zamek: false, akce: [prosla], fronta: [odpovedAi_([AKCE_RC])] });
  f.ctx.dailyCheck();
  assert.equal(f.volane.length, 0);
  assert.equal(f.ctx.__odeslaneEmaily.length, 0, 'obsazený zámek se nehlásí');
  assert.equal(f.akce.rows[1][13], 'proběhlo');
});

// ---------------------------------------------------------------------------
// #35 dávka 3: zbylé placené cesty – updateMista / callAnthropicPlaces_ (stálá
// místa) a apiNajdiProUzivatele_ (hledání na žádost uživatele). Fixture a stub
// fetchů z dávky 2 (pripravKontrolu_, fetchSZaznamem_, jenAiVolani_).
// ---------------------------------------------------------------------------

const MISTA_HLAVICKA_T = ['ID', 'Název', 'Typ', 'Obec', 'Dojezd', 'Otevírací doba', 'Sezónní poznámka', 'Vstupné',
  'Vhodné pro děti', 'Skóre', 'Stav', 'URL', 'Poznámka', 'Poslední aktualizace', 'Profil lokality'];
const odpovedMista_ = (places) => anthropicResp({
  stop_reason: 'tool_use',
  content: [{ type: 'tool_use', name: 'report_places', input: { places } }],
  usage: USAGE_AI,
});
/** Existující stálé místo (případ z #21: AI mu příště dá jiné ID a mírně jiný název). */
const radekMistaVida_ = () => ['old-vida', 'VIDA! science centrum', 'science centrum', 'Brno', '', '', '', '', '', 8,
  'aktivní', '', '', '1. 1. 2026 8:00', 'Brno'];
const MISTA_AI = [
  { id: 'vida-sc', nazev: 'VIDA! Science Centrum Brno', typ: 'science centrum', obec: 'Brno', skore: 9, stav: 'aktivní' },
  { id: 'hvezdarna', nazev: 'Hvězdárna a planetárium Brno', typ: 'hvězdárna/planetárium', obec: 'Brno', skore: 7 },
];
const pripravMista_ = (v = {}) => pripravKontrolu_(Object.assign({}, v, {
  extraListy: { 'MÍSTA': [MISTA_HLAVICKA_T, radekMistaVida_()] },
}));

// --- updateMista ---

test('#35 updateMista: zámek obsazený → AI se nezavolá, MÍSTA beze změny', () => {
  const f = pripravMista_({ zamek: false, fronta: [odpovedMista_(MISTA_AI)] });
  f.ctx.updateMista();
  assert.equal(f.volane.length, 0);
  assert.equal(f.ss.getSheetByName('MÍSTA').rows.length, 2);
  assert.equal(f.ss.getSheetByName('MÍSTA').rows[1][0], 'old-vida');
  assert.equal(f.kontroly.rows.length, 1);
  assert.equal(f.ctx.__odeslaneEmaily.length, 0);
});

test('#35 updateMista: úspěch → nové místo zapsáno, existující (jiné ID a název, stejný klíč) aktualizováno bez duplicity, LOKALITY, KONTROLY M–O, notifikace, zámek uvolněn', () => {
  const f = pripravMista_({ fronta: [odpovedMista_(MISTA_AI)] });
  f.ctx.updateMista();

  jenAiVolani_(f.volane, 1);
  const mista = f.ss.getSheetByName('MÍSTA').rows;
  assert.equal(mista.length, 3, 'hlavička + aktualizované + nové, žádný duplikát');
  assert.equal(mista[1][0], 'vida-sc', 'řádek se stejným klíčem přepsán novými daty');
  assert.equal(mista[1][1], 'VIDA! Science Centrum Brno');
  assert.ok(String(mista[1][13]).startsWith(dnesCz_()), 'poslední aktualizace = dnes');
  assert.equal(mista[2][1], 'Hvězdárna a planetárium Brno');
  assert.equal(mista[2][14], 'Brno');

  const k = f.kontroly.rows[1];
  assert.equal(k[1], 'aktualizace stálých míst');
  assert.equal(k[2], 'Brno; do 90 min');
  assert.equal([k[3], k[4], k[5], k[9]].join('|'), '2|1|1|2', 'nalezeno|nová|aktualizovaná|počet míst');
  assert.match(k[10], /claude-sonnet-5-5/);
  assert.equal([k[12], k[13], k[14]].join('|'), '1000|200|3', 'tokeny M–O');

  const lok = f.ss.getSheetByName('LOKALITY').rows[1];
  assert.ok(String(lok[7]).startsWith(dnesCz_()));

  assert.equal(f.ctx.__odeslaneEmaily.length, 1);
  assert.equal(f.ctx.__odeslaneEmaily[0].predmet, 'Stálá místa aktualizována');
  assert.match(f.ctx.__odeslaneEmaily[0].telo, /Nalezeno míst: 2 \| Nová: 1 \| Aktualizovaná: 1/);
  assert.equal(f.ctx.__zamek.tryLock[0], 5000);
  assert.equal(f.ctx.__zamek.uvolneno, 1);
});

test('#35 updateMista: chyba AI → MÍSTA beze změny, notifikace „Aktualizace stálých míst selhala“, výjimka propuštěna, zámek uvolněn', () => {
  const f = pripravMista_({ fronta: [anthropicResp({ error: 'boom' }, 500)] });
  assert.throws(() => f.ctx.updateMista(), /Anthropic API vrátilo 500/);
  assert.equal(f.ss.getSheetByName('MÍSTA').rows.length, 2);
  assert.equal(f.ss.getSheetByName('MÍSTA').rows[1][0], 'old-vida');
  assert.equal(f.kontroly.rows.length, 1);
  assert.equal(f.ctx.__odeslaneEmaily.length, 1);
  assert.equal(f.ctx.__odeslaneEmaily[0].predmet, 'Aktualizace stálých míst selhala');
  assert.match(f.ctx.__odeslaneEmaily[0].telo, /^Chyba: Anthropic API vrátilo 500/);
  assert.equal(f.ctx.__zamek.uvolneno, 1);
});

// --- callAnthropicPlaces_ ---

test('#35 callAnthropicPlaces_: payload s modelem, nástroji a profilem; chybějící klíč bez volání sítě', () => {
  const volane = [];
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'test-key' }, urlFetch: fetchSZaznamem_([odpovedMista_([])], volane) });
  shodneNapricRealmy(ctx.callAnthropicPlaces_(CFG_TEST), []);
  jenAiVolani_(volane, 1);
  const p = volane[0].payload;
  assert.equal(p.model, 'claude-sonnet-5-5');
  assert.deepEqual(p.tools.map(t => t.name), ['web_search', 'report_places']);
  assert.equal(p.tools[0].max_uses, 12, 'v3.55 (#72): stálá místa mají vlastní limit vyhledávání');
  assert.match(p.system, /sezónně zavřeno" uveď jen tehdy/);
  assert.match(p.messages[0].content, /v okolí lokality: Brno/);
  assert.match(p.messages[0].content, /Maximální dojezd: 90 min/);

  const bez = [];
  const ctx2 = nactiRadar({ properties: {}, urlFetch: fetchSZaznamem_([odpovedMista_([])], bez) });
  assert.throws(() => ctx2.callAnthropicPlaces_(CFG_TEST), /ANTHROPIC_API_KEY/);
  assert.equal(bez.length, 0);
});

test('#35 callAnthropicPlaces_: odpověď bez nástroje → model je vyzván k odevzdání, pak vrátí místa; pause_turn pokračuje', () => {
  const volane = [];
  const textOdp = anthropicResp({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Něco jsem našel.' }], usage: USAGE_AI });
  const pauza = anthropicResp({ stop_reason: 'pause_turn', content: [{ type: 'text', text: '…' }], usage: USAGE_AI });
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' },
    urlFetch: fetchSZaznamem_([pauza, textOdp, odpovedMista_(MISTA_AI)], volane) });
  const places = ctx.callAnthropicPlaces_(CFG_TEST);
  assert.equal(places.length, 2);
  jenAiVolani_(volane, 3);
  assert.match(JSON.stringify(volane[2].payload.messages), /Nyní odevzdej nalezená místa/);
});

test('#35 callAnthropicPlaces_: poškozená odpověď (nástroj bez pole places, nevalidní JSON, HTTP chyba) → výjimka', () => {
  const bezPole = anthropicResp({ stop_reason: 'max_tokens', content: [{ type: 'tool_use', name: 'report_places', input: { places: 'x' } }], usage: USAGE_AI });
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: fetchSZaznamem_([bezPole], []) });
  assert.throws(() => ctx.callAnthropicPlaces_(CFG_TEST), /neodevzdal stálá místa/);

  const ctx2 = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' },
    urlFetch: () => ({ getResponseCode: () => 200, getContentText: () => '{nevalidní' }) });
  assert.throws(() => ctx2.callAnthropicPlaces_(CFG_TEST));

  const ctx3 = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' },
    urlFetch: fetchSZaznamem_([anthropicResp({ error: 'x' }, 429)], []) });
  assert.throws(() => ctx3.callAnthropicPlaces_(CFG_TEST), /vrátilo 429/);
});

// --- apiNajdiProUzivatele_ ---

const UZIVATELE_HL = ['ID', 'Jméno', 'PIN_hash', 'Filtry', 'Vytvořeno', 'Notifikace'];
const FILTRY_U1 = '{"kategorie":"divadlo","dojezd":"30 min"}';
const pripravNajdi_ = (v = {}) => pripravKontrolu_(Object.assign({}, v, {
  properties: v.properties || { ANTHROPIC_API_KEY: 'test-key', NTFY_TOPIC: 't', WEB_TOKEN: 'tok-ok' },
  extraListy: { 'UŽIVATELÉ': [UZIVATELE_HL, ['u1', 'Vojta', 'hash', FILTRY_U1, '', '{}']] },
}));

test('#35 apiNajdiProUzivatele_: špatný, chybějící token nebo neznámý uživatel → žádné volání AI, žádný zápis', () => {
  const f = pripravNajdi_({ fronta: [odpovedAi_([AKCE_RC])] });
  const ss = f.ss;
  assert.equal(f.ctx.apiNajdiProUzivatele_(ss, 'u1', 'spatny').error, 'Neplatný token.');
  assert.equal(f.ctx.apiNajdiProUzivatele_(ss, 'u1', undefined).error, 'Neplatný token.');
  assert.equal(f.ctx.apiNajdiProUzivatele_(ss, 'neznamy', 'tok-ok').error, 'profil nenalezen');
  assert.equal(f.ctx.apiNajdiProUzivatele_(ss, 'neznamy', 'tok-ok').ok, false);

  const bezTokenuVProps = pripravNajdi_({ properties: { ANTHROPIC_API_KEY: 'k' }, fronta: [odpovedAi_([AKCE_RC])] });
  assert.equal(bezTokenuVProps.ctx.apiNajdiProUzivatele_(bezTokenuVProps.ss, 'u1', undefined).error, 'Neplatný token.',
    'bez WEB_TOKEN ve Script Properties neprojde ani prázdný token');

  assert.equal(f.volane.length, 0);
  assert.equal(bezTokenuVProps.volane.length, 0);
  assert.equal(f.akce.rows.length, 1);
  assert.equal(f.ctx.__zamek.tryLock.length, 0, 'zámek se ani nezkouší');
});

test('#35 apiNajdiProUzivatele_: zámek obsazený → srozumitelná odpověď, AI se nezavolá (cooldown tahle cesta nemá, je jen ve spustKontroluCore_)', () => {
  const f = pripravNajdi_({ zamek: false, fronta: [odpovedAi_([AKCE_RC])] });
  const odp = f.ctx.apiNajdiProUzivatele_(f.ss, 'u1', 'tok-ok');
  assert.equal(odp.ok, false);
  assert.match(odp.error, /Jiná kontrola právě probíhá/);
  assert.equal(f.volane.length, 0);
  assert.equal(f.akce.rows.length, 1);
});

test('#35 apiNajdiProUzivatele_: úspěch → osobní filtry v payloadu, akce zapsané, KONTROLY s typem hledání, tvar odpovědi pro frontend, zámek uvolněn', () => {
  const f = pripravNajdi_({ fronta: [odpovedAi_([AKCE_RC])] });
  const odp = f.ctx.routePost_({ akce: 'najdi', relace: relaceTest_(f.ctx, f.ss, 'u1'), token: 'tok-ok' }, f.ss);

  assert.equal(odp.ok, true);
  assert.equal(odp.jmeno, 'Vojta');
  assert.equal(odp.nove, 1, 'frontend zobrazí „Nalezeno: N nových“ z pole nove');
  jenAiVolani_(f.volane, 1);
  const zprava = f.volane[0].payload.messages[0].content;
  assert.match(zprava, /Kategorie: divadlo/, 'filtr kategorie uživatele přepsal kritéria');
  assert.match(zprava, /Maximální dojezd autem \(1 cesta\): 30 min z města Brno/, 'filtr dojezdu uživatele');
  assert.match(zprava, /Typ běhu: osobní hledání \(Vojta\)/);

  assert.equal(f.akce.rows.length, 2);
  assert.equal(f.akce.rows[1][4], 'Test');
  assert.equal(f.kontroly.rows[1][1], 'osobní hledání (Vojta)');
  assert.equal(f.ctx.__zamek.uvolneno, 1);
});

test('#35 apiNajdiProUzivatele_: chyba AI → výjimka, nic se nezapíše, zámek uvolněn; prázdné zdroje → odpověď bez volání AI', () => {
  const f = pripravNajdi_({ fronta: [anthropicResp({ error: 'boom' }, 500)] });
  assert.throws(() => f.ctx.apiNajdiProUzivatele_(f.ss, 'u1', 'tok-ok'), /Anthropic API vrátilo 500/);
  assert.equal(f.akce.rows.length, 1);
  assert.equal(f.kontroly.rows.length, 1);
  assert.equal(f.ctx.__zamek.uvolneno, 1);

  const g = pripravNajdi_({ zdroje: [], fronta: [odpovedAi_([AKCE_RC])] });
  const odp = g.ctx.apiNajdiProUzivatele_(g.ss, 'u1', 'tok-ok');
  assert.equal(odp.ok, false);
  assert.equal(odp.error, 'Pro profil "Brno" nejsou v ZDROJÍCH žádné zdroje (ani VŠECHNY).');
  assert.equal(g.volane.length, 0);
  assert.equal(g.ctx.__zamek.uvolneno, 1);
});

test('#35 apiNajdiProUzivatele_: osobní filtr jen s dojezdem nepřepíše kategorii z KRITÉRIÍ; prázdné filtry nechají kategorii i dojezd', () => {
  const f = pripravNajdi_({ fronta: [odpovedAi_([])] });
  f.ss.getSheetByName('UŽIVATELÉ').rows[1][3] = '{"dojezd":"30 min"}';
  f.ctx.apiNajdiProUzivatele_(f.ss, 'u1', 'tok-ok');
  const zprava = f.volane[0].payload.messages[0].content;
  assert.match(zprava, /Kategorie: vše/, 'kategorie zůstala z KRITÉRIÍ');
  assert.doesNotMatch(zprava, /undefined/);
  assert.match(zprava, /Maximální dojezd autem \(1 cesta\): 30 min/);

  const g = pripravNajdi_({ fronta: [odpovedAi_([])] });
  g.ss.getSheetByName('UŽIVATELÉ').rows[1][3] = '';
  g.ctx.apiNajdiProUzivatele_(g.ss, 'u1', 'tok-ok');
  assert.match(g.volane[0].payload.messages[0].content, /Kategorie: vše/);
  assert.match(g.volane[0].payload.messages[0].content, /Maximální dojezd autem \(1 cesta\): 90 min/);
});

test('#35 apiNajdiProUzivatele_: po zápisu akcí se zajistí souřadnice míst z nálezů (až když jsou akce v AKCE)', () => {
  const f = pripravNajdi_({ fronta: [odpovedAi_([AKCE_RC])] });
  const volani = [];
  const puvodni = f.ctx.zajistitSouradniceProAkce_;
  f.ctx.zajistitSouradniceProAkce_ = (ss, events) => {
    volani.push({ ss, nazvy: events.map(e => e.nazev).join('|'), radkuAkce: f.akce.rows.length });
    return puvodni(ss, events);
  };
  f.ctx.apiNajdiProUzivatele_(f.ss, 'u1', 'tok-ok');
  assert.equal(volani.length, 1);
  assert.equal(volani[0].ss, f.ss);
  assert.equal(volani[0].nazvy, 'Test');
  assert.equal(volani[0].radkuAkce, 2, 'AKCE už obsahuje nově nalezenou akci');
});

test('#35 apiNajdiProUzivatele_: poškozené filtry uživatele (neplatný JSON) se ignorují, hledání běží s kritérii domácího profilu', () => {
  const f = pripravNajdi_({ fronta: [odpovedAi_([])] });
  f.ss.getSheetByName('UŽIVATELÉ').rows[1][3] = '{rozbitý';
  const odp = f.ctx.apiNajdiProUzivatele_(f.ss, 'u1', 'tok-ok');
  assert.equal(odp.ok, true);
  assert.match(f.volane[0].payload.messages[0].content, /Maximální dojezd autem \(1 cesta\): 90 min/);
});

// ---------------------------------------------------------------------------
// #35 dávka 3b: webové spuštění (spustKontroluCore_ → menuRunNow) a obsazený
// zámek ve zpracovatSledovanaMesta
// ---------------------------------------------------------------------------

const COOLDOWN_WEB_MS = 10 * 60 * 1000;   // WEB_COOLDOWN_MS v kódu

/** ctx pro spustKontroluCore_: Script Properties s tokenem, stub ScriptApp, řízené hodiny. */
function ctxWebSpusteni_(props, ted) {
  const ctx = nactiRadar({ triggery: [], properties: Object.assign({ ANTHROPIC_API_KEY: 'k' }, props) });
  ctx.__Date.now = () => ted;
  return ctx;
}
const NYNI_T = 1800000000000;

test('#35 spustKontroluCore_: chybějící nebo špatný WEB_TOKEN → žádný trigger a WEB_LAST_RUN se nezmění', () => {
  const bezTokenu = ctxWebSpusteni_({ WEB_LAST_RUN: '123' }, NYNI_T);
  assert.equal(bezTokenu.spustKontroluCore_('cokoliv').error, 'Neplatný token.');
  assert.equal(bezTokenu.spustKontroluCore_(undefined).error, 'Neplatný token.');

  const spatny = ctxWebSpusteni_({ WEB_TOKEN: 'tok-ok', WEB_LAST_RUN: '123' }, NYNI_T);
  const odp = spatny.spustKontroluCore_('spatny');
  assert.equal(odp.ok, false);
  assert.equal(odp.error, 'Neplatný token.');

  [bezTokenu, spatny].forEach(c => {
    assert.equal(c.__triggery.vytvorene.length, 0);
    assert.equal(c.__props.WEB_LAST_RUN, '123');
  });
});

test('#35 spustKontroluCore_: cooldown (poslední spuštění před méně než WEB_COOLDOWN_MS) → žádný trigger, WEB_LAST_RUN beze změny', () => {
  const posledni = String(NYNI_T - COOLDOWN_WEB_MS + 1000);   // o 1 s před koncem cooldownu
  const ctx = ctxWebSpusteni_({ WEB_TOKEN: 'tok-ok', WEB_LAST_RUN: posledni }, NYNI_T);
  const odp = ctx.spustKontroluCore_('tok-ok');
  assert.equal(odp.ok, false);
  assert.match(odp.error, /Kontrola právě proběhla/);
  assert.equal(ctx.__triggery.vytvorene.length, 0);
  assert.equal(ctx.__props.WEB_LAST_RUN, posledni);
});

test('#35 spustKontroluCore_: úspěch → právě jeden jednorázový trigger menuRunNow a nastavený WEB_LAST_RUN; přesně po cooldownu už projde', () => {
  const ctx = ctxWebSpusteni_({ WEB_TOKEN: 'tok-ok', WEB_LAST_RUN: String(NYNI_T - COOLDOWN_WEB_MS) }, NYNI_T);
  const odp = ctx.spustKontroluCore_('tok-ok');
  assert.equal(odp.ok, true);
  assert.match(odp.zprava, /Kontrola spuštěna/);
  assert.equal(ctx.__triggery.vytvorene.length, 1);
  const t = ctx.__triggery.vytvorene[0];
  assert.equal(`${t.funkce}|${t.typ}|${t.zaMs}`, 'menuRunNow|cas|1000');
  assert.equal(ctx.__props.WEB_LAST_RUN, String(NYNI_T));

  // hned další pokus už naráží na cooldown (a nezaloží druhý trigger)
  assert.equal(ctx.spustKontroluCore_('tok-ok').ok, false);
  assert.equal(ctx.__triggery.vytvorene.length, 1);
});

test('#35 spustKontroluCore_: první spuštění (WEB_LAST_RUN chybí) projde', () => {
  const ctx = ctxWebSpusteni_({ WEB_TOKEN: 'tok-ok' }, NYNI_T);
  assert.equal(ctx.spustKontroluCore_('tok-ok').ok, true);
  assert.equal(ctx.__triggery.vytvorene.length, 1);
});

test('#35 menuRunNow: spustí runCheck_ s typem „mimořádná kontrola (menu)“ (platba AI přes stejnou cestu jako ostatní běhy)', () => {
  const f = pripravKontrolu_({ fronta: [odpovedAi_([AKCE_RC])] });
  f.ctx.menuRunNow();
  jenAiVolani_(f.volane, 1);
  assert.match(f.volane[0].payload.messages[0].content, /Typ běhu: mimořádná kontrola \(menu\)/);
  assert.equal(f.kontroly.rows[1][1], 'mimořádná kontrola (menu)');
  assert.equal(f.akce.rows.length, 2);
  assert.equal(f.ctx.__zamek.uvolneno, 1);
});

test('#35 zpracovatSledovanaMesta: zámek obsazený → žádné volání AI ani přepočet počasí, nic se nezapíše', () => {
  const f = pripravKontrolu_({ zamek: false, fronta: [odpovedAi_([AKCE_RC])],
    extraListy: { 'SLEDOVANÁ MĚSTA': [['Město'], ['Praha'], ['Ostrava']] } });
  const volanePocasi = [];
  f.ctx.aktualizujPocasi_ = () => { volanePocasi.push(1); };
  f.ctx.zpracovatSledovanaMesta();
  assert.equal(f.volane.length, 0);
  assert.equal(volanePocasi.length, 0, 'počasí se nepřepočítává');
  assert.equal(f.akce.rows.length, 1);
  assert.equal(f.kontroly.rows.length, 1);
  assert.equal(f.ss.getSheetByName('LOKALITY').rows[1][7], '', 'poslední kontrola profilu beze změny');
  assert.equal(f.ctx.__odeslaneEmaily.length, 0);
  assert.equal(f.ctx.__zamek.uvolneno, 0);
});

// ---------------------------------------------------------------------------
// #35 dávka 4: apiSetFiltry_, přehledy (weeklyDigest, weekendDigest, notifyFail_),
// apiToggle_ a nastavPin_
// ---------------------------------------------------------------------------

const UZIVATELE_H4 = ['ID', 'Jméno', 'PIN_hash', 'Filtry', 'Vytvořeno', 'Notifikace'];
const uzivateleListy_ = () => ({ 'UŽIVATELÉ': [UZIVATELE_H4,
  ['u1', 'Vojta', 'sul1$hash1', '{"kategorie":"koncerty"}', '', '{}'],
  ['u2', 'Monika', 'sul2$hash2', '{"kategorie":"divadlo"}', '', '{}']] });

// --- apiSetFiltry_ ---

test('#35 apiSetFiltry_: uložení přes routePost_ (akce filtry) zapíše JSON do sloupce Filtry správného uživatele, ostatní beze změny', () => {
  const ss = fakeSpreadsheet(uzivateleListy_());
  const ctx = nactiRadar({ ss });
  const odp = ctx.routePost_({ akce: 'filtry', relace: relaceTest_(ctx, ss, 'u2'), filtry: { kategorie: 'hudba', dojezd: '45 min' } }, ss);
  assert.equal(odp.ok, true);
  const rows = ss.getSheetByName('UŽIVATELÉ').rows;
  assert.equal(rows[2][3], '{"kategorie":"hudba","dojezd":"45 min"}');
  assert.equal(rows[1][3], '{"kategorie":"koncerty"}', 'filtry jiného uživatele se nezměnily');
  assert.equal(rows[2][2], 'sul2$hash2', 'PIN hash sousedního sloupce nedotčen');
  assert.equal(rows[2][1], 'Monika');
});

test('#35 apiSetFiltry_: chybějící nebo neznámý uživatel → chyba bez zápisu; prázdné filtry se uloží jako {}', () => {
  const ss = fakeSpreadsheet(uzivateleListy_());
  const ctx = nactiRadar({ ss });
  const pred = JSON.stringify(ss.getSheetByName('UŽIVATELÉ').rows);
  assert.equal(ctx.apiSetFiltry_(ss, '', { kategorie: 'x' }).error, 'chybí uživatelský profil');
  assert.equal(ctx.apiSetFiltry_(ss, '', { kategorie: 'x' }).ok, false);
  assert.equal(ctx.apiSetFiltry_(ss, undefined, { kategorie: 'x' }).ok, false);
  assert.equal(ctx.apiSetFiltry_(ss, 'neznamy', { kategorie: 'x' }).error, 'profil nenalezen');
  assert.equal(ctx.apiSetFiltry_(ss, 'neznamy', { kategorie: 'x' }).ok, false);
  assert.equal(JSON.stringify(ss.getSheetByName('UŽIVATELÉ').rows), pred, 'nic se nezapsalo (ani do hlavičky)');

  assert.equal(ctx.apiSetFiltry_(ss, 'u1', null).ok, true);
  assert.equal(ss.getSheetByName('UŽIVATELÉ').rows[1][3], '{}');
  assert.equal(ctx.apiSetFiltry_(ss, 'u1', undefined).ok, true);
  assert.equal(ss.getSheetByName('UŽIVATELÉ').rows[1][3], '{}');
});

// --- apiToggle_ ---

const AKCE_LIST_T = () => [Array.from({ length: 25 }, (_, i) => 'sl' + i),
  Object.assign(Array(25).fill(''), { 0: 'a1', 1: '6. 8. 2026', 4: 'Koncert', 5: 'Sál', 6: 'Brno', 24: 'Brno' }),
  Object.assign(Array(25).fill(''), { 0: 'a2', 1: '7. 8. 2026', 4: 'Výstava', 5: 'Galerie', 6: 'Brno', 24: 'Brno' })];
const OZNACENI_H = ['ID akce', 'Typ', 'Datum označení', 'Název', 'Místo', 'Uživatel'];
const ssToggle_ = () => fakeSpreadsheet({ AKCE: AKCE_LIST_T(), 'OZNAČENÍ': [OZNACENI_H] });

test('#35 apiToggle_: neplatný typ, chybějící ID nebo uživatel a neexistující akce → chyba a OZNAČENÍ beze změny', () => {
  const ss = ssToggle_();
  const ctx = nactiRadar({ ss });
  assert.equal(ctx.apiToggle_(ss, 'a1', 'hodnoceni', 'u1').error, 'neplatný typ označení');
  assert.equal(ctx.apiToggle_(ss, 'a1', undefined, 'u1').ok, false);
  assert.equal(ctx.apiToggle_(ss, '', 'oblibene', 'u1').error, 'chybí ID akce');
  assert.equal(ctx.apiToggle_(ss, '', 'oblibene', 'u1').ok, false);
  assert.match(ctx.apiToggle_(ss, 'a1', 'oblibene', '').error, /chybí uživatelský profil/);
  assert.equal(ctx.apiToggle_(ss, 'a1', 'oblibene', '').ok, false);
  assert.equal(ctx.apiToggle_(ss, 'neexistuje', 'oblibene', 'u1').error, 'akce s tímto ID nebyla nalezena');
  assert.equal(ctx.apiToggle_(ss, 'neexistuje', 'oblibene', 'u1').ok, false);
  assert.equal(ss.getSheetByName('OZNAČENÍ').rows.length, 1);
});

test('#35 apiToggle_: po přepnutí se zneplatní cache apiEvents (jinak by web ukazoval staré ★ a ✓), chybné volání cache nemění', () => {
  const ss = ssToggle_();
  const ctx = nactiRadar({ ss });
  ctx.__cacheStore.events_cache_verze = 'puvodni';
  ctx.apiToggle_(ss, 'neexistuje', 'oblibene', 'u1');
  assert.equal(ctx.__cacheStore.events_cache_verze, 'puvodni');
  ctx.apiToggle_(ss, 'a1', 'oblibene', 'u1');
  assert.match(ctx.__cacheStore.events_cache_verze, /^\d+$/, 'nová verze cache (časová značka)');
});

test('#35 apiToggle_: označení a odznačení (oblíbené i navštívené nezávisle), řádek má název a místo akce', () => {
  const ss = ssToggle_();
  const ctx = nactiRadar({ ss });
  const zap = ctx.apiToggle_(ss, 'a1', 'oblibene', 'u1');
  assert.equal(zap.ok, true);
  assert.equal(zap.oblibene, true);
  assert.equal(zap.navstivenoDne, '');
  const rows = ss.getSheetByName('OZNAČENÍ').rows;
  assert.equal(rows.length, 2);
  assert.equal([rows[1][0], rows[1][1], rows[1][3], rows[1][4], rows[1][5]].join('|'), 'a1|oblibene|Koncert|Sál|u1');

  const nav = ctx.apiToggle_(ss, 'a1', 'navstiveno', 'u1');
  assert.equal(nav.oblibene, true, 'oblíbené zůstalo');
  assert.equal(nav.navstivenoDne, dnesCz_(), 'navštívené nese dnešní datum');
  assert.equal(ss.getSheetByName('OZNAČENÍ').rows.length, 3);

  const odz = ctx.apiToggle_(ss, 'a1', 'oblibene', 'u1');
  assert.equal(odz.oblibene, false, 'odznačení');
  assert.equal(odz.navstivenoDne, dnesCz_(), 'navštívené zůstalo');
  const zbyle = ss.getSheetByName('OZNAČENÍ').rows.filter(r => r[0]);
  assert.equal(zbyle.length, 2, 'hlavička + jen navštívené');
  assert.equal(zbyle[1][1], 'navstiveno');
});

test('#35 apiToggle_: izolace uživatelů – označení u1 nevidí a neruší u2, odznačení u2 nesmaže řádek u1', () => {
  const ss = ssToggle_();
  const ctx = nactiRadar({ ss });
  ctx.apiToggle_(ss, 'a1', 'oblibene', 'u1');
  const u2 = ctx.apiToggle_(ss, 'a1', 'oblibene', 'u2');
  assert.equal(u2.oblibene, true, 'u2 má vlastní označení téže akce');
  assert.equal(ss.getSheetByName('OZNAČENÍ').rows.filter(r => r[0]).length, 3, 'hlavička + řádek u1 + řádek u2');

  const u2Zpet = ctx.apiToggle_(ss, 'a1', 'oblibene', 'u2');
  assert.equal(u2Zpet.oblibene, false);
  const zbyle = ss.getSheetByName('OZNAČENÍ').rows.filter(r => r[0]);
  assert.equal(zbyle.length, 2);
  assert.equal(zbyle[1][5], 'u1', 'řádek u1 zůstal');

  const u3 = ctx.apiToggle_(ss, 'a2', 'navstiveno', 'u3');
  assert.equal(u3.oblibene, false);
  const u1Stav = ctx.apiToggle_(ss, 'a2', 'oblibene', 'u1');
  assert.equal(u1Stav.navstivenoDne, '', 'navštívení u3 se u1 neprojeví');
});

// --- nastavPin_ ---

test('#35 nastavPin_: PIN se uloží jako „sůl$hash“, round trip s overitPin_, ostatní řádky beze změny', () => {
  const ss = fakeSpreadsheet(uzivateleListy_());
  const ctx = nactiRadar({ ss });
  ctx.nastavPin_('u1', '4321');
  const rows = ss.getSheetByName('UŽIVATELÉ').rows;
  assert.match(rows[1][2], /^[0-9a-f-]{36}\$[0-9a-f]{64}$/);
  assert.equal(ctx.overitPin_('4321', rows[1][2]), true);
  assert.equal(ctx.overitPin_('4322', rows[1][2]), false);
  assert.equal(ctx.overitPin_('', rows[1][2]), false);
  assert.equal(rows[2][2], 'sul2$hash2', 'PIN druhého uživatele nedotčen');
  assert.equal(rows[1][1], 'Vojta');
  assert.equal(rows[1][3], '{"kategorie":"koncerty"}', 'filtry nedotčeny');
  assert.equal(rows[0][2], 'PIN_hash', 'hlavička nedotčena');
  assert.ok(!JSON.stringify(rows).includes('4321'), 'PIN v čitelné podobě se nikam nezapsal');
});

test('#35 nastavPin_: nová sůl při každém nastavení (stejný PIN dává jiný hash), oba hashe platí jen pro svůj záznam', () => {
  const ss = fakeSpreadsheet(uzivateleListy_());
  const ctx = nactiRadar({ ss });
  ctx.nastavPin_('u1', '1234');
  const prvni = ss.getSheetByName('UŽIVATELÉ').rows[1][2];
  ctx.nastavPin_('u1', '1234');
  const druhy = ss.getSheetByName('UŽIVATELÉ').rows[1][2];
  assert.notEqual(prvni.split('$')[0], druhy.split('$')[0], 'jiná sůl');
  assert.notEqual(prvni, druhy, 'jiný hash téhož PINu');
  assert.equal(ctx.overitPin_('1234', druhy), true);
  assert.equal(ctx.overitPin_('1234', prvni), true, 'starý hash dál ověřuje svůj PIN');
  ctx.nastavPin_('u2', '1234');
  assert.notEqual(ss.getSheetByName('UŽIVATELÉ').rows[2][2].split('$')[1], druhy.split('$')[1], 'stejný PIN u dvou uživatelů nemá stejný hash');
});

test('#35 nastavPin_: neznámý profil → výjimka a nic se nezapíše', () => {
  const ss = fakeSpreadsheet(uzivateleListy_());
  const ctx = nactiRadar({ ss });
  const pred = JSON.stringify(ss.getSheetByName('UŽIVATELÉ').rows);
  assert.throws(() => ctx.nastavPin_('neznamy', '1234'), /profil "neznamy" nenalezen/);
  assert.equal(JSON.stringify(ss.getSheetByName('UŽIVATELÉ').rows), pred);
});

// --- notifyFail_, weeklyDigest, weekendDigest ---

test('#35 notifyFail_: předmět = titulek, tělo „Chyba: zpráva“ (Error i prostý text)', () => {
  const ctx = nactiRadar({ properties: { NTFY_TOPIC: 't' } });
  ctx.notifyFail_('Něco selhalo', new Error('detail chyby'));
  ctx.notifyFail_('Jiné selhání', 'jen text');
  assert.equal(ctx.__odeslaneEmaily.length, 2);
  assert.equal(ctx.__odeslaneEmaily[0].predmet, 'Něco selhalo');
  assert.equal(ctx.__odeslaneEmaily[0].telo, 'Chyba: detail chyby');
  assert.equal(ctx.__odeslaneEmaily[1].telo, 'Chyba: jen text');
});

/** Akce v listu AKCE (25 sloupců) pro přehledy; profil Brno. */
const akcePrehled_ = (nazev, od, doD = '') => Object.assign(Array(25).fill(''),
  { 0: nazev, 1: od, 2: doD, 4: nazev, 6: 'Brno', 8: 'koncerty', 13: 'potvrzeno', 24: 'Brno' });

/** Kontext s pevným „dnes“ (new Date() bez argumentů = daný okamžik) a tabulkou pro přehledy. */
function ctxPrehled_(dnes, v = {}) {
  const ss = fakeSpreadsheet(Object.assign({
    'KRITÉRIA': fakeKriteria_({ B2: 'Brno' }),
    AKCE: [Array.from({ length: 25 }, (_, i) => 'sl' + i)].concat(v.akce || []),
  }, v.listy || {}));
  const ctx = nactiRadar({ ss, urlFetch: v.urlFetch,
    properties: Object.assign({ NTFY_TOPIC: 't', NOTIFY_EMAIL: 'rodina@example.com' }, v.properties || {}) });
  const Puvodni = ctx.__Date;
  const pevny = new Puvodni(dnes[0], dnes[1], dnes[2], 10, 30).getTime();
  ctx.Date = class extends Puvodni {
    constructor(...a) { if (a.length === 0) super(pevny); else super(...a); }
    static now() { return pevny; }
  };
  return { ctx, ss };
}

test('#35 weeklyDigest: okno 7 dní (dnes až dnes + 6), vícedenní akce probíhající v okně se zahrne, předmět a hlavička', () => {
  const { ctx } = ctxPrehled_([2026, 10, 4], { akce: [   // středa 4. 11. 2026
    akcePrehled_('Včerejší', '3. 11. 2026'),
    akcePrehled_('Dnešní', '4. 11. 2026'),
    akcePrehled_('Posledni-den', '10. 11. 2026'),
    akcePrehled_('Osmy-den', '11. 11. 2026'),
    akcePrehled_('Vicedenni', '1. 11. 2026', '5. 11. 2026'),
  ] });
  ctx.weeklyDigest();
  const ntfy = ctx.__odeslaneEmaily.find(m => m.komu === 'ntfy-t@ntfy.sh');
  const mail = ctx.__odeslaneEmaily.find(m => m.komu === 'rodina@example.com');
  assert.equal(ntfy.predmet, 'Týdenní přehled');
  assert.equal(mail.predmet, '[Kulturní radar] Týdenní přehled');
  assert.match(ntfy.telo, /^Brno · 4\. 11\. 2026–10\. 11\. 2026/);
  assert.match(ntfy.telo, /Dnešní/);
  assert.match(ntfy.telo, /Posledni-den/);
  assert.match(ntfy.telo, /Vicedenni/);
  assert.doesNotMatch(ntfy.telo, /Včerejší/);
  assert.doesNotMatch(ntfy.telo, /Osmy-den/);
});

test('#35 weeklyDigest: prázdné okno, zrušené a cizí akce → hláška o prázdném období', () => {
  const zrusena = akcePrehled_('Zrusena', '5. 11. 2026'); zrusena[13] = 'zrušeno';
  const cizi = akcePrehled_('Cizi', '5. 11. 2026'); cizi[24] = 'Praha';
  const { ctx } = ctxPrehled_([2026, 10, 4], { akce: [zrusena, cizi] });
  ctx.weeklyDigest();
  const telo = ctx.__odeslaneEmaily[0].telo;
  assert.match(telo, /Na toto období nejsou v databázi žádné akce\./);
  assert.doesNotMatch(telo, /Zrusena|Cizi/);
});

test('#35 weekendDigest: nejbližší pátek až neděle pro každý den v týdnu (po–čt a pá: tento pátek, so a ne: příští)', () => {
  // 2. 11. 2026 = pondělí … 8. 11. = neděle; očekávaný pátek: 6. 11. do pátku včetně, jinak 13. 11.
  const ocekavanyPatek = { 2: 6, 3: 6, 4: 6, 5: 6, 6: 6, 7: 13, 8: 13 };
  Object.keys(ocekavanyPatek).forEach(den => {
    const { ctx } = ctxPrehled_([2026, 10, Number(den)]);
    ctx.weekendDigest();
    const p = ocekavanyPatek[den];
    assert.match(ctx.__odeslaneEmaily[0].telo, new RegExp('^Brno · ' + p + '\\. 11\\. 2026–' + (p + 2) + '\\. 11\\. 2026'),
      'dnes ' + den + '. 11. → víkend od ' + p + '. 11.');
  });
});

test('#35 weekendDigest: akce jen pátek až neděle, předmět „Víkendové tipy“, extra příjemce NOTIFY_EMAIL_VIKEND jen u víkendového přehledu', () => {
  const akce = [akcePrehled_('Ctvrtek', '5. 11. 2026'), akcePrehled_('Patek', '6. 11. 2026'),
    akcePrehled_('Nedele', '8. 11. 2026'), akcePrehled_('Pondeli', '9. 11. 2026')];
  const v = { akce, properties: { NOTIFY_EMAIL_VIKEND: 'babicka@example.com' } };
  const { ctx } = ctxPrehled_([2026, 10, 5], v);   // čtvrtek
  ctx.weekendDigest();
  const telo = ctx.__odeslaneEmaily[0].telo;
  assert.match(telo, /Patek/);
  assert.match(telo, /Nedele/);
  assert.doesNotMatch(telo, /Ctvrtek|Pondeli/);
  const mail = ctx.__odeslaneEmaily.find(m => m.komu !== 'ntfy-t@ntfy.sh');
  assert.equal(mail.komu, 'rodina@example.com,babicka@example.com');
  assert.equal(mail.predmet, '[Kulturní radar] Víkendové tipy');

  const tyden = ctxPrehled_([2026, 10, 5], v);
  tyden.ctx.weeklyDigest();
  const mailTyden = tyden.ctx.__odeslaneEmaily.find(m => m.komu !== 'ntfy-t@ntfy.sh');
  assert.equal(mailTyden.komu, 'rodina@example.com', 'týdenní přehled extra příjemce nemá');
});

test('#35 weekendDigest: stálá místa (aktivní, top 5 podle skóre) v sekci s datem soboty, počasí při výpadku se vynechá', () => {
  const misto = (nazev, skore, stav = 'aktivní') => ['id-' + nazev, nazev, 'zoo', 'Brno', '', '8–18', '', '', '', skore, stav, '', '', '', 'Brno'];
  const mista = [['ID', 'Název', 'Typ', 'Obec']].concat([misto('Zoo-A', 9), misto('Zoo-B', 7), misto('Zoo-C', 6), misto('Zoo-D', 5), misto('Zoo-E', 4), misto('Zoo-F', 3),
    misto('Zavrene', 10, 'zavřeno')]);
  const volane = [];
  const { ctx } = ctxPrehled_([2026, 10, 5], { listy: { 'MÍSTA': mista, 'SOUŘADNICE': [[], [r.klicSouradnic_('', 'Brno'), 49.19, 16.61, '', '']] },
    urlFetch: frontaFetchu(['throw', 'throw'], volane) });
  ctx.weekendDigest();
  const telo = ctx.__odeslaneEmaily[0].telo;
  assert.match(telo, /Stálá místa \(7\. 11\. 2026\)/, 'sobota víkendu 6.–8. 11.');
  assert.match(telo, /Zoo-A[\s\S]*Zoo-B/, 'řazeno podle skóre');
  assert.match(telo, /otevřeno: 8–18/);
  assert.doesNotMatch(telo, /Zavrene/);
  assert.match(telo, /Zoo-E/);
  assert.doesNotMatch(telo, /Zoo-F/, 'jen top 5 podle skóre');
  assert.doesNotMatch(telo, /počasí \(/);
  assert.ok(volane.every(u => /api\.met\.no/.test(u)), 'jen pokus o počasí (met.no, v3.64), nic jiného');
});

/** Stálá místa pro testy přehledů: [název, typ, doba, skóre]; profil Brno, obec Brno, aktivní. */
const mistaPrehled_ = (polozky) => [['ID', 'Název', 'Typ', 'Obec']].concat(polozky.map(([nazev, typ, doba, skore]) =>
  ['id-' + nazev, nazev, typ, 'Brno', '', doba, '', '', '', skore, 'aktivní', '', '', '', 'Brno']));

/** Část těla přehledu od nadpisu „Stálá místa“ do odkazu na tabulku. */
const blokMist_ = (telo) => telo.slice(telo.indexOf('Stálá místa'), telo.indexOf('\n\nKompletní přehled'));

test('digestRange_: profil s mezerami kolem názvu v KRITÉRIÍCH se ořízne (hlavička i výběr akcí)', () => {
  const { ctx } = ctxPrehled_([2026, 10, 4], { listy: { 'KRITÉRIA': fakeKriteria_({ B2: '  Brno ' }) },
    akce: [akcePrehled_('Dnešní', '4. 11. 2026')] });
  ctx.weeklyDigest();
  const telo = ctx.__odeslaneEmaily[0].telo;
  assert.match(telo, /^Brno · 4\. 11\. 2026–10\. 11\. 2026/);
  assert.match(telo, /Dnešní/);
});

test('digestRange_: bez stálých míst (list chybí i list jen s hlavičkou) se blok „Stálá místa“ vůbec nepřidá', () => {
  const bezListu = ctxPrehled_([2026, 10, 4], { akce: [akcePrehled_('Dnešní', '4. 11. 2026')] });
  bezListu.ctx.weeklyDigest();
  assert.doesNotMatch(bezListu.ctx.__odeslaneEmaily[0].telo, /Stálá místa/);

  const prazdny = ctxPrehled_([2026, 10, 4], { listy: { 'MÍSTA': mistaPrehled_([]) } });
  prazdny.ctx.weeklyDigest();
  assert.doesNotMatch(prazdny.ctx.__odeslaneEmaily[0].telo, /Stálá místa/);
});

test('weeklyDigest spuštěný v neděli: jediná sobota okna je jeho poslední den, nadpis stálých míst nese její datum', () => {
  const { ctx } = ctxPrehled_([2026, 10, 8], { listy: { 'MÍSTA': mistaPrehled_([['Zoo-A', 'zoo', '8–18', 9]]) },
    urlFetch: frontaFetchu(['throw', 'throw']) });   // neděle 8. 11. → okno 8.–14. 11., sobota 14. 11.
  ctx.weeklyDigest();
  const telo = ctx.__odeslaneEmaily[0].telo;
  assert.match(telo, /^Brno · 8\. 11\. 2026–14\. 11\. 2026/);
  assert.match(telo, /Stálá místa \(14\. 11\. 2026\)/);
});

test('digestRange_: stálá místa seskupená podle typu, typy řazené česky, nadpis s velkým písmenem, chybějící typ = ostatní, otevírací doba jen když je', () => {
  // pořadí podle skóre: zoo, chrám, hrad, (bez typu), hrad; česky řazené typy: hrad, chrám, ostatní, zoo
  const mista = mistaPrehled_([['Zoo-C', 'zoo', '8–18', 9], ['Chram-B', 'chrám', '', 8], ['Hrad-A', 'hrad', '9–17', 7],
    ['Bez-typu', '', '', 6], ['Hrad-D', 'hrad', '', 5]]);
  const { ctx } = ctxPrehled_([2026, 10, 5], { listy: { 'MÍSTA': mista }, urlFetch: frontaFetchu(['throw', 'throw']) });
  ctx.weekendDigest();
  assert.equal(blokMist_(ctx.__odeslaneEmaily[0].telo), [
    'Stálá místa (7. 11. 2026)', '',
    '· Hrad:', '• Hrad-A', '   otevřeno: 9–17', '• Hrad-D', '',
    '· Chrám:', '• Chram-B', '',
    '· Ostatní:', '• Bez-typu', '',
    '· Zoo:', '• Zoo-C', '   otevřeno: 8–18',
  ].join('\n'));
});

test('digestRange_: u stálých míst je pod názvem počasí na sobotu s obcí, předpověď se stahuje jednou za obec', () => {
  const volane = [];
  // v3.64: souřadnice obce z Nominatim (list SOUŘADNICE je prázdný), předpověď met.no; srážky v % odpadly
  const predpoved = { code: 200, body: { properties: { timeseries: [
    { time: '2026-11-07T12:00:00Z', data: { instant: { details: { air_temperature: 11.4 } }, next_1_hours: { summary: { symbol_code: 'cloudy' } } } },
  ] } } };
  const mista = mistaPrehled_([['Zoo-C', 'zoo', '8–18', 9], ['Hrad-A', 'hrad', '', 7]]);
  const { ctx } = ctxPrehled_([2026, 10, 5], { listy: { 'MÍSTA': mista }, urlFetch: frontaFetchu([NOMINATIM_BRNO_, predpoved], volane) });
  ctx.weekendDigest();
  const pocasi = '   počasí (Brno): zataženo, max 11 °C';
  assert.equal(blokMist_(ctx.__odeslaneEmaily[0].telo), [
    'Stálá místa (7. 11. 2026)', '',
    '· Hrad:', '• Hrad-A', pocasi, '',
    '· Zoo:', '• Zoo-C', '   otevřeno: 8–18', pocasi,
  ].join('\n'));
  assert.equal(volane.length, 2, 'geokódování a předpověď jen jednou, druhé místo ve stejné obci čerpá z cache');
});

test('#35 weeklyDigest a weekendDigest: selhání → notifyFail_ s příslušným předmětem a výjimka se propustí', () => {
  const t = nactiRadar({ ss: fakeSpreadsheet({}), properties: { NTFY_TOPIC: 't' } });
  assert.throws(() => t.weeklyDigest());
  assert.equal(t.__odeslaneEmaily.length, 1);
  assert.equal(t.__odeslaneEmaily[0].predmet, 'Týdenní přehled selhal');
  assert.match(t.__odeslaneEmaily[0].telo, /^Chyba: /);

  const v = nactiRadar({ ss: fakeSpreadsheet({}), properties: { NTFY_TOPIC: 't' } });
  assert.throws(() => v.weekendDigest());
  assert.equal(v.__odeslaneEmaily[0].predmet, 'Víkendové tipy selhaly');
});

// ---------------------------------------------------------------------------
// #13 dávka 3b-1: upsertEvents_ – zrušená akce (mutanty #213 až #218)
// ---------------------------------------------------------------------------

/** Akce přicházející z AI pro profil Brno; přepsatelná pole přes `p`. */
function novaAkceUpsert_(p) {
  return Object.assign({
    id: 'u-1', datum_od: '15. 6. 2026', datum_do: '15. 6. 2026', nazev: 'Koncert na nábřeží',
    misto: 'Nábřeží', obec: 'Brno', kategorie: 'koncert;hudba', stav: 'potvrzeno',
  }, p);
}

test('3b-1: upsertEvents_ – akce, která se změnila na „zrušeno“, se počítá jako zrušená a ne jako změněná', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([akceRadekFuzzy_({
    id: 'u-1', nazev: 'Koncert na nábřeží', datumOd: '15. 6. 2026', datumDo: '15. 6. 2026', misto: 'Nábřeží' })])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [novaAkceUpsert_({ stav: 'zrušeno' })]);

  assert.equal(stats.zrusene, 1);
  assert.equal(stats.zmenene, 0);
  assert.equal(stats.zmeneneNazvy.length, 0);
  assert.equal(JSON.stringify(stats.zruseneNazvy), JSON.stringify([{ d: '2026-06-15', kat: 'koncert', t: 'Koncert na nábřeží (15. 6. 2026)' }]));
  const row = ss.getSheetByName('AKCE').getRange(2, 1, 1, 25).getValues()[0];
  assert.equal(row[13], 'zrušeno', 'stav se zapíše do listu');
  assert.equal(row[15], 'ANO', 'zrušení je změna – sloupec Změna');
});

test('3b-1: upsertEvents_ – stav „Zrušeno “ (velké písmeno, mezera) se pozná jako zrušení; ostatní změny zůstávají změněné', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([
    akceRadekFuzzy_({ id: 'u-1', nazev: 'Koncert na nábřeží', datumOd: '15. 6. 2026', datumDo: '15. 6. 2026' }),
    akceRadekFuzzy_({ id: 'u-2', nazev: 'Divadlo v parku', datumOd: '20. 6. 2026', datumDo: '20. 6. 2026' }),
  ])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [
    novaAkceUpsert_({ stav: 'Zrušeno ' }),
    novaAkceUpsert_({ id: 'u-2', nazev: 'Divadlo v parku', datum_od: '21. 6. 2026', datum_do: '21. 6. 2026', kategorie: '' }),
  ]);

  assert.equal(stats.zrusene, 1);
  assert.equal(stats.zmenene, 1);
  assert.equal(stats.zruseneNazvy.length, 1);
  assert.equal(stats.zruseneNazvy[0].t, 'Koncert na nábřeží (15. 6. 2026)');
  assert.equal(stats.zmeneneNazvy.length, 1);
  assert.equal(stats.zmeneneNazvy[0].t, 'Divadlo v parku (21. 6. 2026)');
});

// ---------------------------------------------------------------------------
// #13 dávka 3b-2: upsertEvents_ – změna data a stavu, sloupec Změna, cizí profil (#176, #187, #191, #196)
// ---------------------------------------------------------------------------

function upsertJedenRadek_(radek, akce, profil = 'Brno') {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([radek])) });
  const stats = nactiRadar().upsertEvents_(ss, { profil }, [akce]);
  return { stats, row: ss.getSheetByName('AKCE').getRange(2, 1, 1, 25).getValues()[0], sh: ss.getSheetByName('AKCE') };
}

function existujiciUpsert_(p) {
  return akceRadekFuzzy_(Object.assign({ id: 'u-1', nazev: 'Koncert na nábřeží', datumOd: '15. 6. 2026', datumDo: '15. 6. 2026', misto: 'Nábřeží' }, p));
}

test('3b-2: upsertEvents_ – shoda s řádkem cizího profilu ho nezmění a nic se nespočítá', () => {
  const { stats, row, sh } = upsertJedenRadek_(
    existujiciUpsert_({ profil: 'Praha' }),
    novaAkceUpsert_({ datum_od: '16. 6. 2026', datum_do: '16. 6. 2026', stav: 'zrušeno' }));

  assert.equal(stats.zmenene + stats.zrusene + stats.bezZmeny + stats.nove, 0);
  assert.equal(row[1], '15. 6. 2026', 'datum se nezměnilo');
  assert.equal(row[13], 'potvrzeno', 'stav se nezměnil');
  assert.equal(row[15], 'NE', 'sloupec Změna zůstal');
  assert.equal(row[17], '1. 6. 2026', 'Poslední kontrola zůstala');
  assert.equal(sh.getLastRow(), 2, 'nový řádek se nepřidal');
});

test('3b-2: upsertEvents_ – posun data začátku (datum do a stav stejné) je změna, sloupec Změna = ANO', () => {
  const { stats, row } = upsertJedenRadek_(existujiciUpsert_(), novaAkceUpsert_({ datum_od: '16. 6. 2026' }));

  assert.equal(stats.zmenene, 1);
  assert.equal(stats.bezZmeny, 0);
  assert.equal(row[1], '16. 6. 2026');
  assert.equal(row[15], 'ANO');
  assert.equal(row[14], 'NE', 'Novinka zůstává z původního řádku');
  assert.equal(row[16], '1. 6. 2026', 'První nález zůstává');
});

test('3b-2: upsertEvents_ – změna stavu (datum stejné, jiný než zrušeno) je změna a zapíše se', () => {
  const { stats, row } = upsertJedenRadek_(existujiciUpsert_(), novaAkceUpsert_({ stav: 'přesunuto' }));

  assert.equal(stats.zmenene, 1);
  assert.equal(stats.zrusene, 0);
  assert.equal(row[13], 'přesunuto');
  assert.equal(row[15], 'ANO');
});

test('3b-2: upsertEvents_ – beze změny data a stavu zůstane sloupec Změna NE a posune se jen Poslední kontrola', () => {
  const { stats, row } = upsertJedenRadek_(existujiciUpsert_(), novaAkceUpsert_());

  assert.equal(stats.bezZmeny, 1);
  assert.equal(stats.zmenene, 0);
  assert.equal(row[15], 'NE');
  assert.notEqual(row[17], '1. 6. 2026', 'Poslední kontrola je dnešní');
});

// ---------------------------------------------------------------------------
// #13 dávka 3b-3: upsertEvents_ – duplicity v jednom běhu, indexy ID a fuzzy
// (#82, #83, #125, #137, #139, #156, #159, #160, #165 až #169)
// ---------------------------------------------------------------------------

function upsertBeh_(radky, akce) {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat(radky)) });
  const stats = nactiRadar().upsertEvents_(ss, { profil: 'Brno' }, akce);
  return { stats, sh: ss.getSheetByName('AKCE') };
}

test('3b-3: upsertEvents_ – shoda přes ID i při jiném názvu (jedno společné slovo) a jiném místě, nová akce se nezaloží', () => {
  // v3.58: dřív úplně jiný název; od v3.58 musí názvy sdílet aspoň jedno
  // významové slovo (jeKompatibilniNazevProId_), jinak se ID ignoruje.
  // „Koncert Večer jazzu“ fuzzy shodou neprojde (1 společné slovo), takže
  // test dál ověřuje právě index podle ID.
  const { stats, sh } = upsertBeh_([existujiciUpsert_()], [novaAkceUpsert_({ nazev: 'Koncert Večer jazzu', misto: 'Klub Fléda' })]);

  assert.equal(stats.nove, 0);
  assert.equal(stats.bezZmeny, 1);
  assert.equal(sh.getLastRow(), 2);
});

test('3b-3: upsertEvents_ – akce bez ID se nespáruje s existujícím řádkem bez ID, když jde o jinou akci', () => {
  const { stats, sh } = upsertBeh_([existujiciUpsert_({ id: '' })],
    [novaAkceUpsert_({ id: '', nazev: 'Výstava fotografií', misto: 'Galerie' })]);

  assert.equal(stats.nove, 1);
  assert.equal(stats.bezZmeny + stats.zmenene, 0);
  assert.equal(sh.getLastRow(), 3);
  assert.equal(sh.rows[1][4], 'Koncert na nábřeží', 'existující řádek zůstal');
});

test('3b-3: upsertEvents_ – dvě různé akce téhož dne a profilu zůstanou oddělené (jiné ID, jiný název)', () => {
  const { stats, sh } = upsertBeh_([existujiciUpsert_()],
    [novaAkceUpsert_({ id: 'u-9', nazev: 'Výstava fotografií', misto: 'Galerie' })]);

  assert.equal(stats.nove, 1);
  assert.equal(stats.zmenene + stats.bezZmeny, 0);
  assert.equal(sh.getLastRow(), 3);
});

test('3b-3: upsertEvents_ – táž akce dvakrát v jednom běhu: jedna nová, druhá beze změny, jeden řádek', () => {
  const { stats, sh } = upsertBeh_([], [novaAkceUpsert_(), novaAkceUpsert_()]);

  assert.equal(stats.nove, 1);
  assert.equal(stats.bezZmeny, 1);
  assert.equal(sh.getLastRow(), 2);
  assert.equal(sh.rows[1][14], 'ANO', 'Novinka zůstává u první');
});

test('3b-3: upsertEvents_ – v jednom běhu se akce se stejným ID a jiným názvem (jedno společné slovo) spojí do jednoho řádku', () => {
  // v3.58: dřív úplně jiný název; od v3.58 musí názvy sdílet aspoň jedno
  // významové slovo (jeKompatibilniNazevProId_), jinak se ID ignoruje a
  // vznikly by dva řádky. Test dál ověřuje spojení přes ID v jednom běhu.
  const { stats, sh } = upsertBeh_([], [novaAkceUpsert_(), novaAkceUpsert_({ nazev: 'Koncert Večer jazzu', misto: 'Klub Fléda' })]);

  assert.equal(stats.nove, 1);
  assert.equal(stats.bezZmeny, 1);
  assert.equal(sh.getLastRow(), 2);
});

test('3b-3: upsertEvents_ – dvě různé akce bez ID v jednom běhu se nespojí', () => {
  const { stats, sh } = upsertBeh_([], [
    novaAkceUpsert_({ id: '', nazev: 'Koncert na nábřeží' }),
    novaAkceUpsert_({ id: '', nazev: 'Výstava fotografií', misto: 'Galerie' }),
  ]);

  assert.equal(stats.nove, 2);
  assert.equal(sh.getLastRow(), 3);
});

test('3b-3: upsertEvents_ – podobné názvy téhož dne v jednom běhu se sloučí (fuzzy index nových řádků)', () => {
  const { stats, sh } = upsertBeh_([], [
    novaAkceUpsert_({ id: 'a', nazev: 'Divadelní festival Brno', misto: 'Park' }),
    novaAkceUpsert_({ id: 'b', nazev: 'Divadelní festival Brno – zahájení', misto: 'Park' }),
  ]);

  assert.equal(stats.nove, 1);
  assert.equal(stats.bezZmeny, 1);
  assert.equal(sh.getLastRow(), 2);
  assert.equal(sh.rows[1][0], 'a');
});

test('3b-3: upsertEvents_ – různé dny denní série („13. srpna“ a „14. srpna“) se v jednom běhu nesloučí', () => {
  const { stats, sh } = upsertBeh_([], [
    novaAkceUpsert_({ id: 'a', nazev: 'Letní program Brno – 13. srpna', datum_od: '13. 8. 2026', datum_do: '13. 8. 2026' }),
    novaAkceUpsert_({ id: 'b', nazev: 'Letní program Brno – 14. srpna', misto: 'Park', datum_od: '13. 8. 2026', datum_do: '13. 8. 2026' }),
  ]);

  assert.equal(stats.nove, 2);
  assert.equal(sh.getLastRow(), 3);
});

// ---------------------------------------------------------------------------
// #13 dávka 3b-4: upsertEvents_ – prázdný list a list s jedním řádkem (#74 až #79, MemSheet od dávky 3a
// hází u prázdného rozsahu jako skutečné Sheets)
// ---------------------------------------------------------------------------

test('3b-4: upsertEvents_ – list úplně bez řádků: akce se zapíše bez chyby', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([]) });
  const stats = nactiRadar().upsertEvents_(ss, { profil: 'Brno' }, [novaAkceUpsert_()]);

  assert.equal(stats.nove, 1);
  assert.equal(ss.getSheetByName('AKCE').getLastRow(), 1);
  assert.equal(ss.getSheetByName('AKCE').rows[0][0], 'u-1');
});

test('3b-4: upsertEvents_ – list jen s hlavičkou: nová akce na řádku 2, profil ve sloupci Y', () => {
  const { stats, sh } = upsertBeh_([], [novaAkceUpsert_()]);

  assert.equal(stats.nove, 1);
  assert.equal(sh.getLastRow(), 2);
  assert.equal(sh.rows[1][0], 'u-1');
  assert.equal(sh.rows[1][14], 'ANO', 'Novinka');
  assert.equal(sh.rows[1][24], 'Brno');
});

test('3b-4: upsertEvents_ – list jen s hlavičkou: akce přidaná v běhu a pak změněná se aktualizuje na řádku 2', () => {
  const { stats, sh } = upsertBeh_([], [novaAkceUpsert_(), novaAkceUpsert_({ stav: 'zrušeno' })]);

  assert.equal(stats.nove, 1);
  assert.equal(stats.zrusene, 1);
  assert.equal(sh.getLastRow(), 2, 'žádný řádek navíc');
  assert.equal(sh.rows[1][13], 'zrušeno');
});

test('3b-4: upsertEvents_ – list s jedním řádkem: akce přidaná v běhu a pak změněná se aktualizuje na svém řádku', () => {
  const { stats, sh } = upsertBeh_([existujiciUpsert_()], [
    novaAkceUpsert_({ id: 'u-9', nazev: 'Výstava fotografií', misto: 'Galerie' }),
    novaAkceUpsert_({ id: 'u-9', nazev: 'Výstava fotografií', misto: 'Galerie', stav: 'zrušeno' }),
  ]);

  assert.equal(stats.nove, 1);
  assert.equal(stats.zrusene, 1);
  assert.equal(sh.getLastRow(), 3, 'žádný řádek navíc');
  assert.equal(sh.rows[2][13], 'zrušeno', 'aktualizace přišla na řádek 3, kde akce leží');
  assert.equal(sh.rows[1][13], 'potvrzeno');
});

// ---------------------------------------------------------------------------
// #13 dávka 3b-5: upsertEvents_ – seznamy názvů ve statistikách (#94 až #110, #114, #221, #223, #224)
// ---------------------------------------------------------------------------

test('3b-5: upsertEvents_ – seznamy názvů ve statistikách: každá akce jen ve svém seznamu, po aktualizaci beze změny jen Poslední kontrola', () => {
  const ss = fakeSpreadsheet({ AKCE: new MemSheet([[]].concat([
    existujiciUpsert_(),
    existujiciUpsert_({ id: 'u-2', nazev: 'Divadlo v parku', datumOd: '20. 6. 2026', datumDo: '20. 6. 2026' }),
    existujiciUpsert_({ id: 'u-3', nazev: 'Výstava fotografií', datumOd: '25. 6. 2026', datumDo: '25. 6. 2026' }),
  ])) });
  const ctx = nactiRadar();
  const stats = ctx.upsertEvents_(ss, { profil: 'Brno' }, [
    novaAkceUpsert_(),                                                                                         // beze změny
    novaAkceUpsert_({ id: 'u-2', nazev: 'Divadlo v parku', datum_od: '21. 6. 2026', datum_do: '21. 6. 2026', kategorie: 'divadlo' }),   // změna
    novaAkceUpsert_({ id: 'u-3', nazev: 'Výstava fotografií', datum_od: '25. 6. 2026', datum_do: '25. 6. 2026', kategorie: 'výstavy', stav: 'zrušeno' }),
    novaAkceUpsert_({ id: 'u-4', nazev: 'Festival jazzu', datum_od: '30. 6. 2026', datum_do: '30. 6. 2026', kategorie: 'festival' }),  // nová
  ]);

  const j = x => JSON.stringify(x);
  assert.equal(j(stats.noveNazvy), j([{ d: '2026-06-30', kat: 'festival', t: 'Festival jazzu (30. 6. 2026)' }]));
  assert.equal(j(stats.zmeneneNazvy), j([{ d: '2026-06-21', kat: 'divadlo', t: 'Divadlo v parku (21. 6. 2026)' }]));
  assert.equal(j(stats.zruseneNazvy), j([{ d: '2026-06-25', kat: 'výstavy', t: 'Výstava fotografií (25. 6. 2026)' }]));
  assert.equal(j(stats.bezZmenyNazvy), j([{ d: '2026-06-15', kat: 'koncert', t: 'Koncert na nábřeží (15. 6. 2026)' }]));
  assert.equal(stats.nove + stats.zmenene + stats.zrusene + stats.bezZmeny, 4);

  const sh = ss.getSheetByName('AKCE');
  const bezZmeny = sh.rows[1];
  assert.equal(bezZmeny[17], ctx.formatDateOnly_(new Date()), 'Poslední kontrola = dnes');
  assert.equal(bezZmeny[15], 'NE');
  assert.equal(bezZmeny[4], 'Koncert na nábřeží', 'ostatní pole beze změny');
});

test('3b-5: upsertEvents_ – kategorie v seznamu názvů: první z více, ořezaná, jinak „ostatní“', () => {
  const { stats } = upsertBeh_([], [
    novaAkceUpsert_({ id: 'k-1', nazev: 'Akce jedna', misto: 'M1', kategorie: ' Koncert ; hudba' }),
    novaAkceUpsert_({ id: 'k-2', nazev: 'Akce dvě', misto: 'M2', kategorie: '' }),
    novaAkceUpsert_({ id: 'k-3', nazev: 'Akce tři', misto: 'M3', kategorie: undefined }),
    novaAkceUpsert_({ id: 'k-4', nazev: 'Akce čtyři', misto: 'M4', kategorie: ' ;výstavy' }),
  ]);

  assert.equal(stats.noveNazvy.length, 4);
  assert.equal(stats.noveNazvy[0].kat, 'Koncert');
  assert.equal(stats.noveNazvy[1].kat, 'ostatní');
  assert.equal(stats.noveNazvy[2].kat, 'ostatní');
  assert.equal(stats.noveNazvy[3].kat, 'ostatní', 'první kategorie je prázdná, druhá se nepoužije');
});

test('3b-5: upsertEvents_ – akce bez názvu se zapíše a v seznamu má název prázdný, jen s datem', () => {
  const { stats, sh } = upsertBeh_([], [novaAkceUpsert_({ id: 'bn-1', nazev: undefined })]);

  assert.equal(stats.nove, 1);
  assert.equal(stats.noveNazvy[0].t, ' (15. 6. 2026)');
  assert.equal(sh.rows[1][4], '');
});

// ---------------------------------------------------------------------------
// #48: samotest hlídá všechny triggery, sendUserNotifications hlásí selhání
// ---------------------------------------------------------------------------

test('#48 POTREBNE_TRIGGERY odpovídá obslužným funkcím, které zakládá setupTriggers (ochrana proti rozjetí)', () => {
  const ctx = nactiRadar({ ss: fakeSpreadsheet({}), triggery: [] });
  ctx.setupTriggers();
  const zalozene = [...new Set(ctx.__triggery.vytvorene.map(z => z.funkce))].sort();
  // chybejiciTriggery_([]) vrací celý seznam POTREBNE_TRIGGERY (const není vlastností vm kontextu)
  assert.deepEqual([...ctx.chybejiciTriggery_([])].sort(), zalozene);
});

test('#48 chybejiciTriggery_: hlásí sendUserNotifications a zpracovatSledovanaMesta, když chybí', () => {
  const ctx = nactiRadar();
  const vsechny = [...ctx.chybejiciTriggery_([])];
  const bezDvou = vsechny.filter(f => f !== 'sendUserNotifications' && f !== 'zpracovatSledovanaMesta');
  assert.deepEqual([...ctx.chybejiciTriggery_(bezDvou)], ['sendUserNotifications', 'zpracovatSledovanaMesta']);
  assert.deepEqual([...ctx.chybejiciTriggery_(vsechny.concat(['jinyTrigger']))], []);
  assert.equal(ctx.chybejiciTriggery_(undefined).length, 10);
  assert.ok([...ctx.chybejiciTriggery_([])].includes('prepocitatPocasi'), 'v3.59: samotest hlídá i trigger počasí');
});

test('#48 sendUserNotifications: selhání → notifyFail_ „Notifikace uživatelům selhaly“ a výjimka se propustí', () => {
  const rozbita = { getSheetByName: () => { throw new Error('list nečitelný'); } };
  const t = nactiRadar({ ss: rozbita, properties: { NTFY_TOPIC: 't' } });
  assert.throws(() => t.sendUserNotifications(), /list nečitelný/);
  assert.equal(t.__odeslaneEmaily.length, 1);
  assert.equal(t.__odeslaneEmaily[0].predmet, 'Notifikace uživatelům selhaly');
  assert.equal(t.__odeslaneEmaily[0].telo, 'Chyba: list nečitelný');
});

// ---------------------------------------------------------------------------
// #79: zprávy z testovacího profilu se ve frontě EMAIL_TIPY neověřují přes AI
// ---------------------------------------------------------------------------

const TELO_RF_TEST = 'Jméno: RF Test\\nEmail pro odpověď: (neuveden)\\nUživatelský profil: rf-test\\nOdesláno: 9. 11. 2026 0:49\\n\\nAutomaticky RF test (E2E)';

test('#79 jeTestovaciEmailTip_: profil rf- s doslovným i skutečným koncem řádku → true, jiný profil a bez řádku → false', () => {
  const ctx = nactiRadar();
  assert.equal(ctx.jeTestovaciEmailTip_(TELO_RF_TEST), true);
  assert.equal(ctx.jeTestovaciEmailTip_('Jméno: X\nUživatelský profil: rf-test\nOdesláno: dnes'), true);
  assert.equal(ctx.jeTestovaciEmailTip_('Jméno: Vojta\\nUživatelský profil: vojta\\nOdesláno: dnes'), false);
  assert.equal(ctx.jeTestovaciEmailTip_('Uživatelský profil: (anonymní)'), false);
  assert.equal(ctx.jeTestovaciEmailTip_('Tip na koncert v Řečkovicích, profil rf-test nikde'), false);
  assert.equal(ctx.jeTestovaciEmailTip_(undefined), false);
});

test('#79 zpracovatEmailTipy_: zpráva z testovacího profilu → "test-ignorováno" bez AI volání, mimo statistiku', () => {
  const ss = zakladniSs_([emailTipRadek_('a', TELO_RF_TEST)]);
  const volane = [];
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([], volane) });
  const stats = ctx.zpracovatEmailTipy_(ss);
  shodneNapricRealmy(stats, { celkem: 0, ok: 0, chyba: 0, nelzeOverit: 0 });
  assert.equal(volane.length, 0, 'testovací zpráva nesmí volat AI');
  const radek = ss.getSheetByName('EMAIL_TIPY').getRange(2, 1, 1, 9).getValues()[0];
  assert.equal(radek[5], 'test-ignorováno');
  assert.match(radek[8], /testovac/);
});

test('#79 zpracovatEmailTipy_: testovací a skutečný tip vedle sebe → AI jen pro skutečný', () => {
  const ss = zakladniSs_([emailTipRadek_('a', TELO_RF_TEST), emailTipRadek_('b', 'nesmyslný text')]);
  const resp = anthropicResp({ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'report_events', input: { events: [] } }] });
  const volane = [];
  const ctx = nactiRadar({ properties: { ANTHROPIC_API_KEY: 'k' }, urlFetch: frontaFetchu([resp], volane) });
  const stats = ctx.zpracovatEmailTipy_(ss);
  shodneNapricRealmy(stats, { celkem: 1, ok: 0, chyba: 0, nelzeOverit: 1 });
  assert.equal(volane.length, 1);
  const radky = ss.getSheetByName('EMAIL_TIPY').getRange(2, 1, 2, 9).getValues();
  assert.equal(radky[0][5], 'test-ignorováno');
  assert.equal(radky[1][5], 'nelze-ověřit');
});

// ---------------------------------------------------------------------------
// #72: zastaralá otevírací doba stálých míst
// ---------------------------------------------------------------------------

test('#72 oteviraciDobaProPrehled_: do 35 dní původní text, starší → výzva k ověření, bez data původní text, prázdná doba zůstane prázdná', () => {
  const ctx = nactiRadar();
  const dnes = new Date(2026, 10, 16, 10, 0);
  assert.equal(ctx.oteviraciDobaProPrehled_('Út–Ne 9–17', '1. 11. 2026 6:00', dnes), 'Út–Ne 9–17');
  assert.equal(ctx.oteviraciDobaProPrehled_('Říjen: Út–Pá 11 a 14', '1. 10. 2026 6:01', dnes), 'ověřte na webu místa (údaj z 1. 10. 2026)');
  assert.equal(ctx.oteviraciDobaProPrehled_('Po–Ne 10–21', '', dnes), 'Po–Ne 10–21', 'bez data stáří neznáme');
  assert.equal(ctx.oteviraciDobaProPrehled_('', '1. 10. 2026', dnes), '');
  // hranice: parseCzDate_ bere jen datum (půlnoc), 34 dní platí, 36 dní už ne
  assert.equal(ctx.oteviraciDobaProPrehled_('X', '13. 10. 2026 10:00', dnes), 'X');
  assert.match(ctx.oteviraciDobaProPrehled_('X', '11. 10. 2026', dnes), /^ověřte/);
});

test('#72 readMista_: zastaralá otevírací doba se na webu i v přehledu nahradí výzvou', () => {
  const ctx = nactiRadar({ ss: fakeSpreadsheet({ 'MÍSTA': [MISTA_HLAVICKA_T,
    ['lednice', 'Státní zámek Lednice', 'hrad/zámek', 'Lednice', '', 'Říjen: Út–Pá 11:00 a 14:00', '', '', '', 9, 'aktivní', '', '', '1. 1. 2020 6:01', 'Brno']] }) });
  const mista = ctx.readMista_(ctx.SpreadsheetApp.getActiveSpreadsheet(), 'Brno');
  assert.equal(mista.length, 1);
  assert.match(mista[0].doba, /^ověřte na webu místa \(údaj z 1\. 1\. 2020\)$/);
});

test('#72 textZnamychMist_: seznam známých míst s ID (max 20), prázdný vstup → žádné řádky', () => {
  const ctx = nactiRadar();
  assert.equal(ctx.textZnamychMist_([]).length, 0);
  assert.equal(ctx.textZnamychMist_(undefined).length, 0);
  const radky = ctx.textZnamychMist_([{ id: 'lednice', nazev: 'Státní zámek Lednice', obec: 'Lednice' }, { id: 'x', nazev: '' }]);
  assert.equal(radky.length, 3, 'dva úvodní řádky + jedno místo (bez názvu vynecháno)');
  assert.equal(radky[2], '- lednice: Státní zámek Lednice (Lednice)');
  const mnoho = Array.from({ length: 25 }, (_, i) => ({ id: 'm' + i, nazev: 'Místo ' + i }));
  assert.equal(ctx.textZnamychMist_(mnoho).length, 22);
});

test('#72 updateMista: prompt obsahuje známá místa profilu s ID a limit 20', () => {
  const f = pripravMista_({ fronta: [odpovedMista_(MISTA_AI)] });
  f.ctx.updateMista();
  jenAiVolani_(f.volane, 1);
  const text = f.volane[0].payload.messages[0].content;
  assert.match(text, /Už známá místa/);
  assert.match(text, /- old-vida: VIDA! science centrum \(Brno\)/);
  assert.match(text, /Odevzdej max 20 /);
});

// ---------------------------------------------------------------------------
// v3.68 (#99, krok 0): /exec bez parametru api nevrací HTML stránku a veřejné
// funkce skriptu (bez _ na konci) jsou jen ty ze schváleného seznamu.
// ---------------------------------------------------------------------------

/** Schválený seznam veřejných funkcí. Nová veřejná funkce = vědomé rozhodnutí:
 *  doplnit ji sem ve stejném commitu, jinak test spadne. Pomocné funkce končí _. */
const SCHVALENE_VEREJNE_FUNKCE = [
  'doGet', 'doPost',
  'onOpen', 'migraceUzivatelskeProfily', 'menuRunNow', 'testNtfy', 'setupTriggers',
  'onEditInstallable', 'dailyCheck', 'markPastEvents', 'odemknoutVsechnyProfily',
  'sendUserNotifications', 'doplnitSouradniceZpetne', 'prepocitatPocasi',
  'zpracovatSledovanaMesta', 'updateMista', 'runSelfTest', 'watchdogDailyCheck',
  'weeklyDigest', 'weekendDigest',
];

/** Veřejné funkce nejvyšší úrovně ze zdrojového textu: deklarace `function x(`
 *  i přiřazení funkce do const/let/var (`const x = (…) =>`, `= function`). */
function verejneFunkceZeZdroje_(kod) {
  const jmena = new Set();
  const vzory = [
    /^(?:async\s+)?function\s*\*?\s*([A-Za-z0-9_$]+)\s*\(/gm,
    /^(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z0-9_$]+\s*=>)/gm,
  ];
  for (const vzor of vzory) {
    for (const m of kod.matchAll(vzor)) jmena.add(m[1]);
  }
  return [...jmena].filter(j => !j.endsWith('_')).sort();
}

test('#99 veřejné funkce skriptu odpovídají schválenému seznamu (nová veřejná funkce bez úpravy seznamu test shodí)', () => {
  const kod = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'apps-script', 'kulturni_radar.gs'), 'utf8');
  const nalezene = verejneFunkceZeZdroje_(kod);
  const schvalene = [...SCHVALENE_VEREJNE_FUNKCE].sort();
  const navic = nalezene.filter(j => !schvalene.includes(j));
  const chybi = schvalene.filter(j => !nalezene.includes(j));
  assert.deepEqual(navic, [], 'Veřejná funkce mimo schválený seznam (přejmenuj s _ na konci, nebo vědomě doplň seznam): ' + navic.join(', '));
  assert.deepEqual(chybi, [], 'Schválený seznam obsahuje funkci, která už neexistuje: ' + chybi.join(', '));
  // Seznam sedí i na načtený skript (ne jen na regex nad textem).
  const ctx = nactiRadar();
  for (const j of schvalene) assert.equal(typeof ctx[j], 'function', j + ' není funkce');
  // Pojistka samotného hledání: zachytí deklaraci i přiřazení, pomocné s _ vynechá.
  assert.deepEqual(verejneFunkceZeZdroje_('function a(x) {}\nconst b = (y) => y;\nlet c = function () {};\nvar d = z => z;\nfunction e_() {}\nconst F = 3;\n  function vnorena() {}'),
    ['a', 'b', 'c', 'd']);
});

test('#99 doGet bez parametru api vrací text s odkazem na kulturniradar.cz, ne HTML stránku (HtmlService se nevolá)', () => {
  const ctx = nactiRadar();   // HtmlService je v harnessu zakázaný: dotek by test shodil
  for (const e of [undefined, {}, { parameter: {} }, { parameter: { api: '' } }]) {
    const vystup = ctx.doGet(e);
    const text = vystup.getContent();
    assert.equal(vystup.getMimeType(), 'TEXT');
    assert.match(text, /https:\/\/kulturniradar\.cz/);
    assert.doesNotMatch(text, /google\.script/);
    assert.doesNotMatch(text, /<script/i);
    assert.doesNotMatch(text, /</, 'žádné HTML značky');
  }
  // API větev zůstává JSON (neznámý endpoint vrátí chybu, nepotřebuje tabulku).
  const api = ctx.doGet({ parameter: { api: 'neexistuje' } });
  assert.equal(api.getMimeType(), 'JSON');
  assert.equal(JSON.parse(api.getContent()).ok, false);
});

// ---------------------------------------------------------------------------
// v3.69 (#99, krok 2): relace po přihlášení PINem. Akce pod profilem a čtení
// označení berou profil jen z ověřené relace, nikdy z těla požadavku.
// ---------------------------------------------------------------------------

const RELACE_12H = 12 * 60 * MIN;
const TVAR_RELACE = /^[A-Za-z0-9_-]+={0,2}\.\d{13}\.[A-Za-z0-9_-]+={0,2}$/;

/** Listy pro akce pod profilem: profily u1/u2, akce a1/a2 (Brno), u1 má ★ na a1. */
function ssRelace_() {
  const oznaceni = [OZNACENI_H, ['a1', 'oblibene', '1. 8. 2026', 'Koncert', 'Sál', 'u1']];
  return fakeSpreadsheet(Object.assign(uzivateleListy_(), { AKCE: AKCE_LIST_T(), 'OZNAČENÍ': oznaceni }));
}

/** Kontext, který zachytává Logger.log (relace nesmí do logu). Zámek je
 *  povolený a zaznamenaný: ověření relace ho brát nesmí (tajemství vytváří
 *  jen přihlášení). */
function ctxRelace_(ss, volby = {}) {
  const ctx = nactiRadar(Object.assign({ ss, zamek: true }, volby));
  ctx.__logy = [];
  ctx.Logger = { log: (...a) => ctx.__logy.push(a.map(String).join(' ')) };
  return ctx;
}

/** Stav, který se nesmí změnit: všechny listy, Script Properties a cache. */
function snimekStavu_(ctx, ss) {
  const listy = {};
  Object.keys(ss.__sheets).sort().forEach(n => { listy[n] = ss.__sheets[n].rows; });
  return JSON.stringify({ listy, props: ctx.__props, cache: ctx.__cacheStore });
}

/** Tělo každé akce pod profilem; uzivatelId v těle zkouší podvrhnout profil u1. */
const AKCE_S_RELACI = {
  events: { profil: 'Brno', oznacene: true },
  toggle: { id: 'a2', typ: 'oblibene' },
  'toggle-misto': { misto: 'Galerie', obec: 'Brno' },
  filtry: { filtry: { kategorie: 'podvrh' } },
  'set-notifikace': { notifikace: { email: true } },
  'vygenerovat-ntfy-tema': {},
  najdi: { token: 'cokoli' },
};

/** Negativní případy: každý vrátí relaci, která nesmí projít (případně předtím změní stav). */
const NEPLATNE_RELACE = {
  'bez relace': () => undefined,
  'null': () => null,
  'prázdná': () => '',
  'jen mezery': () => '   ',
  'objekt místo řetězce': () => ({ relace: 'x' }),
  'číslo místo řetězce': () => 12345,
  'poškozená: jedna část': () => 'abc',
  'poškozená: dvě části': (ctx, ss) => relaceTest_(ctx, ss, 'u1').split('.').slice(0, 2).join('.'),
  'poškozená: čtyři části': (ctx, ss) => relaceTest_(ctx, ss, 'u1') + '.x',
  'poškozená: ID není base64url': (ctx, ss) => '!!!.' + relaceTest_(ctx, ss, 'u1').split('.').slice(1).join('.'),
  'poškozená: platnost není číslo': (ctx, ss) => { const c = relaceTest_(ctx, ss, 'u1').split('.'); return [c[0], 'zitra', c[2]].join('.'); },
  'poškozená: bez podpisu': (ctx, ss) => { const c = relaceTest_(ctx, ss, 'u1').split('.'); return [c[0], c[1], ''].join('.'); },
  'cizí: vydaná s jiným tajemstvím': (ctx, ss) => {
    const jinde = nactiRadar({ ss, properties: { RELACE_TAJEMSTVI: 'jine-tajemstvi' } });
    return relaceTest_(jinde, ss, 'u1');
  },
  'vypršelá (vydaná před 13 h)': (ctx, ss) => relaceTest_(ctx, ss, 'u1', Date.now() - 13 * 60 * MIN),
  'podvržený podpis (změněný znak)': (ctx, ss) => {
    const r0 = relaceTest_(ctx, ss, 'u1');
    return r0.slice(0, -2) + (r0.slice(-2, -1) === 'A' ? 'B' : 'A') + r0.slice(-1);
  },
  'podvržené ID (u2 s podpisem u1)': (ctx, ss) => {
    const c = relaceTest_(ctx, ss, 'u1').split('.');
    return [relaceTest_(ctx, ss, 'u2').split('.')[0], c[1], c[2]].join('.');
  },
  'prodloužená platnost (podpis původní)': (ctx, ss) => {
    const c = relaceTest_(ctx, ss, 'u1').split('.');
    return [c[0], String(Number(c[1]) + RELACE_12H), c[2]].join('.');
  },
  'změněný PIN': (ctx, ss) => {
    const r0 = relaceTest_(ctx, ss, 'u1');
    ss.getSheetByName('UŽIVATELÉ').rows[1][2] = 'sul1$novyhash';
    return r0;
  },
  'smazané tajemství': (ctx, ss) => {
    const r0 = relaceTest_(ctx, ss, 'u1');
    delete ctx.__props.RELACE_TAJEMSTVI;
    return r0;
  },
  'smazaný profil': (ctx, ss) => {
    const r0 = relaceTest_(ctx, ss, 'u1');
    ss.getSheetByName('UŽIVATELÉ').rows.splice(1, 1);
    return r0;
  },
};

test('#99 routePost_: neplatná relace u každé akce pod profilem → relace „neplatna“, nic se nezapíše ani nepřečte za profil', () => {
  for (const [akce, telo] of Object.entries(AKCE_S_RELACI)) {
    for (const [pripad, vyrobit] of Object.entries(NEPLATNE_RELACE)) {
      const ss = ssRelace_();
      const ctx = ctxRelace_(ss);   // UrlFetchApp a MailApp jsou zakázané/zachycené: najdi dál nesmí
      const relace = vyrobit(ctx, ss);
      const pred = snimekStavu_(ctx, ss);
      const odp = ctx.routePost_(Object.assign({ akce, relace, uzivatelId: 'u1' }, telo), ss);
      const zprava = `${akce} / ${pripad}`;
      assert.equal(odp.ok, false, zprava);
      assert.equal(odp.relace, 'neplatna', zprava);
      assert.match(odp.error, /přihlas se prosím znovu/, zprava);
      assert.equal(odp.akce, undefined, zprava + ': žádná data');
      assert.equal(snimekStavu_(ctx, ss), pred, zprava + ': stav beze změny');
      assert.equal(ctx.__odeslaneEmaily.length, 0, zprava);
      assert.equal(ctx.__zamek.tryLock.length, 0, zprava + ': ověření nevytváří tajemství (ani pod zámkem)');
      if (typeof relace === 'string' && relace.trim()) {
        assert.ok(!JSON.stringify(odp).includes(relace), zprava + ': relace není v odpovědi');
        assert.ok(!ctx.__logy.some(l => l.includes(relace)), zprava + ': relace není v logu');
      }
    }
  }
});

test('#99 routePost_: seznam akcí pod profilem odpovídá skriptu (nová akce bez relace by tabulku obešla)', () => {
  // AKCE_POD_PROFILEM je const (ve vm kontextu není vlastnost globálu): čte se ze zdroje.
  const kod = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'apps-script', 'kulturni_radar.gs'), 'utf8');
  const seznam = /const AKCE_POD_PROFILEM = \[([^\]]*)\]/.exec(kod)[1].match(/'[^']+'/g).map(x => x.slice(1, -1));
  assert.deepEqual(seznam.sort(), Object.keys(AKCE_S_RELACI).sort());
});

test('#99 routePost_: profil se bere z relace, ne z uzivatelId v těle (relace u2, tělo u1 → zápis jen u u2)', () => {
  const ss = ssRelace_();
  const ctx = ctxRelace_(ss);
  const relaceU2 = relaceTest_(ctx, ss, 'u2');
  assert.equal(ctx.routePost_({ akce: 'toggle', relace: relaceU2, uzivatelId: 'u1', id: 'a2', typ: 'oblibene' }, ss).ok, true);
  assert.equal(ctx.routePost_({ akce: 'filtry', relace: relaceU2, uzivatelId: 'u1', filtry: { kategorie: 'hudba' } }, ss).ok, true);
  const oznaceni = ss.getSheetByName('OZNAČENÍ').rows.filter(x => x[0] === 'a2');
  assert.equal(oznaceni.length, 1);
  assert.equal(oznaceni[0][5], 'u2', 'označení patří profilu z relace');
  const uzivatele = ss.getSheetByName('UŽIVATELÉ').rows;
  assert.equal(uzivatele[1][3], '{"kategorie":"koncerty"}', 'filtry u1 nedotčené');
  assert.equal(uzivatele[2][3], '{"kategorie":"hudba"}');
});

test('#99 routePost_ events: s relací vrací označení profilu z relace, uzivatelId v těle se ignoruje', () => {
  const ss = ssRelace_();
  const ctx = ctxRelace_(ss);
  const u1 = ctx.routePost_({ akce: 'events', relace: relaceTest_(ctx, ss, 'u1'), profil: 'Brno', oznacene: true }, ss);
  assert.equal(u1.ok, true);
  shodneNapricRealmy(u1.akce.map(a => [a.id, a.oblibene]), [['a1', true]]);
  const u2 = ctx.routePost_({ akce: 'events', relace: relaceTest_(ctx, ss, 'u2'), uzivatelId: 'u1', profil: 'Brno', oznacene: true }, ss);
  assert.equal(u2.ok, true);
  assert.equal(u2.akce.length, 0, 'u2 nemá označení a minulé akce bez označení se nevrací');
});

test('#99 doGet events: parametr uzivatel se ignoruje (cizí profil nedostane označení)', () => {
  const zitra = pridatDny_(new Date(), 1);
  const akce = [[], ['ev-1', czDatum_(zitra), '', '', 'Akce', 'Místo', 'Brno', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'Brno']];
  const ss = fakeSpreadsheet(Object.assign(uzivateleListy_(), { AKCE: akce,
    'OZNAČENÍ': [OZNACENI_H, ['ev-1', 'oblibene', '1. 12. 2026', 'Akce', 'Místo', 'u1']] }));
  const ctx = ctxRelace_(ss);
  const odp = JSON.parse(ctx.doGet({ parameter: { api: 'events', profil: 'Brno', uzivatel: 'u1', oznacene: '1' } }).getContent());
  assert.equal(odp.ok, true);
  assert.equal(odp.akce.length, 1, 'veřejná akce se vrací');
  assert.equal(odp.akce[0].oblibene, false, 'bez relace žádná osobní označení');
  // Kontrola, že fixture označení opravdu má: přes relaci u1 je ★ vidět.
  const sRelaci = ctx.routePost_({ akce: 'events', relace: relaceTest_(ctx, ss, 'u1'), profil: 'Brno', oznacene: true }, ss);
  assert.equal(sRelaci.akce[0].oblibene, true);
});

test('#99 doGet: GET ?api=run už neexistuje (neznámý endpoint, kontrola se nespustí)', () => {
  const ctx = nactiRadar();   // UrlFetchApp a LockService zakázané: spuštění kontroly by test shodilo
  const odp = JSON.parse(ctx.doGet({ parameter: { api: 'run', token: 'cokoli' } }).getContent());
  assert.equal(odp.ok, false);
  assert.match(odp.error, /Neznámý endpoint/);
});

test('#99 routePost_ kontakt: profil jen z platné relace, podvržené uzivatelId nebo neplatná relace → anonymní', () => {
  const ss = ssRelace_();
  const pripady = [
    [{ uzivatelId: 'u1' }, '(anonymní)'],
    [{ uzivatelId: 'u1', relace: 'podvrh.1.x' }, '(anonymní)'],
    [{ uzivatelId: 'u1', relace: (ctx) => relaceTest_(ctx, ss, 'u2') }, 'u2'],
  ];
  for (const [extra, ocekavany] of pripady) {
    const ctx = ctxRelace_(ss);
    const telo = Object.assign({ akce: 'kontakt', jmeno: 'Host', zprava: 'Tip na akci.', email: '' }, extra);
    if (typeof telo.relace === 'function') telo.relace = telo.relace(ctx);
    const odp = ctx.routePost_(telo, ss);
    assert.equal(odp.ok, true, 'kontakt funguje i bez přihlášení');
    assert.equal(ctx.__odeslaneEmaily.length, 1);
    assert.ok(ctx.__odeslaneEmaily[0].telo.includes('Uživatelský profil: ' + ocekavany), ocekavany);
  }
});

test('#99 přihlášení PINem vydá relaci: tvar, platnost 12 h od přihlášení, ověří se na stejný profil', () => {
  const ctx = nactiRadar();
  const ss = ssSProfilem_(ctx);
  const v = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '1234', T0);
  assert.equal(v.ok, true);
  assert.match(v.relace, TVAR_RELACE);
  assert.equal(v.relacePlatnostDo, T0 + RELACE_12H);
  assert.equal(v.relace.split('.')[1], String(T0 + RELACE_12H));
  shodneNapricRealmy(ctx.overitRelaci_(ss, v.relace, T0 + MIN), { ok: true, uzivatelId: 'vojta' });
  assert.ok(!JSON.stringify(v).includes('test-tajemstvi-relaci'), 'tajemství nejde ven');
});

test('#99 přihlášení bez úspěchu relaci nevydá (špatný PIN, zamčený profil, neexistující profil)', () => {
  const ctx = nactiRadar();
  const ss = ssSProfilem_(ctx);
  const spatny = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '9999', T0);
  assert.equal(spatny.ok, false);
  assert.equal(spatny.relace, undefined);
  for (let i = 0; i < 5; i++) ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '9999', T0);
  const zamceny = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '1234', T0 + MIN);
  assert.equal(zamceny.ok, false, 'správný PIN během zámku neprojde');
  assert.equal(zamceny.relace, undefined);
  assert.equal(ctx.apiPrihlaseniUzivatele_(ss, 'nikdo', '1234', T0).relace, undefined);
});

test('#99 overitRelaci_: hranice platnosti (do konce 12 h ano, v okamžiku konce už ne, delší než 12 h ne)', () => {
  const ss = ssRelace_();
  const ctx = nactiRadar({ ss });
  const relace = relaceTest_(ctx, ss, 'u1', T0);   // platí do T0 + 12 h
  assert.equal(ctx.overitRelaci_(ss, relace, T0).ok, true, 'hned po vydání (platnost přesně 12 h dopředu)');
  assert.equal(ctx.overitRelaci_(ss, relace, T0 + RELACE_12H - 1).ok, true, 'poslední milisekunda');
  assert.equal(ctx.overitRelaci_(ss, relace, T0 + RELACE_12H).relace, 'neplatna', 'okamžik konce');
  assert.equal(ctx.overitRelaci_(ss, relace, T0 - 1).relace, 'neplatna', 'platnost delší než 12 h od teď');
});

test('#99 tajemství relací: první přihlášení ho vytvoří pod zámkem, další ho jen čtou', () => {
  const ctx = nactiRadar({ bezTajemstviRelace: true, zamek: true });
  const ss = ssSProfilem_(ctx);
  const prvni = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '1234', T0);
  assert.equal(prvni.ok, true);
  const tajemstvi = ctx.__props.RELACE_TAJEMSTVI;
  assert.match(tajemstvi, /^[0-9a-f]{64}$/, '2× UUID bez pomlček');
  shodneNapricRealmy(ctx.__zamek, { tryLock: [10000], uvolneno: 1 });
  const druhe = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '1234', T0 + MIN);
  assert.equal(druhe.ok, true);
  assert.equal(ctx.__props.RELACE_TAJEMSTVI, tajemstvi, 'tajemství se nepřepíše');
  assert.equal(ctx.__zamek.tryLock.length, 1, 'existující tajemství se bez zámku jen přečte');
  assert.equal(ctx.overitRelaci_(ss, prvni.relace, T0 + MIN).ok, true, 'relace z prvního přihlášení dál platí');
});

test('#99 tajemství relací: když ho mezitím vytvořil souběžný login, použije se jeho (nepřepíše se)', () => {
  const ctx = nactiRadar({ bezTajemstviRelace: true });
  let uvolneno = 0;
  ctx.LockService = { getScriptLock: () => ({
    tryLock: () => { ctx.__props.RELACE_TAJEMSTVI = 'souběžné-tajemství'; return true; },
    releaseLock: () => { uvolneno++; },
  }) };
  const ss = ssSProfilem_(ctx);
  const v = ctx.apiPrihlaseniUzivatele_(ss, 'vojta', '1234', T0);
  assert.equal(v.ok, true);
  assert.equal(ctx.__props.RELACE_TAJEMSTVI, 'souběžné-tajemství');
  assert.equal(uvolneno, 1, 'zámek se uvolní i při předčasném návratu');
  assert.equal(ctx.overitRelaci_(ss, v.relace, T0).ok, true);
});

test('#99 tajemství relací: obsazený zámek → přihlášení selže bez relace a bez tajemství (fail-closed)', () => {
  const ctx = nactiRadar({ bezTajemstviRelace: true, zamek: false });
  const v = ctx.apiPrihlaseniUzivatele_(ssSProfilem_(ctx), 'vojta', '1234', T0);
  assert.equal(v.ok, false);
  assert.match(v.error, /nepodařilo/);
  assert.equal(v.relace, undefined);
  assert.equal(ctx.__props.RELACE_TAJEMSTVI, undefined);
  assert.equal(ctx.__zamek.uvolneno, 0, 'nezískaný zámek se neuvolňuje');
});

test('#99 shodneRetezce_: shoda jen u stejného obsahu i délky, ne-řetězce nikdy', () => {
  assert.equal(r.shodneRetezce_('abc', 'abc'), true);
  assert.equal(r.shodneRetezce_('', ''), true);
  assert.equal(r.shodneRetezce_('abc', 'abd'), false);
  assert.equal(r.shodneRetezce_('abc', 'xbc'), false);
  assert.equal(r.shodneRetezce_('abc', 'abcd'), false);
  assert.equal(r.shodneRetezce_('abc', undefined), false);
  assert.equal(r.shodneRetezce_(undefined, undefined), false);
  assert.equal(r.shodneRetezce_(123, 123), false);
});

test('#99 vydatRelaci_: bez profilu nebo bez ID nic nevydá; podpis závisí na ID, platnosti i PIN hashi', () => {
  const ctx = nactiRadar();
  assert.equal(ctx.vydatRelaci_(null, T0), null);
  assert.equal(ctx.vydatRelaci_({ id: '', pinHash: 'h' }, T0), null);
  const podpis = (u, t) => ctx.vydatRelaci_(u, t).relace.split('.')[2];
  const zaklad = podpis({ id: 'u1', pinHash: 'h' }, T0);
  assert.notEqual(podpis({ id: 'u2', pinHash: 'h' }, T0), zaklad);
  assert.notEqual(podpis({ id: 'u1', pinHash: 'h2' }, T0), zaklad);
  assert.notEqual(podpis({ id: 'u1', pinHash: 'h' }, T0 + 1), zaklad);
  assert.equal(podpis({ id: 'u1', pinHash: 'h' }, T0), zaklad, 'deterministický');
  // ID s diakritikou projde tam i zpět (base64url v UTF-8).
  const ss = fakeSpreadsheet({ 'UŽIVATELÉ': [UZIVATELE_H4, ['žluťoučký', 'Kůň', 's$h', '{}', '', '{}']] });
  const ctx2 = nactiRadar({ ss });
  shodneNapricRealmy(ctx2.overitRelaci_(ss, relaceTest_(ctx2, ss, 'žluťoučký')), { ok: true, uzivatelId: 'žluťoučký' });
});

// ---------------------------------------------------------------------------
// v3.70 (#100): časový rozpočet kontroly. 6. 12. 2026 běh skončil na limitu
// 6 min bez záznamu a notifikace; kde přesně uvázl, z dat nejde rozhodnout.
// ---------------------------------------------------------------------------

/** Kontrola s řízenými hodinami: AI posune čas o v.aiMs, každý dotaz na Nominatim
 *  o v.nominatimMs (odpověď podle v.nominatim(dotaz), výchozí nalezeno). v.mista =
 *  místa nálezů z AI, v.starsi = místa starších akcí v AKCE. Pořadí kroků v `poradi`. */
function kontrolaSHodinami_(v) {
  const zitra = czDatum_(pridatDny_(new Date(), 1));
  const starsi = (v.starsi || []).map((misto, i) => {
    const radek = radekAkce_(czDatum_(pridatDny_(new Date(), 5 + i)));
    radek[0] = 'starsi-' + i; radek[4] = 'Starší ' + misto; radek[5] = misto;
    return radek;
  });
  const f = pripravKontrolu_({ akce: starsi, zamek: v.zamek });
  const stav = { cas: v.startCas || 0 };
  const poradi = [];
  const dotazy = [];
  const nalezy = v.mista.map((misto, i) => ({
    id: 'n' + i, datum_od: zitra, nazev: ['Koncert', 'Výstava', 'Jarmark', 'Divadlo'][i], misto, obec: 'Brno', kategorie: 'koncerty', stav: 'potvrzeno',
  }));
  f.ctx.__Date.now = () => stav.cas;
  f.ctx.UrlFetchApp = { fetch: (url) => {
    let odpoved;
    if (url === 'https://api.anthropic.com/v1/messages') {
      poradi.push('ai');
      stav.cas += v.aiMs;
      odpoved = odpovedAi_(nalezy);
    } else {
      const dotaz = decodeURIComponent(url.split('&q=')[1]);
      poradi.push('nominatim');
      dotazy.push(dotaz);
      stav.cas += v.nominatimMs || 0;
      odpoved = v.nominatim ? v.nominatim(dotaz, f) : NOMINATIM_BOD(49.1, 16.1);
    }
    return { getResponseCode: () => odpoved.code, getContentText: () => JSON.stringify(odpoved.body) };
  } };
  f.ctx.SpreadsheetApp.flush = () => { poradi.push('flush'); };
  const mail = f.ctx.MailApp.sendEmail;
  f.ctx.MailApp.sendEmail = (...a) => { poradi.push('notifikace'); return mail(...a); };
  return Object.assign(f, { stav, poradi, dotazy });
}
const denniRadky_ = (f) => f.kontroly.rows.filter(rad => rad[1] === 'denní kontrola');

test('v3.70 (#100): jeVRozpoctuKontroly_ – hranice 270 s: těsně pod ano, přesně na limitu a nad ne', () => {
  assert.equal(r.jeVRozpoctuKontroly_(0), true);
  assert.equal(r.jeVRozpoctuKontroly_(270 * S_ - 1), true);
  assert.equal(r.jeVRozpoctuKontroly_(270 * S_), false);
  assert.equal(r.jeVRozpoctuKontroly_(400 * S_), false);
});

test('v3.70 (#100): sestavPoznamkuCasu_ – časy fází v sekundách, zkrácení jen když nastalo', () => {
  const casy = { ai: 123400, zapis: 8600, souradnice: 40000, celkem: 175000 };
  assert.equal(r.sestavPoznamkuCasu_(casy, false, 0),
    'Časy: AI 123 s, zápis akcí 9 s, souřadnice 40 s, celkem od startu 175 s.');
  assert.match(r.sestavPoznamkuCasu_(casy, true, 7), /175 s\. Zkráceno časovým rozpočtem, nedohledané souřadnice: 7\.$/);
});

test('v3.70 (#100): dailyCheck v rozpočtu – notifikace před souřadnicemi, jeden řádek s časy fází, bez „zkráceno“', () => {
  const f = kontrolaSHodinami_({ mista: ['Klub A', 'Klub B'], starsi: ['Zámek C'], aiMs: 40 * S_, nominatimMs: 2 * S_ });
  const zapis = f.ctx.upsertEvents_;
  f.ctx.upsertEvents_ = (...a) => { f.stav.cas += 5 * S_; return zapis(...a); };
  f.ctx.dailyCheck();
  assert.equal(f.poradi.join(' > '), 'ai > flush > flush > notifikace > nominatim > nominatim > nominatim');
  assert.match(f.dotazy[2], /^Zámek C/, 'starší místa až po nálezech');
  const radky = denniRadky_(f);
  assert.equal(radky.length, 1);
  assert.match(radky[0][10], /^Automatický běh přes Anthropic API \(claude-sonnet-5-5\)\. Časy: AI 40 s, zápis akcí 5 s, souřadnice 6 s, celkem od startu 51 s\.$/);
  assert.doesNotMatch(f.ctx.__odeslaneEmaily[0].telo, /Zkráceno/);
});

test('v3.70 (#100): rozpočet vyčerpaný už po AI – akce, záznam i notifikace proběhnou, Nominatim se nezavolá, obojí hlásí zkrácení', () => {
  const f = kontrolaSHodinami_({ mista: ['Klub A', 'Klub B'], starsi: ['Zámek C'], aiMs: 270 * S_ });
  f.ctx.dailyCheck();
  assert.equal(f.dotazy.length, 0);
  assert.equal(f.akce.rows.length, 4, 'hlavička, starší akce a 2 nálezy');
  assert.equal(denniRadky_(f).length, 1);
  assert.match(denniRadky_(f)[0][10], /Zkráceno časovým rozpočtem, nedohledané souřadnice: 3\.$/, 'každé místo jen jednou');
  assert.equal(f.ctx.__odeslaneEmaily.length, 1);
  assert.match(f.ctx.__odeslaneEmaily[0].telo, /Zkráceno: běh vyčerpal časový rozpočet/);
});

test('v3.70 (#100): vyčerpaný rozpočet bez chybějících míst se v záznamu i notifikaci také uvede', () => {
  const f = kontrolaSHodinami_({ mista: ['Sál'], aiMs: 300 * S_ });   // Sál|Brno je v cache fixture
  f.ctx.dailyCheck();
  assert.match(denniRadky_(f)[0][10], /Zkráceno časovým rozpočtem, nedohledané souřadnice: 0\.$/);
  assert.match(f.ctx.__odeslaneEmaily[0].telo, /Zkráceno/);
});

test('v3.70 (#100): rozpočet dojde uprostřed nálezů – další místo nezačne, záznam uvede počet, notifikace už odešla bez zkrácení', () => {
  // 230 s po AI: místa začínají v 230 a 250 s, třetí by začalo přesně v 270 s
  const f = kontrolaSHodinami_({ mista: ['Klub A', 'Klub B', 'Klub C', 'Klub D'], aiMs: 230 * S_, nominatimMs: 20 * S_ });
  f.ctx.dailyCheck();
  assert.equal(f.dotazy.length, 2);
  assert.match(denniRadky_(f)[0][10], /souřadnice 40 s, celkem od startu 270 s\. Zkráceno časovým rozpočtem, nedohledané souřadnice: 2\.$/);
  assert.doesNotMatch(f.ctx.__odeslaneEmaily[0].telo, /Zkráceno/);
});

test('v3.70 (#100): rozpočet dojde až u starších míst – nálezy se dohledají, zbytek starších se započítá', () => {
  const f = kontrolaSHodinami_({ mista: ['Klub A'], starsi: ['Zámek C', 'Zámek D', 'Zámek E'], aiMs: 230 * S_, nominatimMs: 20 * S_ });
  f.ctx.dailyCheck();
  assert.equal(f.dotazy.map(d => d.split(',')[0]).join('|'), 'Klub A|Zámek C');
  assert.match(denniRadky_(f)[0][10], /nedohledané souřadnice: 2\.$/);
});

test('v3.70 (#100): rozpočet běží od startu dailyCheck, ne až od volání AI (e-mailové tipy se počítají)', () => {
  const f = kontrolaSHodinami_({ mista: ['Klub A'], aiMs: 100 * S_, startCas: 1000 * S_ });
  f.ctx.zpracovatEmailTipy_ = () => { f.stav.cas += 170 * S_; return { celkem: 0, ok: 0, chyba: 0, nelzeOverit: 0 }; };
  f.ctx.dailyCheck();
  assert.equal(f.dotazy.length, 0, '170 + 100 = 270 s');
  assert.match(denniRadky_(f)[0][10], /AI 100 s, .*celkem od startu 270 s/);
});

test('v3.70 (#100): ukončení uprostřed geokódování: akce, záznam a notifikace už existují a jsou uložené', () => {
  const f = kontrolaSHodinami_({
    mista: ['Klub A'], aiMs: 123 * S_,
    nominatim: (dotaz, fix) => {
      fix.pri = { akce: fix.akce.rows.length, zaznamu: denniRadky_(fix).length, emailu: fix.ctx.__odeslaneEmaily.length,
        flush: fix.poradi.includes('flush'), znacka: fix.ctx.__props.BEH_DENNI_KONTROLA };
      return NOMINATIM_BOD(49.1, 16.1);
    },
  });
  f.ctx.dailyCheck();
  assert.equal(f.pri.akce, 2);
  assert.equal(f.pri.zaznamu, 1, 'watchdog záznam najde i po tvrdém ukončení');
  assert.equal(f.pri.emailu, 1);
  assert.equal(f.pri.flush, true);
  assert.equal(f.pri.znacka, '0', 'značka se startem běhu existuje, další běh by ukončení ohlásil');
  assert.equal('BEH_DENNI_KONTROLA' in f.ctx.__props, false, 'po doběhnutí se smaže');
});

test('v3.70 (#100): dailyCheck – nedoběhnutý předchozí běh se nahlásí a nový proběhne', () => {
  const f = kontrolaSHodinami_({ mista: ['Sál'], aiMs: 40 * S_ });
  f.ctx.__props.BEH_DENNI_KONTROLA = '1000';
  f.ctx.dailyCheck();
  const hlaseni = f.kontroly.rows.filter(rad => rad[1] === 'běh ukončen limitem');
  assert.equal(hlaseni.length, 1);
  assert.equal(hlaseni[0][2], 'denní kontrola');
  assert.equal(denniRadky_(f).length, 1);
  assert.match(denniRadky_(f)[0][10], /Časy:/, 'poznámka patří k řádku kontroly, ne k hlášení');
});

test('v3.70 (#100): místo, které Nominatim nenašel, se v témže běhu nezkouší podruhé', () => {
  const f = kontrolaSHodinami_({ mista: ['Neznámo'], aiMs: 40 * S_, nominatim: () => ({ code: 200, body: [] }) });
  f.ctx.dailyCheck();
  assert.equal(f.dotazy.length, 1, 'nález je i v AKCE, ale dohledání starších ho už přeskočí');
  assert.doesNotMatch(denniRadky_(f)[0][10], /Zkráceno/, 'nenalezené místo není zkrácení');
});

test('v3.70 (#100): mimořádná kontrola má rozpočet od svého startu a starší místa nedohledává', () => {
  const f = kontrolaSHodinami_({ mista: ['Klub A'], starsi: ['Zámek C'], aiMs: 40 * S_, startCas: 1000 * S_ });
  f.ctx.runCheck_('mimořádná kontrola (menu)');
  assert.equal(f.dotazy.map(d => d.split(',')[0]).join('|'), 'Klub A');
  assert.match(f.kontroly.rows[1][10], /celkem od startu 40 s\.$/);
});

test('v3.70 (#100): chyba čtení souřadnic nebo doplnění poznámky kontrolu neshodí, záznam a notifikace zůstanou', () => {
  const cteni = kontrolaSHodinami_({ mista: ['Klub A'], aiMs: 40 * S_ });
  cteni.ctx.readSouradnice_ = () => { throw new Error('Sheets nedostupné'); };
  cteni.ctx.dailyCheck();
  assert.match(denniRadky_(cteni)[0][10], /Časy: AI 40 s/);

  const poznamka = kontrolaSHodinami_({ mista: ['Sál'], aiMs: 40 * S_ });
  poznamka.ctx.sestavPoznamkuCasu_ = () => 'x';
  const getRange = poznamka.kontroly.getRange.bind(poznamka.kontroly);
  poznamka.kontroly.getRange = (radek, sloupec, ...a) => {
    if (sloupec === 11) throw new Error('Sheets nedostupné');
    return getRange(radek, sloupec, ...a);
  };
  poznamka.ctx.dailyCheck();
  assert.match(denniRadky_(poznamka)[0][10], /^Automatický běh/);
  assert.equal(poznamka.ctx.__odeslaneEmaily.map(m => m.predmet).join('|'), 'Denní kontrola dokončena');
});

test('v3.70 (#100): prepocitatPocasi – souřadnice se dohledají před počasím, po 120 s další místo nezačne', () => {
  const f = kontrolaSHodinami_({ mista: [], starsi: ['Zámek C', 'Zámek D', 'Zámek E'], aiMs: 0, nominatimMs: 60 * S_, startCas: 500 * S_ });
  f.ctx.aktualizujPocasi_ = (ss) => { assert.equal(ss, f.ss); f.poradi.push('pocasi'); };
  f.ctx.prepocitatPocasi();
  assert.equal(f.poradi.join(' > '), 'nominatim > nominatim > pocasi');
  assert.equal(f.dotazy.map(d => d.split(',')[0]).join('|'), 'Zámek C|Zámek D');
});

// v3.71 (#100): fáze běhu ve Script Properties. Tvrdé ukončení nejde zachytit,
// proto se kontroluje, co by po něm ve Script Properties zůstalo.

test('v3.71 (#100): dailyCheck zapíše fázi na začátku každého kroku a po doběhnutí ji smaže', () => {
  const f = kontrolaSHodinami_({ mista: ['Klub A'], aiMs: 40 * S_, nominatimMs: 2 * S_, startCas: 1000 * S_ });
  const videno = [];
  const sleduj = (obj, nazev, krok) => {
    const puvodni = obj[nazev];
    obj[nazev] = (...a) => { videno.push(krok + '=' + f.ctx.__props.BEH_DENNI_KONTROLA_FAZE); return puvodni(...a); };
  };
  sleduj(f.ctx, 'markPastEvents', 'proběhlé');
  sleduj(f.ctx, 'zpracovatEmailTipy_', 'tipy');
  sleduj(f.ctx, 'callAnthropic_', 'ai');
  sleduj(f.ctx, 'upsertEvents_', 'akce');
  sleduj(f.ctx.SpreadsheetApp, 'flush', 'flush');
  sleduj(f.ctx, 'logKontrola_', 'kontroly');
  sleduj(f.ctx, 'notifyOk_', 'notifikace');
  sleduj(f.ctx, 'doplnitSouradnicePoKontrole_', 'souřadnice');
  f.ctx.dailyCheck();
  assert.equal(videno.join('\n'), [
    'proběhlé=1000000|označení proběhlých akcí',
    'tipy=1000000|e-mailové tipy',
    'ai=1000000|AI',
    'akce=1040000|zápis do AKCE',
    'flush=1040000|zápis do AKCE',
    'kontroly=1040000|zápis do KONTROLY',
    'flush=1040000|zápis do KONTROLY',
    'notifikace=1040000|notifikace',
    'souřadnice=1040000|souřadnice',
  ].join('\n'));
  assert.equal('BEH_DENNI_KONTROLA_FAZE' in f.ctx.__props, false);
});

test('v3.71 (#100): hlášení nedoběhlé kontroly uvede poslední fázi a čas jejího začátku v KONTROLÁCH i notifikaci', () => {
  const start = new Date(2026, 11, 6, 8, 36, 46).getTime();
  const f = kontrolaSHodinami_({ mista: ['Sál'], aiMs: 40 * S_, startCas: start + 24 * 3600 * S_ });
  f.ctx.__props.BEH_DENNI_KONTROLA = String(start);
  f.ctx.__props.BEH_DENNI_KONTROLA_FAZE = (start + 123 * S_) + '|zápis do AKCE';
  f.ctx.dailyCheck();
  const veta = 'Poslední fáze: zápis do AKCE (začala 6. 12. 2026 8:38, 123 s po startu).';
  const radek = f.kontroly.rows.find(rad => rad[1] === 'běh ukončen limitem');
  assert.ok(radek[10].endsWith('Apps Scriptu. ' + veta), radek[10]);
  const mail = f.ctx.__odeslaneEmaily.find(m => m.predmet === 'Běh nedoběhl: denní kontrola');
  assert.ok(mail.telo.includes(veta), mail.telo);
});

test('v3.71 (#100): fáze se smaže i po výjimce a fáze minulého běhu se novému nepřičte', () => {
  const chyba = pripravKontrolu_({ fronta: [anthropicResp({ error: 'boom' }, 500)] });
  assert.throws(() => chyba.ctx.dailyCheck(), /Anthropic API vrátilo 500/);
  assert.equal('BEH_DENNI_KONTROLA_FAZE' in chyba.ctx.__props, false);

  const ctx = nactiRadar({ properties: { BEH_TEST: '1000', BEH_TEST_FAZE: '2000|stará' } });
  let behem = 'nespuštěno';
  ctx.sHlidanimUkonceni_(fakeSpreadsheet({ KONTROLY: [[]] }), 'TEST', 'test', () => { behem = ctx.__props.BEH_TEST_FAZE; });
  assert.equal(behem, undefined);
});

test('v3.71 (#100): běh bez zapsané fáze ji v hlášení neuvádí', () => {
  const ss = fakeSpreadsheet({ KONTROLY: [[]] });
  const ctx = nactiRadar({ properties: { BEH_TEST: '1000' } });
  ctx.sHlidanimUkonceni_(ss, 'TEST', 'test', () => {});
  assert.match(ss.getSheetByName('KONTROLY').rows[1][10], /limit 6 min Apps Scriptu\.$/);
});

test('v3.71 (#100): mimořádná kontrola fázi nezapisuje; výpadek Script Properties při zápisu fáze běh neshodí', () => {
  const f = kontrolaSHodinami_({ mista: ['Sál'], aiMs: 40 * S_ });
  f.ctx.runCheck_('mimořádná kontrola (menu)');
  assert.equal('BEH_DENNI_KONTROLA_FAZE' in f.ctx.__props, false);

  const vypadek = nactiRadar({ propertiesThrows: true });
  assert.doesNotThrow(() => vypadek.zapsatFaziBehu_('TEST', 'AI'));
});

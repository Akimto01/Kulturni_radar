*** Settings ***
Documentation     E2E testy frontendu Kulturního radaru (Browser Library / Playwright).
...
...               Příprava (jednou):  rfbrowser init chromium
...               Spuštění (cíl je statická doména, od backendu v3.68 jediné místo,
...               kde appka běží; /exec vrací jen API):
...               robot tests/robot/frontend.robot
Library           Browser
Library           RequestsLibrary
Resource          resources.robot
Suite Setup       Otevřít radar
Suite Teardown    Close Browser
Test Teardown     Run Keyword If Test Failed    Obnovit sdílenou stránku po selhání

*** Variables ***
${PROBIHA_LABEL}    Probíhá / dlouhodobé
# #77: index prvního pinu, jehož střed leží uvnitř kontejneru mapy (-1, když žádný),
# pro klíčové slovo „Kliknout na pin ve viditelné části mapy“.
# Hodnoty RF spojí mezerou, proto bez komentářů // uvnitř. flyTo nedrží třídu
# leaflet-zoom-anim po celou dobu letu, proto se nejdřív čeká na klid podpisu mapy
# (transform panelu a pozice pinů 8 kontrol po 50 ms beze změny, nejvýš 5 s).
${JS_VIDITELNY_PIN}    (mapa) => (async () => {
...    const cekat = (ms) => new Promise((r) => setTimeout(r, ms));
...    const panel = mapa.querySelector('.leaflet-map-pane');
...    const podpis = () => panel.style.transform + '|' + [...mapa.querySelectorAll('.leaflet-marker-icon')].map((p) => {
...    const r = p.getBoundingClientRect(); return Math.round(r.left) + ',' + Math.round(r.top); }).join(';');
...    const doKlidu = async () => { let pred = podpis(), klid = 0;
...    for (let i = 0; i < 100 && klid < 8; i++) { await cekat(50);
...    const ted = podpis(); klid = ted === pred ? klid + 1 : 0; pred = ted; } };
...    await doKlidu();
...    const k = mapa.getBoundingClientRect();
...    return [...mapa.querySelectorAll('.leaflet-marker-icon')].findIndex((p) => {
...    const r = p.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
...    return x > k.left + 20 && x < k.right - 20 && y > k.top + 20 && y < k.bottom - 20; }); })()
# Dávka 8 (#34): z karet vybrané kategorie PŘED kliknutím na podkategorii spočítá
# pro každý podkategorie-chip, kolik karet ji má v data-podkat (oddělovač |,
# Index.html v3.68). Vrací první podkategorii, kde 1 <= očekávaný < počet karet
# kategorie, jinak null. Hodnoty RF spojí mezerou, proto bez komentářů // uvnitř.
${JS_ZUZUJICI_PODKATEGORIE}    (el) => { const karty = [...el.ownerDocument.querySelectorAll('.karta')];
...    const vsech = karty.length;
...    for (const c of el.querySelectorAll('.chip')) { const p = c.dataset.kat;
...    const n = el.ownerDocument.querySelectorAll('.karta[data-kat][data-podkat]').length === vsech
...    ? karty.filter((k) => k.dataset.podkat.split('|').includes(p)).length : 0;
...    if (n >= 1 && n < vsech) return { podkat: p, ocekavany: n, pocet_kategorie: vsech }; }
...    return null; }
# #101: počká, až se prvek přestane hýbat (posun panelu nebo stránky), a vrátí jeho
# střed a to, jestli na něm opravdu leží (elementFromPoint), ne třeba mapa.
# Hodnoty RF spojí mezerou, proto bez komentářů // uvnitř.
${JS_STRED_NAVRCHU}    (el) => (async () => { const doc = el.ownerDocument;
...    const snimek = () => new Promise((r) => requestAnimationFrame(r));
...    let r = el.getBoundingClientRect(), klid = 0;
...    for (let i = 0; i < 300 && klid < 10; i++) { await snimek(); const n = el.getBoundingClientRect();
...    klid = n.top === r.top && n.left === r.left ? klid + 1 : 0; r = n; }
...    const x = r.left + r.width / 2, y = r.top + r.height / 2;
...    const t = doc.elementFromPoint(x, y);
...    const m = doc.getElementById('mapa').getBoundingClientRect();
...    return { x, y, navrchu: t === el, prvek: t ? (t.id || t.className || t.tagName) : 'nic (mimo okno)',
...    u_mapy: m.top < y && y < m.bottom }; })()
# #101: posune stránku tak, aby střed mapy byl ve výšce prvku (připnutý panel drží místo).
${JS_MAPA_K_PRVKU}    (el) => { const doc = el.ownerDocument;
...    const r = el.getBoundingClientRect(), m = doc.getElementById('mapa').getBoundingClientRect();
...    doc.defaultView.scrollBy({ top: m.top + m.height / 2 - (r.top + r.height / 2), behavior: 'instant' }); }
${POSLEDNI_PODKATEGORIE}    \#podkat-chips .chip:last-child
# #77: test „Popup pinu u okraje mapy zůstane otevřený po automatickém posunu“.
# Hodnoty RF spojí mezerou, proto bez komentářů // uvnitř.
${JS_POPUP_U_OKRAJE}    (mapa) => (async () => {
...    const cekat = (ms) => new Promise((r) => setTimeout(r, ms));
...    const panel = mapa.querySelector('.leaflet-map-pane');
...    const podpis = () => panel.style.transform + '|' + [...mapa.querySelectorAll('.leaflet-marker-icon')].map((p) => {
...    const r = p.getBoundingClientRect(); return Math.round(r.left) + ',' + Math.round(r.top); }).join(';');
...    const doKlidu = async () => { let pred = podpis(), klid = 0;
...    for (let i = 0; i < 100 && klid < 8; i++) { await cekat(50);
...    const ted = podpis(); klid = ted === pred ? klid + 1 : 0; pred = ted; } };
...    mapaLeaflet.closePopup();
...    const k = mapa.getBoundingClientRect();
...    const uvnitr = (p) => { const r = p.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
...    return x > k.left + 20 && x < k.right - 20 && y > k.top + 20 && y < k.bottom - 20; };
...    const piny = [...mapa.querySelectorAll('.leaflet-marker-icon')]; const i = piny.findIndex(uvnitr);
...    if (i < 0) return { posun: null, otevreno: null };
...    mapaLeaflet.panBy([0, piny[i].getBoundingClientRect().top - k.top - 40], { animate: false });
...    await doKlidu();
...    let posun = false; const priPosunu = () => { posun = true; };
...    mapaLeaflet.on('movestart', priPosunu);
...    mapa.querySelectorAll('.leaflet-marker-icon')[i].click();
...    await cekat(100); await doKlidu();
...    mapaLeaflet.off('movestart', priPosunu);
...    const otevreno = mapa.querySelector('.leaflet-popup') !== null;
...    mapaLeaflet.closePopup();
...    return { posun, otevreno }; })()
# #96: seznam vodorovných přesahů stránky na mobilu (prázdný = v pořádku). Měří proti
# clientWidth, ne innerWidth: Chrome v mobilním režimu při přesahu zvětší layout viewport
# (innerWidth 414 při šířce 390), takže porovnání s innerWidth přesah neukáže. Prvky
# uvnitř předka s oříznutím (overflow-x jiné než visible) se nehlásí, jejich přesah
# stránku neroztáhne. Hodnoty RF spojí mezerou, proto bez komentářů // uvnitř.
${JS_PRESAHY_MOBILU}    (el) => { const doc = el.ownerDocument; const d = doc.documentElement;
...    const sirka = d.clientWidth; const presahy = [];
...    if (d.scrollWidth > sirka) presahy.push('scrollWidth ' + d.scrollWidth + ' > clientWidth ' + sirka);
...    const oriznuto = (p) => { for (let a = p.parentElement; a && a !== doc.body; a = a.parentElement) {
...    if (getComputedStyle(a).overflowX !== 'visible') return true; } return false; };
...    for (const p of doc.body.querySelectorAll('*')) { const r = p.getBoundingClientRect();
...    if (r.width === 0 || r.height === 0 || Math.round(r.right) <= sirka) continue;
...    if (getComputedStyle(p).visibility === 'hidden' || oriznuto(p)) continue;
...    presahy.push(p.tagName.toLowerCase() + (p.id ? '#' + p.id : '') + ' ' + Math.round(r.left) + '-' + Math.round(r.right)); }
...    return presahy.slice(0, 10); }

*** Test Cases ***
Hlavička zobrazuje název KULTURNÍ RADAR, výběr profilu a tlačítko kontroly
    [Tags]    smoke
    [Documentation]    Dávka 9 (AUDIT-SOULADU-TESTU): dřív `Get Element`, který jen
    ...    vrátí prvek a nic netvrdí. Teď se na viditelnost prvků čeká a tlačítko
    ...    `#fab` musí mít text „Spustit kontrolu“.
    Get Text    header h1    contains    KULTURNÍ RADAR
    Wait For Elements State    \#profil-select    visible    timeout=5s
    Wait For Elements State    \#fab    visible    timeout=5s
    Get Text    \#fab    contains    Spustit kontrolu

Přihlašovací obrazovka nabízí dlaždice profilů k výběru
    [Tags]    smoke
    [Documentation]    v3.14: appka startuje anonymně – login overlay se otevírá
    ...    badgem "Přihlásit se". Vlastní nezávislá stránka, aby test ověřil
    ...    počáteční stav bez ovlivnění přihlášení sdílené stránky.
    [Teardown]    Close Page
    New Page    ${SITE_URL}
    Wait For Elements State    header h1    visible    timeout=20s
    Click    \#uzivatel-badge
    Wait For Elements State    \#login-dlazdice .dlazdice-uzivatel >> nth=0    visible    timeout=${CEKANI_PRIHLASENI}
    ${pocet}=    Get Element Count    \#login-dlazdice .dlazdice-uzivatel
    Should Be True    ${pocet} >= 1    Má se nabídnout aspoň jeden uživatelský profil
    ${existuje}=    Get Element Count    .dlazdice-uzivatel[data-uzivatel-id="${RF_TEST_USER_ID}"]
    Should Be Equal As Integers    ${existuje}    1
    ...    msg=Testovací profil RF_TEST_USER_ID se mezi dlaždicemi nenašel – je založený v UŽIVATELÍCH (a nastavil Suite Setup příznak testovacích profilů)?

Testovací profil je bez příznaku na přihlašovací obrazovce skrytý (vlastní kontext)
    [Tags]    ui    regrese
    [Documentation]    v3.60 (Index.html) + backend v3.49: profil „rf-…“ se běžnému
    ...    návštěvníkovi mezi dlaždicemi nezobrazí. Vlastní New Context = čistý
    ...    localStorage bez příznaku ze Suite Setup; Close Context CURRENT
    ...    vrátí Suite Setup kontext pro další testy.
    [Teardown]    Close Context    CURRENT
    New Context    viewport={'width': 1280, 'height': 900}
    New Page    ${SITE_URL}
    Wait For Elements State    header h1    visible    timeout=20s
    Click    \#uzivatel-badge
    Wait For Elements State    \#login-dlazdice .dlazdice-uzivatel >> nth=0    visible    timeout=${CEKANI_PRIHLASENI}
    ${testovaci}=    Get Element Count    .dlazdice-uzivatel[data-uzivatel-id^="rf-"]
    Should Be Equal As Integers    ${testovaci}    0
    ...    msg=Testovací profil je vidět i bez příznaku kr_testovaci_profily – veřejná přihlašovací obrazovka ho nemá ukazovat

Přepnutí na město s diakritikou načte jeho akce (regrese v3.65)
    [Tags]    regrese
    [Documentation]    v3.65 (Index.html): api() předávalo profil zakódovaný
    ...    dvakrát, takže každé město s diakritikou (Plzeň, Zlín, Třinec…)
    ...    ukazovalo na kulturniradar.cz 0 akcí i míst – od statického webu
    ...    (v3.15) až do 27. 10. 2026. Testy jely jen s Brnem. Dávka 8 (#34):
    ...    test projde prohledaná města s diakritikou a přímým dotazem na API
    ...    (parametr kóduje requests, správně) zjistí první, které má akce
    ...    viditelné v seznamu nebo stálá místa. Na něj přepne přes město
    ...    „nikdy neprohledáno“ (prázdný stav podle `data-stav`, ne textu)
    ...    a vyžaduje kartu akce nebo místa (chyba v3.65 postihla obojí).
    ...    Když žádné město s diakritikou podle API data nemá, test se
    ...    přeskočí (Skip If, stav dat); selže, jen když město data má
    ...    a appka je nezobrazí.
    ${puvodni}=    Get Property    \#profil-select    value
    ${diakritika}=    Evaluate JavaScript    \#profil-select
    ...    (el) => [...el.options].filter(o => /[^\x00-\x7F]/.test(o.value) && !o.text.includes('nikdy neprohledáno') && o.value !== el.value).map(o => o.value)
    ${prazdny}=    Evaluate JavaScript    \#profil-select
    ...    (el) => { const o = [...el.options].find(o => o.text.includes('nikdy neprohledáno') && o.value !== el.value); return o ? o.value : ''; }
    Skip If    not $diakritika or '${prazdny}' == ''
    ...    Chybí prohledané město s diakritikou nebo město „nikdy neprohledáno“ – test nemá co ověřit.
    ${mesto}=    První město s daty podle API    ${diakritika}
    Skip If    not $mesto
    ...    Žádné prohledané město s diakritikou (${diakritika}) dnes podle API nemá viditelné akce ani stálá místa – stav dat, ne chyba appky.
    Select Options By    \#profil-select    value    ${prazdny}
    Wait For Elements State    \#status[data-stav="neprohledano"]    visible    timeout=15s
    Select Options By    \#profil-select    value    ${mesto}
    Wait For Elements State    :is(.karta, .misto-karta) >> nth=0    visible    timeout=15s
    ...    message=Město ${mesto} má podle API akce nebo stálá místa, ale appka žádné neukázala – vrátilo se dvojité kódování profilu?
    # Návrat na původní profil (navazující testy s ním počítají), opět přes
    # prázdné město, ať je návrat pozorovatelný.
    Select Options By    \#profil-select    value    ${prazdny}
    Wait For Elements State    \#status[data-stav="neprohledano"]    visible    timeout=15s
    Select Options By    \#profil-select    value    ${puvodni}
    Wait For Elements State    .karta >> nth=0    visible    timeout=15s

Anonymní režim: appka funguje bez přihlášení a ★ vyžádá login (vlastní stránka)
    [Tags]    ui
    [Documentation]    v3.14: klíčový test nového chování (rozhodnutí 8. 8. 2026).
    ...    1) Appka se načte rovnou s kartami, BEZ přihlašovacího overlay.
    ...    2) Klik na ★ v anonymním stavu NEZAPÍŠE nic – místo toho otevře
    ...    login overlay s vysvětlením. Overlay jde zavřít "Pokračovat bez
    ...    přihlášení" a appka zůstává funkční.
    [Teardown]    Close Page
    New Page    ${SITE_URL}
    Wait For Elements State    header h1    visible    timeout=20s
    Wait For Elements State    .karta >> nth=0    visible    timeout=20s
    ${overlay_na_startu}=    Get Element Count    \#login-overlay:not(.skryto)
    Should Be Equal As Integers    ${overlay_na_startu}    0
    ...    msg=Appka má startovat anonymně – login overlay NESMÍ být na startu viditelný
    Click    .karta >> nth=0 >> .ikona-oznaceni.hvezda
    Wait For Elements State    \#login-overlay:not(.skryto)    visible    timeout=10s
    ${duvod}=    Get Text    \#login-duvod
    Should Contain    ${duvod}    přihlas    msg=Overlay má vysvětlit, PROČ se objevil (hláška s výzvou k přihlášení)
    Click    \#login-pokracovat-bez
    Wait For Elements State    \#login-overlay    hidden    timeout=5s
    Wait For Elements State    .karta >> nth=0    visible    timeout=5s

Špatný PIN zobrazí chybu a nepřihlásí (vlastní stránka)
    [Tags]    ui
    [Documentation]    Vlastní nezávislá stránka – viz dokumentace testu výš.
    ...    Záměrně syntakticky platný PIN (splňuje pinVypadaPlatne_, 4–8 znaků,
    ...    bez mezer), jen espere nesprávný, ať se otestuje SERVEROVÁ validace,
    ...    ne jen klientská. v3.14: overlay se otevírá badgem.
    [Teardown]    Close Page
    New Page    ${SITE_URL}
    Wait For Elements State    header h1    visible    timeout=20s
    Click    \#uzivatel-badge
    Wait For Elements State    \#login-dlazdice .dlazdice-uzivatel >> nth=0    visible    timeout=${CEKANI_PRIHLASENI}
    Click    .dlazdice-uzivatel[data-uzivatel-id="${RF_TEST_USER_ID}"]
    Wait For Elements State    \#login-pin-sekce.zobrazit    visible    timeout=5s
    Fill Text    \#login-pin    0000000
    Click    \#login-potvrdit
    Wait For Elements State    \#login-chyba    visible    timeout=10s
    ${chyba}=    Get Text    \#login-chyba
    Should Not Be Empty    ${chyba}
    ${stale_prihlasovaci}=    Get Element Count    \#login-overlay:not(.skryto)
    Should Be Equal As Integers    ${stale_prihlasovaci}    1
    ...    msg=Po špatném PINu appka NESMÍ přihlásit – overlay musí zůstat viditelný

Odhlášení vrátí appku do anonymního režimu (vlastní stránka)
    [Tags]    regrese
    [Documentation]    Regresní pojistka na bug ze 7. 8. 2026 (location.reload()
    ...    v sandboxovaném iframu → prázdná stránka) + v3.14 chování: po
    ...    odhlášení se appka vrací do FUNKČNÍHO anonymního režimu (karty
    ...    viditelné, badge zpět na "Přihlásit se"), žádný vynucený login.
    [Teardown]    Close Page
    New Page    ${SITE_URL}
    Wait For Elements State    header h1    visible    timeout=20s
    Přihlásit se do radaru    ${RF_TEST_USER_ID}    ${RF_TEST_PIN}
    Click    \#uzivatel-badge
    Wait For Elements State    \#filtry-dialog.open    visible    timeout=5s
    Click    \#filtry-odhlasit
    Wait For Elements State    .karta >> nth=0    visible    timeout=15s
    ${overlay}=    Get Element Count    \#login-overlay:not(.skryto)
    Should Be Equal As Integers    ${overlay}    0
    ...    msg=Po odhlášení má appka zůstat funkční anonymně, ne vynucovat login
    ${badge}=    Get Text    \#uzivatel-badge
    Should Contain    ${badge}    Přihlásit    msg=Badge se má vrátit na "Přihlásit se"

Profil: dialog obsahuje osobní filtry a tlačítko Najít akce pro mě (bez spuštění)
    [Tags]    ui
    [Documentation]    Jen existence prvků a otevření/zavření dialogu – NEKLIKÁME
    ...    na "Najít akce pro mě", protože by to spustilo skutečné (placené)
    ...    AI hledání. Stejný princip jako u FABu níž. v3.33 (krok E): i prvky
    ...    sekce Notifikace.
    Click    \#uzivatel-badge
    Wait For Elements State    \#filtry-dialog.open    visible    timeout=5s
    Get Element    \#filtry-kategorie
    Get Element    \#filtry-dojezd
    Get Element    \#filtry-hledat
    Get Element    \#notif-kanal-email
    Get Element    \#notif-kanal-ntfy
    Get Element    \#notif-frekvence
    Click    \#filtry-zavrit
    Wait For Elements State    \#filtry-dialog.open    detached    timeout=5s

Notifikace: zaškrtnutí kanálu ukáže/schová příslušnou oblast (bez uložení)
    [Tags]    notifikace
    [Documentation]    v3.33 (krok E): čistě klientská interakce
    ...    (prekreslitNotifOblasti_), žádné volání serveru – bezpečné bez
    ...    ohledu na produkční data, nezávisle na stavu, ve kterém dialog
    ...    otevřením zastihne (jiný test mohl kanál nechat zaškrtnutý).
    Click    \#uzivatel-badge
    Wait For Elements State    \#filtry-dialog.open    visible    timeout=5s
    ${stav_email}=    Get Checkbox State    \#notif-kanal-email
    IF    ${stav_email}    Click    \#notif-kanal-email
    ${stav_ntfy}=    Get Checkbox State    \#notif-kanal-ntfy
    IF    ${stav_ntfy}    Click    \#notif-kanal-ntfy
    Wait For Elements State    \#notif-email-oblast    hidden    timeout=3s
    Wait For Elements State    \#notif-ntfy-oblast    hidden    timeout=3s

    Click    \#notif-kanal-ntfy
    Wait For Elements State    \#notif-ntfy-oblast    visible    timeout=3s
    Click    \#notif-kanal-ntfy
    Wait For Elements State    \#notif-ntfy-oblast    hidden    timeout=3s

    Click    \#notif-kanal-email
    Wait For Elements State    \#notif-email-oblast    visible    timeout=3s
    Click    \#notif-kanal-email
    Wait For Elements State    \#notif-email-oblast    hidden    timeout=3s
    Click    \#filtry-zavrit
    Wait For Elements State    \#filtry-dialog.open    detached    timeout=5s

Notifikace: neplatný stav (e-mail zaškrtnutý bez adresy) zobrazí inline chybu, dialog zůstane otevřený
    [Tags]    notifikace
    [Documentation]    v3.33 (krok E): validovatNotifikaceKlient_ musí odchytit
    ...    chybu PŘED voláním serveru – žádný zápis do produkčních dat,
    ...    bezpečné spustit kdykoli.
    Click    \#uzivatel-badge
    Wait For Elements State    \#filtry-dialog.open    visible    timeout=5s
    ${stav_ntfy}=    Get Checkbox State    \#notif-kanal-ntfy
    IF    ${stav_ntfy}    Click    \#notif-kanal-ntfy
    ${stav_email}=    Get Checkbox State    \#notif-kanal-email
    IF    not ${stav_email}    Click    \#notif-kanal-email
    Fill Text    \#notif-email    neplatna-adresa
    Click    \#filtry-ulozit
    Wait For Elements State    \#filtry-chyba    visible    timeout=3s
    ${chyba}=    Get Text    \#filtry-chyba
    Should Contain    ${chyba}    e-mailovou adresu
    ${stale_otevreny}=    Get Element Count    \#filtry-dialog.open
    Should Be Equal As Integers    ${stale_otevreny}    1
    ...    msg=Po neplatném stavu má dialog zůstat otevřený, ne se tvářit jako úspěch
    Click    \#notif-kanal-email
    Click    \#filtry-zavrit
    Wait For Elements State    \#filtry-dialog.open    detached    timeout=5s

Notifikace: vygenerování ntfy tématu, uložení a znovunačtení po přihlášení (plný cyklus s návratem)
    [Tags]    notifikace    zapis
    [Documentation]    v3.33 (krok E): jediný test, co skutečně zapisuje do
    ...    sloupce Notifikace testovacího profilu (RF_TEST_USER_ID) – proto
    ...    plný cyklus s návratem na konci, stejný princip jako
    ...    plný cyklus ★/✓ testů výš (ne holý zápis bez úklidu). Rotace
    ...    ntfy tématu samotná je bezstavová/nedestruktivní, tu bezpečně
    ...    provést bez návratu. Dávka 6 (#34): při selhání teardown vrátí
    ...    stránku do výchozího stavu a vypne kanál ntfy na serveru, ať
    ...    pád uprostřed cyklu nezanechá zapnutý kanál s tématem.
    [Teardown]    Vrátit notifikace testovacího profilu po selhání
    Click    \#uzivatel-badge
    Wait For Elements State    \#filtry-dialog.open    visible    timeout=5s

    ${stav_ntfy}=    Get Checkbox State    \#notif-kanal-ntfy
    IF    not ${stav_ntfy}    Click    \#notif-kanal-ntfy

    # v3.33 RF fix (21. 8. 2026): účet může už mít téma z dřívějška
    # (kanál vypnutí téma nemaže, viz apiVygenerovatNtfyTema_) – test
    # proto nesmí předpokládat konkrétní podstav, jen klikne na to
    # tlačítko, které je zrovna zobrazené (generovat, nebo rotovat).
    # 28. 10. 2026 (issue #33): odkaz obsahuje ntfy téma profilu (kdo ho zná,
    # může číst jeho notifikace). Get Attribute i přiřazení proměnné by hodnotu
    # zapsaly do logu, proto Log Level NONE; aserce až po obnovení úrovně
    # a bez hodnot ve zprávě (chybové zprávy se zapisují vždy). IF podmínky
    # přes $proměnnou, ne ${proměnnou}, ať se hodnota nedostane do textu podmínky.
    ${puvodni_uroven}=    Set Log Level    NONE
    TRY
        ${ma_tema}=    Get Style    \#notif-ntfy-s-tematem    display
        IF    $ma_tema != 'none'
            ${odkaz_pred}=    Get Attribute    \#notif-ntfy-odkaz    href
            Click    \#notif-ntfy-rotovat
        ELSE
            ${odkaz_pred}=    Set Variable    ${EMPTY}
            Wait For Elements State    \#notif-ntfy-bez-tematu    visible    timeout=3s
            Click    \#notif-ntfy-generovat
        END
    # v3.33 RF fix (21. 8. 2026): oba tlačítka se disablují/re-enablují
    # SPOLEČNĚ v témže try/finally (viz vygenerovatNtfyTema_ v Index.html),
    # bez ohledu na to, které z nich spustilo volání – čekání na
    # #notif-ntfy-rotovat:not([disabled]) je proto spolehlivý signál
    # dokončení async volání v OBOU větvích, ne jen v té rotační. Dřívější
    # verze čekala jen na viditelnost #notif-ntfy-s-tematem, což je
    # v rotační větvi splněné OKAMŽITĚ (téma tam už bylo PŘED kliknutím) –
    # test tak mohl projít i s ještě neproběhlým voláním na serveru
    # (přesně tohle způsobilo rozdílnou hodnotu tématu mezi RF logem
    # a ručním ověřením v Sheetu 21. 8. 2026).
        Wait For Elements State    \#notif-ntfy-rotovat:not([disabled])    visible    timeout=${CEKANI_ZAPIS}
        Wait For Elements State    \#notif-ntfy-s-tematem    visible    timeout=${CEKANI_ZAPIS}
        ${odkaz}=    Get Attribute    \#notif-ntfy-odkaz    href
        ${tvar_ok}=    Evaluate    $odkaz.startswith('https://ntfy.sh/radar-')
        ${rotovano}=    Evaluate    $odkaz_pred == '' or $odkaz != $odkaz_pred
    FINALLY
        Set Log Level    ${puvodni_uroven}
    END
    Should Be True    ${tvar_ok}
    ...    msg=Odkaz na ntfy téma nemá tvar https://ntfy.sh/radar-… (hodnota se kvůli tajnosti nevypisuje)
    Should Be True    ${rotovano}
    ...    msg=Rotace měla vygenerovat NOVÉ téma, ne zachovat staré (hodnoty se kvůli tajnosti nevypisují)

    Click    \#filtry-ulozit
    Wait For Elements State    \#filtry-dialog.open    detached    timeout=${CEKANI_ZAPIS}

    # Reload + nové přihlášení – ověří, že se stav skutečně načetl ZE SERVERU
    # (apiPrihlaseniUzivatele_ → notifikace → sestavPrihlasenehoUzivatele_),
    # ne jen z JS proměnné přežívající z předchozího kroku.
    Reload
    Wait For Elements State    header h1    visible    timeout=20s
    Přihlásit se do radaru    ${RF_TEST_USER_ID}    ${RF_TEST_PIN}
    Wait For Elements State    .karta >> nth=0    visible    timeout=20s
    Click    \#uzivatel-badge
    Wait For Elements State    \#filtry-dialog.open    visible    timeout=5s
    ${stav_po_loginu}=    Get Checkbox State    \#notif-kanal-ntfy
    Should Be True    ${stav_po_loginu}
    ...    msg=Po znovupřihlášení má být kanál ntfy zaškrtnutý podle uloženého stavu ze serveru
    Wait For Elements State    \#notif-ntfy-s-tematem    visible    timeout=5s

    # Návrat do původního (vypnutého) stavu, ať test nenechá testovací
    # profil trvale se zapnutými notifikacemi.
    Click    \#notif-kanal-ntfy
    Click    \#filtry-ulozit
    Wait For Elements State    \#filtry-dialog.open    detached    timeout=${CEKANI_ZAPIS}

Přepínač profilů nabízí všechny profily z meta API
    [Tags]    ui
    [Documentation]    Dávka 9 (AUDIT-SOULADU-TESTU): dřív stačila jedna volba z 32.
    ...    Teď se množina hodnot voleb (`value` = název profilu) musí rovnat
    ...    množině profilů z `?api=meta`, takže chybí-li profil (třeba s diakritikou),
    ...    test spadne. Meta API je veřejné a nic netajného nenese.
    ${meta}=    Načíst meta z API
    ${ocekavane}=    Evaluate    sorted(p['profil'] for p in $meta['profily'])
    Should Not Be Empty    ${ocekavane}    Meta nevrací žádný profil
    Wait For Elements State    \#profil-select option >> nth=0    attached    timeout=15s
    ${volby}=    Evaluate JavaScript    \#profil-select
    ...    (el) => [...el.options].map(o => o.value).sort()
    Should Be Equal    ${{ list($volby) }}    ${ocekavane}
    ...    msg=Volby přepínače profilů se neshodují s profily z ?api=meta

Opakované přepnutí profilu v dropdownu nerozbije appku (regrese v3.12)
    [Tags]    regrese
    [Documentation]    v3.56 (testovací dluh, krok 1 auditu): statický
    ...    #status se mazal z DOM při prvním úspěšném vykreslení
    ...    (renderAkce() čistí #main) – každé DALŠÍ volání nactiAkce
    ...    (přepnutí profilu) narazilo na getElementById('status')
    ...    vracející null a tiše spadlo PŘED try blokem (nepřevzatý
    ...    async reject, žádná viditelná chyba) – appka na druhé a další
    ...    přepnutí přestala reagovat. Oprava (5. 8. 2026): zobrazitStatus_
    ...    element znovu vytvoří, pokud chybí. Test přepne postupně přes
    ...    víc profilů (bug se projevil až na DRUHÉM a dalším volání).
    ...    27. 10. 2026: test dřív po přepnutí čekal jen na viditelnou
    ...    kartu, což splnily ještě STARÉ karty – bug z v3.12 by tedy
    ...    nezachytil (staré karty zůstaly) a navíc nechával běžet
    ...    překrývající se požadavky, které mohly rozbít další testy (viz
    ...    Index.html v3.61). Teď střídá původní profil s městem bez akcí
    ...    („nikdy neprohledáno“), takže každý přechod je pozorovatelný
    ...    (0 karet ↔ karty) a čeká na dokončení načtení: kdyby se bug
    ...    vrátil, druhé a další přepnutí by timeoutovalo.
    ${puvodni}=    Get Property    \#profil-select    value
    ${prazdny}=    Evaluate JavaScript    \#profil-select
    ...    (el) => { const o = [...el.options].find(o => o.text.includes('nikdy neprohledáno') && o.value !== el.value); return o ? o.value : ''; }
    Skip If    '${prazdny}' == ''
    ...    Žádné město „nikdy neprohledáno“ k dispozici – test nemá co ověřit v tomto běhu.
    FOR    ${i}    IN RANGE    2
        Select Options By    \#profil-select    value    ${prazdny}
        Wait For Elements State    \#status[data-stav="neprohledano"]    visible    timeout=15s
        ${karet}=    Get Element Count    .karta
        Should Be Equal As Integers    ${karet}    0
        ...    msg=Po přepnutí na město bez akcí zůstaly na stránce karty (${karet}) – nepřekreslilo se?
        # Návrat na původní profil (navazující testy s ním počítají) –
        # z 0 karet zpět na karty = skutečné nové načtení.
        Select Options By    \#profil-select    value    ${puvodni}
        Wait For Elements State    .karta >> nth=0    visible    timeout=15s
    END

Kategorie chipy odpovídají kategoriím z meta API a mají data-kat
    [Tags]    ui
    [Documentation]    Dávka 9 (AUDIT-SOULADU-TESTU): dřív stačilo `.chip` ≥ 4 (počítaly
    ...    se i chipy typů míst). Teď se v `#kat-chips` čeká na chip „Vše“ a seznam
    ...    `data-kat` musí být „Vše“ plus přesně kategorie z `?api=meta` ve stejném pořadí.
    ${meta}=    Načíst meta z API
    Wait For Elements State    \#kat-chips .chip[data-kat="Vše"]    visible    timeout=15s
    ${chipy}=    Evaluate JavaScript    \#kat-chips
    ...    (el) => [...el.querySelectorAll('.chip')].map(c => c.dataset.kat)
    ${ocekavane}=    Evaluate    ['Vše'] + list($meta['kategorie'])
    Should Be Equal    ${{ list($chipy) }}    ${ocekavane}
    ...    msg=Chipy v #kat-chips se neshodují s „Vše“ + kategorie z ?api=meta

Karty akcí se načetly a hlavičky dnů jsou česká data
    [Tags]    smoke    regrese
    [Documentation]    Regresní test bugu v3.2–3.3 přímo v UI:
    ...                den-hlavicka nesmí být „46156“ ani „FRI AUG 07…“.
    ...                Od v3.3 frontendu je povolena i jediná nedatumová
    ...                hlavička: sekce „Probíhá / dlouhodobé“.
    Wait For Elements State    .karta >> nth=0    visible    timeout=15s
    ${karty}=    Get Element Count    .karta
    Should Be True    ${karty} >= 1
    # v3.13→oprava: .den-hlavicka se používá i pro hlavičky TYPŮ stálých míst
    # (renderMista, zobrazují se jen když má profil 2+ typů – proto test dlouho
    # procházel a spadl až s příchodem druhého typu „aquapark" v Brně).
    # :not() vyloučí hlavičky uvnitř #mista-sekce, zůstanou jen denní hlavičky akcí.
    ${hlavicky}=    Get Elements    .den-hlavicka:not(#mista-sekce .den-hlavicka)
    FOR    ${h}    IN    @{hlavicky}
        ${text}=    Get Text    ${h}
        # Get Text vrací text po CSS text-transform (uppercase) → srovnávat necitlivě
        IF    $text.upper().strip() == $PROBIHA_LABEL.upper()
            CONTINUE
        END
        Should Match Regexp    ${text}    ${DATUM_RE}
        ...    msg=Hlavička dne „${text}“ není české datum
    END

Dlouhodobé akce nevytvářejí hlavičky s minulým datem
    [Tags]    regrese
    [Documentation]    Regrese v3.3 frontendu: akce začínající v minulosti
    ...                (např. celoléto běžící série) se řadí do sekce
    ...                „Probíhá / dlouhodobé“, která je vždy úplně první —
    ...                žádná datumová hlavička nesmí být starší než dnešek.
    # v3.13→oprava: vyloučit hlavičky typů stálých míst – viz test výš.
    ${hlavicky}=    Get Elements    .den-hlavicka:not(#mista-sekce .den-hlavicka)
    ${i}=    Set Variable    ${0}
    FOR    ${h}    IN    @{hlavicky}
        ${text}=    Get Text    ${h}
        IF    $text.upper().strip() == $PROBIHA_LABEL.upper()
            Should Be Equal As Integers    ${i}    0
            ...    msg=Sekce „Probíhá / dlouhodobé“ musí být první hlavička
        ELSE
            Should Be True
            ...    datetime.datetime.strptime($text.replace(' ', ''), '%d.%m.%Y').date() >= datetime.date.today()
            ...    msg=Denní hlavička „${text}“ je v minulosti
        END
        ${i}=    Evaluate    ${i} + 1
    END

Filtr kategorie omezí karty a Vše je vrátí
    [Tags]    filtr
    [Documentation]    v3.10: selektor zúžen na \#kat-chips – od chipů typů
    ...    stálých míst (které mají vlastní tlačítko „Vše") jinak nastává
    ...    strict-mode kolize (dva prvky s textem „Vše" na stránce).
    ...    Kategorie se bere z chipů (`data-kat`), ne natvrdo: profil nemusí mít
    ...    žádné koncerty.
    ${kategorie}=    Kategorie ve filtru
    Skip If    not $kategorie    V datech profilu není žádná kategorie – test nemá co ověřit v tomto běhu.
    ${vsech}=    Get Element Count    .karta
    Click    \#kat-chips .chip[data-kat="${kategorie}[0]"]
    Wait For Elements State    .karta >> nth=0    visible    timeout=5s
    ${filtrovanych}=    Get Element Count    .karta
    Should Be True    ${vsech} >= ${filtrovanych} >= 1
    ...    Kategorie ${kategorie}[0] je mezi chipy, má mít aspoň jednu kartu a nejvýš ${vsech} (je ${filtrovanych})
    Click    \#kat-chips .chip[data-kat="Vše"]
    ${zpet}=    Get Element Count    .karta
    Should Be Equal As Integers    ${zpet}    ${vsech}

Druhá úroveň filtru (podkategorie) se zobrazí a zase skryje podle hlavní kategorie
    [Tags]    filtr
    [Documentation]    v3.50: \#podkat-chips je prázdný, dokud není vybraná
    ...    žádná hlavní kategorie ("Vše"); po výběru kategorie kontejner
    ...    zůstane funkční (nespadne), i když aktuální produkční data ještě
    ...    nemají žádnou platnou podkategorii (staré akce čekají na
    ...    re-kontrolu AI s novým promptem, viz BACKLOG.md) – test proto
    ...    neověřuje KONKRÉTNÍ počet chipů po výběru kategorie, jen že se
    ...    kontejner chová správně (prázdný bez výběru, zase prázdný po
    ...    návratu na "Vše"). Kategorie se bere z chipů (`data-kat`).
    ${kategorie}=    Kategorie ve filtru
    Skip If    not $kategorie    V datech profilu není žádná kategorie – test nemá co ověřit v tomto běhu.
    Click    \#kat-chips .chip[data-kat="Vše"]
    Get Element Count    \#podkat-chips .chip    ==    0
    ...    message=Bez vybrané hlavní kategorie žádné podkategorie-chipy
    Click    \#kat-chips .chip[data-kat="${kategorie}[0]"]
    Wait For Elements State    .karta >> nth=0    visible    timeout=5s
    Click    \#kat-chips .chip[data-kat="Vše"]
    Wait For Elements State    .karta >> nth=0    visible    timeout=5s
    Get Element Count    \#podkat-chips .chip    ==    0
    ...    message=Po návratu na Vše se podkategorie-chipy zase vyprázdní

Klik na podkategorii-chip skutečně zúží seznam karet
    [Tags]    filtr
    [Documentation]    v3.56 (testovací dluh, krok 3 auditu): test výš
    ...    ověřuje jen strukturální chování #podkat-chips (prázdný/plný
    ...    kontejner), ne že klik na konkrétní podkategorii skutečně
    ...    zúží seznam karet. Dávka 8 (#34): dvojice kategorie a podkategorie
    ...    není natvrdo (dřív „festivaly“ a „dětský“, data jednoho města),
    ...    vybírá se podle DAT před kliknutím na podkategorii: po zapnutí
    ...    kategorie se spočítají karty a u každého podkategorie-chipu karty,
    ...    které tu podkategorii mají v `data-podkat` (Index.html v3.68).
    ...    Bere se první dvojice, kde 1 <= očekávaný počet < počet karet
    ...    kategorie; žádná taková = Skip If (stav dat, ne chování filtru).
    ...    Po kliknutí musí karet být přesně očekávaný počet, druhý klik
    ...    vrátí počet kategorie. O SKIPu tak filtr nikdy nerozhoduje.
    ...    Podkategorie i kategorie se vrací na „Vše“ ve FINALLY.
    ${kategorie}=    Kategorie ve filtru
    Skip If    not $kategorie    V datech profilu není žádná kategorie – test nemá co ověřit v tomto běhu.
    TRY
        ${dvojice}=    Najít dvojici kategorie a podkategorie podle dat    ${kategorie}
        Skip If    not $dvojice
        ...    Žádná podkategorie dnes podle data-podkat nepokrývá jen část karet své kategorie – stav dat, test nemá co ověřit.
        VAR    ${chip}=    \#podkat-chips .chip[data-kat="${dvojice}[podkat]"]
        Click    ${chip}
        Wait For Elements State    ${chip}.active    visible    timeout=5s
        Get Element Count    .karta    ==    ${dvojice}[ocekavany]
        ...    message=Podkategorie ${dvojice}[podkat] v kategorii ${dvojice}[kat] má podle data-podkat ${dvojice}[ocekavany] karet z ${dvojice}[pocet_kategorie], filtr ukázal jiný počet
        Click    ${chip}
        Wait For Elements State    ${chip}.active    detached    timeout=5s
        Get Element Count    .karta    ==    ${dvojice}[pocet_kategorie]
        ...    message=Druhý klik (toggle off podkategorie ${dvojice}[podkat]) se měl vrátit na ${dvojice}[pocet_kategorie] karet kategorie ${dvojice}[kat]
    FINALLY
        # Úklid i při SKIPu a pádu: zapnuté podkategorie vypnout (ukládají se
        # do localStorage profilu) a filtr kategorií zpět na „Vše“.
        Evaluate JavaScript    \#podkat-chips
        ...    (el) => el.querySelectorAll('.chip.active').forEach((c) => c.click())
        Click    \#kat-chips .chip[data-kat="Vše"]
        Wait For Elements State    .karta >> nth=0    visible    timeout=5s
    END

Každá karta stálého místa nese klíč data-misto
    [Tags]    ui
    [Documentation]    v3.64: každá karta stálého místa nese data-misto
    ...    („název|obec“, audit selektorů D), ať jde konkrétní místo vybrat
    ...    strukturálně, ne podle textu nebo pořadí.
    Wait For Elements State    \#mista-sekce .misto-karta >> nth=0    visible    timeout=15s
    ${mist}=    Get Element Count    .misto-karta
    Should Be True    ${mist} >= 1
    ${bez_klice}=    Get Element Count    .misto-karta:not([data-misto])
    Should Be Equal As Integers    ${bez_klice}    0
    ...    msg=Některé karty stálých míst nemají data-misto

Karta má odkaz Do kalendáře
    [Tags]    ui
    [Documentation]    v3.10: 📅 Do kalendáře je čistě klientský odkaz (Google
    ...    Calendar šablonová URL) – žádné volání serveru, bezpečné otevřít i
    ...    kliknout by bylo bezpečné, ale stačí ověřit existenci a text odkazu.
    ...    v3.64: strukturálně přes data-akce (audit selektorů E) a cíl odkazu,
    ...    ne jen podle českého textu.
    ${odkaz}=    Set Variable    .karta >> nth=0 >> .btn-url[data-akce="kalendar"]
    Get Element Count    ${odkaz}    ==    1
    ${href}=    Get Attribute    ${odkaz}    href
    Should Start With    ${href}    https://calendar.google.com/calendar/render?
    Get Text    ${odkaz}    contains    Do kalendáře

Karta má tlačítko Sdílet
    [Tags]    ui
    [Documentation]    v3.13: existence tlačítka „📤 Sdílet". NEKLIKÁME –
    ...    navigator.share/clipboard uvnitř sandboxovaného iframe se v headless
    ...    testovacím prohlížeči chová nedeterministicky (může otevřít systémový
    ...    dialog nebo tiše selhat na oprávněních); existence prvku je vše, co
    ...    tady chceme spolehlivě ověřit. v3.64: přes data-akce="sdilet".
    Get Element Count    .karta >> nth=0 >> button.btn-url[data-akce="sdilet"]    ==    1

Tlačítko Sdílet výběr existuje
    [Tags]    ui
    [Documentation]    v3.20: existence tlačítka „📤 Sdílet výběr" vedle
    ...    ★ Oblíbené / ✓ Navštívené. NEKLIKÁME – stejný důvod jako u tlačítka
    ...    Sdílet na kartě výše (nedeterministické Web Share/clipboard chování
    ...    v headless prohlížeči).
    ${text}=    Get Text    \#btn-sdilet-vyber
    Should Contain    ${text}    Sdílet výběr

Karta má odkaz Mapa
    [Tags]    ui
    [Documentation]    v3.13: 📍 Mapa je čistě klientský odkaz (Google Maps
    ...    URL schéma, žádný API klíč) – existence a text stačí ověřit stejně
    ...    jako u Do kalendáře. v3.64: přes data-akce="mapa" a cíl odkazu.
    ${odkaz}=    Set Variable    .karta >> nth=0 >> .btn-url[data-akce="mapa"]
    Get Element Count    ${odkaz}    ==    1
    ${href}=    Get Attribute    ${odkaz}    href
    Should Start With    ${href}    https://www.google.com/maps/search/?api=1&query=

Políčko počasí se zobrazuje správně
    [Tags]    ui
    [Documentation]    v3.25: ověřuje, že políčko počasí u karty akce má
    ...    SPRÁVNÝ typ obsahu, ne jen že appka nespadla – buď ikona+teplota
    ...    (stav OK, případně CHYBA se zachovanou hodnotou – viz
    ...    pocasiZobrazeni_ v Index.html), nebo viditelné tlumené „N/A“
    ...    (stav NA, případně CHYBA bez hodnoty). Selektory zúžené na
    ...    \#.karta stejně jako u chipů (viz „Filtr kategorie…“ výš a
    ...    SKILL.md sekce 2 – kolize obecných tříd). Data v POČASÍ listu
    ...    jsou nedeterministická (závisí na tom, které akce má trigger
    ...    zrovna spočítané) – pokud se nenajde ani jeden ze dvou stavů,
    ...    test se přeskočí, ne padá.
    Wait For Elements State    .karta >> nth=0    visible    timeout=15s
    ${ok_pocet}=    Get Element Count    .karta .pocasi-ok
    ${na_pocet}=    Get Element Count    .karta .pocasi-na
    Skip If    ${ok_pocet} == 0 and ${na_pocet} == 0
    ...    Žádná karta nemá viditelné políčko počasí (ani .pocasi-ok, ani .pocasi-na) – POČASÍ list nejspíš zatím nemá data pro žádnou zobrazenou akci
    IF    ${ok_pocet} > 0
        ${text}=    Get Text    .karta .pocasi-ok >> nth=0
        Should Contain    ${text}    °C
        ...    msg=Stav OK: políčko počasí „${text}“ neobsahuje teplotu (°C) – formát pocasiZobrazeni_ neodpovídá
        Should Not Be Equal    ${text}    N/A
        ...    msg=Stav OK: políčko počasí zobrazuje N/A, i když má třídu pocasi-ok – neshoda mezi stavem a obsahem
    END
    IF    ${na_pocet} > 0
        ${text}=    Get Text    .karta .pocasi-na >> nth=0
        Should Be Equal    ${text}    N/A
        ...    msg=Stav N/A: text políčka „${text}“ neodpovídá očekávanému „N/A“
        Get Style    .karta .pocasi-na >> nth=0    key=opacity    assertion_operator=<    assertion_expected=1
        ...    message=Stav N/A: políčko nemá tlumený styl (opacity >= 1) – vizuálně by nemělo splývat s běžnou ikonou počasí
    END

Chip typu stálého místa zúží seznam (pokud profil má 2+ typů)
    [Tags]    filtr
    [Documentation]    v3.10: chipy typů se vykreslí jen když má profil 2+
    ...    různé typy míst (viz Index.html renderMista – chip „Vše" + 1 typ by
    ...    byl k ničemu). Pokud aktuální data profilu tuto podmínku nesplňují,
    ...    test se označí jako SKIP, protože v daném běhu nemá co ověřovat. 
    ...    Nejde o skrývání nejistoty o kódu, ale o datovou precondition, 
    ...    která se podle množství typů míst může den ze dne měnit. 
    ...    Klik na chip je čistě klientský filtr, bez zápisu – bezpečné pro CI.
    
    Wait For Elements State    .misto-karta >> nth=0  visible
    ${pocet_chipu}=    Get Element Count    \#mista-sekce .chip
    
    Skip If    ${pocet_chipu} < 2
        ...    Profil má aktuálně jen ${pocet_chipu} chip(y) typů míst (0 nebo 1 typ celkem) – chipy filtru se korektně nevykreslují, test nemá co ověřit v tomto běhu.
    
    ${vsech}=    Get Element Count    .misto-karta
    # v3.64 (audit selektorů F): první konkrétní typ přes data-typ, ne „druhý chip“
    Click    \#mista-sekce .chip[data-typ]:not([data-typ=""]) >> nth=0
    # čekání přes opakovanou aserci počtu, ne fixní Sleep
    Get Element Count    .misto-karta    <    ${vsech}
    ...    message=Filtr typu místa nezúžil seznam (počet míst zůstal ${vsech})
    ${filtrovanych}=    Get Element Count    .misto-karta
    Should Be True    ${filtrovanych} >= 1
        ...    msg=Vybraný typ místa by měl mít aspoň jedno místo (jinak by se chip nevykreslil)

    Click    \#mista-sekce .chip[data-typ=""]
    Get Element Count    .misto-karta    ==    ${vsech}
    ...    message=Návrat na „Vše“ nevrátil původní počet míst ${vsech}


Každá karta akce má ikonu Oblíbené a ikonu Navštívené
    [Tags]    ui
    [Documentation]    v3.9: jen existence prvků – NEKLIKÁME na ikony (☆/○), protože
    ...                klik zapisuje do produkčního listu OZNAČENÍ. Bezpečné pro
    ...                automatický nedělní běh, protože nic nemutuje.
    ...                Dávka 9 (AUDIT-SOULADU-TESTU): nejdřív se čeká na kartu (jinak
    ...                `0 != 1` i při jen pomalém načtení) a kontroluje se každá karta,
    ...                ne jen první. Počet ikon se navíc rovná počtu karet, takže
    ...                neprojde ani karta s ikonou dvakrát (podle AI revize, #92).
    Wait For Elements State    .karta >> nth=0    visible    timeout=15s
    ${karet}=    Get Element Count    .karta
    ${bez_hvezdy}=    Get Element Count    .karta:not(:has(.ikona-oznaceni.hvezda))
    ${bez_fajfky}=    Get Element Count    .karta:not(:has(.ikona-oznaceni.fajfka))
    Should Be Equal As Integers    ${bez_hvezdy}    0
    ...    msg=Z ${karet} karet nemá ikonu ★ aspoň jedna
    Should Be Equal As Integers    ${bez_fajfky}    0
    ...    msg=Z ${karet} karet nemá ikonu ✓ aspoň jedna
    Get Element Count    .karta .ikona-oznaceni.hvezda    ==    ${karet}
    ...    message=Ikon ★ má být přesně tolik jako karet (${karet}), jinak má některá karta ikonu dvakrát
    Get Element Count    .karta .ikona-oznaceni.fajfka    ==    ${karet}
    ...    message=Ikon ✓ má být přesně tolik jako karet (${karet}), jinak má některá karta ikonu dvakrát

Chip Oblíbené filtruje bez zápisu do tabulky
    [Tags]    filtr
    [Documentation]    Klik na CHIP (ne na ikonu karty!) je čistě klientský filtr –
    ...                nevolá apiToggle, nic nezapisuje. Bezpečné pro CI.
    ${vsech}=    Get Element Count    .karta
    Ověřit filtr chipu a návrat    \#chip-oblibene    ${vsech}    hvezda

Chip Neověřeno filtruje bez zápisu do tabulky
    [Tags]    filtr
    [Documentation]    v3.27: stejný vzor jako „Chip Oblíbené" – čistě klientský
    ...                filtr nad už načtenými daty, žádné volání apiToggle/apiRun.
    ...                Bezpečné pro CI i když profil aktuálně nemá žádnou
    ...                neověřenou akci (pak stačí prázdný stav).
    ${vsech}=    Get Element Count    .karta
    Ověřit filtr chipu a návrat    \#chip-neoverene    ${vsech}

Označení ★ se skutečně promítne do filtru „★ Oblíbené" (integrace, ne jen zápis)
    [Tags]    zapis
    [Documentation]    Rozdíl oproti „★ Oblíbené: lze označit i odznačit": tam
    ...    jsme ověřovali jen že SE ZAPÍŠE (ikona + reload). Tady ověřujeme, že
    ...    dvě samostatně postavené funkce (toggle a chip-filtr) spolu SKUTEČNĚ
    ...    spolupracují – konkrétní akce po označení musí být vidět přesně ve
    ...    filtrovaném seznamu, ne jen mít správnou ikonu.
    ...    PÍŠE do produkčního OZNAČENÍ – [Teardown] vrací původní stav.
    [Teardown]    Run Keyword And Ignore Error
    ...    Vrátit ikonu zapamatované karty    hvezda
    Zapamatovat id první karty
    Zapamatovat původní stav ikony    hvezda
    ${ocekavano}=    Evaluate    not ${PUVODNI_STAV}

    Click    .karta[data-id="${ID_KARTY}"] >> .ikona-oznaceni.hvezda
    Wait For Elements State
    ...    .karta[data-id="${ID_KARTY}"] >> .ikona-oznaceni.hvezda:not(.ukladani)
    ...    visible    timeout=${CEKANI_ZAPIS}

    Click    \#chip-oblibene
    Sleep    300ms
    ${pritomna}=    Get Element Count    .karta[data-id="${ID_KARTY}"]
    IF    ${ocekavano}
        Should Be True    ${pritomna} >= 1
        ...    msg=Po označení by karta měla být vidět ve filtru „★ Oblíbené"
    ELSE
        Should Be Equal As Integers    ${pritomna}    0
        ...    msg=Po odznačení by karta NEMĚLA být ve filtru „★ Oblíbené"
    END

    Click    \#chip-oblibene
    Sleep    300ms
    Click    .karta[data-id="${ID_KARTY}"] >> .ikona-oznaceni.hvezda
    Wait For Elements State
    ...    .karta[data-id="${ID_KARTY}"] >> .ikona-oznaceni.hvezda:not(.ukladani)
    ...    visible    timeout=${CEKANI_ZAPIS}
    Ikona karty má být    ${ID_KARTY}    hvezda    ${PUVODNI_STAV}
    ...    msg=Po návratu na „Vše" a druhém přepnutí se nepodržel původní stav

★ Oblíbené: lze označit i odznačit (obojí ověřeno reloadem)
    [Tags]    zapis
    [Documentation]    Plný cyklus pro ikonu ★/☆ – viz sdílený keyword níže.
    ...                Teardown čte zapamatovanou kartu přes Get Variable Value
    ...                s bezpečnou výchozí hodnotou – kdyby test spadl hned na prvním
    ...                kroku (např. element vůbec neexistuje – špatně nasazený frontend),
    ...                teardown nespadne na "Variable not found", nic nezapíše a poctivě
    ...                se nahlásí SKUTEČNÁ příčina (chybějící element).
    [Teardown]    Run Keyword And Ignore Error
    ...    Vrátit ikonu zapamatované karty    hvezda
    Zapamatovat id první karty
    Zapamatovat původní stav ikony    hvezda
    Ověřit plný cyklus označení (přidat i odebrat) s reloadem    ${ID_KARTY}    hvezda

✓ Navštívené: lze označit i odznačit (obojí ověřeno reloadem)
    [Tags]    zapis
    [Documentation]    Stejný scénář jako u hvězdičky, jen pro ikonu ✓/○ (typ 'navstiveno').
    ...                Nezávislý sloupec v OZNAČENÍ – ověřuje, že apiToggle funguje
    ...                stejně spolehlivě pro oba typy, ne jen pro ten testovaný dřív.
    [Teardown]    Run Keyword And Ignore Error
    ...    Vrátit ikonu zapamatované karty    fajfka
    Zapamatovat id první karty
    Zapamatovat původní stav ikony    fajfka
    Ověřit plný cyklus označení (přidat i odebrat) s reloadem    ${ID_KARTY}    fajfka

🏛 Oblíbené místo: lze označit i odznačit (obojí ověřeno reloadem)
    [Tags]    zapis
    [Documentation]    I (v3.26–v3.49): stejný scénář jako u hvězdičky/fajfky, jen pro
    ...                ikonu 🏛 (typ 'misto') – apiToggleMisto klíčuje podle misto+obec
    ...                místo ID akce, ale sdílený keyword „Ověřit plný cyklus..." to
    ...                nerozlišuje, jen sleduje třídu .aktivni/.ukladani zapamatované karty (`data-id`).
    ...                Předpokládá, že první karta aktivního profilu má známé místo
    ...                (a.misto) – dnes platí pro všechny akce v Brně (výchozí profil).
    ...                Pokud by aktivní profil neměl u první karty místo, test hlasitě
    ...                Skip místo nedeterministického pádu na chybějící element.
    [Teardown]    Run Keyword And Ignore Error
    ...    Vrátit ikonu zapamatované karty    misto
    Zapamatovat id první karty
    ${ma_ikonu}=    Get Element Count    .karta[data-id="${ID_KARTY}"] >> .ikona-oznaceni.misto
    Skip If    ${ma_ikonu} == 0
    ...    První karta aktivního profilu nemá známé místo (a.misto) – test nemá co ověřit v tomto běhu.
    Zapamatovat původní stav ikony    misto
    Ověřit plný cyklus označení (přidat i odebrat) s reloadem    ${ID_KARTY}    misto

Odmítnutá relace vrátí appku na přihlášení a nic nezapíše (v3.70)
    [Tags]    ui    regrese
    [Documentation]    Issue 99: podvržená relace v paměti stránky (hodnota není tajná), klik na ★
    ...    server odmítne: appka přejde do anonymního zobrazení a nabídne přihlášení. Po novém
    ...    přihlášení má karta původní ★, nic se nezapsalo (bez tagu `zapis`). Proti backendu
    ...    starší než v3.69 by ★ přepnul, spouští se až po nasazení. [Teardown] vrátí přihlášení.
    [Teardown]    Obnovit přihlášení testovacího profilu
    Get Text    \#uzivatel-badge    !=    Přihlásit se
    ...    message=Test předpokládá přihlášený testovací profil ze Suite Setup
    Zapamatovat id první karty
    Zapamatovat původní stav ikony    hvezda
    Evaluate JavaScript    ${None}    () => { prihlasenyUzivatel.relace = 'podvrzena.1000000000000.relace'; }
    Click    .karta[data-id="${ID_KARTY}"] >> .ikona-oznaceni.hvezda
    Appka má nabízet nové přihlášení po vypršení
    Přihlásit se do radaru    ${RF_TEST_USER_ID}    ${RF_TEST_PIN}
    Počkat na data radaru
    Ikona karty má být    ${ID_KARTY}    hvezda    ${PUVODNI_STAV}
    ...    msg=Klik s odmítnutou relací změnil ★ na serveru

Chip „Oblíbená místa" filtruje bez zápisu do tabulky
    [Tags]    filtr
    [Documentation]    F (v3.47): klik na CHIP (ne na ikonu karty!) je čistě klientský
    ...                filtr nad polem mistoOblibene (`filtrovatOblibenaMista_`), nevolá
    ...                apiToggleMisto, nic nezapisuje. Bezpečné pro CI i když profil
    ...                aktuálně nemá žádné oblíbené místo (pak stačí prázdný stav) –
    ...                stejný vzor jako „Chip Oblíbené"/„Chip Neověřeno" výše.
    ${vsech}=    Get Element Count    .karta
    Ověřit filtr chipu a návrat    \#chip-oblibena-mista    ${vsech}    misto

Tlačítko Spustit kontrolu otevře token dialog (bez spuštění)
    [Tags]    ui
    [Documentation]    Jen UI tok – dialog se otevře a Zrušit ho zavře.
    ...                Skutečné spuštění (validní token) do E2E nepatří.
    Click    \#fab
    Wait For Elements State    \#token-dialog.open    visible    timeout=5s
    Click    \#token-cancel
    Wait For Elements State    \#token-dialog.open    detached    timeout=5s

Kontaktní formulář: prázdná zpráva zobrazí inline chybu (bez odeslání)
    [Tags]    kontakt
    [Documentation]    v3.55 (testovací dluh, krok 2 auditu): prázdná
    ...    zpráva se odchytí přímo v klientském handleru PŘED voláním
    ...    serveru (viz Index.html, kontakt-odeslat listener) – žádný
    ...    network request, nulové riziko, lze spouštět opakovaně.
    Click    \#kontakt-btn
    Wait For Elements State    \#kontakt-dialog.open    visible    timeout=5s
    Fill Text    \#kontakt-zprava    ${EMPTY}
    Click    \#kontakt-odeslat
    Wait For Elements State    \#kontakt-chyba    visible    timeout=3s
    ${text}=    Get Text    \#kontakt-chyba
    Should Contain    ${text}    zprávu
    ${otevreny}=    Get Element Count    \#kontakt-dialog.open
    Should Be Equal As Integers    ${otevreny}    1
    ...    msg=Dialog nemá při prázdné zprávě zmizet
    Click    \#kontakt-zrusit
    Wait For Elements State    \#kontakt-dialog.open    detached    timeout=5s

Odeslání kontaktního formuláře: úspěch, pak okamžité druhé odeslání selže na cooldown
    [Tags]    kontakt    zapis
    [Documentation]    v3.55 (testovací dluh, krok 2 auditu): JEDINÝ test
    ...    v sadě, co skutečně pošle reálný e-mail na KONTAKT_EMAIL
    ...    (info@kulturniradar.cz) – proto spojený s ověřením cooldownu
    ...    (KONTAKT_COOLDOWN_MS = 30 s, apiKontakt_ v kulturni_radar.gs)
    ...    do JEDNOHO testu s dvěma rychle po sobě jdoucími odesláními,
    ...    ať test pošle jen jeden e-mail a cooldown se ověří
    ...    deterministicky (druhý klik proběhne v řádu ms po prvním,
    ...    hluboko uvnitř 30s okna) – žádná časová závislost/flake.
    ...    Zpráva má v textu jasný marker, ať je v poštovní schránce na
    ...    první pohled zřejmé, že jde o automatizovaný test. E-mail pole
    ...    záměrně prázdné (jde přes větev MailApp bez replyTo).
    ...    Ruční rerun < 30 s od předchozího běhu tenhle test legitimně
    ...    rozbije na prvním kroku (cooldown ještě neuplynul) – vědomě
    ...    bez obcházení, viz schválený návrh 21. 8. 2026.
    Click    \#kontakt-btn
    Wait For Elements State    \#kontakt-dialog.open    visible    timeout=5s
    Fill Text    \#kontakt-jmeno    RF Test
    Fill Text    \#kontakt-zprava    Automaticky RF test (E2E) - kontaktni formular, bezpecne ignorovat.
    Click    \#kontakt-odeslat
    Wait For Elements State    \#kontakt-odeslat:not([disabled])    visible    timeout=15s
    Wait For Elements State    \#kontakt-chyba.uspech    visible    timeout=5s
    ${text_uspech}=    Get Text    \#kontakt-chyba
    Should Contain    ${text_uspech}    Díky
    Wait For Elements State    \#kontakt-dialog.open    detached    timeout=3s

    # Okamžité druhé odeslání – má narazit na 30s cooldown (globální
    # Script Property KONTAKT_LAST_SENT, nastavená prvním odesláním výš).
    Click    \#kontakt-btn
    Wait For Elements State    \#kontakt-dialog.open    visible    timeout=5s
    Fill Text    \#kontakt-zprava    Automaticky RF test (E2E) - druhy pokus, ma selhat na cooldown.
    Click    \#kontakt-odeslat
    Wait For Elements State    \#kontakt-odeslat:not([disabled])    visible    timeout=15s
    Wait For Elements State    \#kontakt-chyba    visible    timeout=5s
    ${text_cooldown}=    Get Text    \#kontakt-chyba
    Should Contain    ${text_cooldown}    půl minuty
    ...    msg=Druhé odeslání do 30s má selhat na cooldown, ne projít znovu
    ${ma_uspech}=    Get Element Count    \#kontakt-chyba.uspech
    Should Be Equal As Integers    ${ma_uspech}    0
    ...    msg=Cooldown chyba nemá mít třídu .uspech
    Click    \#kontakt-zrusit
    Wait For Elements State    \#kontakt-dialog.open    detached    timeout=5s

# ── v3.43: RF pokrytí redesignu (fáze 1–3, v3.31–v3.42) ─────────────────
# M) smoke testy, N) klíčové interakce střední úrovně. Záměrně BEZ testů
# na přesné pixelové zarovnání (bod K, sticky offsety) – viz BACKLOG.md,
# odloženo jako nejkřehčí kategorie (manuální/vizuální kontrola je pro
# tohle spolehlivější a levnější než automatizace na pixel).

Stránka se načte bez JS chyby v konzoli
    [Tags]    smoke
    [Documentation]    M) Smoke test: appka se má načíst bez neošetřené JS
    ...    výjimky (Get Page Errors – neodchycené throw) a bez
    ...    console.error() volání (Get Console Log, filtr type=error).
    ...    Vlastní nezávislá stránka, ať se chytí i chyby ze samotného
    ...    startu (init(), inicializovatMapu_ atd.), ne jen z pozdější
    ...    interakce na sdílené stránce.
    [Teardown]    Close Page
    New Page    ${SITE_URL}
    Wait For Elements State    .karta >> nth=0    visible    timeout=20s
    ${chyby_stranky}=    Get Page Errors    full=True
    Should Be Empty    ${chyby_stranky}
    ...    msg=Stránka vyhodila neošetřenou JS výjimku: ${chyby_stranky}
    ${log}=    Get Console Log    full=True
    # 29. 11. 2026 (běh 46288661967): CSP report-only (frame-ancestors) hlásí Google v iframu
    # Apps Scriptu, nic neblokuje a není z našeho kódu; ostatní console.error() dál padají.
    ${console_chyby}=    Evaluate    [m for m in $log if m['type'] == 'error' and 'report-only Content Security Policy' not in m['text']]
    Should Be Empty    ${console_chyby}
    ...    msg=Konzole obsahuje console.error() zprávy: ${console_chyby}

Kalendář lze otevřít a zavřít přes #kalendar-toggle (mobil)
    [Tags]    smoke    kalendar
    [Documentation]    M) #kalendar-panel je na mobilu (<900px) skládací,
    ...    výchozí zavřeno – #kalendar-toggle v hlavičce ho otevírá/zavírá
    ...    (v3.33). Na desktopu (Suite Setup, viewport 1280×900) je
    ...    #kalendar-toggle schovaný (display:none) – proto vlastní
    ...    mobilní Context, ne sdílená stránka.
    [Teardown]    Close Context    CURRENT
    Otevřít radar na mobilním viewportu
    ${otevreno_na_startu}=    Get Element Count    \#kalendar-panel.otevreno
    Should Be Equal As Integers    ${otevreno_na_startu}    0
    ...    msg=Kalendář má být na mobilu na startu zavřený
    Click    \#kalendar-toggle
    Wait For Elements State    \#kalendar-panel.otevreno    visible    timeout=5s
    Click    \#kalendar-toggle
    Wait For Elements State    \#kalendar-panel.otevreno    detached    timeout=5s

Kalendář: navigace mezi měsíci mění nadpis měsíce/roku
    [Tags]    kalendar
    [Documentation]    v3.55 (testovací dluh, krok 3 auditu): #kalendar-dalsi/
    ...    #kalendar-predchozi volají posunoutMesic_(), které přepíše
    ...    #kalendar-nazev-mesice (a přerenderuje mřížku). Appka běží proti
    ...    reálnému "dnes", proto se ověřuje jen ZMĚNA textu a návrat na
    ...    původní hodnotu, ne konkrétní očekávaný měsíc – žádná závislost
    ...    na produkčních datech.
    ${mesic_puvodni}=    Get Text    \#kalendar-nazev-mesice
    Click    \#kalendar-dalsi
    ${mesic_dalsi}=    Get Text    \#kalendar-nazev-mesice
    Should Not Be Equal    ${mesic_dalsi}    ${mesic_puvodni}
    ...    msg=Klik na #kalendar-dalsi měl změnit nadpis měsíce
    Click    \#kalendar-predchozi
    ${mesic_zpet}=    Get Text    \#kalendar-nazev-mesice
    Should Be Equal    ${mesic_zpet}    ${mesic_puvodni}
    ...    msg=Návrat přes #kalendar-predchozi měl vrátit původní měsíc

Kalendář: klik na den s akcí odscrolluje na odpovídající sekci v seznamu
    [Tags]    kalendar
    [Documentation]    v3.55 (testovací dluh, krok 3 auditu): skocitNaDen_
    ...    scrolluje na #den-<iso>, pokud existuje – dlouhodobé akce v sekci
    ...    "Probíhá / dlouhodobé" vlastní cíl nemají, klik se pak tiše
    ...    neprojeví (viz komentář u skocitNaDen_ v Index.html). Test proto
    ...    hledá PRVNÍ .ma-akce buňku s existujícím cílem, ne nutně první
    ...    buňku vůbec – jinak se hlasitě přeskočí (Skip If), ať
    ...    nezávisí na tom, jestli aktuální měsíc takový den má.
    ...
    ...    v3.57 (audit selektorů, bod A): buňka nese ISO datum přímo přes
    ...    data-iso (Index.html, vykreslitKalendar()) – dřív se muselo
    ...    dohledávat přes Evaluate JavaScript čtením interních proměnných/
    ...    funkcí appky (kalendarRok, kalendarMesic, isoDatum_), což bylo
    ...    křehké vůči jejich přejmenování při refaktoru. Teď čte data-iso
    ...    přímo z DOM, žádná závislost na interních názvech appky.
    ${pocet}=    Get Element Count    \#kalendar-mrizka .kalendar-den.ma-akce
    Skip If    ${pocet} == 0
    ...    Aktuální měsíc nemá žádný den s akcí (.ma-akce) – test nemá co ověřit v tomto běhu.
    ${cil_iso}=    Set Variable    ${EMPTY}
    FOR    ${i}    IN RANGE    ${pocet}
        ${iso}=    Get Attribute    \#kalendar-mrizka .kalendar-den.ma-akce >> nth=${i}    data-iso
        ${existuje}=    Get Element Count    \#den-${iso}
        IF    ${existuje} > 0
            ${cil_iso}=    Set Variable    ${iso}
            Exit For Loop
        END
    END
    Skip If    "${cil_iso}" == "${EMPTY}"
    ...    Žádný den s akcí v aktuálním měsíci nemá odpovídající #den-<iso> sekci (jen dlouhodobé akce bez vlastního data) – test nemá co ověřit v tomto běhu.
    Click    \#kalendar-mrizka .kalendar-den[data-iso="${cil_iso}"]
    Wait Until Keyword Succeeds    5x    300ms
    ...    Cíl dne musí být poblíž horního okraje viewportu    ${cil_iso}

Kalendář: hover na den s akcí zobrazí tooltip s názvy akcí, mouseout ho schová
    [Tags]    kalendar
    [Documentation]    v3.55 (testovací dluh, krok 3 auditu): tooltip
    ...    (zobrazitTooltipKalendare_) obsahuje jen holé názvy akcí – jeden
    ...    <div> na název, žádné datum ani počet – proto se ověřuje jen
    ...    neprázdnost obsahu, ne konkrétní text (ten se v datech mění).
    ${pocet}=    Get Element Count    \#kalendar-mrizka .kalendar-den.ma-akce
    Skip If    ${pocet} == 0
    ...    Aktuální měsíc nemá žádný den s akcí (.ma-akce) – test nemá co ověřit v tomto běhu.
    # 26. 10. 2026: nejdřív odjet myší z kalendáře. Předchozí test (klik na
    # den) nechá myš nad buňkou dne a klikem tooltip schová; když je to
    # tatáž buňka (v říjnu 2026 jediný den s akcí, 29. 10.), Hover myší
    # nepohne, mouseenter nevznikne a tooltip se neukáže (pád v plném
    # běhu, izolovaně PASS). Odjetí zaručí skutečný mouseenter.
    Hover    header h1
    Hover    \#kalendar-mrizka .kalendar-den.ma-akce >> nth=0
    Wait For Elements State    \#kalendar-tooltip.zobrazeno    visible    timeout=3s
    ${pocet_radku}=    Get Element Count    \#kalendar-tooltip > div
    Should Be True    ${pocet_radku} >= 1    Tooltip má obsahovat aspoň jeden název akce
    ${prvni_radek}=    Get Text    \#kalendar-tooltip > div >> nth=0
    Should Not Be Empty    ${prvni_radek}    msg=První řádek tooltipu nemá být prázdný
    Hover    header h1
    Wait For Elements State    \#kalendar-tooltip.zobrazeno    hidden    timeout=3s

Mapa lze otevřít a zavřít přes #mapa-toggle (mobil)
    [Tags]    smoke    mapa
    [Documentation]    M) Stejný sbalitelný vzor jako kalendář (v3.40,
    ...    test výš), nezávislý na kalendáři – vlastní třída .otevreno na
    ...    #mapa-panel.
    [Teardown]    Close Context    CURRENT
    Otevřít radar na mobilním viewportu
    ${otevreno_na_startu}=    Get Element Count    \#mapa-panel.otevreno
    Should Be Equal As Integers    ${otevreno_na_startu}    0
    ...    msg=Mapa má být na mobilu na startu zavřená
    Click    \#mapa-toggle
    Wait For Elements State    \#mapa-panel.otevreno    visible    timeout=5s
    Click    \#mapa-toggle
    Wait For Elements State    \#mapa-panel.otevreno    detached    timeout=5s

Mapa se vykreslí (Leaflet)
    [Tags]    smoke    mapa
    [Documentation]    M) #mapa je bonus prvek (inicializovatMapu_ v
    ...    Index.html je no-op, pokud se Leaflet CDN nenačte) – test čeká
    ...    na vlastní Leaflet kontejner uvnitř #mapa, ne jen na prázdný
    ...    div. Běží na desktopové sdílené stránce (Suite Setup), kde je
    ...    #mapa-panel vždy vidět (≥900px, v3.35/v3.40).
    Wait For Elements State    \#mapa.leaflet-container    visible    timeout=20s

Seznam míst pod mapou obsahuje řádky, pokud existují akce se souřadnicemi
    [Tags]    smoke    mapa
    [Documentation]    M) F) #mapa-mista (v3.41) je viditelné jen na
    ...    desktopu (≥900px) a naplňuje se JEN pokud aktuálně filtrované
    ...    akce mají platné souřadnice (viz akceProMapu_/sestavSeznamMist_
    ...    v Index.html) – nedeterministické vůči datům (ne každá akce má
    ...    hotové geokódování), proto podmíněné na existenci pinů na
    ...    mapě, stejný vzor jako „Sekce stálých míst"/„Chip typu stálého
    ...    místa" výš.
    Wait For Elements State    \#mapa.leaflet-container    visible    timeout=20s
    ${pocet_pinu}=    Get Element Count    \#mapa .leaflet-marker-icon
    Skip If    ${pocet_pinu} == 0    Žádný pin na mapě (žádná zobrazená akce nemá souřadnice)
    Wait For Elements State    \#mapa-mista .mapa-misto >> nth=0    visible    timeout=10s
    ${pocet_mist}=    Get Element Count    \#mapa-mista .mapa-misto
    Should Be True    ${pocet_mist} >= 1

Klik na titulek karty vybere pin na mapě
    [Tags]    mapa
    [Documentation]    N) D/E) klik na .nazev-klikatelna (v3.41) přepne
    ...    výběr pinu – ověřeno přes .nazev.vybrano na titulku
    ...    (vybratPin_ sesynchronizuje vizuální stav) a existenci
    ...    .pin-vybrany ikony na mapě. Druhý klik ověřuje i opačný směr
    ...    (zrušení výběru, detached). Podmíněné na existenci
    ...    klikatelného titulku – ne všechny akce mají geokódování hotové.
    ${pocet}=    Get Element Count    .nazev-klikatelna
    Skip If    ${pocet} == 0    Žádná viditelná karta nemá souřadnice (.nazev-klikatelna)
    Click    .nazev-klikatelna >> nth=0
    Wait For Elements State    .nazev-klikatelna.vybrano >> nth=0    visible    timeout=5s
    ${pin_vybrany}=    Get Element Count    \#mapa .pin-vybrany
    Should Be True    ${pin_vybrany} >= 1
    ...    msg=Po výběru titulku by měl mít odpovídající pin na mapě třídu .pin-vybrany
    # Druhý klik na stejný titulek má výběr zrušit (toggle zpět) – Wait
    # For Elements State (Browser lib.) nepodporuje named msg=, viz
    # SKILL.md; „detached" samo o sobě selže se srozumitelnou hláškou.
    Click    .nazev-klikatelna.vybrano >> nth=0
    Wait For Elements State    .nazev-klikatelna.vybrano    detached    timeout=5s

Klik na řádek v seznamu míst vybere pin na mapě
    [Tags]    mapa
    [Documentation]    N) D/F) klik na .mapa-misto (v3.41/v3.43) přepne
    ...    výběr stejným sdíleným mechanismem (vybratPin_) jako titulek
    ...    karty (test výš) – ověřeno přes .mapa-misto.vybrano a
    ...    .pin-vybrany na mapě, včetně zrušení druhým klikem. Podmíněné
    ...    na existenci aspoň jednoho řádku (viz M – seznam míst).
    ...
    ...    v3.57 (audit selektorů, bod C): řádek teď nese data-klic
    ...    (Index.html, vykreslitSeznamMist_()) – stejný souřadnicový
    ...    klíč jako .nazev[data-klic] na titulku karty (existující vzor,
    ...    v3.41). Leaflet piny samy žádný vlastní identifikátor v DOM
    ...    nenesou (knihovna, appka do jejich struktury nezasahuje), takže
    ...    přímé párování "tenhle řádek → tenhle konkrétní pin" nejde
    ...    ověřit – ALE jde ověřit nepřímo přes sdílený klíč: klik na
    ...    řádek s klíčem K musí vybrat i kartu se STEJNÝM klíčem K
    ...    (.nazev[data-klic="K"].vybrano), ne jen "nějaký" pin/kartu
    ...    kdekoli na stránce.
    Wait For Elements State    \#mapa.leaflet-container    visible    timeout=20s
    ${pocet}=    Get Element Count    \#mapa-mista .mapa-misto
    Skip If    ${pocet} == 0    Seznam míst je prázdný (žádná akce se souřadnicemi)
    ${klic}=    Get Attribute    \#mapa-mista .mapa-misto >> nth=0    data-klic
    Click    \#mapa-mista .mapa-misto[data-klic="${klic}"]
    Wait For Elements State    \#mapa-mista .mapa-misto[data-klic="${klic}"].vybrano    visible    timeout=5s
    ${pin_vybrany}=    Get Element Count    \#mapa .pin-vybrany
    Should Be True    ${pin_vybrany} >= 1
    ...    msg=Po výběru řádku v seznamu míst by měl mít odpovídající pin na mapě třídu .pin-vybrany
    ${karta_stejny_klic}=    Get Element Count    .nazev[data-klic="${klic}"].vybrano
    Should Be True    ${karta_stejny_klic} >= 1
    ...    msg=Výběr řádku s klíčem „${klic}" měl vybrat i kartu se stejným data-klic (.nazev[data-klic="${klic}"].vybrano) – ne jinou/žádnou
    # Druhý klik na stejný řádek má výběr zrušit (toggle zpět) – viz
    # poznámka o Wait For Elements State/msg= v testu titulku karty výš.
    Click    \#mapa-mista .mapa-misto[data-klic="${klic}"]
    Wait For Elements State    \#mapa-mista .mapa-misto[data-klic="${klic}"].vybrano    detached    timeout=5s
    ${karta_stejny_klic_po}=    Get Element Count    .nazev[data-klic="${klic}"].vybrano
    Should Be Equal As Integers    ${karta_stejny_klic_po}    0
    ...    msg=Po zrušení výběru řádku s klíčem „${klic}" by karta se stejným data-klic už neměla mít .vybrano

Klik na pin otevře popup se strukturálně konzistentním obsahem
    [Tags]    mapa
    [Documentation]    v3.56 (testovací dluh, krok 5 auditu): sestavPopupMapy_
    ...    (tenký DOM wrapper nad sestavPopupDataMapy_, viz Node testy) může
    ...    zobrazit 1 i víc akcí na jednom pinu (seskupitPodleSouradnic_) –
    ...    test proto neověřuje konkrétní počet, ale VNITŘNÍ konzistenci:
    ...    počet názvů == počet tlačítek == počet oddělovačů + 1, ať jde
    ...    o osamocený nebo seskupený pin. Funguje na LIBOVOLNÉM pinu,
    ...    žádná závislost na tom, jestli dnešní data mají zrovna
    ...    seskupené místo – multi-akce scénář už s jistotou pokrývají
    ...    Node testy sestavPopupDataMapy_.
    Wait For Elements State    \#mapa.leaflet-container    visible    timeout=20s
    ${pocet_pinu}=    Get Element Count    \#mapa .leaflet-marker-icon
    Skip If    ${pocet_pinu} == 0    Žádný pin na mapě (žádná zobrazená akce nemá souřadnice)
    Kliknout na pin ve viditelné části mapy
    Wait For Elements State    .leaflet-popup .mapa-popup    visible    timeout=3s
    ${pocet_nazvu}=    Get Element Count    .leaflet-popup .mapa-popup strong
    ${pocet_tlacitek}=    Get Element Count    .leaflet-popup .mapa-popup .mapa-popup-btn
    ${pocet_hr}=    Get Element Count    .leaflet-popup .mapa-popup hr
    Should Be True    ${pocet_nazvu} >= 1    Popup má obsahovat aspoň jeden název akce
    Should Be Equal As Integers    ${pocet_tlacitek}    ${pocet_nazvu}
    ...    msg=Počet tlačítek „Zobrazit v seznamu" (${pocet_tlacitek}) neodpovídá počtu názvů (${pocet_nazvu})
    ${ocekavane_hr}=    Evaluate    ${pocet_nazvu} - 1
    Should Be Equal As Integers    ${pocet_hr}    ${ocekavane_hr}
    ...    msg=Počet oddělovačů (${pocet_hr}) neodpovídá počtu názvů - 1 (${pocet_nazvu})

Tlačítko „Zobrazit v seznamu" v popupu zvýrazní odpovídající kartu
    [Tags]    mapa
    [Documentation]    v3.56 (testovací dluh, krok 5 auditu): tlačítko volá
    ...    zvyraznitAkci_ (v3.56 fix: self-cancel bug při volání zevnitř
    ...    click handleru, viz komentář u funkce v Index.html).
    ...
    ...    v3.57 (audit selektorů, bod B): tlačítko teď nese data-id
    ...    (Index.html, sestavPopupMapy_()) – dřív se muselo ověřovat jen
    ...    obecně, že SE NĚJAKÁ karta zvýrazní (žádný způsob, jak spárovat
    ...    konkrétní pin s konkrétní kartou), teď se ověřuje, že zvýrazněná
    ...    je PRÁVĚ TA karta, jejíž ID neslo kliknuté tlačítko.
    Wait For Elements State    \#mapa.leaflet-container    visible    timeout=20s
    ${pocet_pinu}=    Get Element Count    \#mapa .leaflet-marker-icon
    Skip If    ${pocet_pinu} == 0    Žádný pin na mapě (žádná zobrazená akce nemá souřadnice)
    Kliknout na pin ve viditelné části mapy
    Wait For Elements State    .leaflet-popup .mapa-popup    visible    timeout=3s
    ${id_akce}=    Get Attribute    .leaflet-popup .mapa-popup .mapa-popup-btn >> nth=0    data-id
    Click    .leaflet-popup .mapa-popup .mapa-popup-btn >> nth=0
    ${pocet_zvyraznenych}=    Get Element Count    .karta[data-id="${id_akce}"].zvyrazneno
    Should Be Equal As Integers    ${pocet_zvyraznenych}    1
    ...    msg=Klik na „Zobrazit v seznamu" měl zvýraznit PRÁVĚ kartu s id „${id_akce}" (.karta[data-id="${id_akce}"].zvyrazneno)

Popup pinu u okraje mapy zůstane otevřený po automatickém posunu
    [Tags]    mapa
    [Documentation]    v3.66 (#77, regrese): popup pinu u okraje mapy nesmí po
    ...    automatickém posunu (Leaflet autoPan) zmizet; do v3.65 ho zavíral handler
    ...    na movestart. Výjimka z auditu selektorů: posun přes mapaLeaflet.panBy
    ...    (tažení myší by popup zavřelo samo), skript v \${JS_POPUP_U_OKRAJE}.
    Wait For Elements State    \#mapa.leaflet-container:not(.leaflet-zoom-anim)    visible    timeout=20s
    ${pocet_pinu}=    Get Element Count    \#mapa .leaflet-marker-icon
    Skip If    ${pocet_pinu} == 0    Žádný pin na mapě (žádná zobrazená akce nemá souřadnice)
    ${vysledek}=    Evaluate JavaScript    \#mapa    ${JS_POPUP_U_OKRAJE}
    Skip If    $vysledek['posun'] is None    Žádný pin ve viditelné části mapy
    Should Be True    ${vysledek}[posun]
    ...    msg=Pin 40 px od okraje měl vyvolat automatický posun mapy (autoPan); test tak neověřil nic
    Should Be True    ${vysledek}[otevreno]
    ...    msg=Popup pinu u okraje se po automatickém posunu mapy zavřel (regrese #77)

Header a #controls-oznaceni zůstávají viditelné po scrollu (sticky)
    [Tags]    ui
    [Documentation]    N) H/I) header i #controls-oznaceni mají
    ...    position: sticky (v3.42) – po scrollu stránky dolů mají zůstat
    ...    na stejné Y pozici ve viewportu (na rozdíl od běžného static
    ...    obsahu, co odjíždí pryč). Neověřuje přesné pixelové zarovnání
    ...    mezi prvky navzájem (bod K, viz dokumentace na začátku sekce
    ...    a BACKLOG.md) – jen že KAŽDÝ prvek zůstává na svém místě.
    ${header_y_pred}=    Get BoundingBox    header    key=y
    ${oznaceni_y_pred}=    Get BoundingBox    \#controls-oznaceni    key=y
    Scroll By    body    vertical=2000
    Sleep    200ms
    ${header_y_po}=    Get BoundingBox    header    key=y
    ${oznaceni_y_po}=    Get BoundingBox    \#controls-oznaceni    key=y
    Scroll To    body
    Should Be True    abs(${header_y_po} - ${header_y_pred}) <= 1
    ...    msg=Header (sticky) změnil Y pozici po scrollu: ${header_y_pred} → ${header_y_po}
    Should Be True    abs(${oznaceni_y_po} - ${oznaceni_y_pred}) <= 1
    ...    msg=#controls-oznaceni (sticky) změnilo Y pozici po scrollu: ${oznaceni_y_pred} → ${oznaceni_y_po}

Responzivní pásma: střední (900-1359px) omezí main na 656px a mapu zalomí pod obsah
    [Tags]    ui
    [Documentation]    v3.55 (testovací dluh, krok 4 auditu): @media
    ...    (min-width:900px) and (max-width:1359px) v Index.html omezuje
    ...    main na max-width:656px (strop na 2 sloupce karet) a #mapa-panel
    ...    se zalomí na vlastní řádek POD main (#layout flex-wrap:wrap +
    ...    #mapa-panel flex-basis:100%). Běží na sdílené desktopové
    ...    stránce ze Suite Setup (1280×900) – ta je uvnitř tohohle pásma,
    ...    žádný nový Context proto není potřeba. Počet sloupců mřížky
    ...    NENÍ použit jako signál (ověřeno živě 21. 8. 2026: na 1280px
    ...    i 1600px vychází stejně 2 sloupce – šířka main a pozice mapy
    ...    jsou spolehlivější, přímý otisk CSS pravidla pod testem).
    ${main_sirka}=    Get BoundingBox    main    key=width
    Should Be Equal As Numbers    ${main_sirka}    656
    ...    msg=main má mít ve středním pásmu přesně 656px (max-width strop)
    ${main_y}=    Get BoundingBox    main    key=y
    ${main_vyska}=    Get BoundingBox    main    key=height
    ${mapa_y}=    Get BoundingBox    \#mapa-panel    key=y
    Should Be True    ${mapa_y} >= ${main_y} + ${main_vyska} - 20
    ...    msg=#mapa-panel (y=${mapa_y}) má být POD main (y=${main_y}, výška=${main_vyska}), ne vedle něj

Responzivní pásma: široké (≥1360px) main přesáhne 656px a mapa zůstává vedle obsahu
    [Tags]    ui
    [Documentation]    v3.55 (testovací dluh, krok 4 auditu): @media
    ...    (min-width:1360px) zruší strop main (max-width:656px platí jen
    ...    ve středním pásmu výš) a #mapa-panel se stane trvalým sticky
    ...    3. sloupcem VEDLE main. Vlastní Context 1600px – Suite Setup
    ...    je pevně 1280px (to je uvnitř STŘEDNÍHO pásma, ne širokého).
    [Teardown]    Close Context    CURRENT
    New Context    viewport={'width': 1600, 'height': 900}
    New Page    ${SITE_URL}
    Wait For Elements State    header h1    visible    timeout=20s
    Wait For Elements State    .karta >> nth=0    visible    timeout=20s
    ${main_sirka}=    Get BoundingBox    main    key=width
    Should Be True    ${main_sirka} > 656
    ...    msg=main má být širší než 656px stropu ze středního pásma (naměřeno ${main_sirka})
    ${main_y}=    Get BoundingBox    main    key=y
    ${mapa_y}=    Get BoundingBox    \#mapa-panel    key=y
    Should Be True    abs(${mapa_y} - ${main_y}) <= 50
    ...    msg=#mapa-panel (y=${mapa_y}) má být VEDLE main (y=${main_y}), ne pod ním

Na mobilu se stránka nedá posunout vodorovně (v3.69)
    [Tags]    ui    regrese
    [Documentation]    Defekt #96: #profil-select měl přirozenou šířku podle nejdelší
    ...    volby (400 px) a na mobilu roztáhl stránku (scrollWidth 414 při šířce 390).
    ...    Dvě šířky (360 a 412) v mobilním režimu prohlížeče (isMobile, dotyk),
    ...    protože pouhé zúžení okna rozšíření stránky nenapodobí.
    [Template]    Ověřit, že stránka nepřesahuje šířku mobilu
    360    800
    412    915

V nízkém okně jde kliknout i na poslední podkategorii (v3.72)
    [Tags]    ui    filtr    regrese
    [Documentation]    Defekt #101: panel s kategoriemi byl vyšší než okno 1280×585, nešel
    ...    posunout a poslední podkategorie ležely pod okrajem okna. Kolečko myši nad
    ...    panelem ho musí posunout a skutečný klik na poslední podkategorii zapnout filtr.
    ...    Bez `Click`, ten by prvek sám posunul do okna. Nic nezapisuje.
    [Teardown]    Close Context    CURRENT
    Otevřít radar v okně s podkategoriemi    1280    585
    Posunout panel kategorií kolečkem na konec
    Kliknout myší na poslední podkategorii a ověřit filtr

Mapa po posunu stránky nepřekrývá podkategorie (v3.72)
    [Tags]    ui    filtr    mapa    regrese
    [Documentation]    Defekt #101: v pásmu 900 až 1359 px mapa při posunu stránky překryla
    ...    připnutý panel a klik na podkategorii dostala mapa. Stránka se posune tak, aby
    ...    mapa byla ve výšce poslední podkategorie; navrchu musí být chip a skutečný
    ...    klik myší musí zapnout filtr. Nic nezapisuje.
    [Teardown]    Close Context    CURRENT
    Otevřít radar v okně s podkategoriemi    1280    700
    Posunout panel kategorií kolečkem na konec
    # Počká na konec posunu panelu, teprve pak se podle chipu posune stránka.
    Evaluate JavaScript    ${POSLEDNI_PODKATEGORIE}    ${JS_STRED_NAVRCHU}
    Evaluate JavaScript    ${POSLEDNI_PODKATEGORIE}    ${JS_MAPA_K_PRVKU}
    ${stred}=    Evaluate JavaScript    ${POSLEDNI_PODKATEGORIE}    ${JS_STRED_NAVRCHU}
    Should Be True    $stred['u_mapy']    msg=Příprava testu: mapa není ve výšce poslední podkategorie (${stred})
    Kliknout myší na poslední podkategorii a ověřit filtr

*** Keywords ***
Otevřít radar v okně s podkategoriemi
    [Documentation]    Defekt #101: otevře radar bez přihlášení ve vlastním okně dané velikosti a zapne
    ...    první kategorii, která má podkategorie (podle dat, ne natvrdo). Bez ní Skip.
    [Arguments]    ${sirka}    ${vyska}
    New Context    viewport={'width': ${sirka}, 'height': ${vyska}}
    New Page    ${SITE_URL}
    Wait For Condition    Element Count    .karta    >    0    timeout=20s
    ${kategorie}=    Kategorie ve filtru
    ${dvojice}=    Najít dvojici kategorie a podkategorie podle dat    ${kategorie}
    Skip If    $dvojice is None    Žádná kategorie s podkategorií, která zužuje výběr

Posunout panel kategorií kolečkem na konec
    [Documentation]    Defekt #101: kolečko myši nad bočním panelem, jako skutečný uživatel.
    ${panel}=    Get BoundingBox    \#kat-sidebar
    Mouse Move    ${{ $panel['x'] + 100 }}    ${{ $panel['y'] + 100 }}
    Mouse Wheel    0    2000

Kliknout myší na poslední podkategorii a ověřit filtr
    [Documentation]    Defekt #101: střed poslední podkategorie musí být v okně a navrchu, klik myší
    ...    na jeho souřadnice ji zapne a zbydou jen její karty (počet podle `data-podkat`
    ...    spočítaný před klikem).
    ${stred}=    Evaluate JavaScript    ${POSLEDNI_PODKATEGORIE}    ${JS_STRED_NAVRCHU}
    Should Be True    $stred['navrchu']
    ...    msg=Poslední podkategorie není dosažitelná myší, na jejím místě je: ${stred}[prvek]
    ${ocekavany}=    Evaluate JavaScript    ${POSLEDNI_PODKATEGORIE}
    ...    (el) => [...document.querySelectorAll('.karta')].filter((k) => (k.dataset.podkat || '').split('|').includes(el.dataset.kat)).length
    Mouse Button    click    ${stred}[x]    ${stred}[y]
    Wait For Elements State    \#podkat-chips .chip.active    visible    timeout=5s
    Get Element Count    ${POSLEDNI_PODKATEGORIE}    ==    1
    Get Classes    ${POSLEDNI_PODKATEGORIE}    contains    active
    Get Element Count    .karta    ==    ${ocekavany}

Kliknout na pin ve viditelné části mapy
    [Documentation]    Issue 77: předchozí testy přiblíží mapu na vybraný pin (flyTo), takže
    ...    pin nth=0 může ležet mimo viditelnou část mapy a klik na něj zachytí
    ...    hlavička (CI 13. 11. 2026). Klikne se proto na první pin, jehož střed je
    ...    uvnitř kontejneru mapy, a až po doběhnutí animace přiblížení.
    Wait For Elements State    \#mapa.leaflet-container:not(.leaflet-zoom-anim)    visible    timeout=10s
    ${index}=    Evaluate JavaScript    \#mapa    ${JS_VIDITELNY_PIN}
    Skip If    ${index} < 0    Žádný pin ve viditelné části mapy
    Click    \#mapa .leaflet-marker-icon >> nth=${index}

Cíl dne musí být poblíž horního okraje viewportu
    [Documentation]    Pomocná keyword pro „Kalendář: klik na den s akcí
    ...    odscrolluje..." – scrollIntoView({behavior:'smooth', block:'start'})
    ...    může pár framů trvat, proto se volá přes Wait Until Keyword
    ...    Succeeds, ne jednorázově.
    [Arguments]    ${iso}
    ${top}=    Evaluate JavaScript    ${None}    document.getElementById('den-${iso}').getBoundingClientRect().top
    Should Be True    -100 <= ${top} <= 400
    ...    #den-${iso} není poblíž horního okraje viewportu po scrollIntoView (top=${top})

Ověřit filtr chipu a návrat
    [Documentation]    Klik na chip je čistě klientský filtr (synchronní překreslení). Po
    ...    kliku se čeká na stav chipu (`.active`), ne na čas. Výsledek je buď skutečný
    ...    prázdný stav (`#status` s `data-stav` „prazdny-filtr“, „neprohledano“ nebo
    ...    „prazdny-seznam“, tedy prázdný seznam speciálního pohledu jako ❓ Neověřeno;
    ...    ne „nacitani“ ani „chyba“), nebo užší seznam; u `${ikona}` musí být každá
    ...    zbylá karta opravdu označená. Druhý klik vrátí plný počet karet.
    [Arguments]    ${chip}    ${vsech}    ${ikona}=${NONE}
    Click    ${chip}
    Wait For Elements State    ${chip}.active    visible    timeout=5s
    ${prazdny}=    Get Element Count
    ...    \#status[data-stav="prazdny-filtr"], \#status[data-stav="neprohledano"], \#status[data-stav="prazdny-seznam"]
    ${filtrovanych}=    Get Element Count    .karta
    Should Be True    ${prazdny} == 1 or ${filtrovanych} < ${vsech}
    ...    msg=Filtr ${chip} buď ukáže hlášku prázdného stavu, nebo užší podmnožinu karet (karet ${filtrovanych} z ${vsech})
    IF    $ikona is not None and $filtrovanych > 0
        ${neoznacenych}=    Get Element Count
        ...    .karta:not(:has(.ikona-oznaceni.${ikona}.aktivni))
        Should Be Equal As Integers    ${neoznacenych}    0
        ...    msg=Filtr ${chip} propustil ${neoznacenych} karet bez aktivní ikony ${ikona}
    END
    Click    ${chip}
    Wait For Elements State    ${chip}:not(.active)    visible    timeout=5s
    Get Element Count    .karta    ==    ${vsech}
    ...    message=Opětovný klik na chip ${chip} nevrátil plný seznam (${vsech} karet)

První město s daty podle API
    [Documentation]    Vrátí první město ze seznamu, které má podle přímého dotazu na API
    ...    (`?api=events` a `?api=places`, parametr kóduje requests správně) aspoň jednu akci
    ...    viditelnou v seznamu (ne „proběhlo“, ne „neověřeno“ bez URL) nebo stálé místo.
    ...    Žádné takové = prázdný řetězec (stav dat). Orákulum nezávislé na frontendu:
    ...    chyba v3.65 byla v kódování ve frontendu, přímé API ji nevidí.
    [Arguments]    ${mesta}
    FOR    ${mesto}    IN    @{mesta}
        ${akce}=    GET    ${BASE_URL}    params=${{ {'api': 'events', 'profil': $mesto} }}    timeout=30
        ${mista}=    GET    ${BASE_URL}    params=${{ {'api': 'places', 'profil': $mesto} }}    timeout=30
        ${viditelne}=    Evaluate    [a for a in $akce.json().get('akce', []) if a.get('stav') != 'proběhlo' and (a.get('stav') != 'neověřeno' or str(a.get('url') or '').strip())]
        ${pocet}=    Evaluate    len($viditelne) + len($mista.json().get('mista', []))
        IF    ${pocet} > 0    RETURN    ${mesto}
        Log    Město ${mesto} podle API nemá viditelné akce ani stálá místa, zkouším další.
    END
    RETURN    ${EMPTY}

Najít dvojici kategorie a podkategorie podle dat
    [Documentation]    Postupně zapíná kategorie z `${kategorie}` a z karet PŘED kliknutím na
    ...    podkategorii (atribut `data-podkat`) hledá podkategorii s 1 <= očekávaný počet karet
    ...    < počet karet kategorie. Vrací slovník kat, podkat, ocekavany, pocet_kategorie
    ...    a nechá tu kategorii zapnutou; žádná taková dvojice = ${NONE} a filtr na „Vše“.
    ...    Filtr podkategorie se při hledání nezapíná, rozhodují jen data.
    [Arguments]    ${kategorie}
    FOR    ${kat}    IN    @{kategorie}
        Click    \#kat-chips .chip[data-kat="${kat}"]
        Wait For Elements State    \#kat-chips .chip[data-kat="${kat}"].active    visible    timeout=5s
        ${dvojice}=    Evaluate JavaScript    \#podkat-chips    ${JS_ZUZUJICI_PODKATEGORIE}
        IF    $dvojice
            VAR    &{vysledek}=    &{dvojice}    kat=${kat}
            RETURN    ${vysledek}
        END
        Click    \#kat-chips .chip[data-kat="Vše"]
        Wait For Elements State    \#kat-chips .chip[data-kat="Vše"].active    visible    timeout=5s
    END
    RETURN    ${NONE}

Načíst meta z API
    [Documentation]    Dávka 9 (AUDIT-SOULADU-TESTU): odpověď veřejného `?api=meta`
    ...    (profily a kategorie) jako slovník, oracle pro testy, co ověřují obsah UI.
    ${r}=    GET    ${BASE_URL}    params=api=meta    timeout=20
    Status Should Be    200    ${r}
    VAR    ${meta}=    ${r.json()}
    RETURN    ${meta}

Kategorie ve filtru
    [Documentation]    Seznam kategorií z chipů `#kat-chips` (atribut `data-kat`) bez „Vše“,
    ...    v pořadí na stránce. Testy tak nepředpokládají konkrétní kategorii (dřív
    ...    natvrdo „koncerty“, tedy data jednoho města). Prázdný seznam = profil žádnou nemá.
    ${kategorie}=    Evaluate JavaScript    \#kat-chips
    ...    (el) => [...el.querySelectorAll('.chip')].map(c => c.dataset.kat).filter(k => k !== 'Vše')
    RETURN    ${kategorie}

Zapamatovat id první karty
    [Documentation]    Dávka 5 (AUDIT-SOULADU-TESTU): zápisové testy si na začátku
    ...    zapamatují `data-id` první karty a dál cílí na ni, ne na pozici
    ...    `nth=0`. Pořadí karet se po zápisu, reloadu nebo filtru může změnit
    ...    a test by pak klikl (a teardown vrátil stav) u jiné akce.
    ...    Id se ukládá do proměnné testu `\${ID_KARTY}`, kterou čte i teardown
    ...    `Vrátit ikonu zapamatované karty`.
    ${id}=    Get Attribute    .karta >> nth=0    data-id
    # Rozsah testu záměrně: id čte teardown (Vrátit ikonu zapamatované karty).
    VAR    ${ID_KARTY}=    ${id}    scope=TEST    # robocop: off=VAR06

Zapamatovat původní stav ikony
    [Documentation]    Přečte stav ikony zapamatované karty a uloží ho do proměnné
    ...    testu `\${PUVODNI_STAV}` pro test i teardown. Volat po
    ...    `Zapamatovat id první karty`.
    [Arguments]    ${trida_ikony}
    ${aktivni}=    Zjistit je-li ikona karty aktivní    ${ID_KARTY}    ${trida_ikony}
    # Rozsah testu záměrně: stav čte teardown (Vrátit ikonu zapamatované karty).
    VAR    ${PUVODNI_STAV}=    ${aktivni}    scope=TEST    # robocop: off=VAR06

Zjistit je-li ikona karty aktivní
    [Arguments]    ${id_karty}    ${trida_ikony}
    ${trida}=    Get Attribute    .karta[data-id="${id_karty}"] >> .ikona-oznaceni.${trida_ikony}    class
    ${aktivni}=    Run Keyword And Return Status    Should Contain    ${trida}    aktivni
    RETURN    ${aktivni}

Ikona karty má být
    [Arguments]    ${id_karty}    ${trida_ikony}    ${ocekavano}    ${msg}=${NONE}
    ${je}=    Zjistit je-li ikona karty aktivní    ${id_karty}    ${trida_ikony}
    IF    $msg is None
        Should Be Equal    ${je}    ${ocekavano}
    ELSE
        Should Be Equal    ${je}    ${ocekavano}    msg=${msg}
    END

Vrátit ikonu zapamatované karty
    [Arguments]    ${trida_ikony}
    [Documentation]    Idempotentní „set to X": u karty `\${ID_KARTY}` přečte AKTUÁLNÍ
    ...    stav a klikne jen tehdy, když se liší od `\${PUVODNI_STAV}`. Použito jako
    ...    [Teardown] – funguje správně bez ohledu na to, v jakém kroku test
    ...    případně spadl. Proměnné testu čte přes Get Variable Value: chybějící
    ...    id (test spadl dřív, než si kartu zapamatoval) znamená, že se nic
    ...    nezapsalo, a teardown nic nedělá; chybějící původní stav bere jako
    ...    neaktivní.
    ${id_karty}=    Get Variable Value    \${ID_KARTY}    ${EMPTY}
    ${ma_byt_aktivni}=    Get Variable Value    \${PUVODNI_STAV}    ${FALSE}
    IF    $id_karty == ''    RETURN
    ${je}=    Zjistit je-li ikona karty aktivní    ${id_karty}    ${trida_ikony}
    IF    ${je} != ${ma_byt_aktivni}
        Click    .karta[data-id="${id_karty}"] >> .ikona-oznaceni.${trida_ikony}
        Wait Until Keyword Succeeds    10s    500ms
        ...    Ikona karty má být    ${id_karty}    ${trida_ikony}    ${ma_byt_aktivni}
    END

Ověřit plný cyklus označení (přidat i odebrat) s reloadem
    [Arguments]    ${id_karty}    ${trida_ikony}
    [Documentation]    Nezávisle na výchozím stavu otestuje OBĚ operace na kartě
    ...    s `data-id=${id_karty}` (ne na pozici, dávka 5):
    ...    1) přepne na OPAK výchozího stavu → Reload → ověří, že persistuje
    ...       (tj. „přidat označení" NEBO „odebrat označení" – podle výchozí hodnoty),
    ...    2) přepne ZPĚT na výchozí stav → Reload → ověří, že i tohle persistuje
    ...       (tedy ten opačný scénář oproti kroku 1 – takže dohromady jsou
    ...       ověřené OBĚ operace: označit i odznačit).
    ...    Na konci je stav vždy shodný s tím, co bylo na začátku. Původní stav
    ...    si volající test uloží před voláním přes `Zapamatovat původní stav ikony`
    ...    (pro [Teardown] jako pojistku).
    ...
    ...    v3.10 DŮLEŽITÉ: mezi kliknutím a Reloadem se čeká na vymizení třídy
    ...    „ukladani" (server round-trip dokončen) – NE jen na optimistický DOM
    ...    flip. Bez tohoto kroku Reload mohl proběhnout dřív, než apiToggle
    ...    reálně zapsal do listu OZNAČENÍ, a test by nedeterministicky padal
    ...    (přesně to se stalo 3. 8. 2026 u ikony hvezda – False != True).
    ${puvodni}=    Zjistit je-li ikona karty aktivní    ${id_karty}    ${trida_ikony}
    ${opak}=    Evaluate    not ${puvodni}

    Click    .karta[data-id="${id_karty}"] >> .ikona-oznaceni.${trida_ikony}
    Wait Until Keyword Succeeds    10s    500ms
    ...    Ikona karty má být    ${id_karty}    ${trida_ikony}    ${opak}
    ...    msg=Krok 1 (přepnutí na opak): optimistická odezva se neprojevila – ${trida_ikony}
    Wait For Elements State
    ...    .karta[data-id="${id_karty}"] >> .ikona-oznaceni.${trida_ikony}:not(.ukladani)
    ...    visible    timeout=${CEKANI_ZAPIS}
    Reload
    # v3.13→oprava: přihlášení žije jen v paměti (dle rozhodnutí 7. 8. 2026,
    # žádné localStorage), takže Reload appku vrátí na dlaždice – bez
    # opětovného přihlášení by .karta nikdy nepřišla A sdílená stránka by
    # zůstala zaseknutá na login-overlay pro VŠECHNY další testy v pořadí.
    Wait For Elements State    header h1    visible    timeout=20s
    Přihlásit se do radaru    ${RF_TEST_USER_ID}    ${RF_TEST_PIN}
    Wait For Elements State    .karta[data-id="${id_karty}"]    visible    timeout=20s
    Ikona karty má být    ${id_karty}    ${trida_ikony}    ${opak}
    ...    msg=Krok 1: po reloadu se přepnutí nepodrželo – zápis do OZNAČENÍ neproběhl (${trida_ikony})

    Click    .karta[data-id="${id_karty}"] >> .ikona-oznaceni.${trida_ikony}
    Wait Until Keyword Succeeds    10s    500ms
    ...    Ikona karty má být    ${id_karty}    ${trida_ikony}    ${puvodni}
    ...    msg=Krok 2 (návrat na původní): optimistická odezva se neprojevila – ${trida_ikony}
    Wait For Elements State
    ...    .karta[data-id="${id_karty}"] >> .ikona-oznaceni.${trida_ikony}:not(.ukladani)
    ...    visible    timeout=${CEKANI_ZAPIS}
    Reload
    Wait For Elements State    header h1    visible    timeout=20s
    Přihlásit se do radaru    ${RF_TEST_USER_ID}    ${RF_TEST_PIN}
    Wait For Elements State    .karta[data-id="${id_karty}"]    visible    timeout=20s
    Ikona karty má být    ${id_karty}    ${trida_ikony}    ${puvodni}
    ...    msg=Krok 2: po reloadu se návrat na původní stav nepodržel (${trida_ikony}) – produkční data mohou zůstat pozměněná!

Otevřít radar
    [Documentation]    v3.14: appka startuje anonymně a login je na vyžádání.
    ...    Suite Setup se přesto přihlašuje (přes badge), protože toggle testy
    ...    ★/✓ přihlášení potřebují. Bez vyhrazeného testovacího profilu
    ...    (RF_TEST_USER_ID/RF_TEST_PIN) radši hlasitě Skip než
    ...    nedeterministické pády na "element not found" o pár řádků níž.
    Skip If    '${RF_TEST_USER_ID}' == '' or '${RF_TEST_PIN}' == ''
    ...    RF_TEST_USER_ID/RF_TEST_PIN nenastaveny – frontend suita vyžaduje vyhrazený testovací profil (viz resources.robot)
    New Browser    chromium    headless=True
    # Browser timeout platí pro page.goto a akce bez vlastního timeoutu (testy,
    # co si otevírají vlastní stránku, ho dědí). Výchozí 10 s = výchozí hodnota
    # knihovny, CI ho zvyšuje (CEKANI_NAVIGACE, viz resources.robot).
    Set Browser Timeout    ${CEKANI_NAVIGACE}
    New Context    viewport={'width': 1280, 'height': 900}
    New Page       ${SITE_URL}
    Wait For Elements State    header h1    visible    timeout=20s
    Povolit testovací profily
    Přihlásit se do radaru    ${RF_TEST_USER_ID}    ${RF_TEST_PIN}
    Počkat na data radaru

Appka má nabízet nové přihlášení po vypršení
    [Documentation]    v3.70 (#99): po odmítnuté relaci je otevřené přihlášení s důvodem
    ...    „Přihlášení vypršelo…“ a badge je zpět na „Přihlásit se“ (anonymní zobrazení).
    Wait For Elements State    \#login-overlay:not(.skryto)    visible    timeout=${CEKANI_ZAPIS}
    Get Text    \#login-duvod    *=    vypršelo
    Get Text    \#uzivatel-badge    ==    Přihlásit se

Obnovit přihlášení testovacího profilu
    [Documentation]    [Teardown] testu odmítnuté relace (v3.70): když appka zůstala odhlášená
    ...    (badge „Přihlásit se“), přihlásí testovací profil přes UI a počká na data.
    ...    Přihlášený stav nechá beze změny.
    ${badge}=    Get Text    \#uzivatel-badge
    IF    $badge == 'Přihlásit se'
        Přihlásit se do radaru    ${RF_TEST_USER_ID}    ${RF_TEST_PIN}
        Počkat na data radaru
    END

Počkat na data radaru
    [Documentation]    Data přicházejí asynchronně (fetch na /exec) → počkat
    ...    na první chip (meta hotová) a první kartu (events hotové), jinak
    ...    testy běží proti prázdnému UI (race condition).
    Wait For Elements State    .chip >> nth=0     visible    timeout=20s
    Wait For Elements State    .karta >> nth=0    visible    timeout=20s

Vrátit notifikace testovacího profilu po selhání
    [Documentation]    [Teardown] zápisového testu notifikací (dávka 6, #34). Po
    ...    úspěchu nedělá nic, test se vrací sám. Po selhání nejdřív obnoví
    ...    sdílenou stránku (reload zahodí otevřený dialog a vrátí přihlášení;
    ...    vlastní [Teardown] přepisuje suite-level, proto se volá tady),
    ...    pak otevře dialog profilu a idempotentně vypne kanál ntfy, pokud
    ...    ho server vrací zapnutý.
    IF    $TEST_STATUS != 'FAIL'    RETURN
    Obnovit sdílenou stránku po selhání
    Click    \#uzivatel-badge
    Wait For Elements State    \#filtry-dialog.open    visible    timeout=5s
    ${zapnuty}=    Get Checkbox State    \#notif-kanal-ntfy
    IF    ${zapnuty}
        Click    \#notif-kanal-ntfy
        Click    \#filtry-ulozit
        Wait For Elements State    \#filtry-dialog.open    detached    timeout=${CEKANI_ZAPIS}
    ELSE
        Click    \#filtry-zavrit
        Wait For Elements State    \#filtry-dialog.open    detached    timeout=5s
    END

Obnovit sdílenou stránku po selhání
    [Documentation]    Suite-level Test Teardown, volaný jen po selhání testu
    ...    (`Run Keyword If Test Failed` v Settings): obnova při každém testu
    ...    by přidala kliky a načítání na běhy, které projdou, a zatížila by
    ...    Apps Script. Zavře cizí stránky (zbylé po pádu), vrátí aktivní
    ...    sdílenou stránku ze Suite Setup a znovu ji načte a přihlásí, čímž
    ...    zmizí otevřené dialogy a popupy a vrátí se výchozí profil,
    ...    kategorie „Vše“, aktuální měsíc kalendáře a scroll nahoře.
    ...    Testy s vlastním [Teardown] (Close Page, Close Context CURRENT)
    ...    tenhle teardown přepisují a stránku si vrací samy.
    ...    Sdílený kontext a stránka jsou první v pořadí vzniku (Suite Setup
    ...    je vytvoří jako první), proto se hledají podle pořadí, ne přes
    ...    proměnné sady.
    ...    Při selhání Suite Setup (profil chybí, test přeskočen) není co obnovovat.
    ${kontexty}=    Get Context Ids
    IF    not $kontexty    RETURN
    Switch Context    ${kontexty}[0]
    ${stranky}=    Get Page Ids
    FOR    ${id}    IN    @{stranky}[1:]
        Close Page    ${id}
    END
    Switch Page    ${stranky}[0]
    Reload
    Wait For Elements State    header h1    visible    timeout=20s
    Přihlásit se do radaru    ${RF_TEST_USER_ID}    ${RF_TEST_PIN}
    Počkat na data radaru

Povolit testovací profily
    [Documentation]    v3.60 (Index.html): testovací profily (ID „rf-…“) se na
    ...    veřejné přihlašovací obrazovce nezobrazují, pokud v prohlížeči
    ...    není příznak kr_testovaci_profily=1. Nastavuje se jednou v Suite
    ...    Setup – localStorage sdílí všechny stránky stejného kontextu
    ...    (New Page), takže platí i pro testy s vlastní stránkou. Testy
    ...    s vlastním New Context (mobil, široké pásmo) se nepřihlašují.
    ...    Musí proběhnout před prvním otevřením přihlášení (dlaždice se
    ...    načítají při prvním otevření overlaye).
    Evaluate JavaScript    body    (el) => window.localStorage.setItem('kr_testovaci_profily', '1')

Přihlásit se do radaru
    [Arguments]    ${uzivatel_id}    ${pin}
    [Documentation]    v3.14: appka startuje anonymně, takže keyword NEJDŘÍV
    ...    otevře login overlay klikem na badge "Přihlásit se" (pokud už není
    ...    otevřený – např. po pokusu o ★ bez přihlášení), pak vybere profil,
    ...    vyplní PIN a počká na skrytí overlay.
    ...    PIN se zadává přes Fill Secret (`$pin`, bez složených závorek), aby se
    ...    hodnota nezapsala do log.html/output.xml – repo je veřejné a reporty
    ...    z CI jsou artefakty ke stažení.
    ${overlay_otevreny}=    Get Element Count    \#login-overlay:not(.skryto)
    IF    ${overlay_otevreny} == 0
        Click    \#uzivatel-badge
    END
    Wait For Elements State    \#login-dlazdice .dlazdice-uzivatel >> nth=0    visible    timeout=${CEKANI_PRIHLASENI}
    Click    .dlazdice-uzivatel[data-uzivatel-id="${uzivatel_id}"]
    Wait For Elements State    \#login-pin-sekce.zobrazit    visible    timeout=5s
    Fill Secret    \#login-pin    $pin
    Click    \#login-potvrdit
    Wait For Elements State    \#login-overlay    hidden    timeout=${CEKANI_PRIHLASENI}

Otevřít radar na mobilním viewportu
    [Documentation]    v3.43 (M): pomocná keyword pro testy prvků
    ...    viditelných jen pod 900px (#kalendar-toggle/#mapa-toggle jsou
    ...    display:none na ≥900px, viz Index.html) – Suite Setup má pevný
    ...    desktopový Context (1280×900), viewport jde nastavit jen při
    ...    `New Context`, proto vlastní Context tady. Volající test musí
    ...    mít `[Teardown]    Close Context    CURRENT` – dokumentace
    ...    `Close Context` v Browser library: "Active context is set to
    ...    the context that was active before this one", takže se tím
    ...    zpátky obnoví desktopový Context ze Suite Setup pro další testy
    ...    v sadě, bez ruční správy ID.
    ...    Od 2. 12. 2026 (analýza úniku #96) v mobilním režimu prohlížeče
    ...    (`isMobile`, dotyk) jako telefon, ne jen úzké okno.
    New Context    viewport={'width': 375, 'height': 800}    isMobile=True    hasTouch=True
    New Page    ${SITE_URL}
    Wait For Elements State    header h1    visible    timeout=20s
    Wait For Elements State    .karta >> nth=0    visible    timeout=20s

Ověřit, že stránka nepřesahuje šířku mobilu
    [Documentation]    Defekt #96: otevře radar ve vlastním mobilním kontextu (isMobile,
    ...    dotyk, DPR 3, jako telefon) a po načtení karet ověří přes
    ...    `\${JS_PRESAHY_MOBILU}`, že stránka ani žádný viditelný prvek nepřesahuje
    ...    `clientWidth`. Kontext se zavře ve FINALLY, takže se vrátí desktopový
    ...    kontext ze Suite Setup i při pádu.
    [Arguments]    ${sirka}    ${vyska}
    New Context    viewport={'width': ${sirka}, 'height': ${vyska}}    isMobile=True    hasTouch=True    deviceScaleFactor=3
    TRY
        New Page    ${SITE_URL}
        Wait For Elements State    \#profil-select    visible    timeout=20s
        Wait For Condition    Element Count    .karta    >    0    timeout=20s
        ${presahy}=    Evaluate JavaScript    html    ${JS_PRESAHY_MOBILU}
        Should Be Empty    ${presahy}    msg=Na šířce ${sirka} px stránka přesahuje: ${presahy}
    FINALLY
        Close Context    CURRENT
    END

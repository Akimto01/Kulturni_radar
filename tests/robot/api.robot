*** Settings ***
Documentation     API kontrakt Kulturního radaru (doGet JSON endpointy).
...
...               Spuštění:
...               robot --variable BASE_URL:https://script.google.com/macros/s/.../exec tests/robot/api.robot
...
...               Pozn.: Apps Script odpovídá 302 přesměrováním na googleusercontent.com –
...               RequestsLibrary redirecty následuje automaticky.
Library           RequestsLibrary
Library           Collections
Library           String
Library           OperatingSystem
Resource          resources.robot

*** Variables ***
${NTFY_TOPIC}      %{NTFY_TOPIC=}
# #78: ntfy.sh drží zprávy jen 12 h, takže prázdné okno je selhání jen v plánovaném
# běhu (neděle večer, samotest v 18:53 je v okně). rf-tests.yml nastaví true pro schedule.
${NTFY_VYZADOVAT_ZPRAVU}    false

*** Test Cases ***
Meta vrací aktivní profil, profily a kategorie
    [Tags]    smoke    api
    ${r}=    GET    ${BASE_URL}    params=api=meta
    Status Should Be    200    ${r}
    ${j}=    Set Variable    ${r.json()}
    Should Be True    ${j}[ok]
    Should Not Be Empty    ${j}[aktivniProfil]
    ${pocet}=    Get Length    ${j}[profily]
    Should Be True    ${pocet} >= 1    Očekávám aspoň jeden profil v LOKALITÁCH
    List Should Contain Value    ${j}[kategorie]    koncerty

Nasazená verze odpovídá repu
    [Tags]    smoke    regrese    api    verze
    [Documentation]    Zachycuje scénář z 8. 8. 2026 (viz SKILL.md sekce 6):
    ...    `clasp deploy` spuštěný BEZ `-i <deploymentId>` nechá produkci
    ...    běžet na staré verzi, i když repo i lokální Apps Script editor
    ...    už mají novější kód. Čte VERZE přímo ze zdroje (ne z dokumentace
    ...    ani z paměti), aby test nezávisel na tom, jestli se repo a
    ...    produkce zrovna rozešly. Krátký timeout + TRY/EXCEPT: bez
    ...    připojení na produkci má test selhat srozumitelnou hláškou,
    ...    ne viset na výchozím (dlouhém) timeoutu RequestsLibrary.
    ${zdroj}=    Get File    ${CURDIR}/../../apps-script/kulturni_radar.gs
    ${shody}=    Get Regexp Matches    ${zdroj}    const VERZE = '([^']+)'    1
    Length Should Be    ${shody}    1
    ...    msg=V kulturni_radar.gs se nenašla konstanta VERZE – regenerovat test?
    ${verze_repo}=    Set Variable    ${shody}[0]
    TRY
        ${r}=    GET    ${BASE_URL}    params=api=meta    timeout=10
    EXCEPT    AS    ${chyba}
        Fail    Produkce nedostupná (${chyba}) – test vyžaduje připojení na BASE_URL (aktuální produkční /exec URL, viz resources.robot)
    END
    Status Should Be    200    ${r}
    ${j}=    Set Variable    ${r.json()}
    Should Be Equal As Strings    ${j}[verze]    ${verze_repo}
    ...    msg=Produkce hlásí verzi „${j}[verze]“, repo má „${verze_repo}“ – zapomenutý "clasp deploy -i" po push? (viz SKILL.md sekce 6)

Nasazená verze frontendu odpovídá repu
    [Tags]    smoke    api    verze
    [Documentation]    Riziko R2 (issue 41): `Index.html` na Cloudflare Pages se nasazuje
    ...    `git push`, nezávisle na backendu. Porovná verzi z komentáře na
    ...    začátku `Index.html` v repu s komentářem na ${SITE_URL}. Při
    ...    nesouladu Cloudflare pravděpodobně ještě nenasadil poslední push
    ...    (po pushi počkat, viz SKILL.md sekce 5).
    ${zdroj}=    Get File    ${CURDIR}/../../apps-script/Index.html
    ${verze_repo}=    Přečíst verzi frontendu z textu    ${zdroj}    Index.html v repu
    TRY
        ${r}=    GET    ${SITE_URL}    timeout=10
    EXCEPT    AS    ${chyba}
        Fail    Frontend nedostupný (${chyba}) – test vyžaduje připojení na SITE_URL (viz resources.robot)
    END
    Status Should Be    200    ${r}
    ${nasazeno}=    Přečíst verzi frontendu z textu    ${r.text}    stránka ${SITE_URL}
    Should Be Equal As Strings    ${nasazeno}    ${verze_repo}
    ...    msg=Frontend na webu hlásí verzi „${nasazeno}“, repo má „${verze_repo}“ – Cloudflare Pages ještě nenasadilo poslední push? (viz SKILL.md sekce 5)

Events vrací akce s validními českými datumy
    [Tags]    smoke    regrese    api
    [Documentation]    Regresní test bugů v3.2–3.3: datumOd nesmí být
    ...                sériové číslo (46156) ani anglický Date string.
    ...                Chyba #17 postihla hlavně jiná města než výchozí, proto se
    ...                kontrolují všechny profily z `?api=meta` (i s diakritikou).
    ...                Profil bez akcí je v pořádku (nové město), ale aspoň jeden
    ...                profil akce mít musí.
    ${profily}=    Načíst názvy profilů
    VAR    ${celkem}=    ${0}
    FOR    ${profil}    IN    @{profily}
        ${j}=    Načíst events profilu    ${profil}
        FOR    ${akce}    IN    @{j}[akce]
            Should Not Be Empty    ${akce}[nazev]    msg=Akce bez názvu v profilu „${profil}“
            Should Match Regexp    ${akce}[datumOd]    ${DATUM_RE}
            ...    msg=datumOd „${akce}[datumOd]“ u „${akce}[nazev]“ (profil „${profil}“) není české datum
        END
        ${celkem}=    Evaluate    ${celkem} + len($j['akce'])
    END
    Should Be True    ${celkem} >= 1    Databáze nemá být prázdná (žádný profil nemá akce)

Events obsahují pole lat/lng pro souřadnice (v3.14)
    [Tags]    mapa    api
    [Documentation]    Schema check – lat/lng musí být v odpovědi přítomné
    ...    klíče (hodnota null, dokud se lokalita ještě negeokódovala na
    ...    pozadí po dalším běhu kontroly). Chytí regresi, kdyby pole zmizelo.
    ...    Kontroluje každou akci aktivního profilu, ne jen první; prázdný
    ...    seznam je selhání se srozumitelnou hláškou, ne IndexError.
    ${aktivni}=    Načíst aktivní profil
    ${j}=    Načíst events profilu    ${aktivni}
    Should Not Be Empty    ${j}[akce]    Aktivní profil „${aktivni}“ nemá žádné akce, schéma nelze ověřit
    FOR    ${akce}    IN    @{j}[akce]
        Dictionary Should Contain Key    ${akce}    lat    msg=Akce „${akce}[nazev]“ nemá klíč lat
        Dictionary Should Contain Key    ${akce}    lng    msg=Akce „${akce}[nazev]“ nemá klíč lng
    END

Events umí filtrovat podle profilu
    [Tags]    api
    [Documentation]    Ověřuje obsah, ne jen echo `profil`: odpověď každého profilu nese
    ...    jeho název a žádné dva profily s neprázdnými akcemi nevracejí identickou množinu
    ...    `id` (rozbitý filtr by vrátil všude totéž). Jednotlivé `id` se mezi profily opakovat
    ...    smí: je to slug z data a názvu akce, ne UUID řádku, a stejná akce může legitimně
    ...    patřit do dvou profilů (sousední města). Profily se berou z `?api=meta`, takže test
    ...    nemá natvrdo jedno město a pokryje i názvy s diakritikou.
    ${profily}=    Načíst názvy profilů
    VAR    &{mnoziny}=    &{EMPTY}
    FOR    ${profil}    IN    @{profily}
        ${j}=    Načíst events profilu    ${profil}
        Should Be Equal    ${j}[profil]    ${profil}
        ${ids}=    Evaluate    '|'.join(sorted(str(a['id']) for a in $j['akce']))
        IF    $ids == ''    CONTINUE
        ${shodne}=    Evaluate    [p for p, s in $mnoziny.items() if s == $ids]
        Should Be Empty    ${shodne}
        ...    msg=Profil „${profil}“ vrací stejnou množinu akcí jako ${shodne}, filtr profilu nefunguje
        Set To Dictionary    ${mnoziny}    ${profil}=${ids}
    END

Places vrací stálá místa se skóre
    [Tags]    api
    [Documentation]    Obsah míst ve všech profilech: každé místo má název, typ a číselné
    ...    skóre a seznam je seřazený sestupně podle skóre. Profil bez míst je v pořádku,
    ...    ale aspoň jeden profil místa mít musí.
    ${profily}=    Načíst názvy profilů
    VAR    ${celkem}=    ${0}
    FOR    ${profil}    IN    @{profily}
        ${pocet}=    Ověřit místa profilu    ${profil}
        ${celkem}=    Evaluate    ${celkem} + ${pocet}
    END
    Should Be True    ${celkem} >= 1    MÍSTA mají být naplněná (žádný profil nemá místa)

Neznámý endpoint vrací chybu, ne pád
    [Tags]    api
    ${r}=    GET    ${BASE_URL}    params=api=neexistuje
    Status Should Be    200    ${r}
    ${j}=    Set Variable    ${r.json()}
    Should Not Be True    ${j}[ok]

Spuštění kontroly s neplatným tokenem je odmítnuto
    [Tags]    api
    [Documentation]    Testuje POUZE zamítací větev – platný token by spustil
    ...                skutečnou kontrolu (API kredit + cooldown), to do CI nepatří.
    ...                Od backendu v3.69 jen POST (`akce: run`); redirect na echo adresu
    ...                se řeší ručně jako u loginu (viz „Poslat POST bez tajných hodnot“).
    ${j}=    Poslat POST bez tajných hodnot    ${{ {'akce': 'run', 'token': 'spatny-token'} }}
    Should Not Be True    ${j}[ok]
    Should Contain    ${j}[error]    token

Notifikační kanál ntfy je živý
    [Tags]    api
    [Documentation]    Monitorovací assert (backlog): radar posílá notifikaci
    ...                minimálně 1× denně (ranní kontrola 8:00), takže pokud
    ...                za posledních 48 h na ntfy nedorazilo NIC, kanál je
    ...                nejspíš mrtvý (špatný topic, tichá chyba sendNotification_,
    ...                změna ntfy API) – a nikdo si toho jinak nevšimne,
    ...                protože mrtvý kanál nemá jak křičet.
    ...                Issue 78: veřejný server ntfy.sh drží zprávy jen 12 h, proto okno
    ...                12 h (dřív 48 h, ve skutečnosti ale stejně jen 12 h). Prázdné
    ...                okno je selhání jen v plánovaném běhu (neděle večer, samotest
    ...                v 18:53 je v okně, \${NTFY_VYZADOVAT_ZPRAVU} nastaví rf-tests.yml);
    ...                v ručním běhu večer po 20:14 by bylo prázdné i u živého kanálu,
    ...                proto se test přeskočí (13. 11. 2026 falešný pád ve 20:44).
    ...                Topic je soukromý → bez \${NTFY_TOPIC} se test přeskočí
    ...                (zpětné lomítko je nutné: RF v dokumentaci rozvíjí proměnné
    ...                a hodnota by skončila v log.html, output.xml i report.html).
    ...                Topic je tajný a repo je veřejné, reporty z CI jsou ke stažení:
    ...                URL i odpověď (události ntfy obsahují "topic") se proto
    ...                zpracují při Log Level NONE a stav se kontroluje až po jeho
    ...                obnovení (zpráva Status Should Be by URL vypsala).
    ...                Řádky odpovědi se nesmí procházet cyklem FOR: RF zapisuje hodnoty
    ...                iterační proměnné do output.xml i při Log Level NONE (ověřeno
    ...                v CI 28. 10. 2026), proto se počítají jedním Evaluate.
    Skip If    '${NTFY_TOPIC}' == ''    NTFY_TOPIC nenastaven – test přeskočen
    ${puvodni_uroven}=    Set Log Level    NONE
    TRY
        ${r}=    GET    https://ntfy.sh/${NTFY_TOPIC}/json    params=poll=1&since=12h    expected_status=any
        ${stav}=    Set Variable    ${r.status_code}
        ${zprav}=    Set Variable    ${0}
        IF    ${stav} == 200
            ${zprav}=    Evaluate    sum(1 for l in $r.text.splitlines() if l.strip() and json.loads(l).get('event') == 'message')    modules=json
        END
    FINALLY
        Set Log Level    ${puvodni_uroven}
    END
    Should Be Equal As Integers    ${stav}    200    ntfy vrátilo jiný stav než 200 (URL se kvůli tajnému tématu nezapisuje)
    Skip If    ${zprav} == 0 and '${NTFY_VYZADOVAT_ZPRAVU}'.lower() != 'true'
    ...    Za 12 h žádná zpráva na ntfy, ruční běh: ntfy.sh drží zprávy jen 12 h, živost nelze ověřit
    Should Be True    ${zprav} >= 1
    ...    Za 12 h nepřišla na ntfy žádná zpráva – notifikační kanál je nejspíš mrtvý

Přihlášení přes API: špatný PIN je odmítnut
    [Tags]    api
    [Documentation]    Negativní případ: nesprávný PIN vrátí ok=false a chybu, ne data profilu.
    ...    Jeden chybný pokus je hluboko pod limitem 5 pokusů; následující test s platným PINem
    ...    počítadlo vynuluje. Opakované spouštění samotného testu zamyká profil (SKILL.md sekce 2).
    Skip If    '${RF_TEST_USER_ID}' == '' or '${RF_TEST_PIN}' == ''
    ...    RF_TEST_USER_ID/RF_TEST_PIN nenastaveny – test přeskočen
    ${j}=    Poslat login POST    ${RF_TEST_USER_ID}    ${TRUE}
    Should Not Be True    ${j}[ok]
    Should Contain    ${j}[error]    PIN
    Should Be Empty    ${j}[jmeno]    Odmítnutý login nesmí vrátit data profilu
    Should Not Be True    ${j}[ma_relaci]    Odmítnutý login nesmí vydat relaci

Přihlášení přes API: neexistující profil je odmítnut
    [Tags]    api
    [Documentation]    Neznámý profil se nezapisuje do počítadla pokusů (nic se nezamyká),
    ...    takže test je bezpečný pro opakování. Nepotřebuje tajnou hodnotu.
    ${j}=    Poslat login POST    neexistujici-profil-rf    ${TRUE}
    Should Not Be True    ${j}[ok]
    Should Contain    ${j}[error]    profil

Přihlášení přes API: správný PIN testovacího profilu
    [Tags]    api
    [Documentation]    Přímý kontrakt POST `akce: login` (mezera z části C POKRYTI.md).
    ...    PIN se čte z \${RF_TEST_PIN}, volání běží při Log Level NONE (viz klíčové slovo
    ...    „Poslat login POST“) a aserce nevypisují hodnoty. Úspěch vynuluje počítadlo
    ...    chybných PINů, proto test běží až po negativních případech.
    Skip If    '${RF_TEST_USER_ID}' == '' or '${RF_TEST_PIN}' == ''
    ...    RF_TEST_USER_ID/RF_TEST_PIN nenastaveny – test přeskočen
    ${j}=    Poslat login POST    ${RF_TEST_USER_ID}    ${FALSE}
    Should Be True    ${j}[ok]    Přihlášení správným PINem selhalo (zamčený profil? viz SKILL.md sekce 2)
    Should Be Equal    ${j}[id]    ${RF_TEST_USER_ID}
    Should Not Be Empty    ${j}[jmeno]
    Should Not Be True    ${j}[ma_pinHash]    Odpověď loginu obsahuje pinHash
    Should Not Be True    ${j}[ma_pin]    Odpověď loginu obsahuje pin
    # v3.69 (#99): relace se ověřuje jen příznaky, hodnota se do testu nevrací.
    Should Be True    ${j}[ma_relaci]    Odpověď loginu nemá relaci ve tvaru id.platnost.podpis
    Should Be True    ${j}[platnost_relace_ok]    Platnost relace není v budoucnu do 12 h

Akce pod profilem bez relace je odmítnuta a nic nezapíše (v3.69)
    [Tags]    api    regrese
    [Documentation]    Issue 99: přepnutí ★ s ID testovacího profilu v těle, ale bez relace, server
    ...    odmítne s `relace: neplatna` a označení se nezmění (stav před a po se čte přes
    ...    relaci testovacího profilu, viz „Načíst označení přes relaci“). Na opraveném
    ...    backendu nic nezapisuje, proto bez tagu `zapis`. Proti backendu starší než v3.69
    ...    by ★ přepnul, proto se spouští až po nasazení.
    Skip If    '${RF_TEST_USER_ID}' == '' or '${RF_TEST_PIN}' == ''
    ...    RF_TEST_USER_ID/RF_TEST_PIN nenastaveny – test přeskočen
    ${profil}    ${id}=    Vybrat první akci aktivního profilu
    ${pred}=    Načíst označení přes relaci    ${profil}    ${id}
    Should Not Be Equal    ${pred}[oblibene]    ${None}    Akce ${id} chybí v osobním výpisu profilu
    ${odp}=    Poslat POST bez tajných hodnot
    ...    ${{ {'akce': 'toggle', 'id': $id, 'typ': 'oblibene', 'uzivatelId': $RF_TEST_USER_ID} }}
    Odpověď má být odmítnutá kvůli relaci    ${odp}    oblibene
    ${po}=    Načíst označení přes relaci    ${profil}    ${id}
    Should Be Equal    ${po}[oblibene]    ${pred}[oblibene]    Toggle bez relace změnil označení akce ${id}

Osobní označení nejdou přečíst bez relace (v3.69)
    [Tags]    api    regrese
    [Documentation]    Issue 99: POST `events` bez relace je odmítnutý (`relace: neplatna`, žádné akce)
    ...    a GET `events` s parametrem `uzivatel` vrátí jen veřejná data (žádná ★ ani ✓).
    ...    Počet označení přes relaci testovacího profilu ukazuje, jestli je kontrola GET
    ...    průkazná: když testovací profil nemá v aktivním profilu nic označeného,
    ...    test to zapíše jako varování.
    Skip If    '${RF_TEST_USER_ID}' == '' or '${RF_TEST_PIN}' == ''
    ...    RF_TEST_USER_ID/RF_TEST_PIN nenastaveny – test přeskočen
    ${profil}=    Načíst aktivní profil
    ${s_relaci}=    Načíst označení přes relaci    ${profil}
    ${odp}=    Poslat POST bez tajných hodnot
    ...    ${{ {'akce': 'events', 'profil': $profil, 'oznacene': True, 'uzivatelId': $RF_TEST_USER_ID} }}
    Odpověď má být odmítnutá kvůli relaci    ${odp}    akce
    ${oznacenych}=    Spočítat označení v GET events s parametrem uzivatel    ${profil}
    Should Be Equal As Integers    ${oznacenych}    0    GET events s parametrem uzivatel vrátil osobní označení
    IF    ${s_relaci}[pocet] == 0
        Log    Testovací profil nemá v profilu „${profil}“ nic označeného, kontrola GET není průkazná    WARN
    END


*** Keywords ***
Načíst názvy profilů
    [Documentation]    Vrátí seznam názvů profilů z `?api=meta` (i s diakritikou).
    ${r}=    GET    ${BASE_URL}    params=api=meta
    Status Should Be    200    ${r}
    ${profily}=    Evaluate    [p['profil'] for p in $r.json()['profily']]
    Should Not Be Empty    ${profily}    Meta nevrací žádný profil
    RETURN    ${profily}

Ověřit místa profilu
    [Documentation]    GET `?api=places&profil=<profil>`: ok, echo profilu, každé místo má název,
    ...    typ a číselné skóre, seznam je seřazený sestupně podle skóre. Vrátí počet míst.
    [Arguments]    ${profil}
    ${r}=    GET    ${BASE_URL}    params=${{ {'api': 'places', 'profil': $profil} }}
    Status Should Be    200    ${r}
    ${j}=    Set Variable    ${r.json()}
    Should Be True    ${j}[ok]
    Should Be Equal    ${j}[profil]    ${profil}
    VAR    ${predchozi}=    ${None}
    FOR    ${misto}    IN    @{j}[mista]
        Ověřit místo    ${misto}    ${profil}    ${predchozi}
        VAR    ${predchozi}=    ${misto}[skore]
    END
    ${pocet}=    Get Length    ${j}[mista]
    RETURN    ${pocet}

Ověřit místo
    [Documentation]    Místo má název, typ a číselné skóre, které není vyšší než skóre předchozího
    ...    místa (seznam je sestupně seřazený). Pro první místo je `\${predchozi}` None.
    [Arguments]    ${misto}    ${profil}    ${predchozi}
    Should Not Be Empty    ${misto}[nazev]    msg=Místo bez názvu v profilu „${profil}“
    Should Not Be Empty    ${misto}[typ]    msg=Místo „${misto}[nazev]“ bez typu (profil „${profil}“)
    Should Be True    isinstance($misto['skore'], (int, float))
    ...    msg=Skóre místa „${misto}[nazev]“ (profil „${profil}“) není číslo
    IF    $predchozi is not None
        Should Be True    $predchozi >= $misto['skore']
        ...    msg=Místa profilu „${profil}“ nejsou seřazená podle skóre (u „${misto}[nazev]“)
    END

Načíst aktivní profil
    [Documentation]    Vrátí název aktivního profilu z `?api=meta`.
    ${r}=    GET    ${BASE_URL}    params=api=meta
    Status Should Be    200    ${r}
    ${aktivni}=    Set Variable    ${r.json()}[aktivniProfil]
    Should Not Be Empty    ${aktivni}
    RETURN    ${aktivni}

Načíst events profilu
    [Documentation]    GET `?api=events&profil=<profil>` (parametr kóduje requests, takže funguje
    ...    i diakritika), ověří stav 200 a ok=true a vrátí JSON.
    [Arguments]    ${profil}
    ${r}=    GET    ${BASE_URL}    params=${{ {'api': 'events', 'profil': $profil} }}
    Status Should Be    200    ${r}
    ${j}=    Set Variable    ${r.json()}
    Should Be True    ${j}[ok]    Events profilu „${profil}“ vrátily ok=false
    RETURN    ${j}

Poslat JSON na exec
    [Documentation]    POST JSON těla na \${BASE_URL} (text/plain jako frontend, bez CORS preflightu)
    ...    a ruční dokončení redirectu na echo adresu (viz „Poslat login POST“). Vrací odpověď
    ...    requests. Logování neřeší: s tajnými hodnotami v těle nebo odpovědi volat jen
    ...    při Log Level NONE (echo adresa v Location je navíc klíč).
    [Arguments]    ${telo}
    ${telo_json}=    Evaluate    json.dumps($telo)    modules=json
    ${r}=    POST    ${BASE_URL}    data=${telo_json}    headers=${{{'Content-Type': 'text/plain;charset=utf-8'}}}
    ...    allow_redirects=${FALSE}    expected_status=any    timeout=30
    ${r}=    Dokončit redirect    ${r}
    RETURN    ${r}

Poslat POST bez tajných hodnot
    [Documentation]    POST JSON těla na \${BASE_URL} (text/plain jako frontend) a vrátí JSON odpovědi.
    ...    Redirect na echo adresu se řeší ručně (viz „Poslat login POST“); Location se
    ...    nevypisuje, proto POST a redirect běží při Log Level NONE. Jen pro těla bez tajných
    ...    hodnot a odpovědi bez osobních dat (zamítací větve).
    [Arguments]    ${telo}
    ${puvodni_uroven}=    Set Log Level    NONE
    TRY
        ${r}=    Poslat JSON na exec    ${telo}
    FINALLY
        Set Log Level    ${puvodni_uroven}
    END
    Should Be Equal As Integers    ${r.status_code}    200
    ...    POST: konečný stav ${r.status_code}, adresa se kvůli echo klíči nevypisuje
    RETURN    ${r.json()}

Poslat login POST
    [Documentation]    POST `akce: login` na \${BASE_URL} a vrátí zúžený slovník ok/error/id/jmeno
    ...    a příznaky ma_pin/ma_pinHash (zbytek odpovědi, např. ntfy téma, se nevrací).
    ...    Apps Script na POST odpoví 302 na dočasnou „echo“ adresu a výsledek je až v GET na ni.
    ...    Automatické následování redirectu v requests POST změní na GET bez těla, proto se
    ...    redirect řeší ručně: POST s allow_redirects=False a pak GET na hlavičku Location.
    ...    Tělo jde jako text/plain (stejně jako ve frontendu, bez CORS preflightu).
    ...    Argumenty nejsou tajné (PIN se bere z \${RF_TEST_PIN} uvnitř), proto smí být
    ...    zapsané v logu; vše s PINem a Location běží při Log Level NONE bez FOR.
    [Arguments]    ${uzivatel_id}    ${spatny_pin}
    ${puvodni_uroven}=    Set Log Level    NONE
    TRY
        VAR    ${pin}=    spatny-pin-rf-test
        IF    not ${spatny_pin}    VAR    ${pin}=    ${RF_TEST_PIN}
        ${telo_json}=    Evaluate    json.dumps({'akce': 'login', 'uzivatelId': $uzivatel_id, 'pin': $pin})    modules=json
        ${r}=    POST    ${BASE_URL}    data=${telo_json}    headers=${{{'Content-Type': 'text/plain;charset=utf-8'}}}
        ...    allow_redirects=${FALSE}    expected_status=any    timeout=30
        ${r}=    Dokončit redirect    ${r}
        # Odpověď úspěšného loginu nese i nastavení notifikací s ntfy tématem profilu.
        # Vrací se jen zúžený slovník, celá odpověď se nesmí dostat do logu (přiřazení
        # návratové hodnoty RF zapisuje už při obnovené úrovni logování).
        ${j}=    Zúžit odpověď loginu    ${r}
    FINALLY
        Set Log Level    ${puvodni_uroven}
    END
    Should Be Equal As Integers    ${r.status_code}    200
    ...    Přihlášení přes API: konečný stav ${r.status_code}, adresa se kvůli echo klíči nevypisuje
    RETURN    ${j}

Zúžit odpověď loginu
    [Documentation]    Z odpovědi loginu vrátí jen ok/error/id/jmeno a příznaky ma_pin/ma_pinHash,
    ...    od v3.69 i ma_relaci (tvar id.platnost.podpis s 13místnou platností v ms)
    ...    a platnost_relace_ok (platnost v budoucnu, nejvýš 12 h a 5 min rezervy).
    ...    Volat jen při Log Level NONE: odpověď obsahuje ntfy téma profilu a relaci.
    [Arguments]    ${odpoved}
    ${odp}=    Evaluate    $odpoved.json() if $odpoved.status_code == 200 else {}
    ${casti}=    Evaluate    str($odp.get('relace', '')).split('.')
    VAR    &{j}=
    ...    ok=${{ $odp.get('ok', False) }}
    ...    error=${{ str($odp.get('error', '')) }}
    ...    id=${{ str($odp.get('id', '')) }}
    ...    jmeno=${{ str($odp.get('jmeno', '')) }}
    ...    ma_pin=${{ 'pin' in $odp }}
    ...    ma_pinHash=${{ 'pinHash' in $odp }}
    ...    ma_relaci=${{ len($casti) == 3 and bool($casti[0]) and len($casti[1]) == 13 and $casti[1].isdigit() and len($casti[2]) >= 43 }}
    ...    platnost_relace_ok=${{ 0 < float($odp.get('relacePlatnostDo') or 0) - time.time() * 1000 <= (12 * 3600 + 300) * 1000 }}
    RETURN    ${j}

Vybrat první akci aktivního profilu
    [Documentation]    Vrátí aktivní profil a ID jeho první akce z veřejného `?api=events`;
    ...    bez akcí test přeskočí.
    ${profil}=    Načíst aktivní profil
    ${verejne}=    Načíst events profilu    ${profil}
    Skip If    not $verejne['akce']    Aktivní profil „${profil}“ nemá žádnou akci k označení
    RETURN    ${profil}    ${verejne}[akce][0][id]

Odpověď má být odmítnutá kvůli relaci
    [Documentation]    Issue 99: ok=false, `relace: neplatna` a v odpovědi chybí pole `${pole_dat}`,
    ...    které by nesla úspěšná odpověď (žádná data profilu).
    [Arguments]    ${odp}    ${pole_dat}
    Should Not Be True    ${odp}[ok]
    Should Be Equal    ${odp}[relace]    neplatna
    Dictionary Should Not Contain Key    ${odp}    ${pole_dat}    Odmítnutá odpověď nese pole ${pole_dat}

Spočítat označení v GET events s parametrem uzivatel
    [Documentation]    Issue 99: GET `?api=events` s `uzivatel` testovacího profilu a `oznacene=1`;
    ...    vrátí počet akcí s ★ nebo ✓ (od v3.69 má být 0, parametr se ignoruje).
    [Arguments]    ${profil}
    ${r}=    GET    ${BASE_URL}
    ...    params=${{ {'api': 'events', 'profil': $profil, 'oznacene': '1', 'uzivatel': $RF_TEST_USER_ID} }}
    Status Should Be    200    ${r}
    ${pocet}=    Evaluate    sum(1 for a in $r.json()['akce'] if a.get('oblibene') or a.get('navstivenoDne'))
    RETURN    ${pocet}

Načíst označení přes relaci
    [Documentation]    Issue 99: přihlásí testovací profil (PIN z \${RF_TEST_PIN}), POST `events` s jeho
    ...    relací a vrátí jen zúžený slovník: `pocet` označených akcí profilu a `oblibene`
    ...    zadané akce (None, když v odpovědi není). PIN, relace i celé odpovědi zůstávají
    ...    uvnitř bloku Log Level NONE, do logu jde jen vrácený slovník.
    [Arguments]    ${profil}    ${id_akce}=${EMPTY}
    VAR    &{vysledek}=    ok=${FALSE}    pocet=${0}    oblibene=${None}
    ${puvodni_uroven}=    Set Log Level    NONE
    TRY
        ${r}=    Poslat JSON na exec    ${{ {'akce': 'login', 'uzivatelId': $RF_TEST_USER_ID, 'pin': $RF_TEST_PIN} }}
        ${relace}=    Evaluate    ($r.json() if $r.status_code == 200 else {}).get('relace', '')
        ${r}=    Poslat JSON na exec    ${{ {'akce': 'events', 'profil': $profil, 'oznacene': True, 'relace': $relace} }}
        ${odp}=    Evaluate    $r.json() if $r.status_code == 200 else {}
        VAR    &{vysledek}=
        ...    ok=${{ $odp.get('ok', False) is True and bool($relace) }}
        ...    pocet=${{ sum(1 for a in ($odp.get('akce') or []) if a.get('oblibene') or a.get('navstivenoDne')) }}
        ...    oblibene=${{ dict((a.get('id'), bool(a.get('oblibene'))) for a in ($odp.get('akce') or [])).get($id_akce) }}
    FINALLY
        Set Log Level    ${puvodni_uroven}
    END
    Should Be True    ${vysledek}[ok]
    ...    Čtení označení přes relaci selhalo (přihlášení nebo POST events; hodnoty se nevypisují)
    RETURN    ${vysledek}

Dokončit redirect
    [Documentation]    Když odpověď je přesměrování, přečte výsledek GET na `Location`
    ...    (echo adresa obsahuje klíč, proto se volá jen při Log Level NONE).
    [Arguments]    ${odpoved}
    IF    $odpoved.status_code in (301, 302, 303, 307, 308)
        ${odpoved}=    GET    ${odpoved.headers}[Location]    expected_status=any    timeout=30
    END
    RETURN    ${odpoved}

Přečíst verzi frontendu z textu
    [Documentation]    Vrátí číslo verze z komentáře „Kulturní radar Index.html vX.YY“
    ...    v zadaném textu; selže, když komentář chybí nebo je víc než jeden.
    [Arguments]    ${text}    ${odkud}
    ${shody}=    Get Regexp Matches    ${text}    <!-- Kulturní radar Index\\.html v([0-9.]+)    1
    Length Should Be    ${shody}    1
    ...    msg=V textu (${odkud}) se nenašel právě jeden komentář s verzí „Kulturní radar Index.html vX.YY“
    RETURN    ${shody}[0]

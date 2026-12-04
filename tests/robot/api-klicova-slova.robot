*** Settings ***
Documentation     Sdílená klíčová slova API sady (api.robot): čtení meta, events a míst,
...               POST na /exec s ručním dokončením redirectu, přihlášení testovacího profilu
...               a práce s relací (#99). Klíčová slova s PINem, relací nebo echo adresou
...               volají API jen při Log Level NONE a vracejí zúžené slovníky (vzor z #33).
...               Importuje se přes `Resource    api-klicova-slova.robot` v api.robot.
Library           Collections
Library           String
Library           RequestsLibrary
Resource          resources.robot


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

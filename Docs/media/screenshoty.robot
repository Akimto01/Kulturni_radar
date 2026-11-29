*** Settings ***
Documentation       Znovu vygenerovatelné screenshoty do README (#14, dávka 2).
...                 Úlohy (Tasks), ne testy: soubor leží mimo tests/robot/, takže se
...                 nepočítá do testů, dry runu ani lintu v CI. Jen čte produkci
...                 v anonymním režimu (bez přihlášení), viewport 1280×900.
...                 Spuštění z kořene repa:
...                 robot --output NONE --report NONE --log NONE Docs/media/screenshoty.robot
...                 Snímek mapy (dlaždice) se pak zmenší pod ~500 kB kvantováním barev:
...                 magick Docs/media/screenshot-mapa.png -colors 256 Docs/media/screenshot-mapa.png
...                 Před commitem nové snímky projít: žádný profil, jméno, PIN,
...                 ntfy téma ani e-mail, jen veřejné akce.
Library             Browser
Resource            ../../tests/robot/resources.robot
Suite Setup         New Browser    chromium    headless=True
Suite Teardown      Close Browser


*** Variables ***
${CIL}      ${CURDIR}


*** Tasks ***
Seznam akcí
    [Documentation]    Horní část stránky: hlavička, výběr města, filtry a první karty.
    [Teardown]    Close Context
    Otevřít radar anonymně
    Take Screenshot    filename=${CIL}${/}screenshot-seznam    fullPage=False

Mapa s otevřeným popupem
    [Documentation]    Klik na titulek karty vybere pin na mapě, klik na pin otevře popup.
    [Teardown]    Close Context
    Otevřít radar anonymně
    Click    ${FRAME} .nazev-klikatelna >> nth=0
    Wait For Elements State    ${FRAME} \#mapa .pin-vybrany    visible    timeout=10s
    # povoleno: dobíhá animace přiblížení mapy (flyTo), snímek nesmí zachytit pohyb
    Sleep    2s
    Click    ${FRAME} \#mapa .pin-vybrany
    Wait For Elements State    ${FRAME} .leaflet-popup .mapa-popup    visible    timeout=5s
    Scroll To Element    ${FRAME} \#mapa
    # povoleno: popup a dlaždice mapy se po posunu dokreslí
    Sleep    1s
    Take Screenshot    filename=${CIL}${/}screenshot-mapa    fullPage=False

Kalendář s náhledem akcí dne
    [Documentation]    Mobilní viewport (412×900): kalendář otevřený tlačítkem v hlavičce,
    ...    najetí na den s akcí ukáže náhled akcí dne. Na desktopu je kalendář
    ...    v postranním panelu malý a snímek by se skoro nelišil od seznamu.
    [Teardown]    Close Context
    New Context    viewport={'width': 412, 'height': 900}
    New Page    ${SITE_URL}
    Wait For Elements State    ${FRAME} .karta >> nth=0    visible    timeout=20s
    Wait For Elements State    ${FRAME} \#login-overlay:not(.skryto)    detached    timeout=5s
    Click    ${FRAME} \#kalendar-toggle
    Wait For Elements State    ${FRAME} \#kalendar-panel.otevreno    visible    timeout=5s
    Hover    ${FRAME} \#kalendar-mrizka .kalendar-den.ma-akce >> nth=0
    Wait For Elements State    ${FRAME} \#kalendar-tooltip.zobrazeno    visible    timeout=5s
    Take Screenshot    filename=${CIL}${/}screenshot-kalendar    fullPage=False


*** Keywords ***
Otevřít radar anonymně
    [Documentation]    Vlastní kontext bez localStorage: appka startuje anonymně,
    ...    bez přihlašovací obrazovky a bez testovacích profilů.
    New Context    viewport={'width': 1280, 'height': 900}
    New Page    ${SITE_URL}
    Wait For Elements State    ${FRAME} .karta >> nth=0    visible    timeout=20s
    Wait For Elements State    ${FRAME} \#login-overlay:not(.skryto)    detached    timeout=5s

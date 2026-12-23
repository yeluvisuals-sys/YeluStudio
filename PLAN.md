# PLAN.md — YeluStudio

Eigen desktop-foto-editor voor auto- en vastgoedfotografie.
Versie 1 van het plan, 15 december 2026. **Status: goedgekeurd door Yenthe op 15 december 2026.**

Naam gekozen door Yenthe op 15 december 2026.

---

## 1. Jouw hardware, eerlijk bekeken

| Onderdeel | Wat je hebt | Wat dat betekent |
|---|---|---|
| Laptop | HP EliteBook 650 G9 | Degelijke zakelijke laptop, geen werkstation |
| Processor | Intel i5-1235U (10 kernen, 12 threads, zuinig 15 W-model) | Prima voor de interface en voor bewerkingen in de achtergrond, maar zware filters op de volle foto duren seconden in plaats van een fractie |
| Geheugen | 16 GB | Genoeg voor 33 MP met 10 lagen, maar krap als Lightroom of een browser met veel tabs tegelijk open staat |
| Videokaart | Intel UHD Graphics, ingebouwd, **geen eigen videogeheugen** (deelt het gewone RAM) | De belangrijkste beperking. Zie hieronder |
| Camera | Sony A7C II, 33 MP, .ARW | Wordt ondersteund door LibRaw 0.22 (de RAW-bibliotheek die ik wil gebruiken) |
| Besturingssysteem | Windows 11 Pro 64-bit | Geen probleem |

### Een goedkope verbetering die ik je sterk aanraad

Je laptop toont "Intel UHD Graphics". Dezelfde processor heet "Intel Iris Xe" zodra er **twee gelijke geheugenlatjes** in zitten (dual channel). Met maar één latje schakelt Intel de snellere grafische modus uit. Dat gebeurt vaak bij zakelijke laptops met 1 × 16 GB.

- Controleer het zelf: **Taakbeheer → Prestaties → Geheugen**, kijk bij "Gebruikte sleuven". Staat daar "1 van 2", dan is dit de oorzaak.
- Oplossing: een tweede, identiek latje van 16 GB (DDR4-3200 SO-DIMM) bijsteken. Dat kost meestal 35 à 60 euro.
- Resultaat: 32 GB geheugen én ongeveer dubbel zo snelle grafische rekenkracht. Dat merk je bij penseel, zoomen, filters en vooral bij de AI-functies.

De app werkt ook zonder deze upgrade, maar alle snelheidsdoelen hieronder zijn gemeten op je huidige laptop.

### Wat lokaal haalbaar is en wat niet

| Onderdeel | Haalbaar op deze laptop? |
|---|---|
| Fase 1 t/m 5 (lagen, selecties, retoucheren, kleur, RAW, filters, HDR, panorama, batch, PSD) | **Ja.** Penseel en zoomen kunnen direct aanvoelen dankzij tegels en vooraf berekende verkleinde versies. Zware filters op de volle 33 MP tonen meteen een voorbeeld op schermresolutie en rekenen de volle foto met voortgangsbalk |
| AI: onderwerp, lucht of object selecteren, achtergrond verwijderen | **Ja**, een paar seconden per foto |
| AI: kleine objecten verwijderen (kabels, vuilnisbakken, nummerplaten, reflecties) | **Ja**, met een klein gespecialiseerd model, enkele seconden per uitsnede |
| AI: opschalen en ruis verwijderen | **Ja, maar traag**: bij 33 MP reken op enkele minuten, in de achtergrond met annuleerknop |
| AI: lucht vervangen met aangepaste belichting | **Ja** (selectie via AI, belichting aanpassen is klassieke beeldbewerking) |
| AI: generatief vullen en uitbreiden met een tekstopdracht (grote stukken nieuw beeld verzinnen) | **Nauwelijks.** De modellen die dit goed doen hebben 8 tot 24 GB eigen videogeheugen nodig. Op jouw laptop duurt één variant met een klein model enkele minuten, met matige kwaliteit. Drie varianten wordt al snel 10 minuten of meer |
| AI: bewerken via een vrije tekstopdracht ("maak het avond") | **Niet zinvol lokaal.** Dat vraagt de grootste modellen |

Ik bouw de AI-functies zo dat het model verwisselbaar is. Koop je later een laptop of externe pc met een NVIDIA-kaart, dan schakel je over op de grote modellen zonder de editor te herbouwen.

Over de cloud-reserve: je wilt het liefst kosteloos. Ik bouw de cloud-reserve daarom **niet** in fase 6, tenzij je dat later toch wilt. Er wordt dus nooit een foto verstuurd.

---

## 2. Architectuur in gewone taal

De app bestaat uit vier delen die los van elkaar draaien. Als één deel crasht, blijven de andere werken en gaat je werk niet verloren.

```
┌─────────────────────────────────────────────────────────┐
│  1. Interface  (Electron + TypeScript + React)          │
│     panelen, gereedschap, menu's, sneltoetsen           │
│     tekent het canvas met de videokaart (WebGPU)        │
└───────────────┬─────────────────────────┬───────────────┘
                │                         │
┌───────────────▼─────────────┐ ┌─────────▼───────────────┐
│ 2. Beeldmotor (Rust)        │ │ 4. AI-dienst (Python)   │
│  apart proces               │ │  apart proces, optioneel│
│  openen/opslaan, RAW,       │ │  ONNX Runtime +         │
│  kleurbeheer, filters,      │ │  OpenVINO (Intel)       │
│  HDR, panorama, export      │ │  plug-ins per model     │
└───────────────┬─────────────┘ └─────────────────────────┘
                │
┌───────────────▼─────────────────────────────────────────┐
│ 3. Opslag: projectbestand, tegelcache op schijf,        │
│    autosave-logboek voor herstel na een crash           │
└─────────────────────────────────────────────────────────┘
```

### Waarom deze keuzes

- **Electron + TypeScript + React** (jouw voorstel): goed gekozen. Er bestaan veel bewezen onderdelen voor panelen en menu's, en het draait goed op Windows. Ik houd het.
- **Rendering met WebGPU, in tegels**: de foto wordt opgeknipt in tegels van 256 × 256 pixels. Bij een penseelstreek wordt alleen het stukje onder het penseel opnieuw berekend, niet de hele foto van 33 MP. Bij zoomen worden vooraf verkleinde versies gebruikt. WebGPU werkt op jouw Intel-kaart. Als het ooit faalt, valt de app terug op WebGL2 (trager, maar werkt).
- **Rust in plaats van WebAssembly voor zware bewerkingen**: ik wijk hier licht af van je voorstel. WebAssembly is beperkt in geheugen (praktisch ongeveer 4 GB) en kan de bewezen C-bibliotheken (LibRaw, LittleCMS, OpenCV) minder goed gebruiken. Een Rust-proces naast de interface gebruikt alle processorkernen, heeft geen geheugenplafond en kan crashen zonder de interface mee te sleuren.
- **Intern 16-bit float per kanaal** voor lagen (half float), en **32-bit float** voor alle berekeningen. Een 33 MP-laag kost zo 264 MB in plaats van 528 MB. Met 32-bit voor elke laag zouden 10 lagen al 5,3 GB innemen, en dat is te veel naast Windows op 16 GB. Half float is ruim nauwkeuriger dan 16-bit integer en behoudt lichtwaarden boven wit (nodig voor HDR). Nergens wordt stilletjes naar 8-bit teruggegaan. Alleen bij export naar JPEG of 8-bit PNG gebeurt dat, en dat meldt de app dan.
- **Geheugenbeheer**: tegels die je niet bekijkt, worden gecomprimeerd en zo nodig naar schijf geschreven. Zo blijft de app werken bij grote projecten en blijft er ruimte voor onbeperkt ongedaan maken.
- **Niet-destructief**: het origineel wordt nooit overschreven. Een RAW of JPEG wordt bij openen gekopieerd in het project. Exporteren schrijft altijd een nieuw bestand, en de app weigert over het bronbestand te schrijven.
- **Ongedaan maken**: elke stap bewaart alleen de tegels die veranderden. Daardoor kan de geschiedenis heel lang zijn. De limiet is instelbaar (standaard 4 GB, oudste stappen eerst naar schijf).
- **Autosave en herstel**: elke wijziging komt in een logboek op schijf. Na een crash vraagt de app bij opstart of je het werk wilt herstellen.

### Eigen projectformaat (.yelu)

Eén bestand met daarin:
- een leesbaar JSON-deel met de lagenstructuur, hulplijnen en instellingen
- de pixeldata per laag, als gecomprimeerde tegels (zstd) in half float
- het ingesloten originele bronbestand (RAW of JPEG), ongewijzigd

Afwijking van het eerste plan (fase 1): het is geen zip maar een eigen, eenvoudiger bestandsopbouw, zodat grote projecten snel en zonder extra kopie opgeslagen worden. De geschiedenis zit niet in het projectbestand (wel in de automatische herstelbestanden), en er is nog geen miniatuur voor Windows Verkenner: dat vraagt een aparte Windows-uitbreiding en staat op de lijst voor later.

Het formaat krijgt een versienummer, zodat oudere projecten altijd blijven openen.

### Bibliotheken (geen code van Adobe)

| Bibliotheek | Waarvoor | Licentie | Opmerking |
|---|---|---|---|
| Electron, React, TypeScript | Interface | MIT / Apache 2.0 | Zeer actief onderhouden |
| dockview (of vergelijkbaar, te kiezen in fase 1) | Verplaatsbare panelen | MIT | Wordt in fase 1 gecontroleerd op onderhoud |
| LibRaw 0.22 | RAW openen (.ARW van de A7C II) | LGPL 2.1 of CDDL 1.0 | Actief, A7C II ondersteund |
| LittleCMS 2 | ICC-kleurbeheer | MIT | De standaard in open-source fotosoftware |
| Lensfun | Lenscorrectie | LGPL 3 (database CC BY-SA 3.0) | Controle in fase 3 welke Sony-lenzen erin zitten |
| libjpeg-turbo, libpng, libtiff, libwebp (of Rust-equivalenten) | Bestandsformaten | Vrije BSD-achtige licenties | Industriestandaard |
| photocraft-algo (storytold/photocraft) | Uitlijnen, HDR, panorama, focus stacking (in fase 5 gekozen in plaats van OpenCV: zuiver Rust, geen extra installatie) | MIT of Apache 2.0 | Actief |
| craft-psd (storytold/craft-libs) | PSD en PSB lezen en schrijven (in fase 5 gekozen in plaats van ag-psd: zit al in de beeldmotor) | MIT of Apache 2.0 | Actief |
| ONNX Runtime + OpenVINO | AI-modellen draaien op Intel | MIT / Apache 2.0 | OpenVINO is van Intel en haalt het meeste uit jouw chip |

LGPL betekent: je mag het gebruiken, ook commercieel, zolang de bibliotheek los meegeleverd wordt. Dat doe ik.

De lijst wordt bij de start van elke fase opnieuw gecontroleerd op licentie en onderhoud. Wijzigingen komen in dit bestand.

---

## 3. Voorlopige AI-modellentabel

**Voorlopig.** Zoals je vroeg, zoek ik bij de start van fase 6 opnieuw op wat dan het beste is. Licenties worden dan op de officiële modelpagina gecontroleerd, niet op blogs.

| Model | Taak | Geheugen nodig | Download | Licentie | Commercieel? |
|---|---|---|---|---|---|
| BiRefNet | Achtergrond verwijderen, onderwerp selecteren | ~1 à 2 GB RAM | ~0,9 GB | MIT | Ja |
| SAM 2 (klein) | Selecteren met een klik | ~1 GB | ~0,2 GB | Apache 2.0 | Ja |
| Grounding DINO of Florence-2 | Selecteren via tekst ("lucht", "vuilnisbak") | ~2 GB | 0,5 à 1 GB | Apache 2.0 / MIT | Ja |
| LaMa | Objecten verwijderen | ~1 GB | ~0,2 GB | Apache 2.0 | Ja |
| Moebius (nieuw, juni 2026) | Objecten verwijderen en invullen | onbekend, klein model | ~1 GB | MIT volgens de makers, nog te bevestigen | Waarschijnlijk ja |
| Real-ESRGAN | Opschalen | ~2 GB | ~0,1 GB | BSD 3 | Ja |
| Qwen-Image (+ inpaint) | Generatief vullen en uitbreiden | 16 à 24 GB videogeheugen | 20+ GB | Apache 2.0 | Ja, maar **te zwaar voor deze laptop** |
| FLUX.1 Fill [dev] | Generatief vullen | 16+ GB | 20+ GB | Niet-commercieel | **Nee**, wordt niet gebruikt |

Samen ongeveer 3 à 5 GB download voor de modellen die op jouw laptop zinvol zijn.

### Eisen die ik inbouw voor elk AI-resultaat
- Altijd op een nieuwe laag met masker, met 3 varianten om uit te kiezen.
- Pixels buiten de selectie blijven bit-voor-bit gelijk (wordt automatisch getest).
- Bij grote foto's: een uitsnede rond de selectie op volle kwaliteit, daarna naadloos ingevoegd met aangepaste korrel en scherpte.
- Beschermde zones (logo's, velgen, carrosserielijnen) kun je aanduiden en blijven ongemoeid.
- Modellen zijn plug-ins: een map met het model en een klein beschrijvingsbestand.

---

## 4. Fases

Elke fase wordt opgedeeld in kleine stappen. Na elke werkende stap volgt een git-commit. Een fase is pas klaar als:
1. alles echt werkt, zonder placeholders, TODO's of knoppen die niets doen
2. de automatische tests slagen
3. ik de app zelf heb gestart en getest met een echte foto
4. jij een korte testlijst hebt gekregen en akkoord gaf

**Snelheidsdoelen** gelden op jouw huidige laptop, met een foto van 33 MP (7008 × 4672) en 10 lagen:
- penseel volgt de muis zonder zichtbare vertraging (scherm ververst minstens 50 keer per seconde tijdens het schilderen)
- zoomen en pannen vloeiend (minstens 50 beelden per seconde)
- openen van een JPEG van 33 MP: minder dan 3 seconden
- alles wat langer duurt dan 1 seconde toont voortgang en een annuleerknop

### Fase 1: Fundament
Stappen: (a) leeg venster met panelen en donker thema → (b) canvas met zoomen, pannen, roteren → (c) lagen en overvloeimodi → (d) maskers en uitknipmaskers → (e) geschiedenis, autosave en herstel → (f) openen/exporteren en projectformaat → (g) sneltoetsen, linialen, hulplijnen.

Acceptatiecriteria:
- JPEG, PNG, TIFF (8, 16 en 32-bit) en WebP openen en exporteren; ingesloten ICC-profiel wordt gelezen en bij export meegeschreven
- Werkruimteprofielen sRGB, Adobe RGB, Display P3, ProPhoto RGB; omzetten tussen profielen
- Project opslaan en opnieuw openen geeft exact dezelfde pixels (automatische test)
- Canvas: zoomen (1 % tot 3200 %), pannen, roteren van de weergave, linialen, versleepbare hulplijnen
- Lagen: groepen, dekking, minstens 16 overvloeimodi (normaal, vermenigvuldigen, bleken, bedekken, zacht licht, kleur, kleurtoon, verzadiging, lichtsterkte, …), laagmaskers, uitknipmaskers
- Geschiedenispaneel met onbeperkt ongedaan maken binnen de geheugenlimiet
- Sneltoetsen aanpasbaar en bewaard
- Na een gesimuleerde crash biedt de app herstel aan zonder verlies van meer dan de laatste paar seconden
- Interface in het Nederlands, Engelse term in de tooltip
- Windows-installer (.exe) automatisch gebouwd

### Fase 2: Selecteren en retoucheren
- Rechthoek, ellips, lasso, veelhoek, toverstaf, kleurbereik
- Selectie verfijnen: doezelen, uitbreiden/inkrimpen, randdetectie
- Penseel met hardheid, flow, dekking en vloeiing van de streek. **Drukgevoeligheid** wordt ondersteund voor als je ooit een pen gebruikt, maar ik test het met muis zoals je werkt
- Gum, verloop
- Kloonstempel, retoucheerpenseel, tegenhouden en doordrukken
- Frequentiescheiding (als één actie die twee lagen maakt)
- Pentool met bezier-paden, bewerkbaar, omzetbaar naar selectie

Criteria: elk gereedschap werkt op 16-bit float zonder kwaliteitsverlies (automatische test), penseel haalt het snelheidsdoel.

### Fase 3: Kleur en RAW
- Aanpassingslagen: curven, niveaus, belichting, HSL, kleurbalans, zwart-wit, 3D-LUT's (.cube)
- RAW-ontwikkeling van .ARW: witbalans, belichting, hooglichten, schaduwen, ruisreductie, verscherpen
- Lenscorrectie (Lensfun) en perspectief, rechte verticalen (handmatig met hulplijnen en automatisch)
- Histogram, clipping-waarschuwing, voor/na-weergave

Criteria: RAW-ontwikkeling is niet-destructief en altijd opnieuw aanpasbaar; aanpassingslagen hebben live voorbeeld; rechte verticalen getest op een echte vastgoedfoto van jou.

### Fase 4: Transformeren, tekst en filters
Stand 17 december 2026: alles hieronder is gebouwd en getest (zie FEATURES.md voor de beperkingen); wacht op de test en goedkeuring van Yenthe. Open vraag: 'kleurverlopen' in het RAW-venster (kleurgradatie is er; een verloopfilter nog niet).
- Vrij transformeren, perspectief, verdraaien (warp), uitvloeien (liquify)
- Slimme objecten en bewerkbare slimme filters
- Tekst, vormen, laagstijlen (slagschaduw, gloed, lijn, …)
- Gaussiaanse vervaging, bewegingsonscherpte, lensvervaging, onscherp masker/verscherpen, korrel
- Op vraag van Yenthe (16 december 2026), als eerste deel van fase 4:
  - RAW-venster uitbreiden met tooncurve (parametrisch en met punten, ook per kanaal), kleurmixer (kleurtoon, verzadiging en luminantie per kleur), puntkleur en kleurgradatie (schaduwen, middentonen, hooglichten)
  - Bibliotheek met voorinstellingen: Lightroom-presets (.xmp, en oudere .lrtemplate) importeren, met een voorbeeld toepassen in het RAW-venster, eigen voorinstellingen bewaren. Ook de Lightroom-instellingen in een .xmp naast een ARW overnemen. Met een duidelijke melding van wat niet exact overgenomen wordt (bijvoorbeeld maskers en AI-functies van Lightroom)

- Op vraag van Yenthe (16 december 2026), extra gereedschappen, gegroepeerd in uitklapmenu's in de gereedschapsbalk zoals in zijn voorbeelden (één sneltoets per groep, Shift+toets wisselt binnen de groep):
  - Selecteren: rechthoek, ovaal, cirkel (vaste ronde vorm), lasso, veelhoeklasso, magnetische lasso, toverstaf, snelle selectie (penseel dat langs randen selecteert, zonder AI)
  - Retoucheren: snel retoucheerpenseel, retoucheerpenseel, reparatie (patch), verplaatsen met behoud van inhoud, rode ogen verwijderen
  - Penselen: penseel, potlood (harde rand, pixel voor pixel), kleur vervangen
  - Gummen: gum, achtergrondgum, tovergum
  - Verloop en emmer; vervagen, verscherpen en natte vinger; tegenhouden, doordrukken en spons
  - Tekst horizontaal en verticaal
  - Pen, pen voor vrije vorm, krommingspen, ankerpunt toevoegen, ankerpunt verwijderen, punt omzetten; padselectie en directe selectie
  - Vormen: rechthoek, ovaal, lijn, veelhoek/ster (parametrische vorm), eigen vormen
  - Handje en weergave roteren
  - RAW-venster: vignet na bijsnijden, korrel, gloed; ruisvermindering met één schuif plus handmatige instellingen

### Fase 5: Workflow voor auto en vastgoed
- HDR samenvoegen en belichtingen mengen met maskers
- Panorama en focus stacking
- Automatisch uitlijnen en stapelen (ook lightpainting en opnames met polarisatiefilter)
- Acties opnemen en in batch toepassen
- Exportpresets (web, Instagram, druk) met watermerk
- PSD importeren en exporteren, met een duidelijke melding van wat niet exact wordt overgenomen. Omdat je geen PSD's uitwisselt, krijgt dit een lagere prioriteit binnen de fase
- Stand 17 december 2026: alles gebouwd en automatisch getest (versie 0.5.0). HDR en panorama zijn getest met reeksen die uit één ARW nagebootst zijn, omdat er nog geen echte reeksen waren

### Fase 6: AI-tools, lokaal
Op vraag van Yenthe (16 december 2026) komen hier ook bij: objecten selecteren door eroverheen te bewegen of een kader te trekken, automatisch lucht, onderwerp en mensen selecteren, object vervangen met een tekstopdracht, verscherpen met AI, ruis verminderen met AI en superresolutie. Doel: uiteindelijk uitgebreider dan Photoshop.
Zie hoofdstuk 3. Generatief vullen/uitbreiden en bewerken via tekst bouw ik als plug-ins die op jouw laptop werken met een klein model en een eerlijke tijdsinschatting, of die worden aangeraden voor sterkere hardware. Dat leg ik je bij de start van fase 6 opnieuw voor.

---

### Fase 9: Sneller, slimmer en bewerken met een opdracht

Toevoegingen (tekst, acties, ogen dicht), betere maskers en portretten, sneller openen en opslaan, AI-ruis op RAW, automatisch
rechtzetten en bijsnijden, trefwoorden, en bewerken met een tekstopdracht via een lokaal taalmodel. Niet in deze fase:
terugschrijven naar Lightroom, video, ondertekende installer en automatische updates.

### Fase 10: Wat nog ontbreekt tegenover Photoshop

Goedgekeurd op 22 december 2026, in zeven blokken met na elk blok een testversie:

1. Dagelijkse basis: beeld- en canvasgrootte, kopiëren en plakken, selectie transformeren, snelmasker, lagen vergrendelen, uitlijnen en zoeken, magnetische hulplijnen en raster, historiepenseel (gebouwd, versie 0.10.0)
2. Kleur: nieuwe aanpassingslagen, vullagen, automatisch toon/contrast/kleur, kleur afstemmen, patronen en eigen voorinstellingen (gebouwd, versie 0.11.0)
3. Lagen en maskers: overvloeien op helderheid, zachtere en vectormaskers, masker per slim filter, uitgebreide laagstijlen, laagcomposities, tekengebieden, gekoppelde slimme objecten, afbeelding toepassen en berekeningen (gebouwd, versie 0.12.0)
4. Penselen en retoucheren: eigen penselen met variatie en textuur, .abr inlezen, klonen met vijf bronnen en in perspectief, mengpenseel, patroonstempel, verwijderpenseel, vaste vervormingen, vervormen in perspectief, kleurranden (gebouwd, versie 0.13.0)
5. Tekst, vormen en filters: tekenopmaak, alinea's, letterfuncties, tekst buigen, stijlen, spelling, grepen op vormen, samenvoegen, streepjeslijnen, vervagingsgalerie, filtergalerie en de overige filters (gebouwd, versie 0.14.0)
6. Bestanden, druk en werkruimte: PSD in beide richtingen, CMYK, grijs en Lab, HEIC, AVIF, GIF, SVG en PDF, werkruimtes, navigator, info, stalen, meetlat, notities, tweede venster, reeksen en contactbladen (gebouwd, versie 0.15.0)
7. AI, lokaal (elke functie eerst kort uitgeprobeerd): schaduw en spiegeling mee verwijderen, storende dingen zoeken, samenstelling gelijktrekken, eigen lampen, varianten bij generatief vullen (gebouwd, versie 0.16.0). Weerspiegelingen in glas weghalen is niet gebouwd: geen model met een zekere commerciële licentie

## 5. Hoe het bij jou komt en hoe ik test

- **Code**: privé GitHub-repository `yeluvisuals-sys/YeluStudio`. Elke werkende stap is een commit.
- **Installers**: GitHub bouwt bij elke fase automatisch een Windows-installer (.exe) die je downloadt en dubbelklikt. Je hoeft zelf niets te installeren of te bouwen. Gratis binnen de limieten van een privé-repository.
- **Mijn tests**: automatische tests bij elke stap; ik start de app zelf in mijn (Linux-)omgeving en test met echte foto's van jou. Ik vraag je daarvoor 3 à 5 voorbeeldfoto's (JPEG + ARW) en, voor fase 5, een HDR-reeks.
- **Jouw test**: na elke fase een korte testlijst van 5 à 10 punten op je eigen laptop.
- De installer is niet digitaal ondertekend (dat kost geld). Windows toont daarom de eerste keer "Windows heeft uw pc beschermd". Je klikt dan op "Meer informatie" → "Toch uitvoeren". Dat is normaal voor eigen software.

---

## 6. Risico's

| Risico | Kans | Wat ik eraan doe |
|---|---|---|
| Omvang: Photoshop is tientallen jaren werk van grote teams. Niet elke functie zal even verfijnd zijn | Zeker | FEATURES.md zegt per functie eerlijk klaar / deels / niet gestart. Ik geef voorrang aan wat jij in auto- en vastgoedwerk echt gebruikt |
| Grafische prestaties op Intel UHD | Middel | Tegels, verkleinde versies, rekenen op schermresolutie tijdens het slepen. De RAM-upgrade halveert dit risico |
| 16 GB geheugen met veel lagen | Middel | Half float, compressie, tegels naar schijf, instelbare geheugenlimiet |
| WebGPU-stuurprogrammafouten bij Intel | Laag tot middel | Terugval naar WebGL2; stuurprogramma up-to-date houden |
| AI-kwaliteit voor generatief vullen | Hoog op deze laptop | Eerlijk gemeld; modellen verwisselbaar voor betere hardware |
| Licentie van een model of bibliotheek verandert | Laag | Controle bij elke fase, alleen commercieel toegelaten standaard |
| Kleurafwijking tussen deze app en andere software | Middel | Testen met referentiebeelden en ICC-profielen; je scherm kalibreren helpt (zie vraag hieronder) |
| Bugs bij betalend klantenwerk | Middel | Origineel wordt nooit overschreven, autosave, export altijd naar een nieuw bestand. Werk de eerste maanden voor klanten nog parallel met je huidige software |

---

## 7. Beslissingen (15 december 2026)

- Plan goedgekeurd. Naam: **YeluStudio**. Projectbestanden krijgen de extensie **.yelu**.
- Yenthe levert ook voor druk; scherm is (waarschijnlijk) gekalibreerd. Exportpresets voor druk en softproofing krijgen dus aandacht in fase 3 en 5.
- 400 GB vrije schijfruimte: ruim genoeg voor tegelcache, autosave en AI-modellen.
- Geen eigen testfoto's beschikbaar: ik test met vrij gelicentieerde foto's (auto en vastgoed) tot Yenthe eigen JPEG's en ARW's aanlevert.
- Geen cloud-reserve voor AI (kosteloos blijven).

# FEATURES.md — stand van zaken

Legende: **klaar** = werkt en getest · **deels** = werkt met beperkingen (staat erbij) · **niet gestart**

Laatst bijgewerkt: 15 december 2026. Fase 1 is gebouwd en automatisch getest; wacht op de test van Yenthe op de eigen laptop.

Hoe er getest is: 17 rekentests, 6 tests van de beeldmotor, 35 tests op de videokaart (alle 27 overvloeimodi tegen de rekenformules) en een volledige test van de echte app (38 controles) met een vrij te gebruiken foto (CC0, 4000×2250) en een 16-bit Adobe RGB TIFF van 33 MP. Die app-test draait in de cloud op een *software*-videokaart, dus snelheden zeggen nog niets over jouw laptop.

| Fase | Functie | Status | Beperkingen |
|---|---|---|---|
| 1 | Openen JPEG, PNG, TIFF, WebP | klaar | 8- en 16-bit, TIFF ook 32-bit kommagetal. Van een TIFF met meerdere pagina's wordt alleen de eerste geopend. Grijswaarden- en CMYK-bestanden worden als RGB geopend. |
| 1 | Exporteren JPEG, PNG, TIFF, WebP | deels | Bitdiepte, kwaliteit en doelprofiel instelbaar, origineel overschrijven wordt geweigerd. **Nog niet:** EXIF-gegevens (camera, datum, copyright) worden niet meegenomen naar de export. JPEG kent geen transparantie (wordt wit). WebP is altijd 8-bit. |
| 1 | Eigen projectformaat (.yelu) | deels | Bewaart lagen, maskers, hulplijnen en het originele bestand. Geschiedenis wordt niet in het project bewaard. Geen miniatuur in Windows Verkenner. |
| 1 | Canvas: zoomen, pannen, roteren, linialen, hulplijnen | klaar | Linialen alleen in pixels. Hulplijnen slepen vanuit de linialen; magnetisch uitlijnen komt in fase 2. |
| 1 | Lagen, groepen, dekking, overvloeimodi | deels | 27 overvloeimodi, groepen met "Doorlaten", slepen om te ordenen. Je kunt maar één laag tegelijk selecteren (meerdere tegelijk komt later). Lagen vergrendelen kan nog niet. |
| 1 | Laagmaskers, uitknipmaskers | klaar | Masker tonen (Alt-klik), aan/uit (Shift-klik), omkeren, alles tonen/verbergen. |
| 1 | Geschiedenis, onbeperkt ongedaan maken | klaar | Oudere stappen gaan boven de geheugengrens (standaard 2 GB) naar de schijf. Na afsluiten begint de geschiedenis opnieuw. |
| 1 | Autosave en herstel na crash | klaar | Bewaart na 5 seconden zonder wijziging. Bij herstel is de geschiedenis van vóór de crash weg, het werk zelf niet. Getest door de app hard af te sluiten. |
| 1 | Aanpasbare sneltoetsen | klaar | Maximaal twee toetsen per actie. Botsingen worden gemeld en opgelost. |
| 1 | ICC: sRGB, Adobe RGB, Display P3, ProPhoto RGB | klaar | Andere ingesloten profielen worden omgezet naar je standaardwerkruimte. Het scherm gebruikt het profiel dat in Windows bij je monitor hoort. |
| 1 | Penseel en gum (basis) | deels | Grootte, hardheid, dekking, stroom; ook op maskers. Geen penseelvormen of drukgevoeligheid (je werkt met muis). |
| 1 | Pipet | klaar | Neemt de kleur van alle zichtbare lagen samen, 1 pixel. |
| 1 | Windows-installatiebestand | deels | Inno Setup; installeert voor de hele computer in C:\Program Files\YeluStudio (vraagt beheerdersrechten). Wordt automatisch gebouwd op GitHub. Niet digitaal ondertekend, dus Windows SmartScreen waarschuwt bij de eerste installatie. |
| 1 | Eigen logo | klaar | "Ys." in de stijl van het yelu.-logo (Helvetica-variant TeX Gyre Heros, vrij te gebruiken, omgezet naar vormen); als programma-icoon, in de menubalk, het welkomscherm en het venster Over. |
| 2 | Selecties (rechthoek, ellips, lasso, veelhoek, toverstaf, kleurbereik) | klaar | Toevoegen/aftrekken/doorsnede (Shift/Alt), omkeren, opnieuw selecteren, mieren. Vullen, wissen, penseel en kopiëren/knippen naar laag werken binnen de selectie. Toverstaf: tolerantie, aaneengesloten, alle lagen. Kleurbereik: meerdere kleuren, overeenkomst, voorvertoning. Nog niet: de selectierand verslepen. |
| 2 | Selectie verfijnen | klaar | Doezelen, uitbreiden, inkrimpen, rand, vloeiend maken en rand verfijnen (straal, vloeiend, doezelen, contrast, rand verschuiven; zwart-witweergave; uitvoer naar selectie of laagmasker), alles met voorvertoning. Rekenwerk in de beeldmotor. Nog niet: kleuren zuiveren (decontaminate). |
| 2 | Verloop en emmer | klaar | Verloop: lineair, radiaal, hoek, gespiegeld, ruit; voorgrond→achtergrond, voorgrond→transparant, zwart→wit; dekking, omkeren, ruis tegen strepen; op laag of laagmasker, binnen de selectie. Emmer: tolerantie, aaneengesloten, alle lagen, dekking. Nog niet: eigen verloopkleuren met meer dan twee punten. |
| 2 | Vloeiing van penseel en gum | klaar | Penseel volgt de muis met een "touwtje" (0–100 %), zodat lijnen met de muis rustiger worden. Drukgevoeligheid niet (je werkt met muis). |
| 2 | Kloonstempel, (snel) retoucheerpenseel, tegenhouden/doordrukken | klaar | Kloonstempel en retoucheerpenseel: Alt+klik voor de bron, uitgelijnd of niet, huidige laag of alle lagen; het retoucheerpenseel past kleur en licht aan de omgeving aan na het loslaten (rekenwerk in de beeldmotor). Snel retoucheerpenseel: zonder bron; zoekt zelf een passend stuk uit de omgeving en past het naadloos in (getest: rots van het ijs gehaald). Tegenhouden/doordrukken: schaduwen, middentonen, hooglichten, belichting; de kleurtoon blijft gelijk. Nog niet: klonen op een lege laag met 'huidige en onderliggende lagen' (komt bij fase 4 met laagopties). |
| 2 | Frequentiescheiding | klaar | Laag > Frequentiescheiding…: straal kiezen met voorvertoning; maakt een groep met 'Lage frequentie' (kleur en licht) en 'Hoge frequentie' (structuur, lineair licht). Samen exact het origineel (getest, afwijking < 0,4 %); de originele laag blijft verborgen bewaard. Rekenwerk in de beeldmotor. |
| 2 | Pentool met paden | klaar | Pen (P): klik = hoekpunt, slepen = vloeiend punt, klik op het eerste punt = sluiten, klik op een lijn = punt toevoegen, klik op een punt = punt weg, Alt = punt omzetten; Direct selecteren (nogmaals P, of Ctrl ingedrukt): punten, lijnen en handgrepen slepen, Alt = handgreep los. Paneel Paden: hernoemen, nieuw, verwijderen, pad naar selectie (Ctrl+Enter), vullen, omlijnen met het penseel, pad maken van selectie (met tolerantie). Paden worden in het project bewaard. |
| 3 | Aanpassingslagen | niet gestart | |
| 3 | RAW-ontwikkeling (.ARW) | niet gestart | |
| 3 | Lens- en perspectiefcorrectie, rechte verticalen | niet gestart | |
| 3 | Histogram, clipping, voor/na | niet gestart | |
| 4 | Transformeren, verdraaien, uitvloeien | niet gestart | |
| 4 | Slimme objecten en slimme filters | niet gestart | |
| 4 | Tekst, vormen, laagstijlen | niet gestart | |
| 4 | Filters (vervaging, verscherpen, korrel) | niet gestart | |
| 5 | HDR en belichtingen mengen | niet gestart | |
| 5 | Panorama, focus stacking | niet gestart | |
| 5 | Uitlijnen en stapelen | niet gestart | |
| 5 | Acties en batch | niet gestart | |
| 5 | Exportpresets met watermerk | niet gestart | |
| 5 | PSD import/export | niet gestart | |
| 6 | AI selecteren (klik/tekst) | niet gestart | |
| 6 | AI achtergrond verwijderen | niet gestart | |
| 6 | AI object verwijderen | niet gestart | |
| 6 | AI generatief vullen/uitbreiden | niet gestart | Verwacht traag en beperkt op de huidige laptop (geen eigen videogeheugen) |
| 6 | AI lucht vervangen | niet gestart | |
| 6 | AI opschalen en ruis verwijderen | niet gestart | Verwacht enkele minuten per foto van 33 MP |
| 6 | Bewerken via tekstopdracht | niet gestart | Verwacht niet zinvol lokaal op de huidige laptop |

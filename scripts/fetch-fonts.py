#!/usr/bin/env python3
"""Haalt de meegeleverde lettertypes op uit github.com/google/fonts, ongewijzigd en met hun licentie.
Ongewijzigd is belangrijk: bij veel lettertypes mag een aangepaste versie de naam niet houden.
Schrijft src/renderer/public/fonts/<map>/ en src/renderer/doc/fontList.json.
TeX Gyre staat niet in Google Fonts: dat komt uit het Debian-pakket fonts-texgyre (apt-get download,
dpkg-deb -x <pakket> <map>), ook ongewijzigd.
Gebruik: python3 scripts/fetch-fonts.py <map met uitgepakt fonts-texgyre> [--ref <commit>]"""
import json, os, re, shutil, sys, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ref = sys.argv[sys.argv.index('--ref') + 1] if '--ref' in sys.argv else 'main'
GROUPS = {
    'Schreefloos': '''
        arimo intertight geist instrumentsans schibstedgrotesk hankengrotesk albertsans librefranklin ibmplexsans sourcesans3 rethinksans suse specialgothic tiktoksans sofiasans almarai bricolagegrotesque nunitosans gabarito wixmadefortext bevietnampro zalandosans zalandosansexpanded mozillatext mozillaheadline stacksanstext stacksansheadline
        abel actor afacad aldrich archivo armata assistant atkinsonhyperlegible average averagesans barlow
        basic belleza blinker cabin carme carroisgothic catamaran comfortaa convergence darkergrotesque
        didactgothic dmsans dosis durusans exo2 familjengrotesk federo figtree funneldisplay funnelsans gafata
        gantari glory golostext gruppo heebo hind hostgrotesk imprima inter josefinsans jost juliussansone
        jura kanit karla kumbhsans lato leaguespartan lexend mada magra manrope marmelad mavenpro metrophobic
        molengo monda montserrat montserratalternates mulish novaround nunito onest opensans outfit overpass
        oxygen parkinsans philosopher plusjakartasans poiretone pontanosans poppins publicsans puritan
        questrial quicksand raleway redhatdisplay redhattext roboto ropasans rubik ruda ruluko
        sairasemicondensed sen shanti signika sintony snippet sora spacegrotesk spinnaker strait syne tauri
        telex tenorsans titilliumweb urbanist varela varelaround viga wixmadefordisplay worksans
    ''',
    'Smal en stoer': '''
        specialgothiccondensedone specialgothicexpandedone
        anton antonio archivoblack archivonarrow bahiana bahianita barlowcondensed bebasneue
        bigshouldersdisplay cabincondensed changa changaone economica electrolize fjallaone francoisone
        gemunulibre goldman homenaje kdamthmorpro leaguegothic leckerlione mohave newscycle oswald oxanium
        passionone pathwaygothicone patuaone quantico rajdhani rationale robotocondensed russoone saira
        sairacondensed sairaextracondensed sixcaps smoochsans squadaone staatliches stintultracondensed teko
        tomorrow tulpenone yanonekaffeesatz zendots
    ''',
    'Schreef': '''
        alegreya alice almendra antic anticdidone anticslab arapey arvo baskervville bellefair bigshotone
        bitter bodonimoda breeserif buenard cambo cinzel cinzeldecorative cormorantgaramond coustard
        creteround crimsonpro crimsontext dmserifdisplay dmseriftext domine ebgaramond enriqueta fanwoodtext
        faunaone fjordone frankruhllibre fraunces gfsdidot gildadisplay gloock gupter habibi inika
        instrumentserif italiana josefinslab junge kameron kreon ledger librebaskerville librebodoni
        librecaslondisplay librecaslontext lindenhill lora lusitana lustria marcellus markoone mate neuton ovo
        playfairdisplay poly prata ptserif quando radley robotoslab rosarivo rufina slabo27px sortsmillgoudy
        stoke trocchi trykker vastshadow vidaloka vollkorn yesevaone youngserif zillaslab
    ''',
    'Opvallend': '''
        abrilfatface aclonica akronim alfaslabone allerta allertastencil atomicage audiowide bangers baumans
        blackopsone boogaloo bowlbyone bowlbyonesc bungee bungeeinline bungeeoutline butcherman carterone
        cevicheone chango chewy chicle chonburi coda codystar concertone creepster eater emblemaone
        emilyscandy ewert fascinate fredoka frijole fugazone galindo geo gravitasone grenzegotisch iceberg
        iceland jollylodger keaniaone kenia knewave kronaone lemon lilitaone limelight lobster londrinaoutline
        londrinashadow londrinasolid luckiestguy majormonodisplay megrim metalmania michroma monofett monoton
        mysteryquest newrocker nixieone nosifer orbitron orelegaone paytoneone pirataone pixelifysans plaster
        pollerone pressstart2p racingsansone rammettoone ribeye ribeyemarrow righteous rubikbubbles
        rubikmonoone ruslandisplay rye sairastencilone sancreek shrikhand sigmarone silkscreen smokum
        specialelite stalinistone stardosstencil syncopate tiltwarp titanone turretroad ultra unbounded
        unifrakturcook unifrakturmaguntia manufacturingconsent vt323 wallpoet
    ''',
    'Handschrift': '''
        alexbrush allura amaticsc architectsdaughter arizonia badscript ballet berkshireswash calligraffitti
        carattere caveat cedarvillecursive clickerscript comingsoon cookie courgette coveredbyyourgrace
        craftygirls damion dancingscript dawningofanewday delius ephesis euphoriascript explora fleurdeleah
        gloriahallelujah gochihand grandhotel greatvibes handlee herrvonmuellerhoff homemadeapple
        imperialscript indieflower italianno justanotherhand kalam kaushanscript kristi labelleaurore
        lavishlyyours leaguescript lovelight lovedbytheking marckscript meddon meiescript merienda
        missfajardose molle monsieurladoulaise mrbedfort mrdehaviland mrssaintdelafield neucha niconne norican
        nothingyoucoulddo oleoscript oleoscriptswashcaps ooohbaby overtherainbow pacifico parisienne
        patrickhand patrickhandsc permanentmarker petitformalscript pinyonscript playball puppiesplay qwigley
        redressed reeniebeanie rochester rocksalt rougescript ruthie sacramento sassyfrass satisfy schoolbell
        seaweedscript sedgwickave sedgwickavedisplay sevillana shadowsintolight shalimar shortstack sofia
        stalemate sueellenfrancisco swankyandmoomoo tangerine updock vibur waitingforthesunrise wendyone
        whisper yellowtail yesteryear zeyada
    ''',
    'Vaste breedte': '''
        azeretmono cutivemono dmmono firacode ibmplexmono inconsolata jetbrainsmono martianmono oxygenmono
        ptmono redhatmono robotomono sharetech sharetechmono sometypemono sourcecodepro spacemono
        splinesansmono synemono xanhmono
    ''',
}

# grotere bestanden (vaak door andere schriften) blijven weg, behalve deze veelgebruikte
MAX_KB = 250
KEEP = set('''
    arimo intertight geist instrumentsans schibstedgrotesk hankengrotesk albertsans librefranklin ibmplexsans sourcesans3 rethinksans suse specialgothic tiktoksans sofiasans almarai bricolagegrotesque nunitosans gabarito wixmadefortext bevietnampro zalandosans zalandosansexpanded mozillatext mozillaheadline stacksanstext stacksansheadline specialgothiccondensedone specialgothicexpandedone
    inter roboto opensans montserrat poppins lato raleway worksans dmsans manrope outfit plusjakartasans
    figtree urbanist sora spacegrotesk lexend jost questrial syne oswald bebasneue anton archivonarrow
    barlowcondensed leaguegothic fjallaone teko saira rajdhani playfairdisplay ptserif lora ebgaramond
    cormorantgaramond librebaskerville bodonimoda dmserifdisplay cinzel marcellus fraunces crimsonpro
    robotoslab orbitron audiowide russoone racingsansone michroma blackopsone bungee monoton righteous
    abrilfatface alfaslabone lobster limelight pressstart2p pacifico greatvibes dancingscript caveat
    sacramento allura satisfy kaushanscript permanentmarker parisienne shadowsintolight jetbrainsmono
    spacemono ibmplexmono robotomono nunito rubik mulish barlow cabin exo2 titilliumweb hind signika kanit
    archivo overpass jura robotocondensed bitter zillaslab crimsontext vollkorn alegreya sourcecodepro
    firacode inconsolata amaticsc kalam montserratalternates unbounded librecaslontext philosopher
'''.split())

GYRE = [('TeX Gyre Heros', 'Heros', 'texgyreheros', 'Schreefloos'), ('TeX Gyre Heros Cn', 'Heros', 'texgyreheroscn', 'Smal en stoer'), ('TeX Gyre Adventor', 'Adventor', 'texgyreadventor', 'Schreefloos')]

def gyre(job):
    name, doc, file, group = job
    base = os.path.join(sys.argv[1], 'usr', 'share', 'texmf')
    docs = os.path.join(base, 'doc', 'fonts', 'tex-gyre')
    dst = os.path.join(out, file)
    os.makedirs(dst)
    faces = []
    for part, style, weight in (('regular', 'normal', '400'), ('italic', 'italic', '400'), ('bold', 'normal', '700'), ('bolditalic', 'italic', '700')):
        shutil.copyfile(os.path.join(base, 'fonts', 'opentype', 'public', 'tex-gyre', f'{file}-{part}.otf'), os.path.join(dst, f'{file}-{part}.otf'))
        faces.append({'file': f'{file}/{file}-{part}.otf', 'style': style, 'weight': weight})
    for f in (f'README-TeX-Gyre-{doc}.txt', f'MANIFEST-TeX-Gyre-{doc}.txt'):
        shutil.copyfile(os.path.join(docs, f), os.path.join(dst, f))
    note = 'TeX Gyre, copyright B. Jackowski en J. M. Nowacki (GUST e-foundry). Hier staan alleen de ongewijzigde OpenType-bestanden;\nhet volledige werk staat op http://www.gust.org.pl/projects/e-foundry/tex-gyre/\n\n'
    open(os.path.join(dst, 'LICENSE.txt'), 'w', encoding='utf-8').write(note + open(os.path.join(docs, 'GUST-FONT-LICENSE.txt'), encoding='utf-8', errors='replace').read())
    return {'name': name, 'group': group, 'license': 'GUST-Font-License', 'licenseFile': f'{file}/LICENSE.txt', 'faces': faces}

def get(path):
    u = f'https://raw.githubusercontent.com/google/fonts/{ref}/' + urllib.parse.quote(path)
    return urllib.request.urlopen(u, timeout=60).read()

def field(block, key):
    m = re.search(rf'^\s*{key}: "?([^"\n]*)"?', block, re.M)
    return m and m.group(1)

def fetch(job):
    group, slug = job
    for lic, name in (('ofl', 'OFL.txt'), ('apache', 'LICENSE.txt')):
        try:
            meta = get(f'{lic}/{slug}/METADATA.pb').decode()
            break
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
    else:
        return f'{slug}: niet gevonden'
    if field(meta, 'license') not in ('OFL', 'APACHE2') or 'subsets: "latin"' not in meta:
        return f'{slug}: licentie of tekens passen niet'
    files = {}
    axis = re.search(r'axes \{\s*tag: "wght"\s*min_value: ([\d.]+)\s*max_value: ([\d.]+)', meta)
    faces = []
    for b in re.findall(r'^fonts \{(.*?)^\}', meta, re.S | re.M):
        file, style, weight = field(b, 'filename'), field(b, 'style'), int(field(b, 'weight'))
        # de app kent gewoon en vet; andere vaste diktes zouden alleen ruimte kosten
        if not axis and weight not in (400, 700):
            continue
        files[file] = get(f'{lic}/{slug}/{file}')
        faces.append({'file': f'{slug}/{file}', 'style': style, 'weight': f'{float(axis[1]):g} {float(axis[2]):g}' if axis else str(weight)})
    if not faces:
        return f'{slug}: geen gewone dikte'
    size = sum(map(len, files.values())) // 1024
    if size > MAX_KB and slug not in KEEP:
        return f'{slug}: te groot ({size} KB)'
    files[name] = get(f'{lic}/{slug}/{name}')
    dst = os.path.join(out, slug)
    os.makedirs(dst)
    for file, data in files.items():
        open(os.path.join(dst, file), 'wb').write(data)
    return {'name': field(meta, 'name'), 'group': group, 'license': 'OFL-1.1' if lic == 'ofl' else 'Apache-2.0', 'licenseFile': f'{slug}/{name}', 'faces': faces}

out = os.path.join(root, 'src', 'renderer', 'public', 'fonts')
shutil.rmtree(out, ignore_errors=True)
jobs = [(g, s) for s, g in {s: g for g, ss in reversed(GROUPS.items()) for s in ss.split()}.items()]
with ThreadPoolExecutor(16) as ex:
    done = list(ex.map(fetch, jobs))
done += map(gyre, GYRE)
for f in done:
    if isinstance(f, str):
        print(f)
order = list(GROUPS)
fonts = sorted((f for f in done if not isinstance(f, str)), key=lambda f: (order.index(f['group']), f['name'].lower()))
json.dump(fonts, open(os.path.join(root, 'src', 'renderer', 'doc', 'fontList.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(len(fonts), 'lettertypes')

#!/usr/bin/env python3
"""Haalt de meegeleverde lettertypes op uit github.com/google/fonts, ongewijzigd en met hun licentie.
Ongewijzigd is belangrijk: bij veel lettertypes mag een aangepaste versie de naam niet houden.
Schrijft src/renderer/public/fonts/<map>/ en src/renderer/doc/fontList.json.
Gebruik: python3 scripts/fetch-fonts.py [--ref <commit>]"""
import json, os, re, shutil, sys, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ref = sys.argv[sys.argv.index('--ref') + 1] if '--ref' in sys.argv else 'main'
GROUPS = {
    'Schreefloos': 'inter roboto opensans montserrat poppins lato raleway worksans dmsans manrope outfit plusjakartasans figtree urbanist sora spacegrotesk lexend jost questrial syne',
    'Smal en stoer': 'oswald bebasneue anton archivonarrow barlowcondensed leaguegothic fjallaone teko saira rajdhani',
    'Schreef': 'playfairdisplay ptserif lora ebgaramond cormorantgaramond librebaskerville bodonimoda dmserifdisplay cinzel marcellus fraunces crimsonpro robotoslab',
    'Opvallend': 'orbitron audiowide russoone racingsansone michroma blackopsone bungee monoton righteous abrilfatface alfaslabone lobster limelight pressstart2p',
    'Handschrift': 'pacifico greatvibes dancingscript caveat sacramento allura satisfy kaushanscript permanentmarker parisienne shadowsintolight',
    'Vaste breedte': 'jetbrainsmono spacemono ibmplexmono robotomono',
}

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
        raise SystemExit(f'{slug} niet gevonden')
    assert field(meta, 'license') in ('OFL', 'APACHE2'), slug
    dst = os.path.join(out, slug)
    os.makedirs(dst)
    open(os.path.join(dst, name), 'wb').write(get(f'{lic}/{slug}/{name}'))
    axis = re.search(r'axes \{\s*tag: "wght"\s*min_value: ([\d.]+)\s*max_value: ([\d.]+)', meta)
    faces = []
    for b in re.findall(r'^fonts \{(.*?)^\}', meta, re.S | re.M):
        file, style, weight = field(b, 'filename'), field(b, 'style'), int(field(b, 'weight'))
        # de app kent gewoon en vet; andere vaste diktes zouden alleen ruimte kosten
        if not axis and weight not in (400, 700):
            continue
        open(os.path.join(dst, file), 'wb').write(get(f'{lic}/{slug}/{file}'))
        faces.append({'file': f'{slug}/{file}', 'style': style, 'weight': f'{float(axis[1]):g} {float(axis[2]):g}' if axis else str(weight)})
    assert faces, slug
    return {'name': field(meta, 'name'), 'group': group, 'license': 'OFL-1.1' if lic == 'ofl' else 'Apache-2.0', 'licenseFile': f'{slug}/{name}', 'faces': faces}

out = os.path.join(root, 'src', 'renderer', 'public', 'fonts')
shutil.rmtree(out, ignore_errors=True)
jobs = [(g, s) for g, ss in GROUPS.items() for s in ss.split()]
with ThreadPoolExecutor(8) as ex:
    fonts = list(ex.map(fetch, jobs))
json.dump(fonts, open(os.path.join(root, 'src', 'renderer', 'doc', 'fontList.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(len(fonts), 'lettertypes')

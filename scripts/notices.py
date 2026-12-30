#!/usr/bin/env python3
"""Maakt build/THIRD-PARTY-NOTICES.txt: alle open-source onderdelen die in YeluStudio
meegeleverd worden, met hun licentie en de licentieteksten uit de broncode.
Gebruik: python3 scripts/notices.py   (vanuit de map van het project)"""
import json, os, subprocess, glob

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = [
    "YeluStudio — open-source onderdelen (third-party notices)",
    "© 2026 YeluStudio. Pictogrammen en ontwerp zijn eigen werk.",
    "",
    "Gegevens: de spectrale camerakromming in craft-develop is afgeleid van rawtoaces-data",
    "(Academy Software Foundation, Apache-2.0; CIE 1931 kleurafstemmingsfuncties CC-BY-4.0).",
    "Logo-letters naar TeX Gyre Heros (GUST Font License).",
    "Meegeleverde lettertypes: uit Google Fonts en TeX Gyre, ongewijzigd (SIL Open Font License, Apache-2.0 of GUST Font License, teksten hieronder).",
    "Afbreekpatronen (pakket hyphen): uit het TeX-project hyph-utf8, onder de vrije licenties van hun auteurs (o.a. LPPL en MIT).",
    "Woordenlijsten voor de spelling: OpenTaal (nl), SCOWL (en) en Grammalecte/Dicollecte (fr), ongewijzigd.",
    "Magnetische lasso en snelle selectie: photocraft-algo (MIT OR Apache-2.0); de naam en het merk",
    "ArtCraft/PhotoCraft worden niet gebruikt.",
    "Drukproef-profiel: craft-coated-fogra39.icc uit craft-libs/crates/cms (MIT OR Apache-2.0), gegenereerd",
    "uit de openbare FOGRA39-karakterisatiegegevens; geen profiel van Adobe of ECI.",
    "",
    "AI-modellen die meegeleverd worden: Real-ESRGAN, SCUNet, MediaPipe Face Landmarker en SigLIP 2 (licenties hieronder).",
    "Andere AI-modellen worden pas na jouw toestemming gedownload van huggingface.co en lokaal gebruikt: Qwen3.5 4B",
    "(Alibaba Cloud, Apache-2.0), Depth Anything V2 Small (Apache-2.0), SAM 2.1 small (Meta, Apache-2.0, ONNX-versie",
    "onnx-community/sam2.1-hiera-small-ONNX), BiRefNet_lite (ZhengPeng7, MIT, onnx-community/BiRefNet_lite-ONNX),",
    "LaMa (Samsung AI / advimman, Apache-2.0, ONNX-versie Carve/LaMa-ONNX), CLIPSeg rd64-refined (CIDAS, Apache-2.0,",
    "ONNX-versie Xenova/clipseg-rd64-refined). Commercieel gebruik is toegestaan.",
    "",
]

def license_texts(d):
    # ook licenties van meegeleverde gegevens (bv. data/LICENSE-libfacedetection.txt)
    files = sorted(f for f in glob.glob(os.path.join(d, '*')) + glob.glob(os.path.join(d, 'data', '*')) if os.path.basename(f).upper().startswith(('LICENSE', 'LICENCE', 'COPYING', 'NOTICE')) and os.path.isfile(f))
    for f in files:
        try:
            yield os.path.basename(f), open(f, encoding='utf-8', errors='replace').read().strip()
        except OSError:
            pass

# Rust-onderdelen van de beeldmotor (alleen wat voor Windows meegebouwd wordt)
meta = json.loads(subprocess.check_output(['cargo', 'metadata', '--format-version', '1', '--filter-platform', 'x86_64-pc-windows-gnu', '--manifest-path', os.path.join(root, 'engine', 'Cargo.toml')]))
ids = {n['id'] for n in meta['resolve']['nodes']}
pkgs = sorted((p for p in meta['packages'] if p['id'] in ids and p['name'] != 'yelu-engine'), key=lambda p: (p['name'], p['version']))
# npm-onderdelen die in de app gebundeld zitten
npm = ['react', 'react-dom', 'scheduler', 'zustand', 'dockview-react', 'dockview', 'dockview-core', 'ag-psd', 'pako', 'base64-js', 'electron', 'harfbuzzjs', 'hyphen', 'nspell', 'is-buffer', 'dictionary-nl', 'dictionary-en', 'dictionary-fr', 'paper']

out.append("== Overzicht ==")
for p in pkgs:
    out.append(f"{p['name']} {p['version']} — {p['license'] or 'zie licentiebestand'}")
for n in npm:
    pj = os.path.join(root, 'node_modules', n, 'package.json')
    if os.path.exists(pj):
        j = json.load(open(pj))
        out.append(f"{n} {j.get('version')} — {j.get('license')} (npm)")
out.append("")
out.append("== Licentieteksten ==")
# gelijke teksten één keer, met alle onderdelen die ze gebruiken
groups = {}
def add(owner, name, t):
    g = groups.setdefault(t, [name, []])
    if owner not in g[1]:
        g[1].append(owner)
for p in pkgs:
    d = os.path.dirname(p['manifest_path'])
    texts = list(license_texts(d))
    if not texts or os.path.isdir(os.path.join(d, 'vendor')):
        # meegebouwde C-bibliotheek (Little CMS, libwebp): licentie in vendor/
        texts += list(license_texts(os.path.join(d, 'vendor')))
    if not texts and p['name'] == 'alloc-stdlib':
        # zelfde auteur en licentie (BSD-3-Clause) als alloc-no-stdlib, dat de tekst wel meelevert
        sib = [q for q in pkgs if q['name'] == 'alloc-no-stdlib']
        if sib:
            texts = list(license_texts(os.path.dirname(sib[0]['manifest_path'])))
    if not texts:
        # werkruimte-crates (craft-libs): licentie staat in de hoofdmap van de repository
        texts = list(license_texts(os.path.dirname(os.path.dirname(d))))
    for name, t in texts:
        add(f"{p['name']} {p['version']}", name, t)
for n in npm:
    for name, t in license_texts(os.path.join(root, 'node_modules', n)):
        add(f"{n} (npm)", name, t)
# ONNX Runtime (Microsoft, MIT): de bibliotheek waarmee de AI-modellen lokaal rekenen
for f, owner in [('LICENSE-onnxruntime.txt', 'ONNX Runtime 1.22.0 (onnxruntime.dll)'), ('ThirdPartyNotices-onnxruntime.txt', 'ONNX Runtime 1.22.0: onderdelen van derden'), ('LICENSE-DirectML.txt', 'DirectML (Microsoft, DirectML.dll)'), ('ThirdPartyNotices-DirectML.txt', 'DirectML: onderdelen van derden')]:
    fp = os.path.join(root, 'engine', 'ort-win', f)
    if not os.path.exists(fp):
        raise SystemExit(f'{fp} ontbreekt: draai eerst python3 scripts/fetch-ort-dml.py <map met de NuGet-pakketten>')
    add(owner, f, open(fp, encoding='utf-8', errors='replace').read().strip())
# OpenVINO (Intel, Apache-2.0): snellere rekenmotor voor de AI-modellen
for f, owner in [('LICENSE', 'OpenVINO 2026.5.1 (openvino*.dll) en oneTBB (tbb*.dll)'), ('runtime-third-party-programs.txt', 'OpenVINO: onderdelen van derden'),
                 ('onednn_third-party-programs.txt', 'oneDNN in OpenVINO: onderdelen van derden'), ('onetbb_third-party-programs.txt', 'oneTBB: onderdelen van derden')]:
    fp = os.path.join(root, 'engine', 'openvino-win', 'licenties', f)
    if not os.path.exists(fp):
        raise SystemExit(f'{fp} ontbreekt: draai eerst python3 scripts/fetch-openvino.py')
    add(owner, f, open(fp, encoding='utf-8', errors='replace').read().strip())
# Meegeleverd AI-model voor opschalen: Real-ESRGAN (Xintao Wang, BSD-3-Clause), door YeluStudio naar ONNX omgezet
fp = os.path.join(root, 'models', 'realesr-general', 'LICENSE.txt')
if not os.path.exists(fp):
    raise SystemExit(f'{fp} ontbreekt')
add('Real-ESRGAN realesr-general-x4v3 (meegeleverd model, models/realesr-general)', 'LICENSE', open(fp, encoding='utf-8').read().strip())
# Meegeleverd AI-model voor ruisonderdrukking: SCUNet (Kai Zhang e.a., Apache-2.0), door YeluStudio naar ONNX omgezet
fp = os.path.join(root, 'models', 'scunet', 'LICENSE.txt')
add('SCUNet scunet_color_real_psnr (meegeleverd model, models/scunet)', 'Apache-2.0', open(fp, encoding='utf-8').read().strip())
# Meegeleverde modellen van Google: gezichtspunten en trefwoorden
for map_, naam in [('face-landmarker', 'MediaPipe Face Landmarker'), ('siglip2-b32', 'SigLIP 2 ViT-B/32')]:
    add(f'{naam} (meegeleverd model, models/{map_})', 'Apache-2.0', open(os.path.join(root, 'models', map_, 'LICENSE.txt'), encoding='utf-8').read().strip())
# llama.cpp (MIT): draait het lokale taalmodel voor tekstopdrachten
for f, owner in [('LICENSE-llama.cpp.txt', 'llama.cpp (llama-server.exe)'), ('LICENSE-llama.cpp-onderdelen.txt', 'llama.cpp: onderdelen van derden')]:
    fp = os.path.join(root, 'engine', 'llama-win', f)
    if not os.path.exists(fp):
        raise SystemExit(f'{fp} ontbreekt: draai eerst scripts/build-llama-win.sh')
    add(owner, f, open(fp, encoding='utf-8', errors='replace').read().strip())
# AI-model voor generatief vullen (niet meegeleverd, met toestemming gedownload): de licentie moet mee
fp = os.path.join(root, 'models', 'licences', 'LICENSE-CreativeML-OpenRAIL-M.txt')
add('Stable Diffusion 1.5 Inpainting (gedownload model voor generatief vullen)', 'CreativeML OpenRAIL-M', open(fp, encoding='utf-8').read().strip())
# Meegeleverde lettertypes (scripts/fetch-fonts.py), ongewijzigd en elk met de eigen licentietekst
fonts = os.path.join(root, 'src', 'renderer', 'public', 'fonts')
for f in json.load(open(os.path.join(root, 'src', 'renderer', 'doc', 'fontList.json'), encoding='utf-8')):
    add(f"Lettertype {f['name']}", f['license'], open(os.path.join(fonts, f['licenseFile']), encoding='utf-8').read().strip())
for t, (name, owners) in groups.items():
    out += ["", f"---- {name}: " + ', '.join(owners) + " ----", t]
path = os.path.join(root, 'build', 'THIRD-PARTY-NOTICES.txt')
open(path, 'w', encoding='utf-8').write('\n'.join(out) + '\n')
print(path, len(pkgs), 'crates', os.path.getsize(path) // 1024, 'KB')

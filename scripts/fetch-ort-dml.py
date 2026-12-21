# Zet de DirectML-versie van ONNX Runtime 1.22.0 (MIT) en DirectML.dll (Microsoft DirectML-licentie:
# verspreiden in Windows-toepassingen toegestaan) in engine/ort-win, uit de NuGet-pakketten.
# NuGet is vanuit de bouwomgeving niet bereikbaar: geef de map met de twee .nupkg-bestanden mee.
# Gebruik: python3 scripts/fetch-ort-dml.py <map met Microsoft.ML.OnnxRuntime.DirectML.1.22.0.nupkg en Microsoft.AI.DirectML.*.nupkg>
import glob, os, shutil, sys, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = sys.argv[1]
dest = os.path.join(ROOT, "engine", "ort-win")
os.makedirs(dest, exist_ok=True)

def take(pkg, names):
    with zipfile.ZipFile(pkg) as z:
        for n, target in names.items():
            with z.open(n) as a, open(os.path.join(dest, target), "wb") as b:
                shutil.copyfileobj(a, b)
            print("  ", target)

take(os.path.join(src, "Microsoft.ML.OnnxRuntime.DirectML.1.22.0.nupkg"), {
    "runtimes/win-x64/native/onnxruntime.dll": "onnxruntime.dll",
    "runtimes/win-x64/native/onnxruntime_providers_shared.dll": "onnxruntime_providers_shared.dll",
    "LICENSE": "LICENSE-onnxruntime.txt",
    "ThirdPartyNotices.txt": "ThirdPartyNotices-onnxruntime.txt",
})
dml = sorted(glob.glob(os.path.join(src, "Microsoft.AI.DirectML.*.nupkg")))[-1]
take(dml, {"bin/x64-win/DirectML.dll": "DirectML.dll", "LICENSE.txt": "LICENSE-DirectML.txt", "ThirdPartyNotices.txt": "ThirdPartyNotices-DirectML.txt"})

# Haalt ONNX Runtime 1.22.0 (MIT) op van PyPI en zet de bibliotheken waar de beeldmotor ze zoekt:
#  - Linux (ontwikkelen/testen): engine/target/release/libonnxruntime.so
#  - Windows (installer): engine/ort-win/onnxruntime.dll, DirectML.dll, onnxruntime_providers_shared.dll
# Gebruik: python3 scripts/fetch-ort.py
import glob, os, shutil, subprocess, sys, tempfile, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VER = "1.22.0"

def wheel(pkg, extra):
    d = tempfile.mkdtemp()
    subprocess.check_call([sys.executable, "-m", "pip", "download", "--no-deps", "-q", f"{pkg}=={VER}", "-d", d] + extra)
    return glob.glob(os.path.join(d, "*.whl"))[0]

def extract(whl, names, dest):
    os.makedirs(dest, exist_ok=True)
    with zipfile.ZipFile(whl) as z:
        for n in z.namelist():
            base = os.path.basename(n)
            for want, target in names.items():
                if base == want:
                    with z.open(n) as src, open(os.path.join(dest, target), "wb") as out:
                        shutil.copyfileobj(src, out)
                    print("  ", target)

print("Linux")
extract(wheel("onnxruntime", ["--only-binary=:all:", "--platform", "manylinux_2_28_x86_64", "--python-version", "3.12"]),
        {f"libonnxruntime.so.{VER}": "libonnxruntime.so", "libonnxruntime_providers_shared.so": "libonnxruntime_providers_shared.so"},
        os.path.join(ROOT, "engine", "target", "release"))
print("Windows")
extract(wheel("onnxruntime-directml", ["--only-binary=:all:", "--platform", "win_amd64", "--python-version", "3.12"]),
        {"onnxruntime.dll": "onnxruntime.dll", "DirectML.dll": "DirectML.dll", "onnxruntime_providers_shared.dll": "onnxruntime_providers_shared.dll"},
        os.path.join(ROOT, "engine", "ort-win"))

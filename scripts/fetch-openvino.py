# Haalt OpenVINO (Intel, Apache-2.0) voor Windows op van PyPI en zet alleen de nodige bibliotheken met hun licenties in
# engine/openvino-win. De installatie neemt die map over, naast de beeldmotor.
# Gebruik: python3 scripts/fetch-openvino.py [map met een al gedownloade wheel]
import glob, os, shutil, subprocess, sys, tempfile, zipfile

VER = "2026.5.1"
NEED = ["openvino.dll", "openvino_c.dll", "openvino_intel_cpu_plugin.dll", "openvino_intel_gpu_plugin.dll", "openvino_onnx_frontend.dll",
        "openvino_ir_frontend.dll", "tbb12.dll", "tbbbind_2_5.dll", "tbbmalloc.dll", "cache.json"]
LIC = ["LICENSE", "onednn_third-party-programs.txt", "onetbb_third-party-programs.txt", "runtime-third-party-programs.txt"]
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
dest = os.path.join(root, "engine", "openvino-win")
d = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp()
if not glob.glob(os.path.join(d, f"openvino-{VER}-*win_amd64.whl")):
    subprocess.check_call([sys.executable, "-m", "pip", "download", "--no-deps", "-q", f"openvino=={VER}", "-d", d, "--only-binary=:all:", "--platform", "win_amd64", "--python-version", "3.13"])
os.makedirs(os.path.join(dest, "licenties"), exist_ok=True)
found = set()
with zipfile.ZipFile(glob.glob(os.path.join(d, f"openvino-{VER}-*win_amd64.whl"))[0]) as z:
    for n in z.namelist():
        b = os.path.basename(n)
        to = os.path.join(dest, b) if b in NEED and n.startswith("openvino/libs/") else os.path.join(dest, "licenties", b) if b in LIC and ".dist-info/" in n else None
        if to:
            with z.open(n) as src, open(to, "wb") as out:
                shutil.copyfileobj(src, out)
            found.add(b)
missing = set(NEED + LIC) - found
if missing:
    raise SystemExit(f"ontbreekt in de wheel: {missing}")
print(dest, sum(os.path.getsize(os.path.join(dest, f)) for f in NEED) // 2**20, "MB")

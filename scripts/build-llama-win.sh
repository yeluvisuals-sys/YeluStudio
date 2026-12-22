#!/bin/bash
# Bouwt llama-server.exe (llama.cpp, MIT) voor Windows vanuit Linux en zet het met de licenties in engine/llama-win.
# De broncode komt uit de sdist van llama-cpp-python (PyPI), omdat GitHub-releases vanuit de bouwomgeving niet bereikbaar zijn.
# Nodig: cmake, ninja en mingw-w64 (posix-threads). Gebruik: scripts/build-llama-win.sh [werkmap]
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
W=${1:-$(mktemp -d)}; VER=0.3.38; P=x86_64-w64-mingw32
mkdir -p "$W"; cd "$W"
[ -d "llama_cpp_python-$VER" ] || { pip download --no-deps --no-binary :all: --no-build-isolation "llama-cpp-python==$VER" -d . ; tar xf llama_cpp_python-$VER.tar.gz; }
SRC="$W/llama_cpp_python-$VER/vendor/llama.cpp"
# oudere mingw-kopregels missen deze structuur
cat > thr.h <<'H'
#pragma once
#include <windows.h>
#ifndef THREAD_POWER_THROTTLING_CURRENT_VERSION
#define THREAD_POWER_THROTTLING_CURRENT_VERSION 1
#define THREAD_POWER_THROTTLING_EXECUTION_SPEED 0x1
typedef struct { ULONG Version; ULONG ControlMask; ULONG StateMask; } THREAD_POWER_THROTTLING_STATE;
#endif
H
cmake -S "$SRC" -B win -G Ninja -DCMAKE_SYSTEM_NAME=Windows -DCMAKE_SYSTEM_PROCESSOR=AMD64 -DCMAKE_C_COMPILER=$P-gcc-posix -DCMAKE_CXX_COMPILER=$P-g++-posix -DCMAKE_RC_COMPILER=$P-windres \
  -DCMAKE_C_FLAGS="-D_WIN32_WINNT=0x0A00 -DWIN32_LEAN_AND_MEAN -DNOMINMAX -include $W/thr.h" -DCMAKE_CXX_FLAGS="-D_WIN32_WINNT=0x0A00" -DCMAKE_EXE_LINKER_FLAGS="-static -s" -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON -DGGML_BMI2=ON -DGGML_OPENMP=OFF -DLLAMA_OPENSSL=OFF -DLLAMA_CURL=OFF \
  -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_UI=OFF -DLLAMA_USE_PREBUILT_UI=OFF -DLLAMA_BUILD_SERVER=ON -DLLAMA_BUILD_TOOLS=ON -DBUILD_NUMBER=1
cmake --build win --target llama-server -j"$(nproc)"
D="$ROOT/engine/llama-win"; mkdir -p "$D"
cp win/bin/llama-server.exe "$D/"
cp "$SRC/LICENSE" "$D/LICENSE-llama.cpp.txt"
{ for f in "$SRC"/licenses/*; do echo "== $(basename "$f") =="; cat "$f"; echo; done
  for f in "$SRC"/vendor/cpp-httplib/LICENSE; do [ -f "$f" ] && { echo "== cpp-httplib =="; cat "$f"; echo; }; done
  for f in "$SRC"/vendor/stb/stb_image.h "$SRC"/vendor/miniaudio/miniaudio.h; do echo "== $(basename "$f") =="; awk '/ALTERNATIVE A - MIT License|ALTERNATIVE 2 - MIT No Attribution/{p=1} p' "$f" | tail -40; echo; done; } > "$D/LICENSE-llama.cpp-onderdelen.txt"
ls -la "$D"

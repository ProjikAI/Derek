#!/bin/bash
# Builds whisper.cpp's whisper-server for the Mac app, so users don't need Homebrew.
# Usage: build-whisper-mac.sh [arm64|x64 ...]   (default: both)
# Output: vendor/whisper/darwin-<arch>/whisper-server, a single file that needs only macOS itself.
# The source is pinned to one release and checked against its commit id.
set -euo pipefail

VERSION=v1.9.2
COMMIT=306c88f4d1286aec1bf96e544632897886af5501

root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/vendor/whisper-src"
archs=("$@")
[ ${#archs[@]} -eq 0 ] && archs=(arm64 x64)

if [ "$(git -C "$src" rev-parse HEAD 2>/dev/null || true)" != "$COMMIT" ]; then
  rm -rf "$src"
  git clone --quiet --depth 1 --branch "$VERSION" https://github.com/ggml-org/whisper.cpp.git "$src"
  got="$(git -C "$src" rev-parse HEAD)"
  if [ "$got" != "$COMMIT" ]; then
    echo "whisper.cpp $VERSION is commit $got, expected $COMMIT" >&2
    exit 1
  fi
fi

for arch in "${archs[@]}"; do
  case "$arch" in
    arm64) cmake_arch=arm64 ;;
    x64) cmake_arch=x86_64 ;;
    *) echo "unknown architecture: $arch (use arm64 or x64)" >&2; exit 1 ;;
  esac
  out="$root/vendor/whisper/darwin-$arch"
  build="$src/build-$arch"
  # Static, with the Metal shaders inside the program, and no tuning to the build machine's CPU.
  cmake -S "$src" -B "$build" \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_OSX_ARCHITECTURES="$cmake_arch" \
    -DCMAKE_OSX_DEPLOYMENT_TARGET=14.0 \
    -DBUILD_SHARED_LIBS=OFF \
    -DGGML_NATIVE=OFF \
    -DGGML_METAL=ON \
    -DGGML_METAL_EMBED_LIBRARY=ON \
    -DGGML_OPENMP=OFF \
    -DWHISPER_BUILD_TESTS=OFF \
    -DWHISPER_BUILD_EXAMPLES=ON \
    -DWHISPER_SDL2=OFF >/dev/null
  cmake --build "$build" --target whisper-server --config Release -j "$(sysctl -n hw.ncpu)"

  mkdir -p "$out"
  cp "$build/bin/whisper-server" "$out/whisper-server"
  cp "$root/build/whisper-cpp-LICENSE.txt" "$out/LICENSE.txt"
  strip -x "$out/whisper-server"
  codesign --force --sign - "$out/whisper-server"

  # It must be for the right processor and depend on nothing outside macOS.
  lipo -archs "$out/whisper-server" | grep -qx "$cmake_arch"
  if otool -L "$out/whisper-server" | tail -n +2 | grep -vE '^\s+(/usr/lib/|/System/Library/)'; then
    echo "whisper-server ($arch) depends on libraries outside macOS" >&2
    exit 1
  fi
  echo "Built $out/whisper-server"
done

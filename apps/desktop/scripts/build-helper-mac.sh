#!/bin/bash
# Builds Derek's Mac helper, which reads the Calendar app's meetings and sees which apps are
# using the microphone (see native/mac/derek-helper.swift).
# Output: vendor/helper/darwin/derek-helper, one program for both kinds of Mac.
# Needs Xcode's command line tools (xcode-select --install).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/native/mac"
out="$root/vendor/helper/darwin"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

for arch in arm64 x86_64; do
  # The Info.plist is built into the program, so macOS knows why it asks for Calendar access.
  swiftc -O -target "$arch-apple-macos14.0" \
    -o "$tmp/derek-helper-$arch" "$src/derek-helper.swift" \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker "$src/Info.plist"
done

mkdir -p "$out"
lipo -create -output "$out/derek-helper" "$tmp/derek-helper-arm64" "$tmp/derek-helper-x86_64"
codesign --force --sign - --identifier com.derek.desktop.helper "$out/derek-helper"
lipo -archs "$out/derek-helper"
echo "Built $out/derek-helper"

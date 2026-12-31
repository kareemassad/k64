#!/bin/bash
# Run on a Mac with Xcode Command Line Tools and Rust installed.
set -euo pipefail
cd "$(dirname "$0")"
app="dist/k64.app/Contents"
mkdir -p .build "$app/MacOS" "$app/Resources"
archive=.build/mac-sf.tar.gz
if [ ! -f "$archive" ]; then
  curl -fLSs -o "$archive" https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-macos-universal.tar.gz
fi
echo "a1f0e3bcc5a6927a11fe6fc8e54a779754645f3c2bae2cf13420fd1957adaa77  $archive" | shasum -a 256 -c -
cargo build --release --locked --manifest-path native/Cargo.toml --target-dir .build/target
cp .build/target/release/k64 "$app/MacOS/k64"
tar xOzf "$archive" stockfish/stockfish-macos-universal > "$app/MacOS/stockfish"
chmod 755 "$app/MacOS/stockfish"
cp LICENSE NOTICES.txt assets/ROOK-LICENSE.txt assets/Stockfish-AUTHORS.txt "$app/Resources/"
cat > "$app/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>k64</string>
<key>CFBundleExecutable</key><string>k64</string>
<key>CFBundleIdentifier</key><string>io.github.kareemassad.k64</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>2</string>
<key>CFBundleShortVersionString</key><string>0.2.0</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
codesign --force --sign - "$app/MacOS/stockfish"
codesign --force --sign - dist/k64.app
echo "Built dist/k64.app"

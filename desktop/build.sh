#!/usr/bin/env bash
# Builds the Windows app and its installer on Linux: desktop/build.sh 0.1.0-canary.1
# Needs Go, Node with the frontend's packages, and NSIS (MAKENSIS names another makensis).
# The result is in desktop/bin/. FEED=http://… makes a build that looks for updates there, for trying it out;
# SELF_ONLY=1 one that writes to nobody but oneself.
set -euo pipefail
cd "$(dirname "$0")"
version="${1:?which version, for example 0.1.0-canary.1}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-canary\.[0-9]+)?$ ]] || { echo "not a version: $version" >&2; exit 1; }
name="Lanner"; id="com.lanner.stable"; icon="../icon.ico"
if [[ "$version" == *-canary.* ]]; then name="Lanner Canary"; id="com.lanner.canary"; icon="../canary/icon.ico"; fi
numbers="${version%%-*}.0"; [[ "$version" == *-canary.* ]] && numbers="${version%%-*}.${version##*.}"

find web -mindepth 1 ! -name .gitignore ! -name placeholder.txt -delete
(cd ../frontend && VITE_TRANSPORT_MODE=desktop npx vite build --outDir ../desktop/web/next --emptyOutDir)
mv web/next/* web/ && rmdir web/next

mkdir -p bin
sed "s/@NAME@/$name/; s#@ICON@#$icon#" packaging/windows/winres.json > packaging/windows/winres.tmp.json
go run github.com/tc-hib/go-winres@v0.3.3 make --arch amd64 --in packaging/windows/winres.tmp.json \
  --product-version "$numbers" --file-version "$numbers" --out rsrc
rm packaging/windows/winres.tmp.json
exe="$PWD/bin/$name.exe"
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -tags production \
  -ldflags "-s -w -H windowsgui -X main.version=$version -X main.feed=${FEED:-} -X main.selfOnly=${SELF_ONLY:-}" -o "$exe" .
rm -f rsrc_windows_*.syso

out="$PWD/bin/${name// /-}-$version-windows-amd64-setup.exe"
path() { if [[ "${MAKENSIS:-}" == *.exe ]]; then wslpath -w "$1"; else echo "$1"; fi; }
(cd packaging/windows && "${MAKENSIS:-makensis}" -V2 "-DNAME=$name" "-DID=$id" "-DICON=${icon//\//\\}" "-DVERSION=$version" "-DNUMBERS=$numbers" \
  "-DEXE=$(path "$exe")" "-DOUT=$(path "$out")" installer.nsi)
ls -l "$out"

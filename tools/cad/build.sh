#!/usr/bin/env bash
# Builds library models: CadQuery (full + lite) → pack (parts, materials, meshopt) → gzip into the web app.
#   bash tools/cad/build.sh v8 turbo ...
# Needs: python3 with cadquery (pip install cadquery), node; run `npm install` in tools/cad once.
set -euo pipefail
cd "$(dirname "$0")"
OUT="${NOMAD_CAD_OUT:-/tmp/nomad-cad}"; mkdir -p "$OUT" parts
LIB=../../apps/web/public/models/library; mkdir -p "$LIB"
for M in "$@"; do
  rm -f "$OUT/$M".*
  python3 "$M.py" "$OUT"
  python3 "$M.py" "$OUT" lite
  node pack.mjs "$OUT/$M.raw.glb" "$OUT/$M.parts.json" "$OUT/$M.glb" | grep -v "^prune\|^join\|^dedup" || true
  node pack.mjs "$OUT/$M.lite.raw.glb" "$OUT/$M.parts.json" "$OUT/$M.lite.glb" | grep -v "^prune\|^join\|^dedup" || true
  gzip -9 -n -c "$OUT/$M.glb" > "$LIB/$M.glb.gz"
  gzip -9 -n -c "$OUT/$M.lite.glb" > "$LIB/$M.lite.glb.gz"
  cp "$OUT/$M.parts.json" "parts/$M.json"
  cp "$OUT/$M.sizes.json" "parts/$M.sizes.json"
  ls -la "$LIB/$M.glb.gz" "$LIB/$M.lite.glb.gz"
done
node gen-parts.mjs

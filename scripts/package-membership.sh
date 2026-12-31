#!/bin/bash
# Produce the native, single-folder Antigravity release. Run npm run build first.
set -euo pipefail
cd "$(dirname "$0")/.."

# Explicit files only. Never recursively copy a developer's dist or home directory.
# Each line is "archive-name [source-name]". Use the same list for verification.
if [[ "${1:-}" == --files ]]; then
  cat <<'FILES'
00-START-HERE.txt docs/FLOW_QUICKSTART.md
LICENSE
README.md docs/FLOW_QUICKSTART.md
assets/logo.svg
dist/app.html
dist/plaza/packs/ecommerce-studio/flow.json
dist/plaza/packs/formfill-title-intro/flow.json
dist/plaza/packs/mini-city-diorama/flow.json
dist/plaza/packs/old-photo-revive/flow.json
dist/plaza/packs/xhs-vertical-cover/flow.json
dist/plaza/registry.json
dist/server.cjs
dist/workflows/commerce-director/flow.json
dist/workflows/commerce-director/run.py
dist/workflows/flow-storyboard-reel/flow.json
dist/workflows/flow-storyboard-reel/run.py
dist/workflows/gear-foundry/flow.json
dist/workflows/gear-foundry/run.py
dist/workflows/naked-eye-3d/flow.json
dist/workflows/naked-eye-3d/run.py
dist/workflows/sticker-factory/flow.json
dist/workflows/sticker-factory/run.py
dist/workflows/sticker-to-reel/flow.json
dist/workflows/wechat-sticker-pack/flow.json
dist/workflows/wechat-sticker-pack/run.py
dist/workflows/x-article-cover/flow.json
docs/FLOW_PACK_AUTHORING.md
mcp_config.json
plugin.json
skills/craft-flow/SKILL.md
FILES
  exit 0
fi

export TZ=UTC LC_ALL=C COPYFILE_DISABLE=1
unset ZIP ZIPOPT UNZIP UNZIPOPT
dest="${1:-$PWD/.tmp/member-kit}"
mkdir -p "$dest"
dest="$(cd "$dest" && pwd)"
tmp="$(mktemp -d "$dest/.craft-flow-XXXXXXXX")"
trap 'find "$tmp" -depth -delete' EXIT
bash scripts/package-membership.sh --files > "$tmp/files"
while read -r name source; do
  source="${source:-$name}"
  part="$source"
  while [[ "$part" != "." ]]; do
    if [[ -L "$part" ]]; then echo "Refusing a symlink in $source" >&2; exit 1; fi
    part="$(dirname "$part")"
  done
  [[ -f "$source" && -s "$source" ]] || { echo "Missing release input $source" >&2; exit 1; }
  target="$tmp/craft-flow/$name"
  mkdir -p "$(dirname "$target")"
  cp "$source" "$target"
  chmod 644 "$target"
  touch -t 200001010000 "$target"
  echo "craft-flow/$name" >> "$tmp/entries"
done < "$tmp/files"

# Exclude directory records, host attributes and variable timestamps. Verify
# the exact bytes before atomically replacing a previous known-good archive.
(cd "$tmp" && zip -X -q member.zip -@ < entries)
# Use the version checked against the manifest, package.json and running server.
# The verifier can run entirely on Antigravity's bundled Node.
filename="$(bash scripts/verify-membership.sh "$tmp/member.zip" --print-name)"
archive="$dest/$filename"
mv -f "$tmp/member.zip" "$archive"
echo "$archive"

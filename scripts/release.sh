#!/usr/bin/env sh
# Builds dist/one-darwin-arm64.tar.gz and dist/one-version.json from this repo: the cli, the code it imports, the Swift binary, the
# model files and the SDK bundle. The writer model, the search and the checks run on the user's machine. Only the director is hosted.
# Publish both files to the R2 bucket the worker serves them from:
#   cd worker && bunx wrangler r2 object put one-releases/one-darwin-arm64.tar.gz --file ../dist/one-darwin-arm64.tar.gz --remote
set -eu
cd "$(dirname "$0")/.."
version="${ONE_VERSION:?set ONE_VERSION, for example ONE_VERSION=0.1.2}"
[ -f .work/bin/lm ] || { echo "missing .work/bin/lm: build the Swift binary first" >&2; exit 1; }
bun run training/build-sdk.ts >/dev/null
printf '%s\n' "$version" > VERSION
mkdir -p dist
list="$(mktemp)"
{ git ls-files --cached --others --exclude-standard | grep -v '^experiments/\|^site/\|^sandbox/\|^tools/\|^tasks/\|^runs/\|^server/\|^worker/\|^dist/\|^training/cloud/\|^packaging/\|^REPORT.md\|^THREAT_MODEL.md'
  echo VERSION; echo .work/bin/lm; echo .work/navo.mjs; echo .work/data/bpe.json
  for f in writer/weights.bin 30m/weights-q8.bin 100m/stage3/weights-q8.bin base/weights.bin repair/weights.bin; do echo ".work/ckpt/$f"; done; } | sort -u > "$list"
tar -czf dist/one-darwin-arm64.tar.gz -T "$list"
sha="$(shasum -a 256 dist/one-darwin-arm64.tar.gz | cut -d ' ' -f 1)"
printf '{\n  "version": "%s",\n  "sha256": "%s"\n}\n' "$version" "$sha" > dist/one-version.json
cp scripts/install.sh dist/install.sh
echo "dist/one-darwin-arm64.tar.gz $(du -h dist/one-darwin-arm64.tar.gz | cut -f1) $sha"

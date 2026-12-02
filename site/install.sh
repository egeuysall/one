#!/usr/bin/env sh
# Installs one from a release: one tarball, checked against its sha256, unpacked into ~/.local/share/one,
# with a launcher at ~/.local/bin/one. Override: ONE_INSTALL_BASE_URL, ONE_INSTALL_DIR, ONE_INSTALL_APP.
set -eu

BASE_URL="${ONE_INSTALL_BASE_URL:-https://one.egeuysal.com}"
DIR="${ONE_INSTALL_DIR:-$HOME/.local/bin}"
APP="${ONE_INSTALL_APP:-$HOME/.local/share/one}"

say() { printf 'one: %s\n' "$*"; }
die() { printf 'one: %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Darwin" ] && [ "$(uname -m)" = "arm64" ] || die "one runs the writer model on your machine, so it needs macOS on Apple silicon for now"
command -v curl >/dev/null 2>&1 || die "curl is required"
command -v bun >/dev/null 2>&1 || die "one needs Bun (https://bun.sh). it is not installed."
command -v docker >/dev/null 2>&1 || say "docker was not found. install Docker or OrbStack: one checks every change in a sandbox"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

say "installing from $BASE_URL"
curl -fsSL "$BASE_URL/one-version.json" -o "$tmp/version.json" || die "could not reach $BASE_URL/one-version.json"
want="$(sed -n 's/.*"sha256"[^"]*"\([0-9a-f]\{64\}\)".*/\1/p' "$tmp/version.json")"
version="$(sed -n 's/.*"version"[^"]*"\([0-9][^"]*\)".*/\1/p' "$tmp/version.json")"
[ -n "$want" ] || die "no sha256 in $BASE_URL/one-version.json, so nothing was installed"

curl -fsSL "$BASE_URL/one-darwin-arm64.tar.gz" -o "$tmp/one.tar.gz" || die "could not download $BASE_URL/one-darwin-arm64.tar.gz"
got="$(shasum -a 256 "$tmp/one.tar.gz" | cut -d ' ' -f 1)"
[ "$want" = "$got" ] || die "checksum mismatch, nothing was installed"

mkdir -p "$tmp/app" "$DIR"
tar -xzf "$tmp/one.tar.gz" -C "$tmp/app"
( cd "$tmp/app" && bun install --frozen-lockfile >/dev/null ) || die "bun install failed"
rm -rf "$APP"
mkdir -p "$(dirname "$APP")"
mv "$tmp/app" "$APP"
printf '#!/usr/bin/env sh\nexec bun "%s/packages/cli/src/cli.tsx" "$@"\n' "$APP" > "$DIR/one"
chmod +x "$DIR/one"
say "installed one $version to $APP"

case ":$PATH:" in *":$DIR:"*) ;; *) say "add $DIR to your PATH:  export PATH=\"$DIR:\$PATH\"" ;; esac
say "next: cd into a project and run: one"

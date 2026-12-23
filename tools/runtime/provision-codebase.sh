#!/bin/sh
# Provisioning of the Codebase binary (journal §276), run on the host, outside any sandbox: it needs the network, which
# no session has. Usage: sh tools/runtime/provision-codebase.sh [--pinned] <new-directory>
#
# For this platform, the pin beside this file (codebase-pins) names one release archive. The archive is downloaded and
# its SHA-256 compared with the pin. Then its attestation is verified by the gh client: signed by the release workflow of
# Codebase, for the tag of the pinned version. With --pinned the digest alone decides and gh is not needed: the pin was
# written after that same verification, and the bytes it names cannot change (journal §428). Only then is the archive
# extracted; it must hold the binary alone, whose SHA-256 is compared with the pin. The binary is installed read-only in
# <new-directory>, which must not exist, and its absolute path printed. Any difference stops with exit 1 and installs
# nothing. The launcher (tools/plan) only compares the SHA-256 again.
set -eu
umask 077
set -f
here=$(cd "$(dirname "$0")" && pwd -P)
repo=cdeust/ai-architect-mcp-codebase
fail() {
  printf 'provision-codebase: %s\n' "$1" >&2
  exit 1
}
attested=yes
if [ "${1-}" = --pinned ]; then
  attested=no
  shift
fi
[ "$#" -eq 1 ] || { printf 'usage: provision-codebase.sh [--pinned] <new-directory>\n' >&2; exit 2; }
dest=$1
case "$dest" in
  /*) ;;
  *) fail 'the directory must be an absolute path' ;;
esac
[ ! -e "$dest" ] && [ ! -L "$dest" ] || fail "$dest already exists"
case "$(uname -s):$(uname -m)" in
  Darwin:arm64) target=darwin-arm64 ;;
  Linux:x86_64) target=linux-x64 ;;
  *) fail 'no pin for this platform' ;;
esac
line=$(awk -v target="$target" '
  /^#/ || $0 == "" { next }
  $2 == target { n++; found = $0 }
  END { if (n != 1) exit 1; print found }
' "$here/codebase-pins") || fail "no single pin for $target"
# shellcheck disable=SC2086 # the five fields of the pin, separated by single spaces
set -- $line
version=$1 asset=$3 asset_sha256=$4 binary_sha256=$5
sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum <"$1"; else shasum -a 256 <"$1"; fi | cut -d' ' -f1
}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
from=https://github.com/$repo/releases/download/v$version
fetch() {
  # A server that stops answering ends the transfer: under one byte a second for a minute, as curl counts it.
  curl -q --proto '=https' --location --fail --silent --show-error --connect-timeout 20 \
    --speed-limit 1 --speed-time 60 --output "$work/$1" "$from/$1" || fail "download of $1 refused"
}
fetch "$asset"
[ "$(sha256 "$work/$asset")" = "$asset_sha256" ] || fail "$asset differs from its pin"
if [ "$attested" = yes ]; then
  fetch "$asset.sigstore.json"
  gh attestation verify "$work/$asset" --repo "$repo" \
    --signer-workflow "$repo/.github/workflows/release.yml" --source-ref "refs/tags/v$version" \
    --bundle "$work/$asset.sigstore.json" >/dev/null || fail "attestation of $asset refused"
fi
mkdir "$work/archive"
tar -xzf "$work/$asset" -C "$work/archive" || fail "$asset does not extract"
[ "$(ls -A "$work/archive")" = ai-architect-mcp-codebase ] || fail "$asset holds more than the binary"
binary=$work/archive/ai-architect-mcp-codebase
[ -f "$binary" ] && [ ! -L "$binary" ] || fail 'the binary is not a regular file'
[ "$(sha256 "$binary")" = "$binary_sha256" ] || fail 'the binary differs from its pin'
# Whole before it has its name: an interrupted installation leaves nothing under it.
stage=$(mktemp -d "$dest.XXXXXX")
trap 'rm -rf "$work" "$stage"' EXIT
cp "$binary" "$stage/ai-architect-mcp-codebase"
chmod 0500 "$stage/ai-architect-mcp-codebase"
mv "$stage" "$dest"
chmod 0500 "$dest"
printf '%s/ai-architect-mcp-codebase\n' "$(cd "$dest" && pwd -P)"

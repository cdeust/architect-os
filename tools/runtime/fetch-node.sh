#!/bin/sh
# Put the pinned Node of a system in <checkout>/.aos-bundle, the one place ./aos takes it from when it is there.
# Usage: sh tools/runtime/fetch-node.sh <checkout> darwin-arm64|linux-x64 <directory>
#
# The archive comes from nodejs.org and is compared with the SHA-256 of tools/runtime/node-bundle-pins before anything
# of it is extracted, then the binary with its own. <directory> keeps what is downloaded: a transfer that was cut goes on
# from there the next time, and a complete one that differs from its pin is removed and refused.
set -eu
umask 077
fail() { printf 'fetch-node: %s\n' "$1" >&2; exit 2; }
[ "$#" -eq 3 ] || fail 'usage: sh tools/runtime/fetch-node.sh <checkout> darwin-arm64|linux-x64 <directory>'
checkout=$1
target=$2
kept=$3
case "$target" in darwin-arm64|linux-x64) ;; *) fail 'unsupported target' ;; esac
[ ! -e "$checkout/.aos-bundle" ] && [ ! -L "$checkout/.aos-bundle" ] || fail '.aos-bundle already exists'
IFS= read -r version <"$checkout/.nvmrc"
row=$(/usr/bin/awk -v version="$version" -v target="$target" '
  $1 == version && $2 == target { if (++n == 1) row = $3 " " $4 " " $5 }
  END { if (n != 1) exit 1; print row }
' "$checkout/tools/runtime/node-bundle-pins") || fail 'no digest pins for this release'
set -f
set -- $row
set +f
[ "$#" -eq 3 ] || fail 'invalid digest pins'
archive=$1
archive_hash=$2
node_hash=$3
case "$archive" in
  "node-v$version-$target.tar.gz"|"node-v$version-$target.tar.xz") ;;
  *) fail 'unexpected upstream archive name' ;;
esac
sha256() {
  if [ -x /usr/bin/sha256sum ]; then
    /usr/bin/sha256sum < "$1"
  else
    /usr/bin/shasum -a 256 < "$1"
  fi
}
holds() {
  [ -f "$1" ] || return 1
  sum=$(sha256 "$1")
  [ "${sum%% *}" = "$2" ]
}
if ! holds "$kept/$archive" "$archive_hash"; then
  # A server that stops answering ends the transfer: under one byte a second for a minute, as curl counts it.
  curl -q --proto '=https' --fail --silent --show-error --connect-timeout 20 --speed-limit 1 --speed-time 60 \
    --continue-at - --output "$kept/$archive" "https://nodejs.org/dist/v$version/$archive" ||
    fail "$archive was not downloaded whole; start again to go on"
  holds "$kept/$archive" "$archive_hash" || {
    rm -f -- "$kept/$archive"
    fail 'upstream archive SHA-256 mismatch'
  }
fi
# Extract only after authenticating the complete upstream archive. The name ./aos reads appears last.
stage=$(mktemp -d "$checkout/.aos-bundle.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
trap 'exit 1' HUP INT TERM
tar -xf "$kept/$archive" --strip-components 1 -C "$stage"
[ -f "$stage/bin/node" ] && [ ! -L "$stage/bin/node" ] || fail 'invalid upstream node'
holds "$stage/bin/node" "$node_hash" || fail 'upstream Node binary SHA-256 mismatch'
[ -x "$stage/bin/npm" ] && [ -f "$stage/LICENSE" ] || fail 'upstream npm or license missing'
mv -- "$stage" "$checkout/.aos-bundle"
rm -f -- "$kept/$archive"

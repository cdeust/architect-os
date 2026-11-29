#!/bin/sh
# Executed with an empty environment by aos. Print only the verified absolute path.
set -eu
root=$1
pin=$2
case "$root" in *:*) exit 1 ;; esac
runtime=$root/.aos-bundle
[ -d "$runtime" ] && [ ! -L "$runtime" ] || exit 1
[ -d "$runtime/bin" ] && [ ! -L "$runtime/bin" ] || exit 1
node=$runtime/bin/node
[ -f "$node" ] && [ -x "$node" ] && [ ! -L "$node" ] || exit 1
npm=$runtime/bin/npm
[ -L "$npm" ] && [ -x "$npm" ] || exit 1
[ "$(/usr/bin/readlink "$npm")" = ../lib/node_modules/npm/bin/npm-cli.js ] || exit 1
case "$(/usr/bin/uname -s):$(/usr/bin/uname -m)" in
  Darwin:arm64) target=darwin-arm64 ;;
  Linux:x86_64) target=linux-x64 ;;
  *) exit 1 ;;
esac
expected=$(/usr/bin/awk -v version="$pin" -v target="$target" '
  $1 == version && $2 == target { if (++n == 1) hash = $5 }
  END { if (n != 1 || length(hash) != 64 || hash ~ /[^0-9a-f]/) exit 1; print hash }
' "$root/tools/runtime/node-bundle-pins" 2>/dev/null) || exit 1
if [ -x /usr/bin/sha256sum ]; then
  sum=$(/usr/bin/sha256sum < "$node" 2>/dev/null) || exit 1
else
  sum=$(/usr/bin/shasum -a 256 < "$node" 2>/dev/null) || exit 1
fi
[ "${sum%% *}" = "$expected" ] || exit 1
printf '%s\n' "$node"

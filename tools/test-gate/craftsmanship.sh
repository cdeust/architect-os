#!/usr/bin/env bash
# tools/test-gate/craftsmanship.sh <list>: the craftsmanship gate (docs/design/journal/296.md).
#   1. the pinned checker (tools/test-gate/craftsmanship/, pin.json) on the files of <list>, each path ended by a NUL
#      (`npm run craftsmanship` writes it from the list of the gate; /dev/null names no file);
#   2. the same checker on every tracked file (--full), the guard against a regression anywhere in the tree.
# Both always run. Exit 0 when neither finds a blocking violation, 1 when one does, 2 on a usage error.
# The checker reads .craftsmanship.conf at the root, which pins every threshold. It runs with an empty environment
# but PATH, so that no variable of the caller relaxes a threshold, and in the C locale, where tr and awk read bytes:
# under a UTF-8 locale, tr of macOS stops on an 80-byte snippet that cuts a character, and the checker stops counting
# with it. Git reads no system nor global configuration.
set -euo pipefail

if [[ $# -ne 1 || ! -r "$1" ]]; then
  echo "usage: tools/test-gate/craftsmanship.sh <readable list of paths, each ended by a NUL>" >&2
  exit 2
fi
files=()
path=
while IFS= read -r -d '' path; do
  files+=("$path")
  path=
done < "$1"
# read leaves in path what follows the last NUL: a list cut in a path is refused, never judged without it.
if [[ -n "$path" ]]; then
  echo "craftsmanship: the list ends inside a path: $path" >&2
  exit 2
fi

checker() {
  env -i PATH="$PATH" LC_ALL=C GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_ATTR_NOSYSTEM=1 \
    bash tools/test-gate/craftsmanship/craftsmanship-checker.sh "$@"
}

cd -P -- "$(dirname -- "$0")/../.."

changed=0
if [[ ${#files[@]} -eq 0 ]]; then
  echo "craftsmanship: no file of the change"
else
  checker --files "${files[@]}" || changed=$?
fi
full=0
checker --full || full=$?

if [[ $changed -eq 0 && $full -eq 0 ]]; then
  exit 0
fi
if [[ $changed -eq 2 || $full -eq 2 ]]; then
  exit 2
fi
exit 1

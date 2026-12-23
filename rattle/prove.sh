#!/usr/bin/env bash
# Proves the programs of this folder again, and compares what they print with the tables that the hosts read,
# tables/*.tsv (docs/design/journal/430.md). .github/workflows/gate-proof.yml runs it.
#
# A table is accepted only when the theorems are proved in this run and the program of its name prints the committed file
# byte for byte. The checker is then made to refuse each weakened set of sources, weakened/*.patch: a checker that
# accepts one would prove nothing here.
#
# Nothing but the files of this folder can change that answer: the script, what it fetches and the tables are among them.
# A green run on main leaves a record under their digest, and a run that finds one does not prove them again.
set -euo pipefail

# `pinned <name> <field>`: one field of pins.json, a text that is not empty. Assign it to a variable before use: a
# command that fails inside an argument stops nothing under `set -e`.
pinned() {
  python3 -c '
import json, sys
value = json.load(open(sys.argv[1]))[sys.argv[2]][sys.argv[3]]
if not isinstance(value, str) or not value:
    sys.exit(f"{sys.argv[1]}: {sys.argv[2]}.{sys.argv[3]} must be a text that is not empty")
print(value)
' "$here/pins.json" "$1" "$2"
}

# `fetch <name> <output>`: what pins.json gives an address and a SHA-256 for, over HTTPS alone, compared before anything
# reads it.
fetch() {
  local url expected actual
  url="$(pinned "$1" url)"
  expected="$(pinned "$1" sha256)"
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --tlsv1.2 --retry 3 \
    --output "$2" "$url"
  actual="$(python3 -c 'import hashlib, sys; print(hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest())' "$2")"
  if [[ "$actual" != "$expected" ]]; then
    echo "the pinned file changed: $url has the SHA-256 $actual, not $expected" >&2
    return 1
  fi
}

# `digest`: one SHA-256 of the name, the size and the bytes of every file of this folder.
digest() {
  python3 - "$here" <<'PY'
import hashlib
import pathlib
import sys

root = pathlib.Path(sys.argv[1])
total = hashlib.sha256()
for name, path in sorted((path.relative_to(root).as_posix(), path) for path in root.rglob("*")):
    # Bazel leaves links to its outputs in the folder of a developer.
    if path.is_file() and not path.is_symlink():
        body = path.read_bytes()
        total.update(f"{name}\0{len(body)}\0".encode() + body)
print(total.hexdigest())
PY
}

# `is_recorded <record>`: whether a run on main has left it. A pull request can leave an artifact of any name, so that
# the run counts and not the name: one of the main of this repository, not of a fork; started by a push or by the merge
# chain, not by a pull request from main.
is_recorded() {
  local record="$1" api run runs event
  [[ -n "${GITHUB_REPOSITORY:-}" ]] || return 1
  api="repos/$GITHUB_REPOSITORY/actions"
  if ! runs="$(gh api "$api/artifacts?name=$record" --jq '.artifacts[]
      | select(.expired == false) | .workflow_run
      | select(.head_branch == "main" and .head_repository_id == .repository_id) | .id')"; then
    echo "rattle: GitHub does not say whether $record is there, so everything is proved" >&2
    return 1
  fi
  for run in $runs; do
    event="$(gh api "$api/runs/$run" --jq .event)" || continue
    case "$event" in push | workflow_dispatch) return 0 ;; esac
  done
  return 1
}

# `leave_record <record>`: what the workflow uploads when this run is on main.
leave_record() {
  [[ -n "${GITHUB_OUTPUT:-}" ]] || return 0
  echo "$1: proved at ${GITHUB_SHA:-an unknown commit}" >"$RUNNER_TEMP/record.txt"
  echo "record=$1" >>"$GITHUB_OUTPUT"
}

# `install_toolchain`: Bazel, and the sources of Rattle with their compiler where MODULE.bazel looks for them.
install_toolchain() {
  local upstream="$scratch/build/rattle-upstream" source commit
  fetch bazel "$scratch/bazel"
  chmod +x "$scratch/bazel"
  source="$(pinned rattle source)"
  commit="$(pinned rattle commit)"
  git init --quiet "$upstream"
  # The commit is a digest of the whole tree: git refuses other content.
  git -C "$upstream" fetch --quiet --depth 1 "$source" "$commit"
  git -C "$upstream" checkout --quiet --detach "$commit"
  fetch rattle "$scratch/rattle.zst"
  mkdir -p "$upstream/rattle/build"
  zstd --quiet -d "$scratch/rattle.zst" -o "$upstream/rattle/build/rattle"
  chmod +x "$upstream/rattle/build/rattle"
}

# `prove <arguments>`: with the modules of MODULE.bazel.lock and no others.
prove() {
  "$scratch/bazel" --output_user_root="$scratch/bazel-root" build \
    --noshow_progress --sandbox_default_allow_network=false --lockfile_mode=error "$@"
}

# `compare_tables`: what each proved program prints is the committed table of its name, and there is no table that no
# program prints.
compare_tables() {
  local source table name programs tables
  programs="$(for source in */src/main.rt; do echo "${source%%/*}"; done | sort)"
  tables="$(for table in tables/*.tsv; do basename "$table" .tsv; done | sort)"
  if [[ "$programs" != "$tables" ]]; then
    printf 'The programs of rattle/ are\n%s\nand its tables are\n%s\n' "$programs" "$tables" >&2
    return 1
  fi
  for name in $programs; do
    "bazel-bin/$name/$name" >"$scratch/printed"
    if ! cmp "$scratch/printed" "tables/$name.tsv"; then
      echo "rattle/tables/$name.tsv is not what rattle/$name prints: commit its output" >&2
      return 1
    fi
  done
}

# `refuse <patch>`: the sources with this change fail, each program that the patch names on its theorem or its contracts,
# and at the file that the patch names.
refuse() {
  local patch="$1" output status=0 names file name
  names="$(sed -n 's/^Refused: //p' "$patch")"
  if [[ -z "$names" ]]; then
    echo "$patch does not say which files are to be refused" >&2
    return 1
  fi
  patch --silent --strip=1 --fuzz=0 <"$patch"
  output="$(prove --keep_going //... 2>&1)" || status=$?
  patch --silent --strip=1 --fuzz=0 --reverse <"$patch"
  for file in $names; do
    name="${file%%/*}"
    if [[ "$status" -eq 0 || "$output" != *"--> $file:"* ||
      ! "$output" =~ Checking\ the\ (theorem|contracts)\ of\ //$name:$name\ failed ]]; then
      printf '%s\n' "$output" >&2
      echo "Rattle did not refuse $file as $patch weakens it (exit $status)" >&2
      return 1
    fi
  done
}

# `prove_all`: in a copy, since the weakened sets rewrite it.
prove_all() {
  local patch
  scratch="$(mktemp -d "${TMPDIR:-/tmp}/rattle.XXXXXX")"
  # Bazel leaves its server running and its outputs read-only.
  # shellcheck disable=SC2064 # expand now: the paths do not change.
  trap "(cd '$scratch/rattle' && '$scratch/bazel' --output_user_root='$scratch/bazel-root' shutdown) || true; cd /; chmod -R u+w '$scratch'; rm -rf '$scratch'" EXIT
  install_toolchain
  cp -R "$here" "$scratch/rattle"
  cd "$scratch/rattle"
  time prove //...
  compare_tables
  for patch in weakened/*.patch; do
    time refuse "$patch"
  done
}

main() {
  local system record
  here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  record="rattle-proof-$(digest)"
  if is_recorded "$record"; then
    echo "rattle: a run on main has proved these very files ($record)"
    return 0
  fi
  system="$(uname -s) $(uname -m)"
  if [[ "$system" != "Linux x86_64" ]]; then
    echo "Rattle proves programs for Linux x86_64 only, not $system" >&2
    return 1
  fi
  prove_all
  leave_record "$record"
  echo "rattle: every program proved, every table compared, every weakened set refused"
}

main "$@"

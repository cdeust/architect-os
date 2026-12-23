#!/usr/bin/env bash
# Proves the programs of this folder again, and compares what they print with the tables that the hosts read,
# tables/*.tsv (docs/design/journal/430.md). .github/workflows/gate-proof.yml runs it.
#
# A table is accepted only when the theorems are proved in this run and the program of its name prints the committed file
# byte for byte. The checker is then made to refuse each weakened set of sources, weakened/*.patch: a checker that
# accepts one would prove nothing here.
#
# What is proved is what git holds of this folder at the commit, never a file beside it. record.py writes it to a folder of
# its own, names it, and asks GitHub whether a run of main has proved the very same: then it is not proved again.
set -euo pipefail

# `isolated`: Python with nothing of the working directory in reach of its imports.
isolated() {
  python3 -I "$@"
}

# `pinned <name> <field>`: one field of pins.json, a text that is not empty. Assign it to a variable before use: a
# command that fails inside an argument stops nothing under `set -e`.
pinned() {
  isolated -c '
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
  actual="$(isolated -c 'import hashlib, sys; print(hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest())' "$2")"
  if [[ "$actual" != "$expected" ]]; then
    echo "the pinned file changed: $url has the SHA-256 $actual, not $expected" >&2
    return 1
  fi
}

# `output <name> <value>`: what the step of the workflow gives to the ones after it.
output() {
  [[ -z "${GITHUB_OUTPUT:-}" ]] || echo "$1=$2" >>"$GITHUB_OUTPUT"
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

# `clean_up`: Bazel leaves its server running and its outputs read-only.
clean_up() {
  cd /
  if [[ -x "$scratch/bazel" ]]; then
    (cd "$scratch/rattle" && "$scratch/bazel" --output_user_root="$scratch/bazel-root" shutdown) || true
  fi
  chmod -R u+w "$scratch"
  rm -rf "$scratch"
}

# `prove_all`: in the folder that record.py wrote, since the weakened sets rewrite it.
prove_all() {
  local patch
  install_toolchain
  cd "$scratch/rattle"
  time prove //...
  compare_tables
  for patch in weakened/*.patch; do
    time refuse "$patch"
  done
}

main() {
  local system record said
  here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  scratch="$(mktemp -d "${TMPDIR:-/tmp}/rattle.XXXXXX")"
  trap clean_up EXIT
  record="$(isolated "$here/record.py" export "$scratch")"
  said=needed
  if [[ -n "${GITHUB_REPOSITORY:-}" ]]; then said="$(isolated "$here/record.py" ask "$record")"; fi
  if [[ "$said" == "done" ]]; then
    echo "rattle: a run of main has proved these very files ($record)"
  else
    system="$(uname -s) $(uname -m)"
    if [[ "$system" != "Linux x86_64" ]]; then
      echo "Rattle proves programs for Linux x86_64 only, not $system" >&2
      return 1
    fi
    prove_all
    output record "$record"
    echo "rattle: every program proved, every table compared, every weakened set refused"
  fi
  output commit "$(git -C "$here" rev-parse HEAD)"
}

main "$@"

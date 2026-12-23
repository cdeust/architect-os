#!/usr/bin/env bash
# Proves the programs of a folder rattle/ again, and compares what they print with the tables that the hosts read,
# rattle/tables/*.tsv (docs/design/journal/430.md).
#
#   prove.sh name <repository> <folder>   writes in <folder> what is to be proved of the repository, and gives the step its
#                                         name, its commit, and the run of main that proved the very same, if there is one
#   prove.sh prove <folder>               proves what `name` wrote there, then removes it
#   prove.sh                              both, for this repository
#
# The gate runs the script of main on the commit that it judges (.github/workflows/gate-proof.yml): a change of this file,
# of record.py or of what they read never judges itself.
#
# A table is accepted only when the theorems are proved in this run and the program of its name prints the committed file
# byte for byte. The checker is then made to refuse each weakened set of sources, weakened/*.patch: a checker that
# accepts one would prove nothing here.
#
# What is proved is what git holds of the folder at the commit, never a file beside it.
#
# The two commands are two steps of the workflow. The first alone has the token of the job, and it runs nothing of the
# commit that is judged. The second builds and runs its programs: nothing of what the step gives comes from it but whether
# it succeeded.
set -euo pipefail

# `isolated`: Python with nothing of the working directory in reach of its imports.
isolated() {
  python3 -I "$@"
}

# `pinned <name> <field>`: one field of the toolchain that record.py admitted, a text that is not empty. Assign it to a
# variable before use: a command that fails inside an argument stops nothing under `set -e`.
pinned() {
  isolated -c '
import json, sys
value = json.load(open(sys.argv[1]))[sys.argv[2]][sys.argv[3]]
if not isinstance(value, str) or not value:
    sys.exit(f"the toolchain: {sys.argv[2]}.{sys.argv[3]} must be a text that is not empty")
print(value)
' "$scratch/pins.json" "$1" "$2"
}

# `fetch <name> <output>`: what the toolchain gives an address and a SHA-256 for, over HTTPS alone, compared before anything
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

# `bazel <command> [<arguments>]`: with the options of this script and those of no .bazelrc.
bazel() {
  "$scratch/bazel" --nosystem_rc --nohome_rc --noworkspace_rc --output_user_root="$scratch/bazel-root" "$@"
}

# `prove <arguments>`: with the modules of MODULE.bazel.lock and no others.
prove() {
  bazel build \
    --noshow_progress --sandbox_default_allow_network=false --lockfile_mode=error "$@"
}

# `compare_tables`: what each proved program prints is the committed table of its name, and there is no table that no
# program prints. A program runs only once it is proved, and record.py admits no other claim than this one: it writes its
# table on the standard output, and makes no other call to the system.
compare_tables() {
  local source table name programs tables
  programs="$(for source in */src/main.rt; do echo "${source%%/*}"; done | sort)"
  tables="$(for table in tables/*.tsv; do basename "$table" .tsv; done | sort)"
  if [[ "$programs" != "$tables" ]]; then
    printf 'The programs of rattle/ are\n%s\nand its tables are\n%s\n' "$programs" "$tables" >&2
    return 1
  fi
  for name in $programs; do
    env -i "bazel-bin/$name/$name" >"$scratch/printed"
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
  git apply "$patch"
  output="$(prove --keep_going //... 2>&1)" || status=$?
  git apply --reverse "$patch"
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

# `clean_up`: the folder goes. Bazel leaves its server running and its outputs read-only.
clean_up() {
  cd /
  if [[ -x "$scratch/bazel" ]]; then
    (cd "$scratch/rattle" && bazel shutdown) || true
  fi
  chmod -R u+w "$scratch"
  rm -rf "$scratch"
}

# `name <repository> <folder>`: runs git, record.py and gh, and no file of the commit that is judged.
name() {
  local judged="$1" record said
  mkdir -p "$2"
  record="$(isolated "$here/record.py" export "$judged" "$2")"
  output record "$record"
  output commit "$(git -C "$judged" rev-parse HEAD)"
  output tree "$(git -C "$judged" rev-parse HEAD:rattle)"
  # Empty at a first commit, or when the first parent has no such folder.
  output destination_tree "$(git -C "$judged" rev-parse --quiet --verify HEAD^1:rattle || true)"
  if [[ -z "${GITHUB_REPOSITORY:-}" ]]; then return; fi
  said="$(isolated "$here/record.py" ask "$record")"
  if [[ "$said" =~ ^done\ ([0-9]+)$ ]]; then
    output run "${BASH_REMATCH[1]}"
    echo "rattle: the run ${BASH_REMATCH[1]} of main has proved these very files ($record)"
  fi
}

# `prove_all <folder>`: in the folder that record.py wrote, since the weakened sets rewrite it.
prove_all() {
  local patch system
  scratch="$(cd "$1" && pwd)"
  trap clean_up EXIT
  system="$(uname -s) $(uname -m)"
  if [[ "$system" != "Linux x86_64" ]]; then
    echo "Rattle proves programs for Linux x86_64 only, not $system" >&2
    return 1
  fi
  install_toolchain
  cd "$scratch/rattle"
  time prove //...
  compare_tables
  for patch in weakened/*.patch; do
    time refuse "$patch"
  done
  echo "rattle: every program proved, every table compared, every weakened set refused"
}

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
case "$#:${1:-}" in
  3:name) name "$2" "$3" ;;
  2:prove) prove_all "$2" ;;
  0:)
    scratch="$(mktemp -d "${TMPDIR:-/tmp}/rattle.XXXXXX")"
    trap clean_up EXIT
    name "$here/.." "$scratch"
    prove_all "$scratch"
    ;;
  *)
    sed -n '2,/^$/s/^# \{0,1\}//p' "${BASH_SOURCE[0]}" | sed -n '/^  prove.sh/,/^$/p' >&2
    exit 2
    ;;
esac

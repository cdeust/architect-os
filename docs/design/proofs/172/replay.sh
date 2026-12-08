#!/bin/sh
# The proofs of journal §172, replayed by one command each from a checkout of this repository that holds this file.
#
#   ARCHITECT_OS_RUNTIME_ROOT=<marked runtime root> sh docs/design/proofs/172/replay.sh <proof>
#
# <proof> is one of:
#   red-e0d96bef  the defect, red on the code before the change: a detached worktree at e0d96bef, red-proof.patch applied
#                 (one scenario, its three steps and cucumber-red.mjs), `npm ci`, that one feature; it must fail, and
#                 only that scenario, because `admit -- proof` and `admit` accepted a decision a session wrote.
#   red-a9c2faef  the floor of the authority, red on the reader before it: a detached worktree at the anchor (below),
#                 issuer-before-floor.patch applied (the issuer source as a9c2faef held it), `npm ci`, the two
#                 features of the floor; exactly the scenarios named below must fail, every other one pass.
#   red-788b8acb  the real place of the authority, red on the floor that judged the path as typed: the same, with
#                 issuer-before-real-place.patch (the issuer source as 788b8acb held it); exactly the six scenarios of
#                 an authority or a worktree named through a link must fail, every other one pass.
#   mutation      Stryker on the production lines the anchor adds since e0d96bef in the eight files of the change
#                 (stryker-changed-lines.mjs), in a detached worktree at the anchor, built first; it must report
#                 0 survivor and 0 mutant without coverage.
#
# The anchor is the commit that last changed this directory: the commit of the branch, or the commit a merge of it
# made on main, squashed or not. No proof needs a commit of the branch, which a squash would leave out of main: the
# issuer sources of a9c2faef and 788b8acb are carried by their patches, which apply to the anchor.
# The ranges hold while no other change to those eight files lands between e0d96bef and the anchor (journal §172,
# proof 6, says so).
#
# A worktree is made under <main checkout>/.claude/worktrees/ and removed at the end, whatever the outcome. Each
# command runs through the `aos` of the tree it runs in (CLAUDE.md, Commands). Exit 0: the proof holds; 1: it does not;
# 2: usage.
set -eu

here=$(CDPATH='' cd -P -- "$(dirname -- "$0")" && pwd -P)
checkout=$(git -C "$here" rev-parse --show-toplevel)
main=$(dirname -- "$(git -C "$here" rev-parse --path-format=absolute --git-common-dir)")
: "${ARCHITECT_OS_RUNTIME_ROOT:?export the marked runtime root (docs/workstation.md)}"

usage() {
  printf 'usage: %s red-e0d96bef | red-a9c2faef | red-788b8acb | mutation\n' "$0" >&2
  exit 2
}
[ "$#" -eq 1 ] || usage

worktree=
report=
cleanup() {
  [ -z "$report" ] || rm -f "$report"
  if [ -n "$worktree" ]; then
    git -C "$main" worktree remove --force "$worktree" >/dev/null 2>&1 || true
    git -C "$main" worktree prune
  fi
}
trap cleanup EXIT INT TERM

# A detached worktree at $1, made fresh under the main checkout, its dependencies installed from the lockfile.
detached() {
  worktree=$main/.claude/worktrees/proof-172-$2-$$
  git -C "$main" worktree add --detach "$worktree" "$1" >/dev/null
  (cd "$worktree" && ./aos -- npm ci --ignore-scripts --no-audit --no-fund >/dev/null)
}

# The names of the failed scenarios a progress report lists, one per line, sorted.
failed() {
  sed -n 's/^[0-9][0-9]*) Scenario\( Outline\)\{0,1\}: \(.*\) # .*$/\2/p' "$1" | sort
}

verdict() {
  if [ "$1" = "$2" ]; then
    printf 'proof holds: %s\nobserved failures:\n%s\n' "$3" "$2"
    exit 0
  fi
  printf 'proof does not hold: %s\nexpected failures:\n%s\nobserved failures:\n%s\n' "$3" "$1" "$2" >&2
  exit 1
}

# The issuer source a patch gives back ($1), at the anchor, played on the two features of the floor: the failed
# scenarios must be exactly those standard input names, one per line, and every other one green.
floor_red() {
  expected=$(sort)
  detached "$anchor" "$2"
  (cd "$worktree" && git apply "$here/$1")
  # Paths given on the command line are added to those of cucumber.mjs: a configuration of its own scopes the run.
  cat >"$worktree/cucumber-proof.mjs" <<'CONFIG'
import base from './cucumber.mjs';
export default {
  ...base,
  paths: ['packages/sandbox/features/plan-approval-authority.feature', 'packages/sandbox/features/step-admission-issuer.feature'],
  format: ['progress'],
};
CONFIG
  (cd "$worktree" && ./aos -- npx cucumber-js -c cucumber-proof.mjs </dev/null) >"$report" 2>&1 || true
  tail -n 40 "$report"
  verdict "$expected" "$(failed "$report")" "$3"
}

report=$(mktemp "${TMPDIR:-/tmp}/proof-172.XXXXXX")
anchor=$(git -C "$checkout" log -1 --format=%H -- docs/design/proofs/172)
case $1 in
  red-e0d96bef)
    detached e0d96bef red-e0d96bef
    (cd "$worktree" && git apply "$here/red-proof.patch")
    (cd "$worktree" && ./aos -- npx cucumber-js -c cucumber-red.mjs) >"$report" 2>&1 || true
    cat "$report"
    expected='A decision a session wrote never reaches the issuer: admit and its proof refuse the path by name and write no receipt'
    verdict "$expected" "$(failed "$report")" 'e0d96bef seals a receipt on a decision a session wrote'
    ;;
  red-a9c2faef)
    floor_red issuer-before-floor.patch red-a9c2faef 'the reader of a9c2faef does not hold the floor of the writer' <<'EOF'
Every refusal is named and writes nothing: an authority inside the worktree
Every refusal of the proof is named, gives no proof and creates nothing in the authority directory: an authority inside the worktree
Reading an approval is refused by name and creates nothing: an authority inside the launcher checkout
Reading an approval is refused by name and creates nothing: a launcher reached through a link, the authority inside its checkout
Recording an approval is refused by name and records nothing: an authority reached through a link into the launcher checkout
Reading an approval is refused by name and creates nothing: an authority reached through a link into the launcher checkout
Every refusal is named and writes nothing: an authority reached through a link into the worktree
Every refusal is named and writes nothing: a worktree named through a link, the authority inside it
Every refusal of the proof is named, gives no proof and creates nothing in the authority directory: an authority reached through a link into the worktree
Every refusal of the proof is named, gives no proof and creates nothing in the authority directory: a worktree named through a link, the authority inside it
EOF
    ;;
  red-788b8acb)
    floor_red issuer-before-real-place.patch red-788b8acb \
      'the floor of 788b8acb judges the place of the authority as typed, not its real place' <<'EOF'
Recording an approval is refused by name and records nothing: an authority reached through a link into the launcher checkout
Reading an approval is refused by name and creates nothing: an authority reached through a link into the launcher checkout
Every refusal is named and writes nothing: an authority reached through a link into the worktree
Every refusal is named and writes nothing: a worktree named through a link, the authority inside it
Every refusal of the proof is named, gives no proof and creates nothing in the authority directory: an authority reached through a link into the worktree
Every refusal of the proof is named, gives no proof and creates nothing in the authority directory: a worktree named through a link, the authority inside it
EOF
    ;;
  mutation)
    detached "$anchor" mutation
    # Every line the anchor adds since e0d96bef in the eight production files of the change, as Stryker ranges.
    mutate=$(git -C "$worktree" diff -U0 --no-color --no-ext-diff e0d96bef "$anchor" -- \
      packages/contracts/src/plan.ts packages/sandbox/src/step-admission-issuer.ts plugins/architect-os/lib/deliver.mjs \
      tools/plan/src/application/admit.ts tools/plan/src/application/summary.ts \
      tools/plan/src/infrastructure/admission.ts tools/plan/src/infrastructure/decision.ts tools/plan/src/main.ts | awk '
      /^\+\+\+ b\// { file = substr($0, 7) }
      /^@@ / {
        split(substr($3, 2), added, ",")
        count = (added[2] == "" ? 1 : added[2])
        if (count > 0) { printf "%s%s:%d-%d", sep, file, added[1], added[1] + count - 1; sep = "," }
      }')
    printf 'mutate: %s\n' "$mutate"
    (cd "$worktree" && ./aos -- npm run typecheck >/dev/null)
    (cd "$worktree" && ./aos -- npx stryker run docs/design/proofs/172/stryker-changed-lines.mjs --mutate "$mutate") \
      >"$report" 2>&1 || true
    # Each mutant that survived or that no test reached, with its place and its change, then the table.
    awk '/^\[(Survived|NoCoverage)\]/ { show = 1 } /^Tests ran:|^$/ { show = 0 } show' "$report"
    sed -n '/^-*|-*|/,$p' "$report"
    # The row of all files: % score total, covered, killed, timeout, survived, no coverage, errors.
    row=$(sed -n 's/^All files *|//p' "$report" | tr -d ' ')
    survived=$(printf '%s' "$row" | cut -d'|' -f5)
    uncovered=$(printf '%s' "$row" | cut -d'|' -f6)
    verdict '0 0' "$survived $uncovered" 'survivors and mutants without coverage on the changed production lines'
    ;;
  *) usage ;;
esac

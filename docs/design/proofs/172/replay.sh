#!/bin/sh
# The proofs of journal §172, replayed by one command each from a checkout of this repository that holds this file.
#
#   ARCHITECT_OS_RUNTIME_ROOT=<marked runtime root> PROOF_SCRATCH=<scratch directory> \
#     sh docs/design/proofs/172/replay.sh <proof>
#
# PROOF_SCRATCH is an existing directory of the caller's, made for this run and disposed of by the caller (on a
# workstation that keeps a ledger of what a session creates, the directory that ledger made for it): the report of
# each command and the detached worktree of the proof are made there, never in a shared temporary directory nor under
# the worktrees of the main checkout, and removed at the end.
#
# <proof> is one of:
#   red-e0d96bef  the defect, red on the code before the change: a detached worktree at e0d96bef, red-proof.patch applied
#                 (one scenario, its three steps and cucumber-red.mjs), `npm ci`, that one feature; it must fail, and
#                 only that scenario, because `admit -- proof` and `admit` accepted a decision a session wrote.
#   red-a9c2faef  the floor of the authority, red on the reader before it: a detached worktree at the anchor (below),
#                 issuer-before-floor.patch applied (the issuer source as a9c2faef held it), `npm ci`, the two
#                 features of the floor; exactly the scenarios named below must fail, every other one pass.
#   red-788b8acb  the real place of the authority, red on the floor that judged the path as typed: the same, with
#                 issuer-before-real-place.patch (the issuer source as 788b8acb held it); exactly the scenarios named
#                 below must fail, every other one pass. In each list, a line `case: ...` is expected red only where
#                 the file system of the worktree folds case (red-0401b099, below).
#   red-0401b099  the place the system resolves, red on the floor that resolved it with the JavaScript realpath and
#                 created at the path as typed: the same, with issuer-before-native-place.patch (the issuer source as
#                 0401b099 held it). The scenarios of a case variant are red only where the file system of the
#                 worktree folds case (APFS by default); on one that keeps case they are expected green, and the
#                 script says which it found.
#   red-a814f875  the identity of a place, red on the floor that compared the strings of real paths: the same, with
#                 issuer-before-identity.patch (the sources as a814f875 held them); exactly the six scenarios of a
#                 second spelling, the five of what a refused writer leaves, and the name replaced by a link while it
#                 is created (that floor created the next names through the link) must fail, with the two of a
#                 launcher whose place cannot be read (that issuer let the error of the system out, unnamed). Every
#                 earlier floor fails the six, the five and the two too: each list below is completed with them.
#   red-f702e5ec  the one floor, red on the production sources of f702e5ec (decisions 9 to 13): the same, with
#                 production-before-one-floor.patch (the nine production sources of packages/sandbox, tools/plan and
#                 modules/broker as f702e5ec held them: two floors for one directory, no look at the directories
#                 above the authority, a created name recorded by the reading of its identity, an approval read twice,
#                 the home resolved by the JavaScript realpath), on the seven features that play those decisions;
#                 exactly the scenarios named below must fail, every other one pass. The sources of tools/deliver are
#                 left as the anchor holds them: its scenarios build its reader with the launcher checkout and would
#                 fail on the earlier signature for that reason alone.
#   firmlink      the same floor against the real firmlink of macOS, without a scenario's resolver: firmlink.ts at the
#                 anchor (every attack refused, exit 0), then with issuer-before-identity.patch (an attack accepted,
#                 exit 1), each judged by the verdict line it prints. FIRMLINK_BASE must name an existing directory of the caller's on the data volume (on this
#                 workstation, a disposable directory under /private/tmp of the session): two empty directories are
#                 made in it for the two runs and removed at the end.
#   mutation      Stryker on the production lines the anchor adds since e0d96bef in the files of the change
#                 (stryker-changed-lines.mjs), in a detached worktree at the anchor, built first; it must report
#                 0 survivor and 0 mutant without coverage.
#   mutation-one-floor
#                 Stryker on the one floor and what reads it (decisions 9 to 13): the whole of
#                 packages/sandbox/src/authority-floor.ts, tools/plan/src/application/admit.ts and
#                 tools/deliver/src/infrastructure/file-admissions.ts, and the lines of the issuer, of the reader of a
#                 receipt and of the entry of Plan that call them (stryker-one-floor.mjs names them, by line, as the
#                 anchor holds them), with the nine features that play them; it must report 0 survivor and 0 mutant
#                 without coverage. About fifteen minutes where the whole `mutation` takes far longer.
#   two-instances the mutant the tool called a survivor and the independent replay killed (proof 17: `left = []` of
#                 `AdmissionRefusal`, the hosted gate of 9f1ffe3d), in a detached worktree at the anchor, built first.
#                 (a) The replay's view: mutant-left-behind.patch writes the mutant in the tree, and the feature of
#                 the provenance of the specimens is played: the two rows the hosted replay named must be among the
#                 failures. (b) The tool's view on the `paths` of before (paths-before-subpaths.patch takes the
#                 entries of the subpaths of the sandbox out of tsconfig.base.json): Stryker on that one mutant
#                 (stryker-two-instances.mjs) must call it a survivor, because the entry of Plan loads, by its name,
#                 the unmutated file of the checkout the copy links to. (c) The same run on the `paths` of the anchor:
#                 it must be killed. About five minutes.
#   mutation-unreadable-places
#                 Stryker on the judges of a place the system may not read (end of proof 17): `apartByIdentity` of
#                 place-identity.ts, `insideOrUnreadable` of the issuer and `apartOrUnreadable` of the reader of a
#                 receipt (stryker-unreadable-places.mjs names them, by line, as the anchor holds them), with the
#                 seven features that play them, in a detached worktree at the anchor, built first. (a) The guard
#                 of before (place-identity-before-early-return.patch gives `apartByIdentity` back as c4cc2f8c held
#                 it): Stryker on its line 68, and the scenario that kills `own === undefined` made `false`, printed
#                 from the JSON report (mutants.mjs). No verdict is asked of (a): that mutant gives the result of the
#                 original for every input, and the tool calls it killed or not by the state of its process. (b) The
#                 sources of the anchor: every mutant with the scenario that killed it; it must report 0 survivor
#                 and 0 mutant without coverage. About twelve minutes.
#
# The anchor is the commit that last changed this directory: the commit of the branch, or the commit a merge of it
# made on main, squashed or not. No proof needs a commit of the branch, which a squash would leave out of main: the
# issuer sources of a9c2faef, 788b8acb, 0401b099 and a814f875 (with packages/sandbox/src/step-admission.ts, the reader
# of a receipt, as each held it) are carried by their patches, which apply to the anchor. Each of those sources holds
# its own floor: the one floor of the anchor (packages/sandbox/src/authority-floor.ts, decision 9) stays in the tree
# and is not read by them. Its own scenarios (packages/sandbox/features/authority-floor.feature) are outside the two
# features these proofs play.
# The ranges hold while no other change to those files lands between e0d96bef and the anchor (journal §172,
# proof 6, says so).
#
# A detached worktree is made under PROOF_SCRATCH and removed at the end, whatever the outcome;
# the script checks that git no longer lists it and that its directory is gone, and fails otherwise. Each command runs
# through the `aos` of the tree it runs in (CLAUDE.md, Commands). Exit 0: the proof holds; 1: it does not, or what it
# made could not be removed; 2: usage.
set -eu
# Plain text when captured: a kept report must hold no terminal escape (features/repository/no-terminal-escape.feature).
# cucumber-js and Stryker's reporters (chalk) read FORCE_COLOR=0, npm reads NO_COLOR; Stryker's own log reads neither,
# so each `stryker run` below also gets `--allowConsoleColors false`.
export NO_COLOR=1 FORCE_COLOR=0

here=$(CDPATH='' cd -P -- "$(dirname -- "$0")" && pwd -P)
checkout=$(git -C "$here" rev-parse --show-toplevel)
main=$(dirname -- "$(git -C "$here" rev-parse --path-format=absolute --git-common-dir)")
: "${ARCHITECT_OS_RUNTIME_ROOT:?export the marked runtime root (docs/workstation.md)}"
: "${PROOF_SCRATCH:?export a scratch directory of your own for the reports of this run}"
case $PROOF_SCRATCH in /*) ;; *) printf 'PROOF_SCRATCH must be absolute\n' >&2; exit 2 ;; esac
[ -d "$PROOF_SCRATCH" ] && [ -w "$PROOF_SCRATCH" ] || { printf 'PROOF_SCRATCH is not a writable directory\n' >&2; exit 2; }

usage() {
  printf 'usage: %s red-e0d96bef | red-a9c2faef | red-788b8acb | red-0401b099 | red-a814f875 | red-f702e5ec | firmlink | mutation | mutation-one-floor | two-instances | mutation-unreadable-places\n' "$0" >&2
  exit 2
}
[ "$#" -eq 1 ] || usage

worktree=
report=
bases=
cleanup() {
  status=$?
  trap - EXIT INT TERM
  [ -z "$report" ] || rm -f "$report"
  for base in $bases; do rm -rf "$base"; done
  if [ -n "$worktree" ]; then
    git -C "$main" worktree remove --force "$worktree" >/dev/null 2>&1 || true
    git -C "$main" worktree prune
    if [ -e "$worktree" ] || git -C "$main" worktree list --porcelain | grep -qxF "worktree $worktree"; then
      printf 'the proof worktree could not be removed: %s\n' "$worktree" >&2
      status=1
    fi
  fi
  exit "$status"
}
trap cleanup EXIT INT TERM

# A detached worktree at $1, made fresh under PROOF_SCRATCH, its dependencies installed from the lockfile.
detached() {
  worktree=$PROOF_SCRATCH/proof-172-$2-$$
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

# The six scenarios of a second spelling (second-spelling.ts), red on every floor that compared strings.
second_spelling='An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority inside a launcher checkout of the scenario, named by its second spelling
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority that is the parent of a launcher checkout of the scenario, named by its second spelling
Reading an approval is refused by name and creates nothing: an authority inside a launcher checkout of the scenario, named by its second spelling
Reading an approval is refused by name and creates nothing: an authority inside the worktree, named by its second spelling
Reading an approval is refused by name and creates nothing: an authority that is the parent of a launcher checkout of the scenario, named by its second spelling
Reading an approval is refused by name and creates nothing: an authority that is the parent of the worktree, named by its second spelling'

# The five scenarios of what a refused writer leaves of what it created, red on every floor that removed nothing. The
# fifth, a host with no user identity, is refused before anything is created by the floor of the anchor (decision 10:
# no owner can be compared); every earlier floor created the names first and left them.
left_behind='A created name replaced before the refusal is left where it is, and named with the created names above it
A writer refused after it created names of the authority leaves none of them behind: a created name of the authority moved away before the refusal
A writer refused after it created names of the authority leaves none of them behind: a name of the authority that cannot be created midway
A writer refused after it created names of the authority leaves none of them behind: an authority created for another owner
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: a host with no user identity'

# The launcher whose place the system cannot read (a file where a directory of its path should be): refused by name
# since the anchor, while every issuer through a814f875 let the error of the system out, unnamed.
unreadable_launcher='Every refusal is named and writes nothing: a launcher whose place cannot be read
Every refusal of the proof is named, gives no proof and creates nothing in the authority directory: a launcher whose place cannot be read'

# The sources a patch gives back ($1), at the anchor, played on the features $paths names (the two features of the
# floor unless the caller names others): the failed scenarios must be exactly those standard input names, one per
# line, with those of $always (the six of a second spelling, the five of what a refused writer leaves and the two of
# a launcher that cannot be read, unless the caller names others), and every other one green. A line `case: <name>` names a scenario expected red only where the
# file system of the worktree folds case.
paths="'packages/sandbox/features/plan-approval-authority.feature', 'packages/sandbox/features/step-admission-issuer.feature'"
always=$(printf '%s\n' "$second_spelling" "$left_behind" "$unreadable_launcher")
floor_red() {
  lines=$(cat; [ -z "$always" ] || printf '%s\n' "$always")
  detached "$anchor" "$2"
  probe=$worktree/.CaseProbe-$$
  : >"$probe"
  if [ -e "$worktree/.caseprobe-$$" ]; then folds=yes; else folds=no; fi
  rm -f "$probe"
  printf 'the file system of the worktree folds case: %s\n' "$folds"
  if [ "$folds" = yes ]; then
    expected=$(printf '%s\n' "$lines" | sed 's/^case: //' | sort)
  else
    expected=$(printf '%s\n' "$lines" | sed '/^case: /d' | sort)
  fi
  (cd "$worktree" && git apply "$here/$1")
  # Paths given on the command line are added to those of cucumber.mjs: a configuration of its own scopes the run.
  cat >"$worktree/cucumber-proof.mjs" <<CONFIG
import base from './cucumber.mjs';
export default {
  ...base,
  paths: [$paths],
  format: ['progress'],
};
CONFIG
  (cd "$worktree" && ./aos -- npx cucumber-js -c cucumber-proof.mjs </dev/null) >"$report" 2>&1 || true
  tail -n 40 "$report"
  verdict "$expected" "$(failed "$report")" "$3"
}

# The verdict of a Stryker run whose output is in $report: each mutant that survived or that no test reached, with
# its place and its change, then the table; it holds with 0 survivor and 0 mutant without coverage.
mutation_verdict() {
  awk '/^\[(Survived|NoCoverage)\]/ { show = 1 } /^Tests ran:|^$/ { show = 0 } show' "$report"
  sed -n '/^-*|-*|/,$p' "$report"
  # The row of all files: % score total, covered, killed, timeout, survived, no coverage, errors.
  row=$(sed -n 's/^All files *|//p' "$report" | tr -d ' ')
  # No table: Stryker did not finish; what it said last is the reason.
  [ -n "$row" ] || tail -n 60 "$report"
  survived=$(printf '%s' "$row" | cut -d'|' -f5)
  uncovered=$(printf '%s' "$row" | cut -d'|' -f6)
  verdict '0 0' "$survived $uncovered" "$1"
}

report=$(mktemp "$PROOF_SCRATCH/proof-172.XXXXXX")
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
An authority in another spelling is refused before the file system is asked anything: an authority named with a dot segment
An authority in another spelling is refused before the file system is asked anything: an authority named with a double slash
An authority in another spelling is refused before the file system is asked anything: an authority named with a final slash
An authority in another spelling is refused before the file system is asked anything: an authority named through a link, then back by a dot-dot into the launcher checkout
case: A target inside the worktree named by a case variant of the worktree is refused where the disk puts it
case: An approval a session left in its worktree is never read through a case variant of that worktree
case: An authority named by a case variant of the launcher checkout is judged where the disk puts it
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority named through a link, then back by a dot-dot into the launcher checkout
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority named with a dot segment
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority named with a double slash
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority named with a final slash
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority that is the grandparent of the launcher checkout
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority under a linked parent
Every refusal is named and writes nothing: a worktree named through a link, the authority inside it
Every refusal is named and writes nothing: an authority inside the worktree
Every refusal is named and writes nothing: an authority reached through a link into the worktree
Every refusal of the proof is named, gives no proof and creates nothing in the authority directory: a worktree named through a link, the authority inside it
Every refusal of the proof is named, gives no proof and creates nothing in the authority directory: an authority inside the worktree
Every refusal of the proof is named, gives no proof and creates nothing in the authority directory: an authority reached through a link into the worktree
Reading an approval is refused by name and creates nothing: a launcher reached through a link, the authority inside its checkout
Reading an approval is refused by name and creates nothing: a relative worktree
Reading an approval is refused by name and creates nothing: an authority inside the launcher checkout
Reading an approval is refused by name and creates nothing: an authority named through a link, then back by a dot-dot into the launcher checkout
Reading an approval is refused by name and creates nothing: an authority reached through a link into the launcher checkout
Reading an approval is refused by name and creates nothing: an authority that is the grandparent of the launcher checkout
Reading an approval is refused by name and creates nothing: an authority that is the grandparent of the worktree
Reading an approval is refused by name and creates nothing: an authority that is the parent of the launcher checkout
Reading an approval is refused by name and creates nothing: an authority that is the parent of the worktree
Reading an approval is refused by name and creates nothing: an authority whose parent is a file
Recording an approval is refused by name and records nothing: a name of the authority replaced by a link while it is created
Recording an approval is refused by name and records nothing: an authority reached through a link into the launcher checkout
EOF
    ;;
  red-788b8acb)
    floor_red issuer-before-real-place.patch red-788b8acb \
      'the floor of 788b8acb judges the place of the authority as typed, not its real place' <<'EOF'
An authority in another spelling is refused before the file system is asked anything: an authority named with a dot segment
An authority in another spelling is refused before the file system is asked anything: an authority named with a double slash
An authority in another spelling is refused before the file system is asked anything: an authority named with a final slash
An authority in another spelling is refused before the file system is asked anything: an authority named through a link, then back by a dot-dot into the launcher checkout
case: A target inside the worktree named by a case variant of the worktree is refused where the disk puts it
case: An approval a session left in its worktree is never read through a case variant of that worktree
case: An authority named by a case variant of the launcher checkout is judged where the disk puts it
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority named through a link, then back by a dot-dot into the launcher checkout
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority named with a dot segment
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority named with a double slash
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority named with a final slash
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority that is the grandparent of the launcher checkout
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority under a linked parent
Every refusal is named and writes nothing: a worktree named through a link, the authority inside it
Every refusal is named and writes nothing: an authority reached through a link into the worktree
Every refusal of the proof is named, gives no proof and creates nothing in the authority directory: a worktree named through a link, the authority inside it
Every refusal of the proof is named, gives no proof and creates nothing in the authority directory: an authority reached through a link into the worktree
Reading an approval is refused by name and creates nothing: a relative worktree
Reading an approval is refused by name and creates nothing: an authority named through a link, then back by a dot-dot into the launcher checkout
Reading an approval is refused by name and creates nothing: an authority reached through a link into the launcher checkout
Reading an approval is refused by name and creates nothing: an authority that is the grandparent of the launcher checkout
Reading an approval is refused by name and creates nothing: an authority that is the grandparent of the worktree
Reading an approval is refused by name and creates nothing: an authority whose parent is a file
Recording an approval is refused by name and records nothing: a name of the authority replaced by a link while it is created
Recording an approval is refused by name and records nothing: an authority reached through a link into the launcher checkout
EOF
    ;;
  red-0401b099)
    floor_red issuer-before-native-place.patch red-0401b099 \
      'the floor of 0401b099 resolves the place with the JavaScript realpath and creates at the path as typed' <<'EOF'
An authority in another spelling is refused before the file system is asked anything: an authority named with a dot segment
An authority in another spelling is refused before the file system is asked anything: an authority named with a double slash
An authority in another spelling is refused before the file system is asked anything: an authority named with a final slash
An authority in another spelling is refused before the file system is asked anything: an authority named through a link, then back by a dot-dot into the launcher checkout
case: A target inside the worktree named by a case variant of the worktree is refused where the disk puts it
case: An approval a session left in its worktree is never read through a case variant of that worktree
case: An authority named by a case variant of the launcher checkout is judged where the disk puts it
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority named through a link, then back by a dot-dot into the launcher checkout
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority named with a dot segment
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority named with a double slash
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority named with a final slash
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority that is the grandparent of the launcher checkout
An authority the floor refuses by its spelling or its place is refused before anything is created anywhere: an authority under a linked parent
Reading an approval is refused by name and creates nothing: a relative worktree
Reading an approval is refused by name and creates nothing: an authority named through a link, then back by a dot-dot into the launcher checkout
Reading an approval is refused by name and creates nothing: an authority that is the grandparent of the launcher checkout
Reading an approval is refused by name and creates nothing: an authority that is the grandparent of the worktree
Reading an approval is refused by name and creates nothing: an authority whose parent is a file
Recording an approval is refused by name and records nothing: a name of the authority replaced by a link while it is created
EOF
    ;;
  red-a814f875)
    floor_red issuer-before-identity.patch red-a814f875 \
      'the floor of a814f875 compares the strings of real paths, which a firmlink gives one directory two of' <<'EOF'
Recording an approval is refused by name and records nothing: a name of the authority replaced by a link while it is created
EOF
    ;;
  red-f702e5ec)
    paths="'packages/sandbox/features/authority-floor.feature', 'packages/sandbox/features/plan-approval-authority.feature', 'packages/sandbox/features/step-admission.feature', 'tools/plan/features/admit.feature', 'tools/plan/features/human-plan.feature', 'features/integration/plan-approval-authority.feature', 'modules/broker/features/broker-start.feature'"
    always=
    floor_red production-before-one-floor.patch red-f702e5ec \
      'f702e5ec holds two floors for one directory, judges no directory above the authority, and reads an approval twice' <<'EOF'
A created name whose identity could not be read is never removed, and is named with the created name above it
A parent the writer created, opened to the others before the created place is judged again, refuses the authority and is removed
A recorded approval is not read from an authority below a directory the account does not hold: a grandparent of the authority opened to the others
A recorded approval is not read from an authority below a directory the account does not hold: a parent of the authority of another account
A recorded approval is not read from an authority below a directory the account does not hold: a parent of the authority opened to the group
A recorded approval is not read from an authority below a directory the account does not hold: a parent of the authority opened to the others
A recorded approval is not read from an authority below a directory the account does not hold: an absent authority directory below a directory the others can write
An approval under the worktree the act judges is never opened: admit and its proof refuse the place of the authority, the approval changed to approve another document
An approval under the worktree the act judges is never opened: admit and its proof refuse the place of the authority, the approval removed
An authority to create below a directory the account does not hold is refused before anything is created: an authority below a directory of another account
An authority to create below a directory the account does not hold is refused before anything is created: an authority below a directory the group can write
An authority to create below a directory the account does not hold is refused before anything is created: an authority below a directory the others can write
Refuse a parent that cannot act as a private authority directory
Refuse a parent that cannot act as a private authority directory
The entry never reads the authority: the issuer is handed the approval the operator must have typed, whatever the authority holds: admit proof with a rejected decision
The entry never reads the authority: the issuer is handed the approval the operator must have typed, whatever the authority holds: admit proof with a version 1 approval
The entry never reads the authority: the issuer is handed the approval the operator must have typed, whatever the authority holds: admit proof with an approval for another preview
The entry never reads the authority: the issuer is handed the approval the operator must have typed, whatever the authority holds: admit proof with an approval of another document
The entry never reads the authority: the issuer is handed the approval the operator must have typed, whatever the authority holds: admit proof with an approval that is not JSON
The entry never reads the authority: the issuer is handed the approval the operator must have typed, whatever the authority holds: admit proof with no approval in the authority
The entry never reads the authority: the issuer is handed the approval the operator must have typed, whatever the authority holds: admit with a rejected decision
The entry never reads the authority: the issuer is handed the approval the operator must have typed, whatever the authority holds: admit with a version 1 approval
The entry never reads the authority: the issuer is handed the approval the operator must have typed, whatever the authority holds: admit with an approval for another preview
The entry never reads the authority: the issuer is handed the approval the operator must have typed, whatever the authority holds: admit with an approval of another document
The entry never reads the authority: the issuer is handed the approval the operator must have typed, whatever the authority holds: admit with an approval that is not JSON
The entry never reads the authority: the issuer is handed the approval the operator must have typed, whatever the authority holds: admit with no approval in the authority
case: the home of the account is the place the system resolves, in the case the disk holds
case: The home of the account is the place the system resolves, the one the floor of the authority judges by
The reader of a receipt holds the authority to the floor of its writers: below a directory the group can write
The reader of a receipt holds the authority to the floor of its writers: below a directory the others can write
The reader of a receipt holds the authority to the floor of its writers: inside the launcher checkout
The reader of a receipt holds the authority to the floor of its writers: that does not exist
The reader of a receipt takes as its launcher the checkout this package is read from
Without a user identity no owner is compared, and no name is created, whoever owns the directories above
EOF
    ;;
  firmlink)
    : "${FIRMLINK_BASE:?export a directory of your own on the data volume for the firmlink proof}"
    case $FIRMLINK_BASE in /*) ;; *) printf 'FIRMLINK_BASE must be absolute\n' >&2; exit 2 ;; esac
    detached "$anchor" firmlink
    at_anchor=$FIRMLINK_BASE/firmlink-anchor-$$
    before=$FIRMLINK_BASE/firmlink-before-$$
    bases="$at_anchor $before"
    mkdir "$at_anchor" "$before"
    # The packages the sources import are resolved from their builds: built first, as for the mutation.
    (cd "$worktree" && ./aos -- npm run typecheck >/dev/null)
    anchor_status=0
    (cd "$worktree" && ./aos -- npx tsx docs/design/proofs/172/firmlink.ts "$at_anchor" </dev/null) >"$report" 2>&1 ||
      anchor_status=$?
    printf 'at the anchor (exit %s):\n' "$anchor_status"
    cat "$report"
    # The verdict line, not the exit status alone: a run that crashed also exits 1.
    anchor_held=$(sed -n 's/^the floor holds against the firmlink: //p' "$report")
    [ "$anchor_status" -ne 2 ] || exit 1
    (cd "$worktree" && git apply "$here/issuer-before-identity.patch")
    before_status=0
    (cd "$worktree" && ./aos -- npx tsx docs/design/proofs/172/firmlink.ts "$before" </dev/null) >"$report" 2>&1 ||
      before_status=$?
    printf 'with issuer-before-identity.patch (exit %s):\n' "$before_status"
    cat "$report"
    before_held=$(sed -n 's/^the floor holds against the firmlink: //p' "$report")
    verdict '0 yes 1 no' "$anchor_status $anchor_held $before_status $before_held" \
      'the identity floor refuses the firmlink, the floor of a814f875 does not'
    ;;
  mutation)
    detached "$anchor" mutation
    # Every line the anchor adds since e0d96bef in the production files of the change, as Stryker ranges.
    mutate=$(git -C "$worktree" diff -U0 --no-color --no-ext-diff e0d96bef "$anchor" -- \
      packages/contracts/src/plan.ts packages/sandbox/src/step-admission-issuer.ts packages/sandbox/src/step-admission.ts \
      packages/sandbox/src/place-identity.ts packages/sandbox/src/authority-floor.ts packages/sandbox/src/account-home.ts \
      packages/sandbox/src/step-tool.ts packages/sandbox/src/specimen-tool.ts \
      modules/broker/src/infrastructure/account-home.ts \
      tools/deliver/src/infrastructure/file-admissions.ts tools/deliver/src/main.ts \
      plugins/architect-os/lib/deliver.mjs \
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
    (cd "$worktree" && ./aos -- npx stryker run --allowConsoleColors false docs/design/proofs/172/stryker-changed-lines.mjs --mutate "$mutate") \
      >"$report" 2>&1 || true
    mutation_verdict 'survivors and mutants without coverage on the changed production lines'
    ;;
  mutation-one-floor)
    detached "$anchor" mutation-one-floor
    (cd "$worktree" && ./aos -- npm run typecheck >/dev/null)
    (cd "$worktree" && ./aos -- npx stryker run --allowConsoleColors false docs/design/proofs/172/stryker-one-floor.mjs) >"$report" 2>&1 || true
    mutation_verdict 'survivors and mutants without coverage on the one floor, its callers and the entry of Plan'
    ;;
  two-instances)
    detached "$anchor" two-instances
    (cd "$worktree" && ./aos -- npm run typecheck >/dev/null)
    row_of() { sed -n 's/^All files *|//p' "$report" | tr -d ' '; }
    # (a) The mutant in the tree itself, as the independent replay writes it: one instance of the module.
    (cd "$worktree" && git apply "$here/mutant-left-behind.patch")
    cat >"$worktree/cucumber-proof.mjs" <<CONFIG
import base from './cucumber.mjs';
export default {
  ...base,
  paths: ['features/integration/specimen-provenance.feature'],
  format: ['progress'],
};
CONFIG
    (cd "$worktree" && ./aos -- npx cucumber-js -c cucumber-proof.mjs </dev/null) >"$report" 2>&1 || true
    row='held replays written on disk right after the commit check'
    in_tree=$(failed "$report" | grep -cF -e "An attack on the provenance of the specimens is refused by name: $row" \
      -e "npm run admit proof refuses by name what the derivation refuses, and prints no proof: $row" || true)
    printed=$(grep -c 'left behind: Stryker was here' "$report" || true)
    [ "$printed" -gt 0 ] && printed=yes || printed=no
    (cd "$worktree" && git apply -R "$here/mutant-left-behind.patch" && rm cucumber-proof.mjs)
    # (b) The tool, with the subpaths of the sandbox left to node_modules, which the copy links to the checkout.
    (cd "$worktree" && git apply "$here/paths-before-subpaths.patch")
    (cd "$worktree" && ./aos -- npx stryker run --allowConsoleColors false docs/design/proofs/172/stryker-two-instances.mjs) >"$report" 2>&1 || true
    awk '/^\[(Survived|NoCoverage|Killed)\]/ { show = 1 } /^$/ { show = 0 } show' "$report"
    before=$(row_of | cut -d'|' -f3,5,6)
    (cd "$worktree" && git apply -R "$here/paths-before-subpaths.patch")
    # (c) The same run on the paths of the anchor: one instance in the copy too.
    (cd "$worktree" && ./aos -- npx stryker run --allowConsoleColors false docs/design/proofs/172/stryker-two-instances.mjs) >"$report" 2>&1 || true
    sed -n '/^-*|-*|/,$p' "$report"
    after=$(row_of | cut -d'|' -f3,5,6)
    [ -n "$after" ] || tail -n 60 "$report"
    # Killed, survived, without coverage, of the one mutant.
    verdict 'in the tree: 2 of the 2 rows red, left behind printed: yes; before: 0|1|0; at the anchor: 1|0|0' \
      "in the tree: $in_tree of the 2 rows red, left behind printed: $printed; before: $before; at the anchor: $after" \
      'the tool calls the mutant a survivor while a name loads the file of the checkout, and kills it once the name stays in the copy'
    ;;
  mutation-unreadable-places)
    detached "$anchor" mutation-unreadable-places
    (cd "$worktree" && ./aos -- npm run typecheck >/dev/null)
    json=reports/proof-172-unreadable-places.json
    (cd "$worktree" && git apply "$here/place-identity-before-early-return.patch")
    (cd "$worktree" && ./aos -- npx stryker run --allowConsoleColors false docs/design/proofs/172/stryker-unreadable-places.mjs \
      --mutate packages/sandbox/src/place-identity.ts:68-68) >"$report" 2>&1 || true
    printf 'the guard of before, own === undefined made false:\n'
    (cd "$worktree" && ./aos -- node docs/design/proofs/172/mutants.mjs "$json") | grep -F ':68:42 ConditionalExpression "false"' ||
      tail -n 60 "$report"
    (cd "$worktree" && git apply -R "$here/place-identity-before-early-return.patch" && rm -f "$json")
    (cd "$worktree" && ./aos -- npx stryker run --allowConsoleColors false docs/design/proofs/172/stryker-unreadable-places.mjs) >"$report" 2>&1 || true
    printf 'the sources of the anchor, each mutant:\n'
    (cd "$worktree" && ./aos -- node docs/design/proofs/172/mutants.mjs "$json") || true
    mutation_verdict 'survivors and mutants without coverage on the judges of a place the system may not read'
    ;;
  *) usage ;;
esac

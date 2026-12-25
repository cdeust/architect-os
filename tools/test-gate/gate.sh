#!/bin/sh
# npm run gate [-- --job macos]: the CI gate in one local command (docs/design/platform-v3-srt.md §7).
#   1. test-gate plan: diff against the first parent, perimeter, Stryker mutate list -> reports/gate-plan.json
#   2. tsc -b, then cucumber-js (job macos: profile macos, features/sandbox only); its exit code is never read
#   3. Stryker, linux job only and only when the plan mutates something (always the canary of rule 7): one run of the
#      suite on the original code, which says what scenarios run each mutant. It runs no mutant
#   4. test-gate mutants: the canary and each mutant of the perimeter, run with cucumber-js on the mutated file
#   5. test-gate check: the verdict, from the reports only; its exit code is the exit code of this script
# --mutation-only stops after 4: the mutation report is there, and nothing is judged.
# Previous reports are removed first: a stale report must never be read as the result of this run.
set -u
entry=$(CDPATH= cd -P -- "$(dirname -- "$0")/../.." && pwd -P) || exit 2
node "$entry/scripts/require-run.mjs" || exit $?
# Keep the kernel lease across plan, candidate tests, mutation and receipt publication.
# The shell program is literal; the user's arguments remain separate argv entries.
exec /usr/bin/python3 -I "$entry/tools/test-gate/with-tree-lock.py" full /bin/sh -c "$(cat <<'AOS_LOCKED_GATE'
set -u
candidate() { /usr/bin/python3 -I tools/test-gate/with-tree-lock.py candidate "$@"; }
reports="$ARCHITECT_OS_RUN_DIR/reports"
job=linux
mutation_only=false
if [ "$#" -eq 1 ] && [ "$1" = --mutation-only ]; then
  mutation_only=true
  shift
fi
if [ "$#" -gt 0 ]; then
  if [ "$#" -ne 2 ] || [ "$1" != "--job" ]; then
    echo "usage: npm run gate [-- --job <name> | --mutation-only]" >&2
    exit 1
  fi
  job=$2
fi
gate="node --import tsx tools/test-gate/src/main.ts"
node tools/test-gate/report-files.mjs clean || exit $?
$gate plan --job "$job" || exit 1
# The platform launches its modules and workers from their built entry points (topology/modules.mcp.json): build first.
candidate npx tsc -b || exit 1
if [ "$mutation_only" = false ]; then
  if [ "$job" = linux ]; then
    candidate cucumber-js
  else
    candidate cucumber-js --profile "$job"
  fi
fi
if [ "$job" = linux ] && node -e 'process.exit(JSON.parse(require("fs").readFileSync(process.env.ARCHITECT_OS_RUN_DIR + "/reports/gate-plan.json","utf8")).mutate.length > 0 ? 0 : 1)'; then
  started=$(date +%s)
  $gate first-run || exit 1
  candidate stryker run tools/test-gate/first-run.config.mjs || exit $?
  echo "first run: $(($(date +%s) - started)) s"
  started=$(date +%s)
  $gate mutants || exit 1
  echo "mutants: $(($(date +%s) - started)) s"
fi
if [ "$mutation_only" = true ]; then
  test -s "$reports/mutation/mutation.json"
  exit $?
fi
exec $gate check --job "$job"
AOS_LOCKED_GATE
)" gate "$@"

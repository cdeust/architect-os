#!/bin/sh
# Which artifacts of this run the job that asks must read (docs/design/platform-v3-srt.md §7, « Lots hébergés »):
#   first           the parts of the first run, for the job that joins them
#   lanes           what the lanes found, for the job that cuts the units
#   judge <units>   every producer, for the judge; <units> is the list the units job announced, one at least
# It writes their numbers as the output `ids` of the step, for actions/download-artifact, and what each one must hold
# in reports/downloads.json, for `report-files.mjs place`. Only pages of REST are read here, 100 rows each: a token of
# a job has 1,000 requests an hour for the whole repository, and a run can hold 256 jobs of each kind.
# A failed-jobs rerun retains the successful producer jobs and their artifacts from earlier attempts. A rerun of all of
# them cuts its units again, from what its own lanes left: an earlier attempt can hold more of them than this one.
set -eu
entry=$(CDPATH= cd -P -- "$(dirname -- "$0")/../.." && pwd -P) || exit 2
node "$entry/scripts/require-run.mjs" || exit $?
report() { node "$entry/tools/test-gate/report-files.mjs" path "reports/$1"; }
checkout_head=$(git rev-parse --verify HEAD)
repository="repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
head=$(gh api "$repository" --jq .head_sha)
case "$head" in
  ''|*[!0-9a-f]*) exit 1 ;;
esac
test "${#head}" -eq 40
units='[1]'
case "$#:${1:-}" in
  1:first) kinds='["first"]' ;;
  1:lanes) kinds='["lane"]' ;;
  2:judge)
    kinds='["cucumber", "first", "lane", "unit"]'
    units=$2
    ;;
  *)
    echo 'expected first, lanes or judge <units>' >&2
    exit 1
    ;;
esac
# The producers are those of the plan of this job: for the judge, the one it derived from its own checkout in the step
# before this one. The units alone are counted from what was announced, since the lanes say what is left: the judge
# derives them from the lanes it downloads and refuses any other count (`hosted-gate collect`).
# They are jobs of gate-run.yml, which the job `gate` of each entry of the gate calls: GitHub names a job of a called
# workflow `<caller job> / <job>`. A run whose producers are under another caller is not a run of the gate.
plan_file=$(report mutation-plan.json)
producers=$(jq -ce --argjson kinds "$kinds" --argjson units "$units" '
  def count: if type == "number" and floor == . and . >= 1 and . <= 256 then . else error("plan absent or invalid") end;
  def judging: {suffix: " / work", files: ["head", "found.json", "timings.json"]};
  ($units | if type == "array" and . == [range(1; length + 1)] then length else error("units invalid") end | count) as $left
  | .jobs as {$suite, $first, $lanes}
  | {
      cucumber: {count: ($suite | count), suffix: "", target: "cucumber-shards",
        files: ["cucumber-head", "cucumber.ndjson"]},
      first: {count: ($first | count), suffix: " / work", target: "first-runs",
        files: ["head", "native.json", "times.json"]},
      lane: (judging + {count: ($lanes | count), target: "lanes"}),
      unit: (judging + {count: $left, target: "units"})
    } as $all
  | [$kinds[] as $kind | $all[$kind] as $family | range(1; $family.count + 1) as $number | {
      $kind, $number,
      job: "gate / gate-linux-\($kind)-\($number)\($family.suffix)",
      target: "\($family.target)/\($number)",
      files: $family.files
    }]' "$plan_file")
# Each REST page declares the size of the entire collection. Repeated IDs can mask a missing row.
# Exit 1 when well-formed pages disagree with their own count; a jq error for pages of another shape.
complete_rows() {
  jq -ce --arg key "$1" '
    if type != "array" or length == 0 or
       any(.[]; (.[$key] | type) != "array" or (.total_count | type) != "number")
    then error("invalid pages for " + $key) end |
    [.[] | .[$key][]] as $rows |
    if any($rows[].id; type != "number" or . <= 0 or floor != .)
    then error("incomplete or invalid " + $key)
    elif any(.[]; .total_count != ($rows | length)) or
         ([$rows[].id] | unique | length) != ($rows | length)
    then false else $rows end'
}
# A lane reads the collections of its run while its sibling lanes still upload their reports and start their replay:
# GitHub then answers pages that disagree with their own count (run 48342824438, lane 11), or reports a finished
# upstream producer of the current attempt as still in_progress for a few seconds (run 48597731012, attempt 1). Such
# unsettled answers are read again, four times at most, three seconds apart; a producer that already completed with a
# non-success conclusion is never retried, and the fourth answer is judged as it always was.
listing() {
  reads=1
  expected=${3:-}
  while :; do
    pages=$(gh api --paginate --slurp "$1") || return 1
    status=0
    rows=$(printf '%s\n' "$pages" | complete_rows "$2") || status=$?
    if [ "$status" -eq 0 ]; then
      if [ -n "$expected" ]; then
        bad=$(printf '%s\n' "$rows" | jq -r --argjson expected "$expected" '
          [.[] | select(.name as $n | $expected | index($n) != null)] as $p |
          ([ $p[] | select(.status == "completed" and .conclusion != "success") ][0].name // "") as $failed |
          if $failed != "" then "failed " + $failed
          else
            ([ $p[] | select(.status != "completed") ][0].name // "") as $pending |
            if $pending != "" then "pending " + $pending else "" end
          end')
        case "$bad" in
          failed\ *)
            echo "producer failed: ${bad#failed }" >&2
            return 1
            ;;
          pending\ *)
            if [ "$reads" -eq 4 ]; then
              echo "producer still pending after four reads: ${bad#pending }" >&2
              return 1
            fi
            reads=$((reads + 1))
            sleep 3
            continue
            ;;
        esac
      fi
      printf '%s\n' "$rows"
      return 0
    fi
    [ "$status" -eq 1 ] || return 1
    if [ "$reads" -eq 4 ]; then
      echo "incomplete or invalid $2" >&2
      return 1
    fi
    reads=$((reads + 1))
    sleep 3
  done
}
# Attempt-scoped pages distinguish a real execution from a successful job copied by a partial rerun.
# Fetch each set of pages and its boundary once, before the parallel lot downloads.
producer_names=$(printf '%s\n' "$producers" | jq -c '[.[].job]')
jobs=$(
  n=1
  while [ "$n" -le "$GITHUB_RUN_ATTEMPT" ]; do
    start=null
    if [ "$GITHUB_RUN_ATTEMPT" -gt 1 ]; then
      meta=$(gh api "$repository/attempts/$n") || exit 1
      start=$(printf '%s\n' "$meta" | jq -er --argjson n "$n" --argjson run "$GITHUB_RUN_ID" --arg head "$head" '
        select(.run_attempt == $n and .id == $run and .head_sha == $head) | .run_started_at | fromdateiso8601') || exit 1
    fi
    if [ "$n" -eq "$GITHUB_RUN_ATTEMPT" ]; then
      rows=$(listing "$repository/attempts/$n/jobs?per_page=100" jobs "$producer_names") || exit 1
    else
      rows=$(listing "$repository/attempts/$n/jobs?per_page=100" jobs) || exit 1
    fi
    printf '%s\n' "$rows" | jq -ce --argjson n "$n" --argjson start "$start" '
      {attempt:$n, start:$start, jobs:[.[] |
        if has("run_attempt") and .run_attempt != $n then error("producer attempt differs")
        else .run_attempt = $n end]}' || exit 1
    n=$((n + 1))
  done
)
jobs=$(printf '%s\n' "$jobs" | jq -cse '
  if length == 1 or ([.[].start] as $s | $s == ($s | sort | unique)) then .
  else error("ambiguous attempt boundaries") end')
artifacts=$(listing "$repository/artifacts?per_page=100" artifacts)
# One pass over every producer: the attempt that really ran its job, then its one artifact.
chosen=$(printf '%s\n%s\n%s\n' "$producers" "$jobs" "$artifacts" | jq -cse --arg head "$head" \
  --argjson run "$GITHUB_RUN_ID" --argjson kinds "$kinds" '
    def success: .status == "completed" and .conclusion == "success";
    def signature: [.runner_id, .started_at, .completed_at,
      [.steps[] | {number, name, status, conclusion, started_at, completed_at}]];
    . as [$producers, $attempts, $artifacts]
    | ($artifacts | group_by(.name) | map({key: .[0].name, value: .}) | from_entries) as $named
    | (reduce $attempts[].jobs[] as $job ({}; .[$job.name] += [$job])) as $ran
    | ($producers | map({key: .job, value: true}) | from_entries) as $planned
    # The commit gives every count but that of the units: each attempt cuts them from what its own lanes left.
    | ($attempts | length) as $current
    # A job GitHub skipped made nothing, and its name keeps the expression of its matrix.
    | ([$attempts[].jobs[] | select(.conclusion != "skipped")
        | select(.run_attempt == $current or (.name | test("^gate / gate-linux-unit-[1-9][0-9]{0,2} / work$") | not))
        | .name
        | select(. as $name | any($kinds[]; . as $kind | $name | startswith("gate / gate-linux-\($kind)-")))
        | select($planned[.] | not)] | if length > 0 then error("producer outside the plan: " + .[0]) else . end)
    | (reduce $producers[] as $one ({}; .["\($one.kind) \($one.number)"] = true)) as $numbered
    | ([$artifacts[].name | capture("^gate-(?<kind>[a-z]+)-linux-(?<rest>.*)$")
        | select(.kind as $kind | $kinds | index($kind) != null)
        | . + ((.rest | capture("^(?<attempt>[1-9][0-9]*)-(?<number>[1-9][0-9]*)$")) // {attempt: "0", number: ""})
        | select($numbered["\(.kind) \(.number)"] | not)
        | select(.kind != "unit" or .number == "" or (.attempt | tonumber) >= $current)]
        | if length > 0 then error("artifact outside the plan: gate-\(.[0].kind)-linux-\(.[0].rest)") else . end)
    | [$producers[] as $one
        | $one.job as $name
        | def artifact($attempt): "gate-\($one.kind)-linux-\($attempt)-\($one.number)";
          ($ran[$name] // []) as $rows
        | (if ($rows | length) == 0 or
              ($rows | any(.run_id != $run or .head_sha != $head)) or
              ($rows | group_by(.run_attempt) | any(length != 1)) or
              any($attempts[]; .attempt as $n |
                ($rows | all(.run_attempt != $n)) and $named[artifact($n)] != null) or
              ($rows | map(.id) | unique | length) != ($rows | length)
            then error("producer absent or ambiguous: " + $name) else . end)
        | (reduce $rows[] as $job (null;
            ($attempts[$job.run_attempt - 1].start) as $start
            | ($attempts[$job.run_attempt].start) as $next
            | if $start == null then $job
              elif ($job.started_at | fromdateiso8601) >= $start then
                if ($job | success) and (
                  ($job.completed_at | fromdateiso8601) < ($job.started_at | fromdateiso8601) or
                  ($next != null and ($job.completed_at | fromdateiso8601) >= $next))
                then error("producer outside attempt: " + $name) else $job end
              elif . != null and success and ($job | success) and
                ($job.completed_at | fromdateiso8601) < $start and
                ($job.started_at | fromdateiso8601) <= ($job.completed_at | fromdateiso8601) and
                ($job.runner_id | type == "number" and . > 0) and
                ($job.steps | type == "array" and length > 0 and
                  all(.[]; (.name | type == "string" and length > 0) and (.number | type == "number"))) and
                signature == ($job | signature) and
                $named[artifact($job.run_attempt)] == null
              then . else error("unproven reused producer: " + $name) end)) as $job
        | (if $job | success then artifact($job.run_attempt) else error("producer failed: " + $name) end) as $artifact
        | ($named[$artifact] // []) as $uploaded
        | if ($uploaded | length) != 1 or $uploaded[0].expired != false
          then error("artifact absent or ambiguous: " + $artifact) else . end
        | {name: $artifact, id: $uploaded[0].id, target: $one.target, files: $one.files}]')
printf '%s\n' "$chosen" | jq -ce --arg head "$checkout_head" '{$head, artifacts: map(del(.id))}' > "$(report downloads.json)"
printf 'ids=%s\n' "$(printf '%s\n' "$chosen" | jq -r 'map(.id | tostring) | join(",")')" >> "$GITHUB_OUTPUT"
printf 'path=%s\n' "$(report downloads)" >> "$GITHUB_OUTPUT"

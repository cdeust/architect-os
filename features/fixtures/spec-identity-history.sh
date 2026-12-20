# Offline GitHub REST responses for the committed Bash step. Only jq is on PATH.
# The path before §358 is kept to reproduce the missed check on merge B.
gh() {
  local repo="repos/$GITHUB_REPOSITORY" path=".github/workflows/loop-stage.yml"
  local attempt_url="^api $repo/actions/runs/([0-9]+)/attempts/2/jobs[?]per_page=100$"
  local version="$VERSION" title="Loop stage main $PREVIOUS_SHA" result=success attempt=2
  if [[ "$*" == "api --paginate $repo/commits/$MERGE_SHA" ]]; then
    jq -n '{sha:env.MERGE_SHA, files:[{filename:"tools/loop/src/domain/chain.ts"}]}'
  elif [[ "$*" == "api $repo/contents/$path?ref=$MERGE_SHA" || "$*" == "api $repo/contents/$path?ref=$GITHUB_WORKFLOW_SHA" ]]; then
    if [[ "$*" == *"ref=$GITHUB_WORKFLOW_SHA" ]]; then
      [[ "$CASE" != 'failed current read' ]] || return 1
      if [[ "$CASE" == 'B superseded' ]]; then version="$NEXT_VERSION"; fi
    fi
    [[ "$CASE" != 'malformed blob' ]] || version=""
    jq -n --arg path "$path" --arg sha "$version" '{type:"file",$path,$sha}'
    [[ "$CASE" != 'failed blob read' ]]
  elif [[ "$*" == "api $repo/commits?sha=$MERGE_SHA&path=$path&per_page=1" ]]; then
    [[ "$CASE" != 'failed history' ]] || return 1
    echo '[{"sha":"cee2d64e8e2c83c2253193090dd8a12d5a27e518","commit":{"committer":{"date":"2026-12-20T00:20:16Z"}}}]'
  elif [[ "$*" == "api $repo/actions/workflows/loop-stage.yml/runs?branch=main&event=workflow_run&status=success&created=%3E%3D2026-12-20T00:20:16Z&per_page=30" ]]; then
    case "$CASE" in
      'gate B after A'|'B still current'|'C current'|'B superseded') echo '{"total_count":0,"workflow_runs":[]}' && return ;;
      'empty listing') return 0 ;;
      'incomplete page') echo '{"total_count":1000,"workflow_runs":[]}' && return ;;
      'step run') title="Loop stage step/sdlc-guide $PREVIOUS_SHA" ;;
    esac
    # Reading the later job (id 50550567749) is deliberately unsupported.
    jq -n --arg path "$path" --arg title "$title" '{
      id:50550567750,run_attempt:2,display_title:$title,$path,event:"workflow_run",
      created_at:"2026-12-20T00:21:00Z",head_repository:{full_name:env.GITHUB_REPOSITORY},
      head_branch:"main",head_sha:env.PREVIOUS_SHA,conclusion:"success"
    } as $first | ($first + {id:50550567749,created_at:"2026-12-20T00:22:00Z"}) as $later |
      if env.CASE == "oldest proof last" then [$later, $first]
      elif env.CASE == "oldest proof first" then [$first, $later]
      elif env.CASE == "expired proof" then [range(1;31) as $id | $first + {id:$id}]
      else [$first] end | {total_count:(if env.CASE == "expired proof" then 1000 else length end),workflow_runs:.}'
    [[ "$CASE" != 'failed listing' ]]
  elif [[ "$CASE" == 'expired proof' && "$*" =~ $attempt_url ]]; then
    echo "${BASH_REMATCH[1]}" >> queries
    jq -n --argjson run "${BASH_REMATCH[1]}" '{total_count:1,jobs:[{
      run_id:$run,run_attempt:2,head_sha:env.PREVIOUS_SHA,status:"completed",conclusion:"skipped",
      name:"loop / verify Spec identity"}]}'
  elif [[ "$*" == "api $repo/actions/runs/50550567750/attempts/2/jobs?per_page=100" ]]; then
    case "$CASE" in
      'other version') version="$NEXT_VERSION" ;;
      'skipped identity') result=skipped ;;
      'failed identity') result=failure ;;
      'wrong attempt') attempt=1 ;;
      'empty jobs') echo '{"total_count":0,"jobs":[]}' && return ;;
      'incomplete jobs') echo '{"total_count":1,"jobs":[]}' && return ;;
    esac
    jq -n --arg version "$version" --arg result "$result" --argjson attempt "$attempt" '{total_count:1,jobs:[{
      run_id:50550567750,run_attempt:$attempt,head_sha:env.PREVIOUS_SHA,status:"completed",conclusion:$result,
      name:("loop / verify Spec identity main "+$version)}]}'
    [[ "$CASE" != 'failed attempt read' ]]
  else
    return 1
  fi
}

# Only builtins and jq are available. Record operations even if the caller ignores an error.
# `HTTP 502 at list`: what gh writes when GitHub answers this call so, and how gh ends.
called() {
  echo "$1" >> calls
  if [[ "$CASE" == *" at $1" ]]; then echo "gh: answered (${CASE% at *})" >&2; exit 1; fi
}
gh() {
  [[ "$1" == api && "$2" == repos/cdeust/architect-os/* ]] || return 55
  local path="${2#repos/cdeust/architect-os/}"
  case "$path" in
    actions/artifacts/7)
      called artifact
      jq -n '
        {id:7,name:(env.KIND+"-demo-"+env.EXECUTION_SHA),expired:false,
         workflow_run:{id:42,head_branch:"main",head_sha:env.GITHUB_SHA}} |
        if env.CASE=="wrong-id" then .id=9
        elif env.CASE=="wrong-run" then .workflow_run.id=3
        elif env.CASE=="wrong-main" then .workflow_run.head_sha="other"
        elif env.CASE=="wrong-branch" then .workflow_run.head_branch="other"
        elif env.CASE=="wrong-stage" then .name=((if env.KIND=="spec" then "plan" else "spec" end)+"-demo-"+env.EXECUTION_SHA)
        elif env.CASE=="wrong-decision" then .name="spec-demo-other"
        elif env.CASE=="expired" then .expired=true
        elif env.CASE=="empty" then empty
        else . end'
      [[ "$CASE" != "api-error" ]] ;;
    git/commits/"$HEAD_SHA")
      called commit
      jq -n '{sha:env.HEAD_SHA, parents:[{sha:env.EXECUTION_SHA}]} |
        if env.CASE=="unexpected-parent" then .parents[0].sha="other"
        elif env.CASE=="extra-parent" then .parents += [{sha:"other"}]
        elif env.CASE=="other-commit" then .sha="other"
        else . end' ;;
    git/ref/heads/main|git/ref/heads/step/demo|git/ref/heads/"$PROPOSAL")
      local branch="${path#git/ref/heads/}"
      called "${branch%%/*}"
      [[ "$3" == --jq && "$4" == .object.sha ]] || return 56
      if [[ "$CASE" == "moved-${branch%%/*}" ]]; then echo changed
      elif [[ "$branch" == "$PROPOSAL" ]]; then echo "$HEAD_SHA"
      elif [[ "$branch" == main ]]; then echo "$GITHUB_SHA"
      else echo "$BASE_SHA"; fi
      [[ "$CASE" != "api-${branch%%/*}" ]] ;;
    "pulls?state=all&head=cdeust:$PROPOSAL&base=step/demo")
      called list
      case "$CASE" in
        retry|closed) echo '[{"number":8}]' ;;
        duplicate) echo '[{"number":8},{"number":9}]' ;;
        malformed) echo '{}' ;;
        unavailable) echo '[]'; return 69 ;;
        *) echo '[]' ;;
      esac ;;
    pulls)
      called post
      [[ "$CASE" != reject && "$3 $4 $5 $6" == "-f base=step/demo -f head=$PROPOSAL" &&
         "$7" == -f && "$8" == "title=Propose the $KIND for demo" && "$9" == -f &&
         "${10}" == body=*"steps/_review/demo/$KIND.md at $HEAD_SHA."* && "${11} ${12}" == '--jq .number' && "$#" == 12 ]] || return 57
      echo 8 ;;
    pulls/8)
      called verify
      jq -n '
        {user:{login:"aos-livraison-cdeust[bot]",type:"Bot"},state:"open",draft:false,
         base:{ref:"step/demo",sha:env.BASE_SHA,repo:{full_name:env.GITHUB_REPOSITORY}},
         head:{ref:env.PROPOSAL,sha:env.HEAD_SHA,repo:{full_name:env.GITHUB_REPOSITORY}}} |
        if env.CASE=="closed" then .state="closed"
        elif env.CASE=="author" then .user.login="other[bot]"
        elif env.CASE=="human" then .user.type="User"
        elif env.CASE=="draft" then .draft=true
        elif env.CASE=="parent" then .base.sha="other"
        elif env.CASE=="target" then .base.repo.full_name="other"
        elif env.CASE=="base" then .base.ref="main"
        elif env.CASE=="fork" then .head.repo.full_name="fork"
        elif env.CASE=="branch" then .head.ref="other"
        elif env.CASE=="head" then .head.sha="other"
        else . end' ;;
    *) echo unexpected >> calls; return 58 ;;
  esac
}

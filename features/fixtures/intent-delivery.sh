# Only builtins and jq are available. Record operations even if the caller ignores an error.
gh() {
  [[ "$1" == api && "$2" == repos/cdeust/architect-os/* ]] || return 55
  local path="${2#repos/cdeust/architect-os/}"
  case "$path" in
    git/ref/heads/main|git/ref/heads/step/demo|git/ref/heads/intent/demo)
      local branch="${path#git/ref/heads/}"
      echo "${branch%%/*}" >> calls
      [[ "$3" == --jq && "$4" == .object.sha ]] || return 56
      if [[ "$CASE" == "moved-${branch%%/*}" ]]; then echo changed
      elif [[ "$branch" == intent/demo ]]; then echo "$HEAD_SHA"
      else echo "$GITHUB_SHA"; fi ;;
    'pulls?state=all&head=cdeust:intent/demo&base=step/demo')
      echo list >> calls
      case "$CASE" in
        retry|closed) echo '[{"number":8}]' ;;
        duplicate) echo '[{"number":8},{"number":9}]' ;;
        malformed) echo '{}' ;;
        unavailable) echo '[]'; return 69 ;;
        *) echo '[]' ;;
      esac ;;
    pulls)
      echo post >> calls
      [[ "$CASE" != reject && "$3 $4 $5 $6" == '-f base=step/demo -f head=intent/demo' &&
         "$7" == -f && "$8" == 'title=Propose the intent for demo' && "$9" == -f &&
         "${10}" == body=*"steps/demo/intent.md at $HEAD_SHA."* && "${11} ${12}" == '--jq .number' && "$#" == 12 ]] || return 57
      echo 8 ;;
    pulls/8)
      echo verify >> calls
      jq -n '
        {user:{login:"aos-livraison-cdeust[bot]",type:"Bot"},state:"open",draft:false,
         base:{ref:"step/demo",sha:env.GITHUB_SHA,repo:{full_name:env.GITHUB_REPOSITORY}},
         head:{ref:"intent/demo",sha:env.HEAD_SHA,repo:{full_name:env.GITHUB_REPOSITORY}}} |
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

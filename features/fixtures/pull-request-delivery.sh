# Substitute for gh in the pull request delivery scenario. Shell builtins and jq only.
# Record operations even if the caller ignores an error.
# `HTTP 502 at list`: what gh writes when GitHub answers this call so, and how gh ends.
called() {
  echo "$1" >> calls
  if [[ "$CASE" == *" at $1" ]]; then echo "gh: answered (${CASE% at *})" >&2; exit 1; fi
}
gh() {
  [[ "$1" == api && "$2" == repos/cdeust/architect-os/* ]] || return 55
  local path="${2#repos/cdeust/architect-os/}"
  case "$path" in
    git/ref/heads/feat/demo)
      local before
      before=$(grep_calls branch)
      called branch
      [[ "$3 $4" == '--jq .object.sha' && "$#" == 4 ]] || return 56
      if [[ "$CASE" == moved || ( "$CASE" == moved-after && -n "$before" ) ]]; then echo changed; else echo "$HEAD_SHA"; fi
      [[ "$CASE" != no-branch ]] ;;
    "pulls?state=all&head=cdeust:feat/demo&base=main&per_page=100")
      called list
      [[ "$3 $4" == '--paginate --slurp' && "$#" == 4 ]] || return 56
      jq -cn '
        def app(state; sha): {number:8,state:state,user:{login:"aos-livraison-cdeust[bot]"},head:{sha:sha}};
        def owner(state): {number:9,state:state,user:{login:"cdeust"},head:{sha:env.HEAD_SHA}};
        if env.CASE=="retry" or env.CASE=="retry-ready" then [app("open"; "earlier")]
        elif env.CASE=="owner-open" then [owner("open")]
        elif env.CASE=="owner-closed" then [owner("closed")]
        elif env.CASE=="app-closed" then [app("closed"; env.HEAD_SHA)]
        elif env.CASE=="app-closed-earlier" then [app("closed"; "earlier")]
        elif env.CASE=="two-open" then [app("open"; env.HEAD_SHA), owner("open")]
        elif env.CASE=="malformed" then {}
        elif env.CASE=="app-closed-next-page" then [range(100) | app("closed"; "earlier")]
        else [] end |
        if env.CASE=="no-page" then [] elif env.CASE=="app-closed-next-page" then [., [app("closed"; env.HEAD_SHA)]]
        else [.] end'
      [[ "$CASE" != unavailable ]] ;;
    pulls)
      called post
      [[ "$CASE" != rejected && "$#" == 14 && "$3 $4 $5 $6" == '-f base=main -f head=feat/demo' &&
         "$7" == -f && "$8" == "title=$TITLE" && "$9" == -f && "${10}" == "body=$BODY" &&
         "${11} ${12}" == "-F draft=$DRAFT" && "${13} ${14}" == '--jq .number' ]] || return 57
      if [[ "$CASE" == no-number ]]; then echo null; else echo 8; fi ;;
    pulls/8)
      called verify
      jq -cn '
        {user:{login:"aos-livraison-cdeust[bot]",type:"Bot"},state:"open",draft:(env.DRAFT=="true"),
         base:{ref:"main",repo:{full_name:env.GITHUB_REPOSITORY}},
         head:{ref:env.BRANCH,sha:env.HEAD_SHA,repo:{full_name:env.GITHUB_REPOSITORY}}} |
        if env.CASE=="retry-ready" then .draft=false
        elif env.CASE=="closed" then .state="closed"
        elif env.CASE=="author" then .user.login="other[bot]"
        elif env.CASE=="human" then .user.type="User"
        elif env.CASE=="other-draft" then .draft=(.draft | not)
        elif env.CASE=="target" then .base.repo.full_name="other"
        elif env.CASE=="base" then .base.ref="step/demo"
        elif env.CASE=="fork" then .head.repo.full_name="fork"
        elif env.CASE=="branch" then .head.ref="other"
        elif env.CASE=="head" then .head.sha="other"
        else . end' ;;
    *) echo unexpected >> calls; return 58 ;;
  esac
}
# Print the name of a call already recorded, without grep: the scenario leaves jq alone on the PATH.
grep_calls() {
  local line
  [[ -f calls ]] || return 0
  while read -r line; do if [[ "$line" == "$1" ]]; then echo "$line"; return 0; fi; done < calls
}

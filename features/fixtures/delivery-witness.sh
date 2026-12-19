# Substitute for gh in the delivery scenario. Shell builtins and jq only.
gh() {
  [[ "$1" == api && "$2" == repos/cdeust/aos-witness/* ]] || return 55
  local path="${2#repos/cdeust/aos-witness/}"
  echo "$path" >> calls
  case "$path" in
    git/ref/heads/main)
      if [[ -f compared && "$CASE" == moved ]]; then echo "$HEAD_SHA"; else echo "$BASE"; fi
      if [[ -f compared && "$CASE" == read-error ]]; then return 69; fi ;;
    git/commits/"$BASE") echo base-tree ;;
    git/trees)
      jq -e '.base_tree=="base-tree" and (.tree|length)==1 and .tree[0].path=="receipts/42.md" and .tree[0].mode=="100644" and .tree[0].type=="blob" and
        .tree[0].content==("[Architect OS run 42](https://github.com/cdeust/architect-os/actions/runs/42) at "+env.GITHUB_SHA+" proposes a change to cdeust/aos-witness at "+env.BASE+".\n")' >/dev/null || return 66
      echo new-tree ;;
    git/commits)
      jq -e '.parents==[env.BASE] and .tree=="new-tree"' >/dev/null || return 64
      echo "$HEAD_SHA" ;;
    compare/"$BASE"..."$HEAD_SHA")
      : > compared
      jq -cn --arg c "$CASE" --arg h "$HEAD_SHA" '{ahead_by:1,behind_by:0,commits:[{sha:$h}],files:([{filename:"receipts/42.md",status:"added"}]+(if $c=="extra" then [{filename:"other"}] else [] end))}' ;;
    git/refs)
      [[ "$*" == *"ref=refs/heads/delivery/witness-42"* && "$*" == *"sha=$HEAD_SHA"* && "$CASE" != occupied ]] || return 67 ;;
    pulls)
      [[ "$*" == *"base=main"* && "$*" == *"head=delivery/witness-42"* && "$CASE" != refused ]] || return 68
      echo 8 ;;
    pulls/8)
      jq -cn --arg c "$CASE" --arg b "$BASE" --arg h "$HEAD_SHA" --arg r "$TARGET" '
        {user:{login:"aos-livraison-cdeust[bot]",type:"Bot"},state:"open",base:{ref:"main",sha:$b,repo:{full_name:$r}},head:{ref:"delivery/witness-42",sha:$h,repo:{full_name:$r}}} |
        if $c=="author" then .user.login="operator" elif $c=="fork" then .head.repo.full_name="x/y"
        elif $c=="head" then .head.sha="other" elif $c=="base" then .base.sha="other" else . end' ;;
    *) return 99 ;;
  esac
}

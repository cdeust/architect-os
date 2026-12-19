# Only jq is on PATH. Require the exact endpoints, headers and body used by the hosted step.
curl() {
  [[ "$1 $2 $3 $4 $5 $6" == '--disable --silent --fail --write-out \n%{http_code} --header' ]] || return 1
  shift 6
  if [[ "$*" == '@- https://runner.invalid/id?job=fixture&audience=https://api.anthropic.com' ]]; then
    echo oidc >> calls
    read -r header || return 1
    [[ "$header" == 'Authorization: Bearer private-request' ]] || return 1
    case "$CASE" in
      oidc-error) return 22 ;;
      empty) echo '{"value":""}' ;;
      redirect) printf '{"value":"private-assertion"}\n302' && return ;;
      *) echo '{"value":"private-assertion"}' ;;
    esac
  elif [[ "$*" == 'content-type: application/json --data-binary @- https://api.anthropic.com/v1/oauth/token' ]]; then
    echo exchange >> calls
    jq -e '. == {grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion:"private-assertion",
      federation_rule_id:"private-rule",organization_id:"private-org",service_account_id:"private-account",
      workspace_id:"private-workspace"}' >/dev/null || return 1
    case "$CASE" in
      denied) echo '{"error":"private-error"}' && return 22 ;;
      malformed) echo 'private-malformed' ;;
      expired) echo '{"access_token":"private-access","expires_in":0}' ;;
      missing) echo '{"expires_in":60}' ;;
      multiple) echo '{"access_token":"private-access","expires_in":60} {}' ;;
      success) echo '{"access_token":"private-access","expires_in":60}' ;;
      *) return 1 ;;
    esac
  else
    echo unexpected >> calls
    return 1
  fi
  printf '\n200'
}

#!/bin/bash
# Second probe: the hook's ready path, and the whole default suite to its end. Results in probe/results2.txt.
cd "$(dirname "$0")/.."
out=probe/results2.txt
: > "$out"
ms() { date +%s%3N; }
run() {
  local limit=$1; shift
  printf '\n### %s\n' "$*" >> "$out"
  local t0; t0=$(ms)
  timeout -k 10 "$limit" bash -o pipefail -c "$*" >> "$out.tmp" 2>&1
  local rc=$?
  tail -c 20000 "$out.tmp" >> "$out"; rm -f "$out.tmp"
  printf '### rc=%s elapsed_ms=%s\n' "$rc" "$(( $(ms) - t0 ))" >> "$out"
}
run 30 'date -u; git log -1 --oneline; ls -d /opt/hostedtoolcache/node/*/x64 2>&1; ls /var/lib/architect-os-runtime 2>&1; df -B1 /'
# The hook before the setup: it must name the missing setup and write nothing.
run 60 'rm -f /tmp/envf; touch /tmp/envf; CLAUDE_CODE_REMOTE=true CLAUDE_ENV_FILE=/tmp/envf bash "$PWD/scripts/cloud-setup.sh" session-start; echo "env file bytes: $(wc -c < /tmp/envf)"'
run 590 'bash scripts/cloud-setup.sh'
# The hook after the setup, run as Claude Code runs it, from another directory.
run 590 'rm -rf node_modules; rm -f /tmp/envf; touch /tmp/envf; cd /tmp && CLAUDE_CODE_REMOTE=true CLAUDE_ENV_FILE=/tmp/envf CLAUDE_PROJECT_DIR=/home/user/architect-os bash "/home/user/architect-os/scripts/cloud-setup.sh" session-start; echo "rc=$?"; cat /tmp/envf'
run 120 'cd /tmp && CLAUDE_CODE_REMOTE=true CLAUDE_ENV_FILE=/tmp/envf2 bash "/home/user/architect-os/scripts/cloud-setup.sh" session-start; echo "second hook rc=$?"'
run 300 '. /tmp/envf; type -a node npm | head -2; echo ROOT=$ARCHITECT_OS_RUNTIME_ROOT; ./aos -- npm run typecheck'
run 590 '. /tmp/envf; ./aos -- npx cucumber-js --profile replay features/descriptive/cloud-setup.feature tools/runtime/features/policy.feature tools/runtime/features/admit.feature 2>&1 | tail -8'
# The whole default suite, to its end.
run 7200 '. /tmp/envf; ./aos -- npm run check > probe/check.log 2>&1; rc=$?; echo check-rc=$rc; grep -E "^[0-9]+ (scenarios|steps)|^[0-9]+m[0-9]" probe/check.log; grep -E "^[0-9]+\) Scenario" probe/check.log | sed "s/ # / | /" | cut -c1-220'
run 120 'grep -oE "aos: [A-Z_]+|@postgres[^\n]{0,100}|PG_BIN[^\n]{0,80}|ISOLATION_UNAVAILABLE[^\n]{0,80}" probe/check.log | sort | uniq -c | sort -rn | head -20'
run 30 'df -B1 /; du -sh /var/lib/architect-os-runtime'
date -u >> "$out"
touch probe/DONE2

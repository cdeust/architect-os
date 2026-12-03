#!/bin/bash
# Probe of a Claude Code cloud VM for architect-os. Raw outputs and exit codes, appended to probe/results.txt.
# Run from the checkout root: nohup bash probe/run.sh >/dev/null 2>&1 &   then wait for probe/DONE.
cd "$(dirname "$0")/.."
out=probe/results.txt
: > "$out"
ms() { date +%s%3N; }
run() {
  local limit=$1; shift
  printf '\n### %s\n' "$*" >> "$out"
  local t0; t0=$(ms)
  timeout -k 10 "$limit" bash -o pipefail -c "$*" >> "$out.tmp" 2>&1
  local rc=$?
  tail -c 30000 "$out.tmp" >> "$out"; rm -f "$out.tmp"
  printf '### rc=%s elapsed_ms=%s\n' "$rc" "$(( $(ms) - t0 ))" >> "$out"
}
SUDO=; [ "$(id -u)" = 0 ] || SUDO=sudo

run 30 'date -u; id; echo HOME=$HOME; pwd; git rev-parse --show-toplevel; git log -1 --oneline; uname -a; cat /etc/os-release | head -4; nproc; free -b; df -B1 / "$HOME" "$PWD" /tmp /var/lib'
run 30 'env | cut -d= -f1 | sort | tr "\n" " "; echo; echo CLAUDE_CODE_REMOTE=${CLAUDE_CODE_REMOTE-unset} CLAUDE_ENV_FILE=${CLAUDE_ENV_FILE-unset} CLAUDE_PROJECT_DIR=${CLAUDE_PROJECT_DIR-unset}'
run 30 'echo PATH=$PATH; type -a node npm; node --version; ls -la /usr/local/bin | head -20; ls /root/.nvm 2>&1 | head -3'
run 30 'sudo -n true && echo sudo-ok; command -v bwrap socat rg docker; cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns; cat /proc/sys/kernel/unprivileged_userns_clone; cat /proc/sys/user/max_user_namespaces; cat /proc/self/status | grep -E "^(Cap|NoNewPrivs|Seccomp)"; cat /proc/1/cgroup | head -3; ls -la /.dockerenv 2>&1; systemd-detect-virt 2>&1'
for u in https://nodejs.org/dist/v26.11.1/SHASUMS256.txt https://registry.npmjs.org/ http://archive.ubuntu.com/ubuntu/ http://security.ubuntu.com/ubuntu/ https://apt.postgresql.org/pub/repos/apt/ https://github.com/ https://codeload.github.com/ https://objects.githubusercontent.com/; do
  run 30 "curl -sS -o /dev/null -w '%{http_code}\n' -m 20 -I $u"
done
run 30 'cat /etc/apt/sources.list.d/*.sources 2>/dev/null | grep -E "^(URIs|Suites)"; grep -rh "^deb " /etc/apt/sources.list /etc/apt/sources.list.d 2>/dev/null | head'
run 30 'unshare -U -r true && echo userns-ok'
run 30 'docker info 2>&1 | head -15'

# The draft setup script, timed as a whole, as the session user (the real setup runs as root, before the session).
run 590 "$SUDO bash scripts/cloud-setup.sh"
run 30 'type -a node; /opt/hostedtoolcache/node/26.11.1/x64/bin/node --version; /opt/hostedtoolcache/node/26.11.1/x64/bin/npm --version; bwrap --version; socat -V | head -2; rg --version | head -1; ls -ld /var/lib/architect-os-runtime; cat /var/lib/architect-os-runtime/.architect-os-runtime-root; df -B1 / /var/lib/architect-os-runtime; du -sh node_modules /var/lib/architect-os-runtime 2>/dev/null'
# A second run: the cost of an already-provisioned VM.
run 590 "$SUDO bash scripts/cloud-setup.sh"

# bubblewrap and srt
run 30 'bwrap --unshare-all --ro-bind / / --dev /dev --proc /proc true && echo bwrap-unshare-all-ok'
run 30 'bwrap --unshare-user --unshare-pid --ro-bind / / --dev /dev --proc /proc true && echo bwrap-user-pid-ok'
run 30 'bwrap --unshare-net --ro-bind / / --dev /dev --proc /proc true && echo bwrap-net-ok'
if [ "$(id -u)" = 0 ]; then
  run 30 'id probe >/dev/null 2>&1 || useradd -m probe; runuser -u probe -- bwrap --unshare-all --ro-bind / / --dev /dev --proc /proc true && echo bwrap-nonroot-ok'
fi
export PATH=/opt/hostedtoolcache/node/26.11.1/x64/bin:$PATH ARCHITECT_OS_RUNTIME_ROOT=/var/lib/architect-os-runtime
run 60 'cd /tmp && echo hi > srt-probe.txt && /opt/hostedtoolcache/node/26.11.1/x64/bin/node '"$PWD"'/node_modules/@anthropic-ai/sandbox-runtime/dist/cli.js --help 2>&1 | head -5'
run 60 'cd /tmp && /opt/hostedtoolcache/node/26.11.1/x64/bin/node '"$PWD"'/node_modules/@anthropic-ai/sandbox-runtime/dist/cli.js "echo inside-srt; id; cat /etc/hostname" 2>&1 | tail -20'

# The repository commands through the admission
run 300 './aos -- npm run typecheck'
run 590 './aos -- npx cucumber-js features/sandbox/canary.feature features/sandbox/srt-runner.feature'
run 590 './aos -- npx cucumber-js --profile macos'
# The whole default suite, as far as the bound lets it go.
run 1800 './aos -- npm run check 2>&1 | tail -150'
run 30 'df -B1 / /var/lib/architect-os-runtime; du -sh /var/lib/architect-os-runtime'
date -u >> "$out"
touch probe/DONE

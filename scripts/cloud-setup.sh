#!/bin/bash
# The setup of a Claude Code cloud environment for Architect OS (docs/cloud.md). Two modes, one file:
#
#   bash scripts/cloud-setup.sh                 the setup script: its whole text is pasted in the "Setup script" field
#                                               of the environment on claude.ai/code. It runs as root on Ubuntu 24.04
#                                               x86_64 before the session starts and before the environment's variables
#                                               are set; it is cached only when it ends within about five minutes.
#   bash scripts/cloud-setup.sh session-start   the SessionStart hook of .claude/settings.json, in the checkout: it does
#                                               nothing outside the cloud ($CLAUDE_CODE_REMOTE is not "true").
#
# The setup holds no secret and reaches only hosts of the default allowlist ("Limited" with package managers):
# nodejs.org for the Node of .nvmrc, checked against the linux-x64 row of tools/runtime/node-bundle-pins before it is
# extracted, then the binary against the same row; the Ubuntu archive for bubblewrap, socat and ripgrep (srt on Linux);
# registry.npmjs.org through npm ci. It installs Node under /opt/hostedtoolcache (the first trusted location of
# tools/runtime/node-locations), marks the runtime root of the admission of ./aos once, and runs
# `./aos -- npm ci --ignore-scripts` when it runs in a checkout. features/descriptive/cloud-setup.feature holds these
# pins equal to the committed ones, so the pasted copy goes stale only when .nvmrc moves: the hook then says so.
set -euo pipefail

NODE_VERSION=26.11.1
NODE_ARCHIVE=node-v26.11.1-linux-x64.tar.xz
NODE_ARCHIVE_SHA256=3883bfc73f9a680ca4eab04b196068aaaab1373ffa77d8fc1a4408222495b651
NODE_SHA256=5a7b8a3cf5ccb57d297519754fd73238f64cf560afd0ef19a2f9bf7384cbb657
NODE_PREFIX=/opt/hostedtoolcache/node/$NODE_VERSION/x64
RUNTIME_ROOT=/var/lib/architect-os-runtime
RUNTIME_ENVIRONMENT=cloud
HOST_PACKAGES='bubblewrap socat ripgrep'

say() { printf 'cloud-setup: %s\n' "$*" >&2; }
sha256() { sha256sum <"$1" | cut -d' ' -f1; }

# The Node of the pin in its own prefix, the first trusted location of tools/runtime/node-locations: the image runs a
# Node of its own from /usr/local/bin, which is neither replaced nor used. The archive is authenticated before it is
# extracted, the binary before the prefix is moved into place, in one rename.
install_node() {
  if [ -f "$NODE_PREFIX/bin/node" ] && [ "$(sha256 "$NODE_PREFIX/bin/node")" = "$NODE_SHA256" ]; then return 0; fi
  [ "$(uname -s):$(uname -m)" = Linux:x86_64 ] || { say "no pinned Node for $(uname -s) $(uname -m)"; return 1; }
  mkdir -p "${NODE_PREFIX%/*}"
  local tmp
  tmp=$(mktemp -d "${NODE_PREFIX%/*}/.cloud-setup.XXXXXX")
  # shellcheck disable=SC2064
  trap "rm -rf -- '$tmp'" RETURN
  curl -q --proto '=https' --fail --silent --show-error --connect-timeout 20 --max-time 180 \
    --output "$tmp/node.tar.xz" "https://nodejs.org/dist/v$NODE_VERSION/$NODE_ARCHIVE"
  [ "$(sha256 "$tmp/node.tar.xz")" = "$NODE_ARCHIVE_SHA256" ] || { say 'Node archive SHA-256 mismatch'; return 1; }
  mkdir "$tmp/node"
  tar -xJf "$tmp/node.tar.xz" --no-same-owner --strip-components 1 -C "$tmp/node"
  [ "$(sha256 "$tmp/node/bin/node")" = "$NODE_SHA256" ] || { say 'Node binary SHA-256 mismatch'; return 1; }
  chmod 755 "$tmp/node"
  rm -rf -- "$NODE_PREFIX"
  mv -T -- "$tmp/node" "$NODE_PREFIX"
}

install_host_packages() {
  # shellcheck disable=SC2086
  DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends $HOST_PACKAGES >/dev/null 2>&1 || {
    DEBIAN_FRONTEND=noninteractive apt-get update -q >/dev/null
    # shellcheck disable=SC2086
    DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends $HOST_PACKAGES >/dev/null
  }
}

# The root and its marker, once: an existing root keeps its marker (docs/workstation.md).
mark_runtime_root() {
  [ -f "$RUNTIME_ROOT/.architect-os-runtime-root" ] && return 0
  (
    umask 077
    mkdir "$RUNTIME_ROOT"
    set -C
    printf 'architect-os-runtime-root/v2\nenvironment=%s\n' "$RUNTIME_ENVIRONMENT" >"$RUNTIME_ROOT/.architect-os-runtime-root"
  )
}

# The checkout this runs in, when it is one of Architect OS: its dependencies through the admission.
# The stamp in node_modules names the lockfile it was installed from; a clone without it, or with another, installs.
install_dependencies() {
  [ -f ./aos ] && [ -f ./.nvmrc ] && [ -f ./package-lock.json ] || return 0
  local lock
  lock=$(sha256 package-lock.json)
  [ "$(cat node_modules/.cloud-setup-lock 2>/dev/null)" = "$lock" ] && return 0
  PATH=$NODE_PREFIX/bin:$PATH ARCHITECT_OS_RUNTIME_ROOT=$RUNTIME_ROOT ./aos -- npm ci --ignore-scripts --no-audit --no-fund >&2
  printf '%s\n' "$lock" >node_modules/.cloud-setup-lock
}

setup() {
  umask 022
  install_node
  install_host_packages
  mark_runtime_root
  install_dependencies
  say "ready: Node $NODE_VERSION, $HOST_PACKAGES, runtime root $RUNTIME_ROOT"
}

# The hook: points the commands of the session at the root and the pinned Node, installs what the clone lacks, and
# says what is missing instead of failing the session.
session_start() {
  [ "${CLAUDE_CODE_REMOTE:-}" = true ] || return 0
  cd "$(dirname -- "${BASH_SOURCE[0]}")/.."
  local pin
  IFS= read -r pin <.nvmrc
  if [ "$pin" != "$NODE_VERSION" ] || [ ! -f "$RUNTIME_ROOT/.architect-os-runtime-root" ] ||
    [ "$("$NODE_PREFIX/bin/node" --version 2>/dev/null)" != "v$pin" ]; then
    printf 'Architect OS cloud setup missing or stale (Node of .nvmrc v%s): paste scripts/cloud-setup.sh again as the setup script of this environment (docs/cloud.md).\n' "$pin"
    return 0
  fi
  if [ -n "${CLAUDE_ENV_FILE:-}" ]; then
    printf 'export ARCHITECT_OS_RUNTIME_ROOT=%s\nexport PATH=%s/bin:"$PATH"\n' "$RUNTIME_ROOT" "$NODE_PREFIX" >>"$CLAUDE_ENV_FILE"
  fi
  install_dependencies
}

case ${1:-} in
  '') setup ;;
  session-start) session_start ;;
  *) say 'usage: bash scripts/cloud-setup.sh [session-start]'; exit 2 ;;
esac

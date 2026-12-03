#!/bin/bash
# Draft v0 for the probe of a cloud VM (not delivered). Setup: installs pinned Node, srt host packages, a runtime root.
set -euo pipefail
umask 022
NODE_VERSION=26.11.1
NODE_ARCHIVE=node-v26.11.1-linux-x64.tar.xz
NODE_ARCHIVE_SHA256=3883bfc73f9a680ca4eab04b196068aaaab1373ffa77d8fc1a4408222495b651
NODE_SHA256=5a7b8a3cf5ccb57d297519754fd73238f64cf560afd0ef19a2f9bf7384cbb657
RUNTIME_ROOT=/var/lib/architect-os-runtime
ENVIRONMENT=${PROBE_ENVIRONMENT:-hosted-runner}

say() { printf 'cloud-setup: %s\n' "$*" >&2; }

install_node() {
  if [ -x /usr/local/bin/node ] && [ "$(sha256sum < /usr/local/bin/node | cut -d' ' -f1)" = "$NODE_SHA256" ]; then
    say "node $NODE_VERSION already in /usr/local"; return 0
  fi
  local tmp; tmp=$(mktemp -d); trap 'rm -rf -- "$tmp"' RETURN
  curl -q --proto '=https' --fail --silent --show-error --connect-timeout 20 --max-time 180 \
    --output "$tmp/node.tar.xz" "https://nodejs.org/dist/v$NODE_VERSION/$NODE_ARCHIVE"
  [ "$(sha256sum < "$tmp/node.tar.xz" | cut -d' ' -f1)" = "$NODE_ARCHIVE_SHA256" ] || { say 'archive SHA-256 mismatch'; return 1; }
  mkdir "$tmp/x"; tar -xJf "$tmp/node.tar.xz" --strip-components 1 -C "$tmp/x"
  [ "$(sha256sum < "$tmp/x/bin/node" | cut -d' ' -f1)" = "$NODE_SHA256" ] || { say 'node SHA-256 mismatch'; return 1; }
  rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack
  cp -a "$tmp/x/bin/." /usr/local/bin/; mkdir -p /usr/local/lib/node_modules; cp -a "$tmp/x/lib/node_modules/." /usr/local/lib/node_modules/
  cp -a "$tmp/x/include/." /usr/local/include/ 2>/dev/null || true
}

install_packages() {
  DEBIAN_FRONTEND=noninteractive apt-get update -q
  DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends bubblewrap socat ripgrep
}

make_root() {
  if [ -f "$RUNTIME_ROOT/.architect-os-runtime-root" ]; then say "root exists"; return 0; fi
  (umask 077; mkdir "$RUNTIME_ROOT")
  (umask 077; set -C; printf 'architect-os-runtime-root/v2\nenvironment=%s\n' "$ENVIRONMENT" > "$RUNTIME_ROOT/.architect-os-runtime-root")
}

install_node
install_packages
make_root
if [ -f ./aos ] && [ -f ./.nvmrc ] && [ -f ./package-lock.json ]; then
  PATH=/usr/local/bin:$PATH ARCHITECT_OS_RUNTIME_ROOT=$RUNTIME_ROOT ./aos -- npm ci --ignore-scripts --no-audit --no-fund
fi
say done

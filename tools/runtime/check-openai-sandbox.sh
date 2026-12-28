#!/bin/sh
# Ubuntu Noble. Test the actual namespace boundary first. Keep the system userns policy intact.
# https://documentation.ubuntu.com/release-notes/24.04/
# https://manpages.ubuntu.com/manpages/noble/en/man8/apparmor_parser.8.html
set -eu
test "${GITHUB_ACTIONS:-}" = true
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test "$(command -v bwrap)" = /usr/bin/bwrap
/usr/bin/bwrap --version

probe_namespaces() {
  /usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/bwrap --unshare-user --unshare-pid --unshare-net \
    --ro-bind / / --proc /proc -- /usr/bin/true
}

if ! probe_namespaces; then
  # Only the distribution binary may construct a sandbox. Add a scoped profile on the
  # disposable runner. Never replace a loaded profile or relax the host-wide restriction.
  test "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns)" = 1
  test "$(/usr/bin/stat -c '%u:%a' /usr/bin/bwrap)" = 0:755
  /usr/bin/sudo -n /usr/sbin/apparmor_parser --add <<'PROFILE'
abi <abi/4.0>,
include <tunables/global>
/usr/bin/bwrap flags=(unconfined) {
  userns,
}
PROFILE
  probe_namespaces
fi

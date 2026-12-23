#!/bin/sh
# GitHub's Ubuntu 24.04 image configures several vendors. Only the Ubuntu archive
# supplies the sandbox tools; PostgreSQL 17 and pgvector come from noble-pgdg.
set -eu

case ${1:-} in
  codebase) set -- ;;
  gate) set -- postgresql-17 postgresql-17-pgvector ;;
  bench) set -- postgresql-17 ;;
  *) echo 'expected gate, bench or codebase' >&2; exit 2 ;;
esac

dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cp /etc/apt/sources.list.d/ubuntu.sources "$dir/ubuntu.sources"
test -s "$dir/ubuntu.sources"
as_root() {
  sudo "$@" -o Dir::Etc::sourcelist=/dev/null -o "Dir::Etc::sourceparts=$dir"
}
# An archive that stops answering keeps apt waiting without an end: on 22 December 2026 it held a job of run
# 51032414070 until its limit, 360 minutes. What reads the network is stopped after 240 seconds, three times the
# longest that this whole step took over 121 jobs (79 s), and asked again, twice. Any other failure is final at once.
fetch() {
  for try in 1 2 3; do
    status=0
    as_root timeout -k 10 240 apt-get "$@" || status=$?
    # 124 when timeout stopped it, 137 when it had to kill it (coreutils, `timeout --help`).
    case "$status" in 124|137) ;; *) return "$status" ;; esac
    echo "the package archive gave no answer in 240 seconds (try $try)" >&2
  done
  return "$status"
}
# dpkg is never stopped halfway: the packages are all here before the first is unpacked.
add() {
  fetch install -y --no-install-recommends --download-only "$@"
  as_root apt-get install -y --no-install-recommends --no-download "$@"
}

fetch update --error-on=any
if [ "$#" -eq 0 ]; then
  add bubblewrap socat ripgrep
  exit
fi
add bubblewrap socat ripgrep postgresql-common

# postgresql-common owns the key at this path, including on prebuilt runners. Keep the Ubuntu stanzas
# for server dependencies and add exactly the PGDG archive under that key.
cat > "$dir/pgdg.sources" <<'PGDG'
Types: deb
URIs: https://apt.postgresql.org/pub/repos/apt
Suites: noble-pgdg
Components: main
Signed-By: /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
PGDG
fetch update --error-on=any
add "$@"

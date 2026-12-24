# account.sh UID STATUS TRIAL [ARG ...]: what the entry `aos` does under this account, one word, or nothing when it cannot
# be known:
#   goes_on       the modes of files bind the account
#   begins_again  Linux exempts it, by two capabilities, and the command TRIAL gave them up
#   refused       the modes do not bind it, and nothing here can change that
#
# This script says what the host tells of the account. What follows from it is proved (rattle/launch_account), and is read
# from the table that the proved program printed: its first line names the cells, in their order, and the answer is what
# follows the first line that begins with them.
#
# STATUS is /proc/self/status, absent outside Linux: this shell reads its own, which holds what `aos` holds. Its line
# `CapEff:` ends with the hexadecimal digit of the first four capabilities, of which CAP_DAC_OVERRIDE (1) and
# CAP_DAC_READ_SEARCH (2) are the exemption: the digit has one of the bits 2 and 4.
# source: capabilities(7) and proc(5), "CapInh, CapPrm, CapEff"; include/uapi/linux/capability.h
superuser=0
[ "$1" != 0 ] || superuser=1
effective=
if [ -r "$2" ]; then
  while read -r name value; do
    [ "$name" != CapEff: ] || effective=$value
  done <"$2"
fi
shift 2
told=1 exempt=0 gives_up=0
case $effective in
  *[2-7a-f])
    exempt=1
    # Tried for an exemption alone: it changes no other answer (`trial_counts_for_an_exemption`).
    "$@" </dev/null >/dev/null 2>&1 && gives_up=1
    ;;
  *[0189]) ;;
  *) told=0 ;;
esac

tab=$(printf '\t')
title=launch${tab}told${tab}exempt${tab}superuser${tab}gives_up${tab}answer
cells=launch$tab$told$tab$exempt$tab$superuser$tab$gives_up$tab
{
  IFS= read -r line
  [ "$line" = "$title" ] || exit
  while IFS= read -r line; do
    case $line in
      "$cells"*)
        printf '%s\n' "${line#"$cells"}"
        exit
        ;;
    esac
  done
} <"${0%/*}/../../rattle/tables/launch_account.tsv"

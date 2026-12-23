# account.sh UID STATUS: whether the modes of files bind a process of this account. The entry `aos` reads the answer:
#   bound    they do
#   exempt   they do not, and Linux says so by two capabilities, which can be taken away
#   unbound  they do not, and nothing here can change it
#
# STATUS is /proc/self/status, absent outside Linux: this shell reads its own, which holds what `aos` holds. Its line
# `CapEff:` ends with the hexadecimal digit of the first four capabilities, of which CAP_DAC_OVERRIDE (1) and
# CAP_DAC_READ_SEARCH (2) are the exemption: the digit has one of the bits 2 and 4.
# source: capabilities(7) and proc(5), "CapInh, CapPrm, CapEff"; include/uapi/linux/capability.h
effective=
if [ -r "$2" ]; then
  while read -r name value; do
    [ "$name" != CapEff: ] || effective=$value
  done <"$2"
fi
case $effective in
  *[2-7a-f]) echo exempt ;;
  *[0189]) echo bound ;;
  *) [ "$1" = 0 ] && echo unbound || echo bound ;;
esac

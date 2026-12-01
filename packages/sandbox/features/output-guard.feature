Feature: the guard of an output channel masks the secrets the host knows and bounds what it gives
  Every byte a session writes on stdout or stderr passes through a guard before the host (docs/design/orchestration-
  fable-5-2.md §14, « Le jeton dans un flux brut »): each secret is replaced by "[redacted]", even when it is cut
  between two chunks, and the bytes are counted before they are given; beyond the bound, nothing more is given.

  # expected because: « l'adaptateur par lequel passent tous les flux le remplace par une marque avant d'écrire le moindre octet »
  Scenario: a secret whole in one chunk is replaced by the mark
    Given an output guard for the secret "tok-0123456789" bounded at 1000 bytes
    When the guard is given "before tok-0123456789 after" and the stream ends
    Then the guard gave "before [redacted] after"

  # expected because: « y compris quand il est coupé entre deux morceaux »: every split of the secret, at each of its offsets, is masked
  Scenario: the secret cut between two chunks at every one of its offsets is masked each time
    Given an output guard for the secret "tok-0123456789" bounded at 1000 bytes
    Then for every offset of "x tok-0123456789 y" that cuts the secret, the guard gives "x [redacted] y"

  # expected because: a secret that arrives one byte at a time is cut at every offset at once
  Scenario: the secret given one byte at a time is masked
    Given an output guard for the secret "tok-0123456789" bounded at 1000 bytes
    When the guard is given "a tok-0123456789 b" one byte at a time and the stream ends
    Then the guard gave "a [redacted] b"

  # expected because: the guard keeps back only what may begin a secret; a beginning that never completes is given at the end, nothing is lost
  Scenario: a beginning of the secret at the end of the stream is given whole
    Given an output guard for the secret "tok-0123456789" bounded at 1000 bytes
    When the guard is given "end tok-0123" and the stream ends
    Then before the end, the guard had given "end "
    And the guard gave "end tok-0123"

  # expected because: a tail that begins a secret, then diverges in the next chunk, is given as it is
  Scenario: a beginning of the secret that diverges in the next chunk is given as it is
    Given an output guard for the secret "tok-0123456789" bounded at 1000 bytes
    When the guard is given "a tok-01", then "2x tok-0123456789" and the stream ends
    Then the guard gave "a tok-012x [redacted]"

  # expected because: two secrets the host knows are both masked; at the same position, the longer is masked whole
  Scenario: two secrets, one the beginning of the other: the longer is masked whole, the shorter alone too
    Given an output guard for the secrets "abcd" and "abcdef" bounded at 1000 bytes
    When the guard is given "1 abcdef 2 abcd 3" and the stream ends
    Then the guard gave "1 [redacted] 2 [redacted] 3"

  # expected because: the secret that starts first is masked whole, whatever the order in which the host knows them
  Scenario: two secrets that overlap: the one that starts first is masked, though the host names it second
    Given an output guard for the secrets "bcd" and "abc" bounded at 1000 bytes
    When the guard is given "abcd" and the stream ends
    Then the guard gave "[redacted]d"

  # expected because: at the same position the longer is masked whole, whatever the order in which the host knows them
  Scenario: two secrets at the same position: the longer is masked whole, though the host names it first
    Given an output guard for the secrets "abcdef" and "abcd" bounded at 1000 bytes
    When the guard is given "1 abcdef 2" and the stream ends
    Then the guard gave "1 [redacted] 2"

  # expected because: a secret that starts later is not masked over one that starts first, however long
  Scenario: a longer secret that starts later does not take the place of the one that starts first
    Given an output guard for the secrets "ab" and "bcde" bounded at 1000 bytes
    When the guard is given "abcde" and the stream ends
    Then the guard gave "[redacted]cde"

  # expected because: the end kept back is one that begins any of the secrets, not all of them
  Scenario: a beginning of the second secret cut between two chunks is kept back, then masked
    Given an output guard for the secrets "xyz" and "tok" bounded at 1000 bytes
    When the guard is given "a to", then "k b" and the stream ends
    Then the guard gave "a [redacted] b"

  # expected because: only what follows a masked secret can be kept back: its own bytes are given once, as the mark
  Scenario: a secret that overlaps itself: what is kept back begins after the masked one
    Given an output guard for the secret "abab" bounded at 1000 bytes
    When the guard is given "ababa", then "b" and the stream ends
    Then the guard gave "[redacted]ab"

  # expected because: « ce qui reste n'est plus donné »: what the guard kept back when it overflowed is not given at the end
  Scenario: the beginning of a secret kept back when the bound is passed is not given at the end
    Given an output guard for the secret "secret" bounded at 3 bytes
    When the guard is given "abcdefse" and the stream ends
    Then the guard gave "abc"
    And the guard has overflowed

  # expected because: a secret repeated back to back is masked each time
  Scenario: a secret repeated back to back is masked twice
    Given an output guard for the secret "tok" bounded at 1000 bytes
    When the guard is given "toktok" and the stream ends
    Then the guard gave "[redacted][redacted]"

  # expected because: an empty secret would match everywhere: it is ignored, and with no secret the bytes pass as they are, even multi-byte characters cut between chunks
  Scenario: with no secret but an empty one, a multi-byte character cut between two chunks passes as it is
    Given an output guard for the secret "" bounded at 1000 bytes
    When the guard is given the bytes of "été" cut after its first byte and the stream ends
    Then the guard gave "été"

  # expected because: « Chaque flux écrit par l'hôte a un plafond d'octets »: exactly the bound is given, and not one byte more
  Scenario: a stream of exactly the bound passes whole and is not cut
    Given an output guard for the secret "tok-0123456789" bounded at 10 bytes
    When the guard is given "0123456789" and the stream ends
    Then the guard gave "0123456789"
    And the guard has not overflowed

  # expected because: « au-delà, l'exécution est arrêtée et rend un refus nommé »: the guard gives the bound and no more, says so, and gives nothing after
  Scenario: one byte beyond the bound: the bound is given, the guard overflows, nothing more is given
    Given an output guard for the secret "tok-0123456789" bounded at 10 bytes
    When the guard is given "01234", then "567890" and the stream ends
    Then the guard gave "0123456789"
    And the guard has overflowed
    When the guard is given "more" and the stream ends
    Then the guard gave "0123456789"

  # expected because: the bytes are counted once masked: the mark counts, never the secret
  Scenario: the bound counts the mark, not the secret it replaces
    Given an output guard for the secret "a-very-long-secret-of-thirty-two" bounded at 12 bytes
    When the guard is given "a-very-long-secret-of-thirty-two!" and the stream ends
    Then the guard gave "[redacted]!"
    And the guard has not overflowed

  # expected because: as a stream, the guard tells its caller once, at the chunk that overflows, so that the session is stopped
  Scenario: the guarded stream tells its caller once that the bound is passed
    Given an output guard for the secret "tok" bounded at 4 bytes
    When the guarded stream reads "ab", "cde" and "fgh"
    Then the guarded stream gave "abcd"
    And the guarded stream told its caller 1 time

  # expected because: the guarded stream gives at its end what the guard kept back
  Scenario: the guarded stream gives at its end the beginning of a secret it kept back
    Given an output guard for the secret "tok-0123456789" bounded at 1000 bytes
    When the guarded stream reads "x tok-01" and "23"
    Then the guarded stream gave "x tok-0123"
    And the guarded stream told its caller 0 times

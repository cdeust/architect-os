Feature: the room of the socket of a sandbox, checked by the entry of the scripts that start one, before any payload
  srt listens on a Unix socket of the `tmp` folder of a sandbox, `<TMPDIR>/aos-sb/s-XXXXXX/tmp`, plus 24 bytes; a socket
  path holds 103 bytes on macOS. The entry of the scripts that start a sandbox (packages/sandbox/require-sandbox-room.mjs)
  predicts that folder from the temporary folder of its run, at its real path, and refuses with the code alone and exit
  2 when the socket would not fit: the start of a sandbox would refuse it later (sandboxes-parent.feature). `aos` gives a
  run `TMPDIR=<root>/run/<run>/tmp`, so a root of 43 bytes leaves room and one of 44 does not; a letter outside ASCII
  counts for its bytes.

  Scenario Outline: under the root "<root>", the socket of a sandbox of a run <room>
    Then the socket room of the run "rAbc123" of the root "<root>" is "<room>"

    Examples:
      | root                                         | room     |
      | /mnt/aos/0123456789012345678901234567890123  | fits     |
      | /mnt/aos/01234567890123456789012345678901234 | too long |
      | /mnt/aøs/012345678901234567890123456789012   | fits     |
      | /mnt/aøs/0123456789012345678901234567890123  | too long |

  Scenario: under a real temporary folder of 59 bytes, the check prints nothing and lets the command go on
    Given a real temporary folder of 59 bytes for the socket room check
    When the socket room check runs with that temporary folder
    Then the socket room check printed nothing and did not exit

  Scenario: under a real temporary folder of 60 bytes, the check refuses by its code alone, with exit 2
    Given a real temporary folder of 60 bytes for the socket room check
    When the socket room check runs with that temporary folder
    Then the socket room check wrote "aos: RUNTIME_ROOT_TOO_LONG" alone on stderr and exited 2

  Scenario: a short link to a real temporary folder of 60 bytes is measured at its real path, and refused
    Given a real temporary folder of 60 bytes for the socket room check, reached through a short link
    When the socket room check runs with that temporary folder
    Then the socket room check wrote "aos: RUNTIME_ROOT_TOO_LONG" alone on stderr and exited 2

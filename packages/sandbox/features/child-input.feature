Feature: the one way a synchronous launch is given its input (journal, §417)
  withInput gives a program its input as a file that has lost its name before a byte is written in it. A synchronous
  launch of Node sends the option `input` through a socket, and on macOS an input longer than 65536 bytes can leave the
  program and Node waiting for each other for ever.

  Scenario Outline: the program reads the bytes it was given, whole and from the first one: <input>
    When a program is given <input> as its input
    Then the program read exactly these bytes

    Examples:
      | input                                |
      | a text of 1 byte                     |
      | a text of 65536 bytes                |
      | a text of 65537 bytes                |
      | a text of 3000000 bytes              |
      | a text with accents                  |
      | bytes that are not UTF-8             |

  Scenario: a file that takes its bytes a thousand at a time holds them all, in order
    Given the file of the input takes at most 1000 bytes at a time
    When a program is given a text of 65537 bytes as its input
    Then the program read exactly these bytes

  Scenario: the program reads a file of the account alone, which has no name
    When a program is given a text of 65537 bytes as its input
    Then its input was a regular file of mode 600 without a name
    And no byte of the input was written while the file had a name
    And no file is left in the temporary directory
    And the descriptor of the input is closed

  Scenario Outline: <input> is no file: the program finds its input ended at once
    When a program is given <input> as its input
    Then the launch was given "ignore"
    And the program read exactly these bytes

    Examples:
      | input         |
      | no input      |
      | an empty text |

  Scenario: a launch that throws leaves neither a file nor an open descriptor, and its error is the one the caller sees
    When a launch given a text of 1 byte throws "LAUNCH_REFUSED"
    Then the caller of the launch sees "LAUNCH_REFUSED"
    And the descriptor of the input is closed
    And no file is left in the temporary directory

  Rule: an input that cannot be written starts nothing, and is answered as a program that cannot be started

    Scenario: the temporary directory does not exist
      Given the temporary directory of the input does not exist
      When a program is given a text of 1 byte as its input
      Then no program was started: no status, no output, and the error "ENOENT"

    Scenario: the volume is full
      Given the file of the input takes no byte, for the volume is full
      When a program is given a text of 1 byte as its input
      Then no program was started: no status, no output, and the error "ENOSPC"
      And no file is left in the temporary directory
      And the descriptors of this process are as many as before

    Scenario: a link waits under the name of the file
      Given a link to another file waits under the name of the input
      When a program is given a text of 1 byte as its input
      Then no program was started: no status, no output, and the error "EEXIST"
      And the other file is as it was
      And the descriptors of this process are as many as before

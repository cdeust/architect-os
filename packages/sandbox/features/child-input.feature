Feature: the one way a synchronous launch is given its input (journal, §417)
  withInput gives a program its input as a file whose name is gone before the program starts. A synchronous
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
      | a text of 1048576 bytes              |
      | a text with accents                  |
      | bytes that are not UTF-8             |

  Scenario: the program reads a file without a name, and cannot write it
    When a program is given a text of 65537 bytes as its input
    Then its input was a regular file without a name, opened to be read
    And no file is left in the temporary directory

  Scenario Outline: <input> is no stream to read: the program finds its input ended at once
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

  Scenario: a program that ended leaves no open descriptor
    When a program is given a text of 1 byte as its input
    Then the descriptor of the input is closed

  Scenario: an input that cannot be written starts nothing, and the error says which directory could not be made
    Given the temporary directory of the input does not exist
    When a program is given a text of 1 byte as its input
    Then no program was started, for the call "mkdtemp" failed with "ENOENT"

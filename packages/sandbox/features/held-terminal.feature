Feature: a gate takes all a terminal holds before it asks, and gives it back its mode
  A terminal in its usual mode gives one line per read, and a stream cannot say when it holds nothing more. Before a
  gate asks, the host makes the terminal raw, takes what it holds through a descriptor that does not wait until it
  says it holds nothing (`EAGAIN`), then gives the terminal back the mode it had (journal §333). The scenarios on a
  real pseudo-terminal are in features/integration/gate-typeahead.feature.

  Scenario Outline: one take gives the count of bytes read, 0 once the terminal holds nothing, and any other failure as it is: <read>
    When what the terminal holds is taken through a read that <read>
    Then the take gives "<taken>"

    Examples:
      | read              | taken |
      | reads 5 bytes     | 5     |
      | fails with EAGAIN | 0     |
      | fails with EIO    | EIO   |

  Scenario Outline: the terminal behind a stream decides how what it holds is taken: <stream>
    When the gate asks how to take what the terminal behind <stream> holds
    Then the take behind the stream is "<answer>"

    Examples:
      | stream                                         | answer                                                   |
      | a stream that is no terminal                   | GATE_TERMINAL_UNREADABLE: the input is no terminal       |
      | a stream that says what it holds               | its own take                                             |
      | a terminal stream read through descriptor 0    | a take through its descriptor                            |
      | a terminal stream without a handle             | GATE_TERMINAL_UNREADABLE: the terminal has no descriptor |
      | a terminal stream whose descriptor is -1       | GATE_TERMINAL_UNREADABLE: the terminal has no descriptor |
      | a terminal stream read through descriptor 9999 | EBADF                                                    |

  Scenario Outline: the terminal is raw while what it holds is taken, then back in the mode it had: <mode>
    Given a terminal in its <mode> mode that holds 3 bytes
    When the gate drops what it holds
    Then the terminal was set raw, then back to its <mode> mode, after 2 takes

    Examples:
      | mode  |
      | usual |
      | raw   |

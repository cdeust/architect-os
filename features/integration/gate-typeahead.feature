Feature: the gate of a decision on a real terminal answers only to what is typed after it asks
  A terminal in its usual mode gives one line per read, so dropping what the stream holds drops one line typed ahead
  at most. The gate makes the terminal raw, takes all it holds through the descriptor libuv reads it by, which does
  not wait, until it says it holds nothing (`EAGAIN`), then gives it back its mode (journal §333). These scenarios
  play it on a pseudo-terminal of the system (Python `pty`, features/scripts/gate-pty.py, which types each text and
  waits for its echo): `+` parts the texts typed one after another. A system without a pseudo-terminal refuses by
  GATE_PTY_UNAVAILABLE, never a silent pass.

  Scenario Outline: what the terminal held when the gate asked is dropped: <case>
    When the gate reads a decision on a pseudo-terminal, "<before>" typed before it asks and "<after>" after
    Then the decision is "<decision>" after asking again <again> times, the terminal back in the modes it had

    Examples:
      | case                               | before            | after      | decision | again |
      | one line                           | accept\n          | stop\n     | stop     | 0     |
      | two lines, accept the last         | 1\n+accept\n      | stop\n     | stop     | 0     |
      | three lines, accept the last       | 1\n+2\n+accept\n  | stop\n     | stop     | 0     |
      | two lines, no accept               | 1\n+later\n       | accept\n   | accept   | 0     |
      | three lines, no accept             | x\n+y\n+z\n       | accept\n   | accept   | 0     |
      | an empty line                      | \n                | later\n    | later    | 0     |
      | a word begun, ended after it asks  | acc               | ept\n      | ept      | 0     |
      | nothing, an empty line after       |                   | \n+stop\n  | stop     | 1     |
      | nothing, a word after              |                   | later\n    | later    | 0     |

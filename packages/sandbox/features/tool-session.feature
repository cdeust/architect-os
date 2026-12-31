Feature: One sandbox holds the tools of a session, from its first call to its last
  The host gives a call to the program in the sandbox and reads one line back. That line is text for the model: the host
  decides nothing from it. A command of the session can end the program or write in its place, so a line that does not
  answer the call ends the session.

  Scenario: The sandbox of a session is the one of a client, without its credential
    Then a session with tools starts one sandbox of its profile and ends it with its last call

  Scenario: A text goes to the tools and comes back whole, whatever ends a line in it and wherever its bytes are cut
    Then a session with tools writes, reads, edits and prints a text that holds every line end of Unicode, byte by byte

  Scenario Outline: A sandbox that stops answering ends the session
    Then a session with tools is lost when its sandbox "<event>"

    Examples:
      | event                          |
      | ends                           |
      | answers another call           |
      | answers twice                  |
      | adds a field                   |
      | writes what is no JSON         |
      | writes a line past its bound   |
      | outlives the session           |

  Scenario: No sandbox, no session
    Then a session with tools gives the refusal of a sandbox that does not start, and plays nothing

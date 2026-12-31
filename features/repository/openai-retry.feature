Feature: A passing failure costs the request it cut, not the session that asked for it
  A session on the OpenAI host holds dozens of requests, each one paid. The network or a server can cut one before its
  answer is whole: it is sent again, on a new reservation, and the one it had is closed with an unknown usage. A 429 and
  any other refusal stay final. No number of attempts is chosen: the turn, its session and the declaration end them.

  Scenario: A cut request is closed with an unknown usage, then sent again on its own reservation
    Then a cut request on the OpenAI host passes the "resent" trial

  Scenario: A refusal, a bad certificate or an unknown failure is final
    Then a cut request on the OpenAI host passes the "definitive" trial

  Scenario: The identity and the count are asked again without a reservation
    Then a cut request on the OpenAI host passes the "free" trial

  Scenario: The turn, the declaration or a limit met by another request ends the attempts
    Then a cut request on the OpenAI host passes the "endings" trial

  Scenario: The wait is the one the server asks for, or else one that doubles
    Then a cut request on the OpenAI host passes the "waits" trial

  Scenario: A tool call that came whole before the cut runs no command
    Then a cut request on the OpenAI host passes the "session" trial

  Scenario: The clients of the host name a connection that is really lost
    Then a cut request on the OpenAI host passes the "connections" trial

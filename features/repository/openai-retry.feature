Feature: A passing failure costs the request it cut, not the session that asked for it
  A session on the OpenAI host holds dozens of requests, each one paid. The network or a server can cut one before its
  answer is whole, or OpenAI can refuse it for its rate: it is sent again, on a new reservation, and the one it had is
  closed with an unknown usage, or with the one that came with the failure. A limit of the account and any other refusal
  are final. No number of attempts is chosen: the turn, its session and the declaration end them.

  Scenario: A cut request is closed with an unknown usage, then sent again on its own reservation
    Then a cut request on the OpenAI host passes the "resent" trial

  Scenario: A passing failure announced in an open stream, or a stream closed before its final event, is a cut too
    Then an open stream on the OpenAI host passes the "announced" trial

  Scenario: An answer that came whole before its connection was lost is kept, and paid once
    Then an open stream on the OpenAI host passes the "whole" trial

  Scenario: A server that says nothing for five minutes is given up once, then waited for until the turn ends
    Then an open stream on the OpenAI host passes the "mute" trial

  Scenario: Any other reason given in an open stream is final, and a limit of the account there ends the host
    Then an open stream on the OpenAI host passes the "final" trial

  Scenario: A limit on the rate passes, and its request is sent again
    Then a cut request on the OpenAI host passes the "rates" trial

  Scenario: An empty credit and any other limit of the account end the host at the first refusal
    Then a cut request on the OpenAI host passes the "lasting" trial

  Scenario: After a limit without a reason, the API must serve a count before a model is asked again
    Then a cut request on the OpenAI host passes the "unexplained" trial

  Scenario: A refusal, a bad certificate or an unknown failure is final
    Then a cut request on the OpenAI host passes the "definitive" trial

  Scenario: The identity and the count are asked again without a reservation, and nothing is sent with an old token
    Then a cut request on the OpenAI host passes the "free" trial

  Scenario: The turn, the declaration or a limit met by another request ends the attempts
    Then a cut request on the OpenAI host passes the "endings" trial

  Scenario: The wait is the one the server asks for, and never less than one that doubles
    Then a cut request on the OpenAI host passes the "waits" trial

  Scenario: A tool call that came whole before the cut runs no command
    Then a cut request on the OpenAI host passes the "session" trial

  Scenario: The clients of the host name a connection that is really lost
    Then a cut request on the OpenAI host passes the "connections" trial

Feature: The host waits for a model that thinks in silence
  A model may send nothing for longer than five minutes, before its answer or in the middle of it. Node's own client then
  gives up. The call to the model waits; the end of the session and the withdrawal of its right to call end it.

  Scenario Outline: An answer that follows a long silence <where> reaches the guest
    Given a model provider that is silent <where> longer than Node's own client waits
    When the host relays a call of the guest to that provider
    Then the guest gets the whole answer and the call is recorded as "completed"

    Examples:
      | where                    |
      | before its answer        |
      | in the middle of its answer |

  Scenario Outline: A silent call ends with <end>
    Given a model provider that never says anything
    When the host relays a call of the guest to that provider until <end>
    Then the call is refused with "RESPONSES_STREAM" and its connection is closed

    Examples:
      | end                        |
      | the withdrawal of the right |
      | the time of the session    |

  Scenario Outline: The call goes to the model provider alone, and <case> is no answer
    Given a model provider that gives <case>
    When the host relays a call of the guest to that provider
    Then the call is refused with "RESPONSES_STREAM" and its connection is closed

    Examples:
      | case                              |
      | a redirection to another address  |
      | an answer that has no body        |
      | an answer cut before its end      |
      | the certificate of another host   |

  Scenario: The provider gets the request of the guest and the credential of the host
    Given a model provider that answers at once
    When the host relays a call of the guest to that provider
    Then the provider got the request of the guest, the credential of the host and a connection that is kept alive

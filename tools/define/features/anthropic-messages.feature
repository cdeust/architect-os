Feature: Hosted Spec dispatches a single federated Messages turn through the host

  The transport and credential issuer are offline doubles. The driver, its journal and the proxy are real.

  Scenario Outline: The native reply identifies the served model and message
    Then a hosted turn with "<effort>" effort returns the assistant text and its receipt

    Examples:
      | effort |
      | none   |
      | high   |

  Scenario: Only the named federated account and its selected route may spend a turn
    Then an unauthorized hosted turn never reaches the token issuer

  Scenario: The host selects positive, finite limits supported by its timer
    Then the hosted dispatcher checks both operator limits

  Scenario: The host checks the serialized request size before issuing a token
    Then the Messages request obeys the Spec byte limit

  Scenario: One timeout covers token acquisition and dispatch
    Then expiry during token acquisition prevents the Messages request

  Scenario Outline: Failures are final and reveal no upstream diagnostic
    Then a hosted turn with "<fault>" is refused after <requests> Messages requests

    Examples:
      | fault              | requests |
      | issuer error       | 0        |
      | empty token        | 0        |
      | malformed token    | 0        |
      | token prefix       | 0        |
      | token suffix       | 0        |
      | non-ASCII token    | 0        |
      | transport error    | 1        |
      | unauthorized       | 1        |
      | rate limit         | 1        |
      | overloaded         | 1        |
      | cancel error       | 1        |
      | missing body       | 1        |
      | missing error body | 1        |
      | malformed JSON     | 1        |
      | wrong type         | 1        |
      | wrong role         | 1        |
      | missing message ID | 1        |
      | invalid message ID | 1        |
      | other model        | 1        |
      | missing usage      | 1        |
      | negative usage     | 1        |
      | fractional usage   | 1        |
      | excess usage       | 1        |
      | truncation         | 1        |
      | refusal            | 1        |
      | tool block         | 1        |
      | empty content      | 1        |
      | blank text         | 1        |

  Scenario Outline: Hosted Define reserves one turn before the call, even on failure
    Then the shared hosted account stops the reviewer after one "<outcome>" draft

    Examples:
      | outcome |
      | served  |
      | denied  |

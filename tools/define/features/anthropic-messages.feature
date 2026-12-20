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

  Scenario: A deadline while cancelling a denied request preserves the observed status
    Then a rate limit is reported even if cancelling the body reaches the deadline

  Scenario: Public errors are unchanged without a diagnostic observer
    Then an unobserved rejection exposes only the Messages refusal

  Scenario: Every dispatched request retains its own position across redrafts and parallel judges
    Then hosted usage distinguishes a repeated draft ID and two concurrent judges

  Scenario: An audited dispatcher requires the driver's coordinates before any request
    Then a hosted turn without audit coordinates cannot spend a token

  Scenario Outline: Failures are final and reveal no upstream diagnostic
    Then a hosted turn with "<fault>" is refused after <requests> Messages requests as "<reason>"

    Examples:
      | fault              | requests | reason           |
      | issuer error       | 0        | credential       |
      | empty token        | 0        | credential       |
      | malformed token    | 0        | credential       |
      | token prefix       | 0        | credential       |
      | token suffix       | 0        | credential       |
      | non-ASCII token    | 0        | credential       |
      | transport error    | 1        | transport        |
      | unauthorized       | 1        | http_401         |
      | rate limit         | 1        | http_429         |
      | overloaded         | 1        | http_529         |
      | cancel error       | 1        | http_other       |
      | missing body       | 1        | response_body    |
      | missing error body | 1        | http_401         |
      | malformed JSON     | 1        | response_json    |
      | wrong type         | 1        | response_shape   |
      | wrong role         | 1        | response_shape   |
      | missing message ID | 1        | response_shape   |
      | invalid message ID | 1        | response_shape   |
      | other model        | 1        | model_mismatch   |
      | missing usage      | 1        | response_shape   |
      | negative usage     | 1        | response_shape   |
      | fractional usage   | 1        | response_shape   |
      | excess usage       | 1        | usage_over_limit |
      | truncation         | 1        | max_tokens       |
      | refusal            | 1        | refusal          |
      | tool block         | 1        | response_shape   |
      | empty content      | 1        | empty_text       |
      | blank text         | 1        | empty_text       |
      | status 400         | 1        | http_400         |
      | status 403         | 1        | http_403         |
      | status 404         | 1        | http_404         |
      | status 413         | 1        | http_413         |
      | status 500         | 1        | http_500         |
      | status 504         | 1        | http_504         |
      | unknown stop       | 1        | other_stop       |
      | missing stop       | 1        | response_shape   |
      | null stop          | 1        | response_shape   |
      | broken stream      | 1        | response_body    |

  Scenario Outline: Hosted Define reserves one turn before the call, even on failure
    Then the shared hosted account stops the reviewer after one "<outcome>" draft

    Examples:
      | outcome |
      | served  |
      | denied  |

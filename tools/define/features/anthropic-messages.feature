Feature: Hosted Spec dispatches a single federated Messages turn through the host

  The transport and credential issuer are offline doubles. The driver, its journal and the proxy are real.

  Scenario Outline: The native reply identifies the served model and message
    Then a hosted turn for "<invocation>" with "<effort>" effort returns the assistant text and its receipt

    Examples:
      | invocation               | effort |
      | section_generate_testing | none   |
      | section_generate_testing | high   |
      | self_check_judge_1       | none   |
      | spec_plan_draft_1        | high   |
      | spec_plan_review_1       | high   |

  Scenario: Each role uses its own advertised capacity throughout a session
    Then repeated planning turns use the selected model capacity and accept complete replies above the old allowance

  Scenario Outline: Unknown model capacity stops the turn before generation
    Then model metadata with "<fault>" prevents generation with "<reason>"

    Examples:
      | fault        | reason         |
      | unavailable  | http_403       |
      | bad lookup   | http_400_models |
      | no body      | model_capacity |
      | invalid JSON | model_capacity |
      | wrong type   | model_capacity |
      | other model  | model_capacity |
      | missing      | model_capacity |
      | null         | model_capacity |
      | zero         | model_capacity |
      | negative     | model_capacity |
      | fractional   | model_capacity |
      | unsafe       | model_capacity |

  Scenario: Only the named federated account and its selected route may spend a turn
    Then an unauthorized hosted turn never reaches the token issuer

  Scenario: The host selects a positive finite deadline supported by its timer
    Then the hosted dispatcher checks the operator deadline

  Scenario: The host checks size before authentication and again before generation
    Then the Messages request obeys the Spec byte limit

  Scenario: One timeout covers token acquisition and dispatch
    Then expiry during token acquisition prevents the Messages request

  Scenario Outline: Only fixed codes distinguish bad requests during generation
    Then a Messages bad request with "<detail>" reports only "<code>"

    Examples:
      | detail         | code                     |
      | organization   | http_400_account         |
      | workspace      | http_400_account         |
      | credit         | http_400_account         |
      | long prompt    | http_400_prompt_length   |
      | other          | http_400_invalid_request |
      | quoted reason  | http_400_invalid_request |
      | wrong envelope | http_400                 |
      | wrong type     | http_400                 |
      | missing text   | http_400                 |
      | oversized      | http_400                 |
      | invalid JSON   | http_400                 |
      | broken stream  | http_400                 |
      | missing body   | http_400                 |
      | deadline       | http_400                 |

  Scenario: A deadline while cancelling a denied request preserves the observed status
    Then a rate limit is reported even if cancelling the body reaches the deadline

  Scenario: Public errors are unchanged without a diagnostic observer
    Then an unobserved rejection exposes only the Messages refusal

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
      | no start           | 1        | response_shape   |
      | no block start     | 1        | response_shape   |
      | no block stop      | 1        | response_shape   |
      | wrong index        | 1        | response_shape   |
      | no final delta     | 1        | response_shape   |
      | no message stop    | 1        | response_shape   |
      | duplicate stop     | 1        | response_shape   |
      | stream error       | 1        | response_shape   |
      | malformed field    | 1        | response_shape   |
      | mismatched event   | 1        | response_shape   |
      | wrong start        | 1        | response_shape   |
      | wrong block start  | 1        | response_shape   |
      | wrong delta event  | 1        | response_shape   |
      | wrong thought type | 1        | response_shape   |
      | late delta         | 1        | response_shape   |
      | open final block   | 1        | response_shape   |
      | redacted delta     | 1        | response_shape   |
      | broken stream      | 1        | response_body    |

  Scenario Outline: Hosted Define reserves one turn before the call, even on failure
    Then the shared hosted account stops the reviewer after one "<outcome>" draft

    Examples:
      | outcome |
      | served  |
      | denied  |

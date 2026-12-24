Feature: The dispatcher of Spec's model requests

  The port through which the planning host spends a model turn: `authorize` before a batch, `invoke` for one request.
  Two local adapters, as for the Builder port (packages/sandbox/features/builder.feature): recorded answers in memory, and
  Claude sessions through `spec.json`, here over a session that replays committed streams: those of
  packages/sandbox/fixtures, and those the real specimen replays recorded under srt behind the host auth proxy
  (packages/sandbox/specimens/evidence). No subscription. Each adapter is made for the billing of the host, the one
  its Claude mode pays (`hostBilling`), and serves only the accounts billed so (journal 283).
  A hosted job uses the Claude adapter too, billed on the subscription (journal 420).

  Scenario Outline: The <adapter> dispatcher answers with the model and the session the session names
    Given the "<adapter>" dispatcher whose session answers "Done: two files changed." by "claude-sonnet-5-5" in session "sess-0001"
    When it answers a request for "<requested>" on the Claude account "owner"
    Then the reply is "Done: two files changed." from anthropic "claude-sonnet-5-5" on account "owner" by subscription in session "sess-0001"

    Examples:
      | adapter | requested         |
      | memory  | claude-sonnet-5-5 |
      | Claude  | claude-sonnet-5-5 |
      | memory  | claude-opus-5-5   |
      | Claude  | claude-opus-5-5   |

  Scenario Outline: The Claude dispatcher reads the served model and the session of a real session: <evidence>
    Given the Claude dispatcher over the stream of the committed replay "<evidence>"
    When it answers a request for "<model>" on the Claude account "owner"
    Then the reply is the replay's result from anthropic "<model>" in the replay's one session

    Examples:
      | evidence                                         | model             |
      | r5VEcuu.review-anchor.claude-opus-5-5.json       | claude-opus-5-5   |
      | r252tQQ.build-anchor.claude-sonnet-5-5.json      | claude-sonnet-5-5 |
      | rXLHvdf.scout-anchor.claude-sonnet-5-5.json      | claude-sonnet-5-5 |
      | rJEQkQ3.fresh-anchor.claude-sonnet-5-5.json      | claude-sonnet-5-5 |

  Scenario Outline: The <adapter> dispatcher serves only a Claude subscription account
    Given the "<adapter>" dispatcher whose session answers "Done: two files changed." by "claude-sonnet-5-5" in session "sess-0001"
    Then it authorizes the provider "anthropic" and not the provider "openai"
    And it refuses a request on an OpenAI account with "SPEC_PROVIDER_UNSUPPORTED" before any session

    Examples:
      | adapter |
      | memory  |
      | Claude  |

  Scenario Outline: The <adapter> dispatcher of a host billed <host> serves only the accounts billed so
    Given the "<adapter>" dispatcher of a host billed "<host>" whose session answers "Done: two files changed." by "claude-sonnet-5-5" in session "sess-0001"
    When it answers a request for "claude-sonnet-5-5" on an account billed "<host>"
    Then the reply is billed "<host>"
    And it authorizes an account billed "<host>" and not one billed "<other>"
    And it refuses a request on an account billed "<other>" with "SPEC_BILLING_MISMATCH" before any session

    Examples:
      | adapter | host         | other        |
      | memory  | subscription | api-key      |
      | Claude  | subscription | api-key      |
      | memory  | api-key      | subscription |
      | Claude  | api-key      | subscription |

  Scenario: The memory dispatcher refuses a request when no answer is left
    Given the "memory" dispatcher whose session answers "Done: two files changed." by "claude-sonnet-5-5" in session "sess-0001"
    When it answers a request for "claude-sonnet-5-5" on the Claude account "owner"
    Then the next request is refused with "SPEC_SESSION_REFUSED"

  Scenario Outline: A Claude session is one spec.json session, the model and effort of the request, its prompt on stdin
    Given the "Claude" dispatcher whose session answers "Done: two files changed." by "claude-sonnet-5-5" in session "sess-0001"
    When it answers a request for "claude-sonnet-5-5" with effort "<effort>" within the operator's 900 seconds
    Then the session was "spec.json" with "<argv>", the prompt on stdin, for 900 seconds

    Examples:
      | effort | argv                                                                           |
      | none   | -p --verbose --output-format stream-json --model claude-sonnet-5-5               |
      | high   | -p --verbose --output-format stream-json --model claude-sonnet-5-5 --effort high |

  Scenario Outline: A Claude session that did not serve the request cleanly is refused: <streams> <ending>
    Given a Claude session that writes the committed "<streams>" and ends with "<ending>"
    When it answers a request for "claude-opus-5-5" on the Claude account "owner"
    Then the request is refused with "<code>"

    Examples:
      | streams                            | ending              | code                         |
      | session.jsonl                      | the exit code 1     | SPEC_SESSION_REFUSED         |
      | session.jsonl                      | the limit           | SPEC_SESSION_REFUSED         |
      | session-killed.jsonl               | the exit code 0     | SPEC_SESSION_REFUSED         |
      | result-error.jsonl                 | the exit code 0     | SPEC_SESSION_REFUSED         |
      | no-assistant.jsonl                 | the exit code 0     | SPEC_SERVED_MODEL_UNOBSERVED |
      | structured.jsonl session.jsonl     | the exit code 0     | SPEC_SERVED_MODEL_UNOBSERVED |
      | review-sonnet.jsonl                | the exit code 0     | SPEC_SESSION_UNOBSERVED      |
      | session-killed.jsonl session.jsonl | the exit code 0     | SPEC_SESSION_UNOBSERVED      |

  # expected because: « Les commandes qui échouent à cause de l'amont (préflight, plan:spec, dispatcher) nomment cette raison dans leur refus » (journal 284) : de bout en bout, le dispatcher, la session réelle de l'outil, le proxy réel, l'amont simulé ; le code de refus reste seul, la raison va à l'opérateur
  Scenario: End to end, a session the account refuses for credit is refused by its code alone, and its stderr names the reason to the operator
    Given the Claude dispatcher of a host billed "api-key" over a real code tool session and the real auth proxy, whose upstream refuses every request for credit, and whose session posts one request then exits with 1
    When it answers a request on the Claude account billed "api-key"
    Then the request is refused with "SPEC_SESSION_REFUSED" alone, its session posted once and the proxy answered 400
    And the stderr of its session is the line 'architect-os auth proxy: 1 answer of this session refused; the last: 400 invalid_request_error "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits." request-id req_011CSHoEeqs5C35K2UUqR7Fy'
    And the usage journal of its session holds neither the prompt nor a key
    And the caller of the session is told the line of the journal

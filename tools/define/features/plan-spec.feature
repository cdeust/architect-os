Feature: npm run plan:spec drives Spec planning through the dispatcher port

  The command runs over the stand-in Spec bundle of the planning transport scenarios and the in-memory dispatcher;
  the entry gives it the Claude dispatcher. The stand-in asks its draft of an OpenAI route, which the dispatcher does
  not serve: the run ends as the producer decides, without a model turn. A reviewed run is resumed from a journal the
  host itself wrote through the recovery harness of spec-host-recovery; a reviewed run from the start is proven against
  the real Spec bundle only (docs/define.md, Drive Spec planning).

  Scenario: The operator corrects a material constraint and accepts only the resulting Define input
    Given a bound run for the runtime entry check
    Then the corrected private intent starts once, resumes unchanged and refuses a later edit

  Scenario Outline: An unaccepted input never starts Define
    Given a bound run for the runtime entry check
    Then the planning host refuses intent case "<case>" before start with "<reason>"

    Examples:
      | case                   | reason                           |
      | terminal missing       | SPEC_INTENT_TERMINAL_REQUIRED    |
      | output redirected      | SPEC_INTENT_TERMINAL_REQUIRED    |
      | input redirected       | SPEC_INTENT_TERMINAL_REQUIRED    |
      | declined               | SPEC_INTENT_DECLINED             |
      | old producer           | SPEC_ACCEPTED_INTENT_UNAVAILABLE |
      | changed before display | SPEC_INTENT_CHANGED              |
      | changed during display | SPEC_INTENT_CHANGED              |
      | changed request        | SPEC_INTENT_CHANGED              |
      | relative source        | SPEC_REQUEST_INVALID             |
      | missing source         | SPEC_INTENT_CHANGED              |

  Scenario: A run that does not end reviewed prints the producer's outcome and exits 1
    Given a bound run for the runtime entry check
    When the operator runs plan:spec "start" on the stand-in request
    Then plan:spec exits with 1 and prints the "needs_attention" outcome "fixture complete"
    And the dispatcher was made for the operator's 600 seconds and was asked no model turn

  Scenario: A run ends with the cost of the answers it was given, at the public API price, never an invoice
    Given a bound run for the runtime entry check
    And the answers of the run append to the usage journal while it runs
    When the operator runs plan:spec "start" on the stand-in request
    Then plan:spec exits with 1 and prints the "needs_attention" outcome "fixture complete"
    And the standard error ends with the cost "0.0153 to 0.0181" of 2 answers, and "0.0153 to 0.0181" of 2 for the planning, unpriced "claude-haiku-5-5 x1"

  Scenario: Each command of a planning adds its cost to the planning so far, a second start of the session included
    Given a bound run for the runtime entry check
    And the answers of the run append to the usage journal while it runs
    When the operator runs plan:spec "start" on the stand-in request
    And the operator runs plan:spec "start" on the stand-in request
    Then the standard error ends with the cost "0.0000" of 0 answers, and "0.0153 to 0.0181" of 2 for the planning, unpriced "claude-haiku-5-5 x1"

  Scenario: A cost the host cannot read is named after the outcome, which keeps its exit code
    Given a bound run for the runtime entry check
    And the usage journal cannot be read
    When the operator runs plan:spec "start" on the stand-in request
    Then the standard error ends with the named cost unavailable, after the outcome
    And plan:spec exits with 1 and prints the "needs_attention" outcome "fixture complete" before the named cost

  Scenario: A model name in the usage journal never writes to the operator's terminal
    Given a bound run for the runtime entry check
    And a usage line whose model would write to the terminal is among the answers of the run
    When the operator runs plan:spec "start" on the stand-in request
    Then plan:spec exits with 1 and prints the "needs_attention" outcome "fixture complete"
    And the standard error holds no control character and no line but the host's

  Scenario: A session name the host refuses writes nothing, and the session it names stays usable
    Given a bound run for the runtime entry check
    And the cost of the planning is kept in the runtime, as the entry keeps it
    When the operator runs plan:spec "start" for the session "stand-in/.lease-9"
    Then plan:spec refuses with "SPEC_SESSION_INVALID" alone, and writes nothing under the runtime
    When the operator runs plan:spec "start" on the stand-in request
    Then plan:spec exits with 1 and prints the "needs_attention" outcome "fixture complete"

  Scenario: An unknown Claude mode of the host is refused by name before any model turn
    Given a bound run for the runtime entry check
    And the dispatcher is billed as the Claude mode of the host, as the entry makes it
    When the operator runs plan:spec "start" under the Claude mode "bogus"
    Then plan:spec refuses with "SPEC_CLAUDE_AUTH_INVALID" alone, and writes nothing under the runtime

  Scenario: A resume of a reviewed run prints the outcome and the paths of its two files without the producer
    Given a bound run for the runtime entry check
    And a planning session whose host journal holds a run the producer passed
    When the operator resumes that planning session with plan:spec
    Then plan:spec exits with 0 and prints the reviewed outcome with the paths of define.json and reviewed-plan.json

  Scenario Outline: plan:spec refuses by name before any model turn: <case>
    Given a bound run for the runtime entry check
    When the operator runs plan:spec with "<case>"
    Then plan:spec exits with <code>, prints nothing and names "<message>"

    Examples:
      | case                       | code | message                                                                                        |
      | an older producer          | 2    | SPEC_POLICY_UNAVAILABLE                                                                        |
      | a string policy input      | 2    | SPEC_POLICY_UNAVAILABLE                                                                        |
      | a missing policy target    | 2    | SPEC_POLICY_CHANGED                                                                            |
      | no argument                | 2    | usage: plan:spec <start\|resume> <session> <prd-gen-plugin-root> <request.json> [answer.json] |
      | an unknown mode            | 2    | usage: plan:spec <start\|resume> <session> <prd-gen-plugin-root> <request.json> [answer.json] |
      | an empty session name      | 2    | usage: plan:spec <start\|resume> <session> <prd-gen-plugin-root> <request.json> [answer.json] |
      | an empty plugin root       | 2    | usage: plan:spec <start\|resume> <session> <prd-gen-plugin-root> <request.json> [answer.json] |
      | no request                 | 2    | usage: plan:spec <start\|resume> <session> <prd-gen-plugin-root> <request.json> [answer.json] |
      | an extra argument          | 2    | usage: plan:spec <start\|resume> <session> <prd-gen-plugin-root> <request.json> [answer.json] |
      | a missing request file     | 2    | SPEC_REQUEST_INVALID                                                                           |
      | a request that is not JSON | 2    | SPEC_REQUEST_INVALID                                                                           |
      | a request of another shape | 2    | SPEC_REQUEST_INVALID                                                                           |
      | an answer of another shape | 2    | SPEC_REQUEST_INVALID                                                                           |
      | a substituted bundle       | 2    | SPEC_BUNDLE_MISMATCH                                                                           |
      | a request paid by API key  | 2    | SPEC_BILLING_MISMATCH                                                                          |
      | a resume without a journal | 2    | SPEC_RUN_JOURNAL_MISMATCH                                                                      |
      | no admitted run            | 2    | RUNTIME_ENTRY_REQUIRED                                                                         |
      | a bundle that exits        | 3    | SPEC_PLANNING_FAILED                                                                           |

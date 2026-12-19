Feature: npm run plan:spec drives Spec planning through the dispatcher port

  The command runs over the stand-in Spec bundle of the planning transport scenarios and the in-memory dispatcher;
  the entry gives it the Claude dispatcher. The stand-in asks its draft of an OpenAI route, which the dispatcher does
  not serve: the run ends as the producer decides, without a model turn. A reviewed run is resumed from a journal the
  host itself wrote through the recovery harness of spec-host-recovery; a reviewed run from the start is proven against
  the real Spec bundle only (docs/define.md, Drive Spec planning).

  # expected because: journal 283 and §333, the entry wires the host's ports, the dispatcher billed as the host's Claude
  # mode first: a request paid otherwise is refused by it before Spec starts, without a session or a model turn
  Scenario: The entry refuses, with the dispatcher it wires, a request paid otherwise than the host's Claude mode
    Given a bound run for the runtime entry check
    When the plan:spec entry starts a request paid by subscription on a host paid by API key
    Then the entry refused it with "SPEC_BILLING_MISMATCH"

  Scenario: The operator corrects a material constraint and accepts only the resulting Define input
    Given a bound run for the runtime entry check
    Then the corrected private intent starts once, resumes unchanged and refuses a later edit

  # expected because: journal §333, a terminal gives one line it holds per read: every line it held before the intent was shown, and a line begun, is dropped
  Scenario Outline: What the terminal held before the gate of the intent showed it does not answer it: <held>
    Given a bound run for the runtime entry check
    Then the corrected private intent starts once after <held> held, resumes unchanged and refuses a later edit

    Examples:
      | held                    |
      | two lines               |
      | three lines             |
      | a line and a line begun |

  # expected because: journal §333, an empty line is no word: the gate of the intent asks again
  Scenario: An empty line at the gate of the intent asks again
    Given a bound run for the runtime entry check
    Then the corrected private intent starts once after an empty line asked again, resumes unchanged and refuses a later edit

  Scenario Outline: An unaccepted input never starts Define
    Given a bound run for the runtime entry check
    Then the planning host refuses intent case "<case>" before start with "<reason>"

    Examples:
      | case                   | reason                           |
      | terminal missing       | SPEC_INTENT_TERMINAL_REQUIRED    |
      | output redirected      | SPEC_INTENT_TERMINAL_REQUIRED    |
      | input redirected       | SPEC_INTENT_TERMINAL_REQUIRED    |
      | declined               | SPEC_INTENT_DECLINED             |
      | input closed           | SPEC_INTENT_DECLINED             |
      | typed before it was shown | SPEC_INTENT_DECLINED          |
      | two lines held, then stop | SPEC_INTENT_DECLINED          |
      | three lines held, then stop | SPEC_INTENT_DECLINED        |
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

  Scenario: The producer's text in the outcome reaches the operator with a character no one sees as an escape
    A reason, a question or its options are written by a model of the producer; U+202E would reverse what follows it.
    Given a bound run for the runtime entry check
    And the stand-in producer ends with a reason whose last character reverses the display
    When the operator runs plan:spec "start" on the stand-in request
    Then plan:spec exits with 1 and prints the reason as an escape, which reads back into the reason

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

  # expected because: « Les commandes qui échouent à cause de l'amont (préflight, plan:spec, dispatcher) nomment cette raison dans leur refus » (journal 284)
  Scenario: The answers of the run the account refused are named before the cost, the last with its reason
    Given a bound run for the runtime entry check
    And the proxy recorded during the run the lines:
      """
      {"status":529,"route":"/v1/messages","error_type":"overloaded_error","request_id":"req_1"}
      {"status":400,"route":"/v1/messages","error_type":"invalid_request_error","error_message":"\"Your credit balance is too low\"","request_id":"req_2"}
      """
    When the operator runs plan:spec "start" on the stand-in request
    Then plan:spec exits with 1, prints the "needs_attention" outcome "fixture complete", and names before the cost the line '2 answers of this command refused; the last: 400 invalid_request_error "Your credit balance is too low" request-id req_2'

  Scenario: A run whose answers were not refused names no refusal
    Given a bound run for the runtime entry check
    And the answers of the run append to the usage journal while it runs
    When the operator runs plan:spec "start" on the stand-in request
    Then the standard error names no refused answer

  Scenario: A forged line of the usage journal never writes to the operator's terminal through the refusal it names
    Given a bound run for the runtime entry check
    And the proxy recorded during the run the lines:
      """
      {"status":400,"error_type":"x\u001b[2J","error_message":"\u001b]0;pwn\u0007\nSPEC_OK fake","request_id":"\u202ereq"}
      """
    When the operator runs plan:spec "start" on the stand-in request
    Then plan:spec exits with 1, prints the "needs_attention" outcome "fixture complete", and names before the cost the line '1 answer of this command refused; the last: 400 error_type unreadable error_message unreadable request_id unreadable'

  # expected because: « un cas de bout en bout par chemin d'appel changé » (CLAUDE.md) : le proxy réel, son journal, le compteur du journal, plan:spec
  Scenario: End to end, a credit refusal of the account reaches the operator from the real proxy through its usage journal
    Given a bound run for the runtime entry check
    And the account refuses for credit every answer of the run, behind a real auth proxy whose usage journal plan:spec reads
    When the operator runs plan:spec "start" on the stand-in request
    Then plan:spec exits with 1, prints the "needs_attention" outcome "fixture complete", and names before the cost the line '1 answer of this command refused; the last: 400 invalid_request_error "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits." request-id req_011CSHoEeqs5C35K2UUqR7Fy'
    And the usage journal of the run holds neither the prompt nor a key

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
      | no argument                | 2    | usage: plan:spec <start\|resume> <session> <prd-gen-plugin-root> <request.json>             |
      | an unknown mode            | 2    | usage: plan:spec <start\|resume> <session> <prd-gen-plugin-root> <request.json>             |
      | an empty session name      | 2    | usage: plan:spec <start\|resume> <session> <prd-gen-plugin-root> <request.json>             |
      | an empty plugin root       | 2    | usage: plan:spec <start\|resume> <session> <prd-gen-plugin-root> <request.json>             |
      | no request                 | 2    | usage: plan:spec <start\|resume> <session> <prd-gen-plugin-root> <request.json>             |
      | an extra argument          | 2    | usage: plan:spec <start\|resume> <session> <prd-gen-plugin-root> <request.json>             |
      | a missing request file     | 2    | SPEC_REQUEST_INVALID                                                                           |
      | a request that is not JSON | 2    | SPEC_REQUEST_INVALID                                                                           |
      | a request of another shape | 2    | SPEC_REQUEST_INVALID                                                                           |
      | a file of answers          | 2    | usage: plan:spec <start\|resume> <session> <prd-gen-plugin-root> <request.json>             |
      | a substituted bundle       | 2    | SPEC_BUNDLE_MISMATCH                                                                           |
      | a request paid by API key  | 2    | SPEC_BILLING_MISMATCH                                                                          |
      | a resume without a journal | 2    | SPEC_RUN_JOURNAL_MISMATCH                                                                      |
      | no admitted run            | 2    | RUNTIME_ENTRY_REQUIRED                                                                         |
      | a bundle that exits        | 3    | SPEC_PLANNING_FAILED                                                                           |

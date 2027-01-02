Feature: A merged intent starts one reviewed Define independently of Plan
  # The host, not request data, selects the stage. Spec #496 and journal 345.
  Scenario: Only the reviewed Define and its independent review reach the publisher
    Then the hosted Define returns the exact two files and cannot resume as a Plan

  Scenario: A local handoff requires a pending and passed Define
    Then committed Define files cannot replace the last journal action or serve as a Plan

  Scenario: The host and Spec agree on the exact bounds of the Codebase observations
    Then only complete repository-relative Define observations are accepted, however many

  Scenario: An incompatible interactive session stops before an operator decision
    Then an interactive startup refusal precedes any intent prompt or graph read

  Scenario Outline: No publication on an incomplete or inconsistent exchange
    Then the hosted Define refuses "<case>" with "<error>"

    Examples:
      | case                | error                           |
      | same model          | ZodError                        |
      | no source           | SPEC_DEFINE_INPUT_REQUIRED      |
      | no context          | SPEC_DEFINE_INPUT_REQUIRED      |
      | no verifier         | SPEC_INTENT_CHANGED             |
      | no stage            | SPEC_STAGE_ACK_MISMATCH         |
      | no grounding ack    | SPEC_GROUNDING_ACK_MISMATCH     |
      | unsolicited graph   | SPEC_GROUNDING_ACK_MISMATCH     |
      | other grounding     | SPEC_DEFINE_REVIEW_MISMATCH     |
      | other stage         | SPEC_STAGE_ACK_MISMATCH         |
      | question            | SPEC_UNEXPECTED_QUESTION        |
      | other run           | SPEC_DEFINE_REVIEW_MISMATCH     |
      | other handoff run   | SPEC_DEFINE_REVIEW_MISMATCH     |
      | other reviewed pair | SPEC_DEFINE_REVIEW_MISMATCH     |
      | other step          | SPEC_DEFINE_REVIEW_MISMATCH     |
      | other source        | SPEC_DEFINE_REVIEW_MISMATCH     |
      | other input         | SPEC_DEFINE_REVIEW_MISMATCH     |
      | other bytes         | SPEC_DEFINE_REVIEW_MISMATCH     |
      | other policy        | SPEC_DEFINE_REVIEW_MISMATCH     |
      | Define author       | SPEC_DEFINE_REVIEW_MISMATCH     |
      | Define review       | SPEC_DEFINE_REVIEW_MISMATCH     |
      | finding             | ZodError                        |
      | extra private field | ZodError                        |

  Scenario: Open findings stay available for the author without a publication
    Then the hosted Define reports the finding without asking for a decision

  Scenario: A blocked claim stays identifiable through the host without any publication
    Then the hosted Define preserves a blocked claim but refuses a private field before projection

  Scenario: A producer failure gives no projection to publish
    Then a failed hosted Define stops before reading any document

  # journal 425: the counters are of the whole run, and only its last batch ends it
  Scenario Outline: The counters of a failed Define tell what its last batch was refused by
    Then a hosted Define whose batches are "<batches>" counts 2 turns refused by the host, <last> of them in its last batch

    Examples:
      | batches                                              | last |
      | refused by the host, then without a receipt          | 0    |
      | without a receipt, then refused by the host          | 2    |

  Scenario: A lost review reply can only be recovered with the original producer
    Then hosted Define refuses a different producer before recovering the original review

  Scenario Outline: The accepted intent's provider is checked before the model route
    Then the host binds the accepted provider for case "<case>"

    Examples:
      | case |
      | legacy |
      | accepted OpenAI |
      | substituted dispatch |
      | wrong preset |

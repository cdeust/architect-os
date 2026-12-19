Feature: A merged intent starts one reviewed Define independently of Plan
  # The host, not request data, selects the stage. Spec #496 and journal 345.
  Scenario: Only the reviewed Define and its independent review reach the publisher
    Then the hosted Define returns the exact two files and cannot resume as a Plan

  Scenario Outline: No publication on an incomplete or inconsistent exchange
    Then the hosted Define refuses "<case>" with "<error>"

    Examples:
      | case                | error                           |
      | same model          | ZodError                        |
      | no source           | SPEC_DEFINE_INPUT_REQUIRED      |
      | no context          | SPEC_DEFINE_INPUT_REQUIRED      |
      | no verifier         | SPEC_INTENT_CHANGED             |
      | no stage            | SPEC_STAGE_ACK_MISMATCH         |
      | other stage         | SPEC_STAGE_ACK_MISMATCH         |
      | question            | SPEC_UNEXPECTED_QUESTION        |
      | other run           | SPEC_DEFINE_REVIEW_MISMATCH     |
      | other handoff run   | SPEC_DEFINE_REVIEW_MISMATCH     |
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

  Scenario: A producer failure gives no projection to publish
    Then a failed hosted Define stops before reading any document

  Scenario: A lost review reply can only be recovered with the original producer
    Then hosted Define refuses a different producer before recovering the original review

Feature: A new Plan transport consumes the two exact files of the reviewed Define
  Scenario Outline: A private workstation decision covers two transports and a single quota
    Given a bound run for the runtime entry check
    Then the grounded workstation handles "<change>" before publication

    Examples:
      | change         |
      | success        |
      | decline        |
      | empty graph    |
      | intent edit    |
      | edit after Plan |
      | no Define stage |
      | no Plan stage   |
      | tree moved     |
      | packet changed |
      | Define refusal |
      | Plan refusal   |
      | exhaustion     |
      | OpenAI success |
      | OpenAI pull reviews |
      | OpenAI pull resume reviewed |
      | OpenAI pull refusal |
      | OpenAI pull recovery |
      | OpenAI pull recovery exhaustion |
      | OpenAI decline intent |
      | OpenAI decline spec |
      | OpenAI stale decision |
      | OpenAI changed Spec |
      | OpenAI edited Spec after Plan |
      | OpenAI noninteractive |
      | OpenAI missing pages |

  Scenario: Only Define can receive observations and they must match the selected commit and reservation
    Given a bound run for the runtime entry check
    Then the hosted entry binds the Define packet before reading the intent

  Scenario: A substituted route or policy cannot start the workstation session
    Given a bound run for the runtime entry check
    Then a grounded workstation refuses provider substitutions before the operator decision

  Scenario: Only the validated intent and the two public files cross the transport boundary
    Given a bound run for the runtime entry check
    Then hosted Plan starts with a new run and no interactive or Define stage

  Scenario: Only the transport run changes on a fresh machine
    Then hosted Plan preserves the reviewed files and the original run through a lost projection

  Scenario: A retained Plan has its own complete producer journal
    Then a retained Plan rejects a fresh run, a Define reader and an unexpected action without another turn

  Scenario: Only the original unapproved revision can be reopened
    Then a retained Plan checks every proposed file before and after the renewed reviews

  Scenario: A proposal has the exact producer framing and no more producer work
    Then a retained Plan requires a completed journal and exactly the committed proposal bytes

  Scenario: A failed producer yields its reason and no Plan
    Then hosted Plan stops at the failure of its producer

  Scenario: The public entry can recover the final projection in the same job
    Given a bound run for the runtime entry check
    Then hosted Plan reconnects after losing only its final projection without another model turn

  Scenario Outline: A job cannot substitute a source, an action or a verdict
    Then hosted Plan rejects "<change>" with "<code>"

    Examples:
      | change                  | code                            |
      | no intent               | SPEC_PLAN_INPUT_REQUIRED        |
      | no context              | SPEC_PLAN_INPUT_REQUIRED        |
      | changed Define          | SPEC_PLAN_SOURCE_INVALID        |
      | wrong source run        | SPEC_PLAN_SOURCE_INVALID        |
      | wrong step              | SPEC_PLAN_SOURCE_INVALID        |
      | wrong intent            | SPEC_PLAN_SOURCE_INVALID        |
      | wrong policy            | SPEC_PLAN_SOURCE_INVALID        |
      | wrong drafter           | SPEC_PLAN_SOURCE_INVALID        |
      | wrong reviewer          | SPEC_PLAN_SOURCE_INVALID        |
      | unexpected grounding    | SPEC_PLAN_SOURCE_INVALID        |
      | unresolved finding      | SPEC_PLAN_SOURCE_INVALID        |
      | missing Define LF       | SPEC_PLAN_SOURCE_INVALID        |
      | duplicate review key    | SPEC_PLAN_SOURCE_INVALID        |
      | missing review LF       | SPEC_PLAN_SOURCE_INVALID        |
      | Define ack              | SPEC_STAGE_ACK_MISMATCH         |
      | source run reused       | SPEC_PLAN_RUN_REUSED            |
      | question                | SPEC_UNEXPECTED_QUESTION        |
      | write                   | SPEC_UNEXPECTED_PLAN_ACTION     |
      | Define batch            | SPEC_UNEXPECTED_PLAN_ACTION     |
      | Define judge            | SPEC_UNEXPECTED_PLAN_ACTION     |
      | wrong invocation        | SPEC_UNEXPECTED_PLAN_ACTION     |
      | second invocation       | SPEC_UNEXPECTED_PLAN_ACTION     |
      | wrong draft route       | SPEC_UNEXPECTED_PLAN_ACTION     |
      | wrong review route      | SPEC_UNEXPECTED_PLAN_ACTION     |
      | no drafts               | SPEC_PLAN_TURNS_MISSING         |
      | no turns                | SPEC_PLAN_TURNS_MISSING         |
      | no review               | SPEC_PLAN_TURNS_MISSING         |
      | two drafts              | SPEC_PLAN_TURNS_MISSING         |
      | two reviews             | SPEC_PLAN_TURNS_MISSING         |
      | refused draft           | SPEC_PLAN_TURNS_MISSING         |
      | refused review          | SPEC_PLAN_TURNS_MISSING         |
      | no reviewer quota       | SPEC_PLAN_TURNS_MISSING         |
      | substituted handoff     | SPEC_PLAN_DEFINE_CHANGED        |
      | substituted review      | SPEC_PLAN_REVIEW_CHANGED        |
      | foreign criterion       | PLAN_COVERAGE_INVALID           |
      | duplicate plan key      | SPEC_PLAN_FILE_INVALID          |
      | plan bound to transport | PLAN_REVIEW_EVIDENCE_MISMATCH   |

  Scenario: The host verifies the prior graph before opening a new Plan run
    Then hosted Plan requires independently verified Define grounding

  Scenario Outline: An interrupted Intent pull must be checked again before the only Define start
    Given a bound run for the runtime entry check
    Then the grounded workstation handles "<change>" before publication

    Examples:
      | change                       |
      | OpenAI pull Intent pending   |
      | OpenAI pull Intent accepted  |

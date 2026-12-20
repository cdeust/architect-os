Feature: A hosted Define starts only for a new proposal
  The runner knows the selected merge independently of the step branch. It provisions the released
  producer as three bounded files, before granting the generation command its federation settings.

  Scenario Outline: An unusable response cannot install producer code
    Then the hosted producer refuses "<response>" without writing a bundle

    Examples:
      | response        |
      | unavailable     |
      | redirect        |
      | wrong digest    |
      | oversized       |
      | truncated       |
      | occupied folder |

  Scenario Outline: A job with no new proposal to make never exchanges its identity
    Then the hosted "<stage>" job with "<input>" reports "<outcome>" before inference

    Examples:
      | stage | input                  | outcome                 |
      | spec  | a moving reference     | SPEC_DECISION_INVALID   |
      | spec  | a partial rerun        | SPEC_ATTEMPT_MISMATCH   |
      | spec  | an existing proposal   | SPEC_PROPOSAL_EXISTS    |
      | spec  | an unreadable proposal | SPEC_GENERATION_FAILED  |
      | plan  | an existing proposal   | SPEC_PROPOSAL_EXISTS    |
      | plan  | a partial rerun        | SPEC_ATTEMPT_MISMATCH   |
      | plan  | a moving reference     | SPEC_DECISION_INVALID   |
      | plan  | an unreadable proposal | SPEC_GENERATION_FAILED  |
      | build | an existing proposal   | SPEC_DECISION_INVALID   |

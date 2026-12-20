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
    Then the hosted Spec job with "<input>" reports "<outcome>" before inference

    Examples:
      | input                  | outcome                 |
      | a moving reference     | SPEC_DECISION_INVALID   |
      | a partial rerun        | SPEC_ATTEMPT_MISMATCH   |
      | an existing proposal   | SPEC_PROPOSAL_EXISTS    |
      | an unreadable proposal | SPEC_GENERATION_FAILED  |

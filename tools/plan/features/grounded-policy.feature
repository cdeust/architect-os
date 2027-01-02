Feature: A private Plan policy binds Codebase evidence to the two Spec reviews
  The operator approves the source revision, target and grounding digest. The packet and the Define
  review stay private. The Step issuer receives only the binding it needs to check the worktree.

  Scenario Outline: The reviewed Plan and Step use the same provider
    Then a grounded Plan for "<route>" <skills> repository skills binds approval and admission

    Examples:
      | route                    | skills  |
      | OpenAI                   | with    |
      | OpenAI                   | without |
      | OpenAI, fresh inputs off | without |
      | Claude defaults          | without |
      | Claude with a scout      | with    |
      | Claude with fresh inputs | with    |

  Scenario: Every byte of the private policy contributes to the manifest
    Then a previous Plan approval cannot be reused after a private policy change

  Scenario: Only the current local OpenAI Plan commit reaches the human approval issuer
    Then a grounded OpenAI Plan needs its two accepted parents and a new decision on the displayed revision

  Scenario: Only an accepted OpenAI revision may publish its Step
    Then a local Plan checks both the terminal and the exact accepted revision before materialization

  Scenario: A Plan review cannot be borrowed from an unrelated or invalid session
    Then local Plan approval refuses missing grounding, mismatched paths and an unrelated review channel

  Scenario: Only the clarified instructions are admitted to Build
    Then a private clarification binds the revised page and brief while preserving the original sources

  Scenario: Local evidence is separate from the mandatory live draft check
    Then only the draft criterion can split the time of verification without losing the approved obligation

  Scenario: A clarification cannot postpone an unrelated check
    Then a clarification can defer only a known draft pull request and must preserve the risk count

  Scenario: Older policies still yield the same document, Step and admission
    Given the Plan fixture "clsx-set"
    Then the reviewed Plan without private grounding retains the original approval

  Scenario Outline: The policy reader validates the complete private record
    Then both Plan policy readers refuse grounding with "<defect>"

    Examples:
      | defect                         |
      | a null record                  |
      | an extra key                   |
      | no packet                      |
      | no Define review               |
      | a non-text Define review       |
      | no reviewed Plan digest        |
      | a short reviewed Plan digest   |
      | no target digest               |
      | an uppercase target digest     |
      | a lexical match                |
      | a private field in a match     |
      | a repeated declaration         |
      | an invalid producer digest     |

  Scenario Outline: Private evidence must still describe the reviewed request and the Step that will run
    Then preparing a grounded Plan refuses "<change>" with "<error>"

    Examples:
      | change                          | error                         |
      | an unreviewed proposal          | PLAN_GROUNDING_MISMATCH       |
      | a valid packet without matches  | PLAN_GROUNDING_MISMATCH       |
      | a different commit              | PLAN_GROUNDING_MISMATCH       |
      | a different tree                | PLAN_GROUNDING_MISMATCH       |
      | a different producer            | PLAN_GROUNDING_MISMATCH       |
      | different graph statistics      | PLAN_GROUNDING_MISMATCH       |
      | a different verified symbol     | PLAN_GROUNDING_MISMATCH       |
      | a missing grounding digest      | PLAN_GROUNDING_MISMATCH       |
      | another grounding digest        | PLAN_GROUNDING_MISMATCH       |
      | a new reviewed Plan digest      | PLAN_GROUNDING_MISMATCH       |
      | an extra LF in the Plan receipt | PLAN_GROUNDING_MISMATCH       |
      | a different run                 | PLAN_GROUNDING_MISMATCH       |
      | a different Step                | PLAN_GROUNDING_MISMATCH       |
      | different Define bytes          | PLAN_GROUNDING_MISMATCH       |
      | different Define inputs         | PLAN_GROUNDING_MISMATCH       |
      | different Define citations      | PLAN_GROUNDING_MISMATCH       |
      | missing repository skills       | PLAN_GROUNDING_MISMATCH       |
      | changed repository skills       | PLAN_GROUNDING_MISMATCH       |
      | a different Plan drafter        | PLAN_GROUNDING_MISMATCH       |
      | a different Plan reviewer       | PLAN_GROUNDING_MISMATCH       |
      | a cross-provider review pair    | PLAN_GROUNDING_MISMATCH       |
      | a different builder provider    | PLAN_GROUNDING_MISMATCH       |
      | a default builder provider      | PLAN_GROUNDING_MISMATCH       |
      | a different Step reviewer       | PLAN_GROUNDING_MISMATCH       |
      | a default second Step reviewer  | PLAN_GROUNDING_MISMATCH       |
      | a Claude scout on OpenAI        | PLAN_GROUNDING_MISMATCH       |
      | Claude fresh inputs on OpenAI   | PLAN_GROUNDING_MISMATCH       |
      | a changed Define document       | PLAN_REVIEW_EVIDENCE_MISMATCH |
      | an edited reviewed proposal     | PLAN_REVIEW_EVIDENCE_MISMATCH |
      | an unreadable Define review     | SyntaxError                   |
      | a private Define review key     | ZodError                      |
      | an uncleared Define review      | ZodError                      |

Feature: Maintain preserves its queue and diagnostic contracts
  Scenario Outline: Fixed tiers content is checked before it can enter a diagnostic or an intent
    Then reading Maintain tiers with <condition> yields "<outcome>"

    Examples:
      | condition           | outcome                                    |
      | no tiers file       | MAINTAIN_TIERS_MISSING                     |
      | malformed JSON      | MAINTAIN_FILE_NOT_JSON: tools/watch/maintain.json |
      | a refused schema    | MAINTAIN_FILE_REFUSED: tools/watch/maintain.json  |
      | a sensitive diagnosis | MAINTAIN_TEXT_CREDENTIAL: sources         |
      | a sensitive title   | MAINTAIN_TEXT_CREDENTIAL: audit            |
      | a sensitive field   | MAINTAIN_TEXT_CREDENTIAL: audit            |
      | a sensitive section | MAINTAIN_TEXT_CREDENTIAL: audit            |
      | only ordinary text  | loaded                                     |

  Scenario Outline: Queue preparation cannot erase or falsify a detector record
    Then Maintain with <condition> records the exact available outcomes and yields "<outcome>"

    Examples:
      | condition                         | outcome                                      |
      | an old run without an attempt      | recorded                                     |
      | only successful or skipped work    | recorded                                     |
      | an unconfirmed failed audit        | recorded                                     |
      | a confirmed failed audit           | queued                                       |
      | a missing form                     | MAINTAIN_FORM_MISSING                        |
      | a malformed form                   | MAINTAIN_FILE_NOT_JSON: tools/plan/intent-form.json |
      | a refused form                     | MAINTAIN_FILE_REFUSED: tools/plan/intent-form.json |
      | an unknown result                  | MAINTAIN_DETECTOR_UNKNOWN: foreign           |
      | a finding for an unknown detector  | MAINTAIN_FINDING_UNKNOWN: foreign            |
      | a finding for a diagnosis          | MAINTAIN_FINDING_UNKNOWN: sources            |
      | a missing result                   | MAINTAIN_DETECTOR_MISSING: sources           |
      | an invalid second intent           | MAINTAIN_FIELD_UNKNOWN: Unrecognized         |

  Scenario: Each closed field takes its own first unaccepted value in canonical form order
    Then the held intent includes the prescribed fields and paragraphs in form order

  Scenario Outline: A detector cannot supply incompatible metadata to the form
    Then a queued intent with <condition> is refused as "<reason>"

    Examples:
      | condition                    | reason                               |
      | an unknown field             | MAINTAIN_FIELD_UNKNOWN: Unrecognized |
      | an unknown section           | MAINTAIN_SECTION_UNKNOWN: Unknown    |
      | an unknown evidence section  | MAINTAIN_SECTION_UNKNOWN: Unknown    |
      | a supplied closed field      | MAINTAIN_FIELD_CLOSED: Status        |
      | a missing required field     | MAINTAIN_FIELD_MISSING: Author       |
      | an inherited required field  | MAINTAIN_FIELD_MISSING: constructor  |
      | a required closed field with every value accepted | MAINTAIN_FIELD_MISSING: Urgency |
      | a missing required section   | MAINTAIN_SECTION_MISSING: Constraints |
      | a form without a hold        | MAINTAIN_FORM_NO_HOLD                |

  Scenario: A failed record-only detector stays in the record tier
    Then a failed record-only detector produces no diagnosis or draft

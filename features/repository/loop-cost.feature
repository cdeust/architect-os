Feature: Audit the supplied attempts of one change without replaying a model
  Each directory holds one GitHub attempt and, when there was model work, its independent receipt.

  Scenario: Intent, generation, review and delivery remain separately attributable
    Then the cost reader counts the four supplied stages once and separates runner time

  Scenario: Only the publication is retried
    Then a publication retry completes delivery without a second generation charge

  Scenario Outline: An interruption or a gap leaves a known subtotal but no complete total
    Then the cost reader keeps the subtotal for "<gap>" without claiming full cost

    Examples:
      | gap             |
      | prior attempt   |
      | missing receipt |
      | unknown usage   |
      | interruption    |
      | partial jobs    |
      | old tariff      |

  Scenario Outline: Inconsistent reports cannot alter the total or leak data
    Then the cost reader refuses "<invalid>" without printing any input

    Examples:
      | invalid          |
      | different change |
      | wrong run        |
      | conflicting copy |
      | repeated ordinal |
      | stale total      |
      | private job      |
      | wrong role       |
      | no counters      |
      | premature close  |
      | duplicate slot   |
      | empty success    |

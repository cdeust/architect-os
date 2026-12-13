Feature: The scheduled Watch hands one inert draft to an operator
  Scenario: Only the scheduled host consumes the direct results and typed receipt
    Then the Watch handoff is a read-only dependency of the two detector jobs

  Scenario: The admitted job holds exactly one draft and the ordinary command has no scheduler
    Then the hosted Watch step delivers the recorded draft but the ordinary Watch CLI cannot

  Scenario: Only the admitted run owns the fresh queue
    Then a hosted draft remains held, belongs to one attempt and cannot be overwritten

  Scenario: The host holds no draft outside the direct failed detector and confirmed receipt
    Then a wrong job or stale or unconfirmed observation cannot reach the hosted draft queue

  Scenario: A partial rerun inherits an earlier Watch result, not a new Watch execution
    Then an earlier Watch result is not credited to the attempt that reran only advisories

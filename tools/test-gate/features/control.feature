Feature: Test gate, rule 7 in check: the canary answers before any finding on the code is read
  With a canary in gate.json, the mutants of each declared function must have its status in the mutation report, or
  nothing the report says of the code is worth reading. Each job that judged mutants proved its own canary before
  (mutant-judge.feature, hosted-gate.feature); check reads it once more in the report it is given.

  Background:
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate cucumber report is the fixture "green"
    And the gate repository holds "src/math.mjs" of the mutation fixture "survivor" with line 3 changed
    And the gate first parent is committed
    And the gate repository holds "src/math.mjs" of the mutation fixture "survivor"
    And the gate head is committed
    And the gate mutation report is the fixture "survivor"

  Scenario: a canary whose mutants have their declared status is green
    Given the gate configuration declares the canary "src/math.mjs" with:
      """
      { "sum": "Killed", "isPositive": "Killed" }
      """
    And mutant "5" of the gate mutation report has the status "Killed"
    When the gate checks the "linux" job
    Then the gate verdict is green

  Scenario: a canary mutant with another status is red
    Given the gate configuration declares the canary "src/math.mjs" with:
      """
      { "sum": "Killed", "isPositive": "Killed" }
      """
    When the gate checks the "linux" job
    Then the gate verdict is red
    And the gate violations are:
      """
      7: canari src/math.mjs:7 EqualityOperator #5 : Survived, Killed attendu (isPositive)
      """

  Scenario: a canary mutant outside the declared functions is red
    Given the gate configuration declares the canary "src/math.mjs" with:
      """
      { "sum": "Killed" }
      """
    And the gate mutation report keeps only the mutants "0, 1, 6"
    When the gate checks the "linux" job
    Then the gate violations are:
      """
      7: canari src/math.mjs:7 EqualityOperator #6 : hors des fonctions déclarées
      """

  Scenario: a declared function whose body has no BlockStatement mutant is red: its span is unknown
    Given the gate configuration declares the canary "src/math.mjs" with:
      """
      { "sum": "Killed", "isPositive": "Killed" }
      """
    And the gate mutation report keeps only the mutants "0, 1"
    When the gate checks the "linux" job
    Then the gate violations are:
      """
      7: canari src/math.mjs : fonction isPositive sans bloc muté
      """

  Scenario: a declared function absent from the canary is red
    Given the gate configuration declares the canary "src/math.mjs" with:
      """
      { "sum": "Killed", "isPositive": "Killed", "missing": "Killed" }
      """
    And mutant "5" of the gate mutation report has the status "Killed"
    When the gate checks the "linux" job
    Then the gate violations are:
      """
      7: canari src/math.mjs : fonction missing sans bloc muté
      """

  Scenario: a canary absent from the mutation report is red
    Given the gate configuration declares the canary "src/other.mjs" with:
      """
      { "sum": "Killed" }
      """
    When the gate checks the "linux" job
    Then the gate violations are:
      """
      7: canari src/other.mjs absent du rapport de mutation
      """

  Scenario: an unreadable mutation report with rule 7 declared names it
    Given the gate configuration declares the canary "src/math.mjs" with:
      """
      { "sum": "Killed" }
      """
    And the gate repository file "reports/mutation/mutation.json" is removed
    When the gate checks the "linux" job
    Then the gate violations of rule 7 are:
      """
      7: rapport de mutation illisible : pas de canari
      """

  Scenario: the span of a function is its BlockStatement mutant, not the first mutant on its line
    Given the gate configuration declares the canary "src/math.mjs" with:
      """
      { "sum": "Killed", "isPositive": "Killed" }
      """
    And mutant "5" of the gate mutation report has the status "Killed"
    And the gate mutation report has first a Killed StringLiteral mutant "9" on line 6 of "src/math.mjs"
    When the gate checks the "linux" job
    Then the gate verdict is green

  Scenario: a canary mutant before the declared function is outside it
    Given the gate configuration declares the canary "src/math.mjs" with:
      """
      { "isPositive": "Killed" }
      """
    And the gate mutation report keeps only the mutants "0, 1, 2, 4"
    When the gate checks the "linux" job
    Then the gate violations are:
      """
      7: canari src/math.mjs:2 BlockStatement #0 : hors des fonctions déclarées
      7: canari src/math.mjs:3 ArithmeticOperator #1 : hors des fonctions déclarées
      """

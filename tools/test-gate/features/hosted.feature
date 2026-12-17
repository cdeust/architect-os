Feature: Hosted mutation slices retain exhaustive producer and replay proof

  Scenario: lane admission is strict and replay invalidates only its own receipt
    Given a gate repository
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And the gate repository declares a mutation profile of one scenario
    And the gate head is committed
    Then hosted admission preserves unrelated receipts and rejects invalid lane arguments
    And the actual hosted entrypoint passes its arguments into Gate
    And the actual hosted entrypoint plans the full pass when its job holds AOS_MUTATION_SCOPE=full

  Scenario: invalid configuration or debt cannot produce a hosted manifest
    Given a gate repository
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And the gate head is committed
    Then hosted admission refuses broken configuration and debt at either revision

  Scenario: native planning respects span nesting and deep fallback
    Then hosted planning keeps peers together and preserves a deeply nested file
    And hosted planning balances measured spans and contains only within the same source

  Scenario: an empty perimeter is judged on the one receipt of the lane that ran its canary
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate repository can run the fixture suite with cucumber-js
    And the gate mutation fixture declares its independent mutation profile
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And the gate head is committed
    When the one hosted lane of an empty perimeter completes with the proof of its canary
    Then the judge of the full pass refuses that lot of the gate of a change by its manifest alone
    And the hosted collector judges the empty perimeter on that one receipt
    And the judge distinguishes a missing shard directory from a regular file
    And the hosted collector rejects an active mutant without static metadata
    And a replaced producer or a missing receipt cannot reuse the hosted verdict

  Scenario: debt retirement preserves native scope while replay follows changed lines
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate repository can run the fixture suite with cucumber-js
    And the gate mutation fixture declares its independent mutation profile
    And the gate repository holds "src/math.mjs" of the mutation fixture "survivor"
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And the gate debt registry is the fixture "survivor"
    And the gate first parent is committed
    And the gate debt registry is the fixture "empty"
    And the gate head is committed
    And the gate cucumber report is the fixture "green"
    When the hosted mutation chains complete independently in "debt retirement" mode
    Then the retirement retains whole-file proof and replays only the canary
    When the gate checks the "linux" job
    Then the gate verdict is green
    And a second collection without a canary invalidates the old verdict

  # The full pass (docs/design/journal/268.md): the same lots under the scope `full`, every production file of the
  # commit mutated whole, the unchanged one included, every verdict replayed on its lane, one aggregate for the registry.
  Scenario: the full pass mutates every production file whole and replays every verdict before the registry reads it
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate repository can run the fixture suite with cucumber-js
    # The lanes run their commands in a job whose environment holds the scope: the replay's runs of the suite inherit
    # that environment, and must play the suite as it is, never under the scope of the campaign.
    And the fixture suite fails every scenario that sees the scope of a hosted campaign
    And the gate mutation fixture declares its independent mutation profile
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    # The fixture specs import src/math.mjs: here a module of the suite, outside production.
    And the gate repository holds "src/math.mjs" of the mutation fixture "survivor"
    And the gate configuration keeps "src/math.mjs" out of production
    And the gate repository file "src/kept.mjs" reads:
      """
      export function keep(value) {
        return value > 1 ? 'many' : 'one';
      }
      """
    And the gate first parent is committed
    And the gate repository file "src/nested.mjs" reads:
      """
      export function pick(value) {
        return value && true;
      }
      """
    And the gate debt registry is the fixture "empty"
    And the gate head is committed
    When the hosted mutation chains complete independently in "full pass" mode
    Then the judge of the gate of a change refuses the lots of the full pass
    And the full pass aggregates every production file of the commit whole with the canary, every verdict replayed
    # Read as the full pass of the head, the aggregate holds survivors the empty registry does not.
    When the gate runs with the arguments "debt compare"
    Then the gate exits with 1
    And the gate output is:
      """
      porte de test : registre de dette différent du rapport complet
      """
    # The shards recombine to the pass one lane would run: the registry their aggregate gives is that of one lane
    # holding every mutant, the comparison of tools/test-gate/mutation-debt.json reads it (journal 272).
    And the registry of the aggregate of its lanes is that of one lane holding the whole pass, byte for byte

  # The registry of an aggregate keeps survivors only: lanes of mixed verdicts tell a combiner that keeps each verdict
  # from one that flattens them, which the scenario above, every verdict a survivor, could not (journal 272).
  Scenario: lanes of mixed verdicts recombine to the report of one lane holding them all, verdict by verdict
    Given a gate repository
    And the gate repository declares a mutation profile of one scenario
    Then the lanes "Killed, Survived | static Killed, NoCoverage | Ignored, static Survived, Survived" recombine to the report of one lane holding them all, and a combiner that flattens their statuses is refused

  Scenario: the hosted replay independently confirms a RuntimeError with one named scenario
    Given a gate repository
    And the gate repository can run the fixture suite with cucumber-js
    And the gate mutation fixture declares its independent mutation profile
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And the gate first parent is committed
    Then the hosted lane independently confirms its runtime witness against the original

  Scenario: separately produced nested spans require the exact independently replayed union
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate repository can run the fixture suite with cucumber-js
    And the gate mutation fixture declares its independent mutation profile
    And the gate repository holds "src/math.mjs" of the mutation fixture "survivor"
    And the gate first parent is committed
    And the gate repository file "src/nested.mjs" reads:
      """
      export function pick(value) {
        return value && true;
      }
      """
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And only the second fixture exercises the nested return value
    And the gate head is committed
    When the hosted mutation chains complete independently in "changed lines" mode
    Then the hosted verdict has all independently replayed mutations
    # The aggregate of the gate of a change, which mutated src/math.mjs not at all and src/nested.mjs in part, is no
    # full pass: the comparison of the registry refuses it (docs/design/journal/268.md).
    When the gate runs with the arguments "debt compare"
    Then the gate exits with 1
    And the gate output includes "rapport de mutation hors du périmètre complet"
    And each hosted producer must match its committed inventory and canary
    And the static mutant contradicts a limited coverage claim
    And the hosted collector reports both independent divergences on separate lines
    And a replaced producer or a missing receipt cannot reuse the hosted verdict

  Scenario: the judge accepts the receipts of the plan it derived, no more and no fewer, bound to its head
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate repository can run the fixture suite with cucumber-js
    And the gate mutation fixture declares its independent mutation profile
    And the gate repository holds "src/math.mjs" of the mutation fixture "survivor"
    And the gate first parent is committed
    And the gate repository file "src/nested.mjs" reads:
      """
      export function pick(value) {
        return value && true;
      }
      """
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And only the second fixture exercises the nested return value
    And the gate head is committed
    When the hosted mutation chains complete independently in "changed lines" mode
    Then the hosted verdict has all independently replayed mutations
    # The aggregate of the gate of a change, which mutated src/math.mjs not at all and src/nested.mjs in part, is no
    # full pass: the comparison of the registry refuses it (docs/design/journal/268.md).
    When the gate runs with the arguments "debt compare"
    Then the gate exits with 1
    And the gate output includes "rapport de mutation hors du périmètre complet"
    And a plan announced with fewer lanes, more lanes, another order, another spelling or nothing is refused
    And a planned lane without its producer or without its receipt is refused
    And a receipt for a lane outside the plan is refused
    And the receipt or the producer of one lane presented for another is refused
    And lanes whose reports hold no canary are refused, whether they name it or not
    And receipts of another plan are refused
    And the hosted verdict has all independently replayed mutations
    And receipts of another head are refused, the plan being the same

  Scenario: a lane report without static metadata is refused for that before the verdict of its canary is read
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate repository can run the fixture suite with cucumber-js
    And the gate mutation fixture declares its independent mutation profile
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And the gate head is committed
    When the one hosted lane of an empty perimeter completes with the proof of its canary
    Then the hosted collector names the missing static metadata of a lane before the verdict of its canary

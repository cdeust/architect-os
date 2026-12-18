Feature: A hosted campaign derives its whole plan once per job that needs it, never once per command of a lane

  Each job is its own trust boundary (tools/test-gate/src/infrastructure/hosted-job.ts, `derive`, journal 272). The plan
  job and the judge derive the whole plan once each; the native job of a lane derives it once, for its inventory, and
  its verification reads the manifest that inventory wrote; the replay job of a lane inventories again the files of its
  own manifest, and only those; the judge collects on the plan its own derivation kept. Before, every command derived
  the whole plan: 3 × lanes + 3 derivations.

  Scenario Outline: a campaign of <lanes> lanes inventories its whole perimeter <whole> times and one lane <slices> times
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
    And the hosted lane policy of the gate repository opens a lane per mutant, at most <lanes>
    And the gate first parent is committed
    And the gate repository holds twelve changed files of one mutant each
    And the gate head is committed
    When every job of a hosted campaign runs its commands in the gate repository, counting what each inventories
    Then the plan announced <lanes> lanes
    And the whole perimeter was inventoried <whole> times and the files of one lane <slices> times, by no other command

    Examples:
      | lanes | whole | slices |
      | 1     | 3     | 1      |
      | 5     | 7     | 5      |
      | 12    | 14    | 12     |

  Scenario Outline: the replay of a lane or the judge refuses <fault>, saying "<refusal>"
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
    And the hosted lane policy of the gate repository opens a lane per mutant, at most 2
    And the gate first parent is committed
    And the gate repository holds twelve changed files of one mutant each
    And the gate head is committed
    When every job of a hosted campaign runs its commands in the gate repository, counting what each inventories
    And the campaign is given <fault>
    Then the <command> of the campaign refuses it, saying "<refusal>"

    Examples:
      | fault                                                  | command | refusal                                                                          |
      | a manifest of lane 1 whose first mutant was replaced   | replay  | inventaire différent du périmètre courant pour le lot 1                          |
      | a manifest of lane 1 that names a range of no mutant   | replay  | inventaire différent du périmètre courant pour le lot 1                          |
      | a manifest of lane 2 downloaded as that of lane 1      | replay  | inventaire différent du périmètre courant pour le lot 1                          |
      | a manifest of lane 1 without its lots and its patterns   | replay  | inventaire différent du périmètre courant pour le lot 1                          |
      | its own manifest of lane 1 whose first lot names no file | verify  | inventaire différent du périmètre courant pour le lot 1                          |
      | a plan kept without its slices                           | collect | reports/mutation-plan.json : hors schéma : ✖ Invalid input: expected array, received undefined   → at slices |
      | a manifest of lane 1 without one of its files, coherent with its patterns | collect | inventaire différent du périmètre courant pour le lot 1 |
      | no plan kept by the derivation of the judge            | collect | reports/mutation-plan.json absent                                                |
      | a plan kept for another commit                         | collect | reports/mutation-plan.json : plan persisté pour un autre commit, périmètre ou scope |

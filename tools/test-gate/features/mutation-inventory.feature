Feature: The inventory of a change holds the mutants of its changed production lines, and those of the canary
  Every division of the work is planned from it: Stryker's instrumenter finds the mutants of each changed file, the gate
  keeps those whose text meets a changed line, and every report that answers for them is checked against it.

  Scenario: an edit inside a multiline node keeps its enclosing mutants and excludes unrelated mutations
    Given a gate repository
    And the gate repository file "src/scoped.mjs" reads:
      """
      const earlier = false;
      export function same(a, b) {
        return a ===
          a;
      }
      export const unrelated = true;
      """
    And the gate first parent is committed
    And the gate repository file "src/scoped.mjs" reads:
      """
      const earlier = false;
      export function same(a, b) {
        return a ===
          b;
      }
      export const unrelated = true;
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    Then the mutation inventory retains the scoped multiline nodes
    And an instrumentation limited by the plugin holds the active mutants of the inventory, and no other

  Scenario Outline: a CallExpression with no selected active child stays out of the first run
    Given a gate repository
    And the gate repository file "src/scoped.mjs" reads:
      """
      function call(a, b) { return a && b; }
      call(
        true,
        // Stryker disable next-line BooleanLiteral: equivalent fixture
        true,
      );
      """
    And the gate first parent is committed
    And the gate repository file "src/scoped.mjs" reads:
      """
      function call(a, b) { return a && b; }
      call(
        true,
        // Stryker disable next-line BooleanLiteral: equivalent fixture<comment>
        <value>,
      );
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    Then an instrumentation limited by the plugin holds the active mutants of the inventory, and no other

    Examples:
      | comment   | value |
      |           | false |
      | corrected | true  |

  Scenario: an adjacent call on the same line stays outside a selected mutation span
    Given a gate repository
    And the gate repository file "src/scoped.mjs" reads:
      """
      const flag = true; call(
        false
      );
      """
    And the gate first parent is committed
    And the gate repository file "src/scoped.mjs" reads:
      """
      const flag = false; call(
        false
      );
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    Then an instrumentation limited by the plugin holds the active mutants of the inventory, and no other

  Scenario: a canary is emitted in path order with the other production files
    Given a gate repository
    And the gate repository file "src/scoped.mjs" reads:
      """
      export const value = true;
      """
    And the gate repository file "aaa/probe.mjs" reads:
      """
      export const canary = true;
      """
    And the gate configuration declares the canary "aaa/probe.mjs" with:
      """
      {}
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    Then the inventory files are "aaa/probe.mjs, src/scoped.mjs"

  Scenario: the source digest covers the byte-order mark preserved by inventory decoding
    Given a gate repository
    And the gate source "src/prefixed.mjs" begins with a byte-order mark
    And the gate head is committed
    When the gate inventories the mutation scope
    Then the inventory source digest includes every byte of "src/prefixed.mjs"

  Scenario: a configured canary whose source is missing cannot produce an inventory
    Given a gate repository
    And the gate configuration declares the canary "zz/absent.mjs" with:
      """
      {}
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    Then the mutation inventory is refused with "zz/absent.mjs : source de mutation absente"

  Scenario Outline: a configured canary that the mutation tool would not read literally cannot produce an inventory: <case>
    Given a gate repository
    And the gate repository has a source with a <separator> separator at "<file>"
    And the gate configuration declares the canary "<file>" with:
      """
      {}
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    Then the mutation inventory is refused with "<diagnostic> : <file>"

    Examples:
      | case               | separator | file           | diagnostic                 |
      | a lone CR          | CR        | zz/probe.mjs   | GATE_SOURCE_LINE_SEPARATOR |
      | braces in its path | LF        | zz/{probe}.mjs | GATE_MUTATION_PATH_PATTERN |

  Scenario: a whole-file lot keeps unlocated nodes and refuses an unplanned source
    Given a gate repository
    And the gate repository file "src/scoped.mjs" reads:
      """
      export const value = true;
      """
    And the gate configuration declares the canary "src/scoped.mjs" with:
      """
      {}
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    Then the mutation plugin retains an unlocated node of "src/scoped.mjs"
    And the whole-file plugin retains the unmutated identifier of "src/scoped.mjs"
    And native instrumentation refuses the unplanned file "src/unlisted.mjs"

  Scenario: a partial lot keeps an upstream node without a native location
    Given a gate repository
    And the gate repository file "src/scoped.mjs" reads:
      """
      export const value = true;
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    Then the mutation plugin retains an unlocated node of "src/scoped.mjs"

  Scenario: Stryker discovers the inventory plugin under its registered name
    Given a gate repository
    And the gate repository file "src/scoped.mjs" reads:
      """
      export const value = true;
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    Then the registered native plugin reads the inventory from its working directory

  Scenario: the inventory plugin rejects invalid encoding before admitting any source
    Given a gate repository
    And the gate repository file "src/scoped.mjs" reads:
      """
      export const value = true;
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    Then the native plugin refuses an inventory with invalid UTF-8 bytes or a byte-order mark

  Scenario: a configured canary is inventoried whole with zero mutations
    Given a gate repository
    And the gate repository file "src/scoped.mjs" reads:
      """
      export const value = 1;
      """
    And the gate configuration declares the canary "src/scoped.mjs" with:
      """
      {}
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    Then the inventory marks "src/scoped.mjs" as whole

  Scenario Outline: unreadable debt cannot produce a valid inventory
    Given a gate repository
    And the gate head is committed
    And the debt registry is unreadable in the "<revision>"
    When the gate inventories the mutation scope
    Then the mutation inventory is refused with:
      """
      <diagnostic>
      """

    Examples:
      | revision     | diagnostic                                                                                       |
      | working tree | registre de dette illisible : mutation-debt.json absent                         |
      | first parent | registre de dette illisible au premier parent : hors schéma : ✖ Unrecognized key: "extra" |

  Scenario: an ignored native mutant retains its reason for future scope validation
    Given a gate repository
    And the gate repository file "src/scoped.mjs" reads:
      """
      // Stryker disable next-line BooleanLiteral: fixture reason
      export const flag = true;
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    Then the inventory retains the native ignore reason

  Scenario Outline: a report answers for the exact inventory it was made from, <case>
    Given a gate repository
    And the gate repository file "src/scoped.mjs" reads:
      """
      export function same(a, b) {
        return a ===
          a;
      }
      export const unrelated = true;
      """
    And the gate first parent is committed
    And the gate repository file "src/scoped.mjs" reads:
      """
      export function same(a, b) {
        return a ===
          b;
      }
      export const unrelated = true;
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    And the gate receives a mutation lot report with "<case>"
    Then that report proves its lots: "<result>"

    Examples:
      | case                     | result                                         |
      | exact identities         | yes                                            |
      | missing mutant           | mutant(s) du lot absents du rapport : 1        |
      | duplicate identity       | mutant du lot répété ou motif d’ignorance      |
      | ignored without reason   | mutant du lot répété ou motif d’ignorance      |
      | active with a diagnostic | yes                                            |
      | outside active           | mutant actif hors lot                          |
      | outside ignored          | yes                                            |
      | wrong source             | source du rapport                              |
      | different file list      | fichiers du rapport différents des lots prévus |
      | substituted file list    | fichiers du rapport différents des lots prévus |
      | duplicated file list     | fichiers du rapport différents des lots prévus |
      | unexpected report file   | fichier de mutation hors inventaire            |

  Scenario Outline: the mutation report includes every configured file and unique IDs, <case>
    Given a gate repository
    And the gate repository file "src/first.mjs" reads:
      """
      export const first = true;
      """
    And the gate repository file "src/second.mjs" reads:
      """
      export const second = false;
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    And the gate receives a mutation lot report with "<case>"
    Then that report proves its lots: "<result>"

    Examples:
      | case                                      | result                                         |
      | cross-file id collision                   | identifiant de mutant en double                |
      | repeated configuration omits another file | fichiers du rapport différents des lots prévus |

  Scenario: an empty projected lot still requires source proof when the whole file has a mutant
    Given a gate repository
    And the gate repository file "src/scoped.mjs" reads:
      """
      // old
      export const value = true;
      """
    And the gate first parent is committed
    And the gate repository file "src/scoped.mjs" reads:
      """
      // new
      export const value = true;
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    And the gate receives a mutation lot report with "omitted native file"
    Then that report proves its lots: "lot absent"

  Scenario: a configured source with no native mutants may be omitted from the report
    Given a gate repository
    And the gate repository file "src/scoped.mjs" reads:
      """
      export const value = Math.PI;
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    And the gate receives a mutation lot report with "omitted native file"
    Then that report proves its lots: "yes"

  Scenario Outline: an expected ignored mutant retains its exact evidence, <case>
    Given a gate repository
    And the gate repository file "src/scoped.mjs" reads:
      """
      // Stryker disable next-line BooleanLiteral: fixture �
      export const value = true;
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    And the gate receives a mutation lot report with "<case>"
    Then that report proves its lots: "<result>"

    Examples:
      | case                    | result    |
      | exact identities        | yes       |
      | native ignore drift     | ignorance |
      | lone surrogate in source | source du rapport |

  Scenario Outline: the scenarios of the <profile> profile are read from the features, which must be readable and not empty
    Given a gate repository
    Then the <profile> catalogue of the suite is refused when it is empty or partly invalid

    Examples:
      | profile  |
      | default  |
      | mutation |

  Scenario Outline: the local verdict requires an enclosing mutant with and without a contained mutant
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate cucumber report is the fixture "green"
    And the gate repository file "src/scoped.mjs" reads:
      """
      export function same(a, b) {
        return a ===
          <before>;
      }
      """
    And the gate first parent is committed
    And the gate repository file "src/scoped.mjs" reads:
      """
      export function same(a, b) {
        return a ===
          <after>;
      }
      """
    And the gate head is committed
    When the gate plans the "linux" job
    Then the gate writes exactly the literal mutation pattern "src/scoped.mjs"
    When the gate inventories the mutation scope
    And the gate receives a mutation lot report with "exact identities"
    And the gate checks the "linux" job
    Then the gate verdict is green
    When the gate receives a mutation lot report with "contained mutants only"
    And the gate checks the "linux" job
    Then the gate verdict is red
    And the gate output includes "lot"

    Examples:
      | before | after |
      | a      | b     |
      | false  | true  |

  Scenario: the local verdict keeps a file without native mutants that the report omits
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate cucumber report is the fixture "green"
    And the gate repository file "src/scoped.mjs" reads:
      """
      // old
      export const value = Math.PI;
      """
    And the gate first parent is committed
    And the gate repository file "src/scoped.mjs" reads:
      """
      // new
      export const value = Math.PI;
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    And the gate receives a mutation lot report with "omitted native file"
    And the gate checks the "linux" job
    Then the gate verdict is green

  Scenario: the local verdict refuses a report that omits a file with native mutants, even when none is on a changed line
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate cucumber report is the fixture "green"
    And the gate repository file "src/scoped.mjs" reads:
      """
      // old
      export const value = true;
      """
    And the gate first parent is committed
    And the gate repository file "src/scoped.mjs" reads:
      """
      // new
      export const value = true;
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    And the gate receives a mutation lot report with "omitted native file"
    And the gate checks the "linux" job
    Then the gate verdict is red
    And the gate output includes "src/scoped.mjs : lot absent du rapport de mutation"

  Scenario: the local verdict refuses an ignored mutant of a changed line that the inventory does not hold
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate cucumber report is the fixture "green"
    And the gate repository file "src/scoped.mjs" reads:
      """
      export const same = (a, b) => a === a;
      """
    And the gate first parent is committed
    And the gate repository file "src/scoped.mjs" reads:
      """
      export const same = (a, b) => a === b;
      """
    And the gate head is committed
    When the gate inventories the mutation scope
    And the gate receives a mutation lot report with "ignored outside the lots"
    And the gate checks the "linux" job
    Then the gate verdict is red
    And the gate output includes "mutant ignoré hors inventaire : extra"

Feature: A delivery target may name the fork a pull request comes from (packages/sandbox/src/target-publication.ts)
  To a repository the operator does not own, a delivery pushes to a fork and opens the pull request on the
  destination (docs/design/journal/506.md). `publication` names the head repository and its remote, the author of the
  published commit, and what is published. The key may be left out, on its own: absent, the description keeps its
  bytes, its SHA-256 and its receipts, and the delivery pushes to the destination repository as before.

  Background:
    Given a delivery target of the base form
    And the delivery target field "requires.gate" is set to '"none"'
    And the delivery target field "requires.ci" is set to '"none"'
    And the delivery target field "appendOnly" is set to '[]'
    And the delivery target field "requires.step.checks" is set to '[{"name":"test","command":["npm","test"],"limitSeconds":600}]'

  Scenario: a target without the key has no publication
    When the delivery target is parsed as a description read on the host
    Then the delivery target is accepted
    And the parsed delivery target names no publication

  Scenario: a publication is read with the checks to replay on the published tree
    Given the delivery target field "publication" is set to '{"repository":"operator/architect-os","remote":"fork","author":{"name":"Ada Lovelace","email":"ada@example.invalid"},"content":"change"}'
    When the delivery target is parsed as a description read on the host
    Then the delivery target is accepted
    And the parsed delivery target publication is '{"repository":"operator/architect-os","remote":"fork","author":{"name":"Ada Lovelace","email":"ada@example.invalid"},"content":"change","checks":[{"name":"test","command":["npm","test"],"limitSeconds":600}]}'

  Scenario Outline: the author of the published commit is named "<name>"
    Given the delivery target field "publication" is set to '{"repository":"operator/architect-os","remote":"fork","author":{"name":"<name>","email":"ada@example.invalid"},"content":"change"}'
    When the delivery target is parsed as a description read on the host
    Then the delivery target is accepted

    Examples:
      | name       |
      | A Lovelace |
      | Zoé        |
      | A          |

  Scenario Outline: a broken copy of the publication is refused: <case>
    Given the delivery target field "publication" is set to '{"repository":"operator/architect-os","remote":"fork","author":{"name":"Ada Lovelace","email":"ada@example.invalid"},"content":"change"}'
    And the delivery target field "<field>" is set to '<value>'
    When the delivery target is parsed as a description read on the host
    Then the delivery target is refused with a reason holding "<reason>"

    Examples:
      | case                               | field                    | value                       | reason                                                                           |
      | not an object                      | publication              | "fork"                      | $.publication                                                                    |
      | an unknown key                     | publication.force        | true                        | force                                                                            |
      | a repository without an owner      | publication.repository   | "architect-os"              | $.publication.repository                                                         |
      | the owner of the destination       | publication.repository   | "cdeust/other"              | $.publication.repository the head repository has another owner than the destination |
      | that owner in another case         | publication.repository   | "CDeust/architect-os"       | $.publication.repository the head repository has another owner than the destination |
      | the remote of the destination      | publication.remote       | "origin"                    | $.publication.remote the remote of the head repository is not the one of the destination |
      | a remote that holds ..             | publication.remote       | "a..b"                      | $.publication.remote                                                             |
      | an empty author name               | publication.author.name  | ""                          | $.publication.author.name                                                        |
      | an author name of spaces           | publication.author.name  | " "                         | $.publication.author.name                                                        |
      | an author name that ends its field | publication.author.name  | "Ada <x"                    | $.publication.author.name                                                        |
      | an author name with a line break   | publication.author.name  | "Ada\\nx"                    | $.publication.author.name                                                        |
      | an address without @               | publication.author.email | "ada"                       | $.publication.author.email                                                       |
      | an address that ends its field     | publication.author.email | "ada@example.invalid> x"    | $.publication.author.email                                                       |
      | an address after a line break      | publication.author.email | "x\\nada@example.invalid"    | $.publication.author.email                                                       |
      | a content nobody built             | publication.content      | "everything"                | $.publication.content                                                            |
      | no check at all                    | requires.step.checks     | "none"                      | $.requires.step.checks a publication replays each required check: every one is declared by its command |
      | a check named alone                | requires.step.checks     | ["test"]                    | $.requires.step.checks a publication replays each required check: every one is declared by its command |
      | a check of the launcher            | requires.step.checks     | [{"name":"compile","command":["node","${launcher}/change-check.mjs","compile"],"limitSeconds":60}] | $.requires.step.checks a program of the launcher judges the change of a step, never a published commit |
      | an outcome that may be refused     | requires.step.outcome    | "any"                       | $.requires.step.outcome a publication requires a step that passed                |
      | a continuous integration           | requires.ci              | {"workflow":"ci","jobs":["test"]} | $.requires.ci no trial branch is pushed to a fork                          |
      | an application                     | requires.identity        | {"app":"sample"}            | $.requires.identity a publication acts under the identity of the operator        |

  Scenario Outline: a publication without <key> is refused
    Given the delivery target field "publication" is set to '{"repository":"operator/architect-os","remote":"fork","author":{"name":"Ada Lovelace","email":"ada@example.invalid"},"content":"change"}'
    And the delivery target field "<key>" is removed
    When the delivery target is parsed as a description read on the host
    Then the delivery target is refused with a reason holding "$.<key>"

    Examples:
      | key                      |
      | publication.repository   |
      | publication.remote       |
      | publication.author       |
      | publication.author.name  |
      | publication.author.email |
      | publication.content      |

  Scenario: the description the launcher commits may not declare a gate with a publication
    Given the delivery target field "publication" is set to '{"repository":"operator/architect-os","remote":"fork","author":{"name":"Ada Lovelace","email":"ada@example.invalid"},"content":"change"}'
    And the delivery target field "requires.gate" is set to '{"command":["npm","run","gate"]}'
    When the delivery target is parsed
    Then the delivery target is refused with a reason holding "$.requires.gate no gate judges the published commit of a fork"

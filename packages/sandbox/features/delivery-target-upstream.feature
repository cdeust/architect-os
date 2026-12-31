Feature: A delivery target may name the repository its changes are meant for, and how its project is installed
  The loop can run entirely in a fork (docs/design/journal/510.md). `upstream` names the maintainer's repository, the
  branch a change is asked on and who signs the commit prepared for it. `prepare` names the commands a job without any
  secret plays, and the one folder they fill, outside every checkout (packages/sandbox/src/target-upstream.ts). Each key
  may be left out, on its own: absent, it stays absent, so that a description written before it keeps its bytes, its
  SHA-256 and its receipts.

  Background:
    Given a delivery target of the base form
    And the delivery target field "requires.gate" is set to '"none"'
    And the delivery target field "appendOnly" is set to '[]'
    And the delivery target field "requires.step.checks" is set to '[{"name":"test","command":["npm","test"],"limitSeconds":600}]'

  Scenario Outline: a target without the keys has none, <parsed>
    When the delivery target is <parsed>
    Then the parsed delivery target has no field "upstream"
    And the parsed delivery target has no field "prepare"

    Examples:
      | parsed                                  |
      | parsed                                  |
      | parsed as a description read on the host |

  Scenario Outline: the declared <field> is read as written
    Given the delivery target field "<field>" is set to '<value>'
    When the delivery target is parsed as a description read on the host
    Then the parsed delivery target field "<field>" is '<value>'

    Examples:
      | field    | value |
      | upstream | {"repository":"pygments/pygments","branch":"master","author":{"name":"Ada Lovelace","email":"ada@example.invalid"}} |
      | upstream | {"repository":"a/b","branch":"release/2.x","author":{"name":"Zoé","email":"a@b"}} |
      | upstream | {"repository":"curl/curl","branch":"master","author":{"name":"É K","email":"a@b"}} |
      | prepare  | {"environment":"/home/runner/aos-environment","commands":[["python3","-m","venv","/home/runner/aos-environment"]]} |
      | prepare  | {"environment":"/a.b_c-d/aos-environment","commands":[["a"],["b","c d"]]} |
      | prepare  | {"environment":"/.../aos-environment","commands":[["a"]]} |

  Scenario: a target that names no upstream may require a check by its name alone, or none
    Given the delivery target field "requires.step.checks" is set to '["test"]'
    And the delivery target field "requires.step.outcome" is set to '"any"'
    And the delivery target field "prepare" is set to '{"environment":"/a/aos-environment","commands":[["a"]]}'
    When the delivery target is parsed as a description read on the host
    Then the delivery target is accepted

  Scenario Outline: a broken copy of the upstream is refused: <case>
    Given the delivery target field "upstream" is set to '{"repository":"pygments/pygments","branch":"master","author":{"name":"Ada Lovelace","email":"ada@example.invalid"}}'
    And the delivery target field "<field>" is set to '<value>'
    When the delivery target is parsed as a description read on the host
    Then the delivery target is refused with a reason holding "<reason>"

    Examples:
      | case                               | field                 | value                    | reason |
      | not an object                      | upstream              | "pygments"               | $.upstream |
      | an unknown key                     | upstream.force        | true                     | force |
      | a repository without an owner      | upstream.repository   | "pygments"               | $.upstream.repository |
      | the owner of the target            | upstream.repository   | "cdeust/other"           | $.upstream.repository the upstream has another owner than the target |
      | that owner in another case         | upstream.repository   | "CDeust/other"           | $.upstream.repository the upstream has another owner than the target |
      | a branch that holds ..             | upstream.branch       | "a..b"                   | $.upstream.branch |
      | an empty author name               | upstream.author.name  | ""                       | $.upstream.author.name a name is not empty and holds no control character, < nor > |
      | an author name of spaces           | upstream.author.name  | " "                      | $.upstream.author.name a name is not empty and holds no control character, < nor > |
      | an author name that ends its field | upstream.author.name  | "Ada <x"                 | $.upstream.author.name a name is not empty and holds no control character, < nor > |
      | an author name with a line break   | upstream.author.name  | "Ada\\nx"                | $.upstream.author.name a name is not empty and holds no control character, < nor > |
      | an address without @               | upstream.author.email | "ada"                    | $.upstream.author.email an address is <name>@<domain> |
      | an address that ends its field     | upstream.author.email | "ada@example.invalid> x" | $.upstream.author.email an address is <name>@<domain> |
      | an address after a line break      | upstream.author.email | "x\\nada@example.invalid" | $.upstream.author.email an address is <name>@<domain> |
      | no check at all                    | requires.step.checks  | "none"                   | $.requires.step.checks an upstream replays each required check: every one is declared by its command |
      | a check named alone                | requires.step.checks  | ["test"]                 | $.requires.step.checks an upstream replays each required check: every one is declared by its command |
      | a check of the launcher            | requires.step.checks  | [{"name":"compile","command":["node","${launcher}/change-check.mjs","compile"],"limitSeconds":60}] | $.requires.step.checks a program of the launcher judges the change of a step, never a published commit |
      | a check of the launcher among others| requires.step.checks  | [{"name":"test","command":["npm","test"],"limitSeconds":60},{"name":"compile","command":["node","${launcher}/change-check.mjs","compile"],"limitSeconds":60}] | $.requires.step.checks a program of the launcher judges the change of a step, never a published commit |
      | an outcome that may be refused     | requires.step.outcome | "any"                    | $.requires.step.outcome an upstream requires a step that passed |

  Scenario Outline: a broken copy of the preparation is refused: <case>
    Given the delivery target field "prepare" is set to '{"environment":"/home/runner/aos-environment","commands":[["python3","-m","venv","x"]]}'
    And the delivery target field "<field>" is set to '<value>'
    When the delivery target is parsed as a description read on the host
    Then the delivery target is refused with a reason holding "<reason>"

    Examples:
      | case                         | field               | value       | reason |
      | not an object                | prepare             | "pip"       | $.prepare |
      | an unknown key               | prepare.secrets     | ["A"]       | secrets |
      | a relative environment       | prepare.environment | "a/aos-environment"    | $.prepare.environment the environment is an absolute path that ends by /aos-environment |
      | a folder of the root         | prepare.environment | "/aos-environment"     | $.prepare.environment the environment is an absolute path that ends by /aos-environment |
      | a folder of programs         | prepare.environment | "/home/runner/.local/bin" | $.prepare.environment the environment is an absolute path that ends by /aos-environment |
      | a name that ends like it     | prepare.environment | "/a/not-aos-environment" | $.prepare.environment the environment is an absolute path that ends by /aos-environment |
      | a final slash                | prepare.environment | "/a/aos-environment/"     | $.prepare.environment the environment is an absolute path that ends by /aos-environment |
      | a text before the path       | prepare.environment | "x\\n/a/aos-environment"  | $.prepare.environment the environment is an absolute path that ends by /aos-environment |
      | a name that leaves the path  | prepare.environment | "/a/../aos-environment"   | $.prepare.environment a name of the environment is neither . nor .. |
      | a name that says nothing     | prepare.environment | "/a/./aos-environment"    | $.prepare.environment a name of the environment is neither . nor .. |
      | no command                   | prepare.commands    | []          | $.prepare.commands |
      | a command without a word     | prepare.commands    | [[]]        | $.prepare.commands.0 |
      | an empty word                | prepare.commands    | [["a",""]]  | $.prepare.commands.0.1 a word of the command is not empty |
      | a word with a line break     | prepare.commands    | [["a\\nb"]] | $.prepare.commands.0.0 a word of the command is not empty |

  Scenario Outline: a declaration without <key> is refused
    Given the delivery target field "upstream" is set to '{"repository":"pygments/pygments","branch":"master","author":{"name":"Ada Lovelace","email":"ada@example.invalid"}}'
    And the delivery target field "prepare" is set to '{"environment":"/a/aos-environment","commands":[["a"]]}'
    And the delivery target field "<key>" is removed
    When the delivery target is parsed as a description read on the host
    Then the delivery target is refused with a reason holding "$.<key>"

    Examples:
      | key                   |
      | upstream.repository   |
      | upstream.branch       |
      | upstream.author       |
      | upstream.author.name  |
      | upstream.author.email |
      | prepare.environment   |
      | prepare.commands      |

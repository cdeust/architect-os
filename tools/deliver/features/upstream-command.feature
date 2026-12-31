Feature: the two commands of upstream-branch.yml prepare the branch for a maintainer
  `deliver --upstream check` and `deliver --upstream create`, whole (docs/design/journal/506.md): the real adapters on
  throwaway repositories that the git of the scenario puts behind the addresses of GitHub, and the scripted client of the
  forge. The check of the target is scripted; the real sandbox plays in features/sandbox/upstream-check-secrets.feature.
  Exit 0: done; 1: refused by name; 2: refused before any act; 3: a port threw.

  Background:
    Given a target worked by the loop, a fork of "maintainer/project", whose merged Build changes "src/fix.ts"

  Scenario: the checks are played without a token, then the branch is created with one, and the link is written
    When the upstream command "check step <before> <after>" runs without a token
    Then the upstream command exited 0
    And the check "test" was played where "src/fix.ts" is fixed, "theirs.md" is there and no path of the loop is
    And the job received the base and the commit, and its summary "check: <commit>"
    And the git of the target asked nothing with a credential
    And git was given the PATH of the process at each call
    When the upstream command "create step <before> <after> 7 <base> <commit>" runs with a token in GH_TOKEN
    Then the upstream command exited 0
    And the target has the branch "fix-step" at the commit, by "Ada Lovelace <ada@example.invalid>", saying "Fix the parser"
    And the credential was given for the address of the target alone, and is on no command line
    And the pull request 7 received the link "https://github.com/maintainer/project/compare/master...operator:fix-step?quick_pull=1&title=Fix%20the%20parser"
    And the summary of the job ends with that link
    And the client of the forge received the variables "GH_TOKEN PATH" alone
    And the maintainer received nothing

  Scenario: the token is given in GITHUB_TOKEN
    When the upstream command "check step <before> <after>" runs without a token
    And the upstream command "create step <before> <after> 7 <base> <commit>" runs with a token in GITHUB_TOKEN
    Then the upstream command exited 0
    And the client of the forge received the variables "GITHUB_TOKEN PATH" alone

  Scenario: the description is the one the merge was made on
    Given the merge of the Build also changes the description to another maintainer
    When the upstream command "check step <before> <after>" runs without a token
    Then the upstream command exited 0

  Scenario: a check that fails stops the branch, by name
    Given the check of the target fails
    When the upstream command "check step <before> <after>" runs without a token
    Then the upstream command exited 1 and said "stopped: un contrôle a échoué sur le commit proposé"
    And the job received nothing, and its summary "check: un contrôle a échoué sur le commit proposé"

  Scenario: the maintainer changed other lines of two files of the change
    Given the merge of the Build changes "docs/a.md" from "a b c d e" to "a B c d e", and the maintainer to "a b c d E"
    And the merge of the Build changes "docs/b.md" from "a b c d e" to "a b c D e", and the maintainer to "A b c d e"
    When the upstream command "check step <before> <after>" runs without a token
    Then the upstream command exited 0
    And the commit follows "theirs" of the maintainer, and holds "a B c d E" in "docs/a.md"
    And the summary of the job is:
      """
      check: <commit>, on another version of the maintainer: `"docs/a.md"`, `"docs/b.md"`. A reviewed line can now stand under the wrong heading or the wrong version, such as in the notes of a release they published since.
      """
    When the upstream command "create step <before> <after> 7 <base> <commit>" runs with a token in GH_TOKEN
    Then the upstream command exited 0
    And the pull request 7 received a text that says 'the version of these files that was reviewed: `"docs/a.md"`, `"docs/b.md"`.'

  Scenario: a conflict names its files, whose names command nothing, and the job is played again once they moved
    Given the merge of the Build changes "docs/`a`.md" from "a b c" to "a B c", and the maintainer to "a X c"
    When the upstream command "check step <before> <after>" runs without a token
    Then the upstream command exited 1 and said "voir docs/target.md, When the maintainer has moved"
    And the summary of the job is:
      """
      check: le mainteneur a changé les mêmes lignes ou les mêmes fichiers que l'étape : voir docs/target.md, When the maintainer has moved : `"docs/\u0060a\u0060.md"`
      """
    When the maintainer now has "a b c d" in "docs/`a`.md"
    And the upstream command "check step <before> <after>" runs without a token
    Then the upstream command exited 0
    And the commit follows "next" of the maintainer, and holds "a B c d" in "docs/`a`.md"

  Scenario: a name of a file of the maintainer that is not UTF-8 is refused, and named
    Given the maintainer now has a file whose name is written in latin1, "café.md"
    When the upstream command "check step <before> <after>" runs without a token
    Then the upstream command exited 1 and said "stopped: le dépôt du mainteneur contient un nom de fichier qui n'est pas en UTF-8 : `\"café.md\"`"
    And the job received nothing, and its summary "check: le dépôt du mainteneur contient un nom de fichier qui n'est pas en UTF-8 : `\"café.md\"`"

  Scenario: outside a job there is no summary and no output to write
    When the upstream command "check step <before> <after>" runs without a token, outside a job
    Then the upstream command exited 0
    And the job received nothing, and its summary ""

  Scenario: the project is prepared at the commit as its description says
    Given the target is prepared by a command that copies "src/fix.ts" and what it is told
    When the upstream command "check step <before> <after>" runs without a token
    Then the upstream command exited 0
    And the preparation saw "src/fix.ts" fixed, at home in the folder of the job

  Scenario Outline: <case>
    Given <state>
    When the upstream command "check step <before> <after>" runs without a token
    Then the upstream command exited 3 and said "<reason>"

    Examples:
      | case                                       | state                                              | reason                                                               |
      | the target had no description              | the target had no description before the merge     | architect-os deliver: the commit records no file at .aos/target.json |
      | the description is refused                 | the description had "remote" at "-x"               | architect-os deliver: the target description is refused: $.remote    |
      | the description is not UTF-8               | the description was written in latin1, with an accent | architect-os deliver: The encoded data was not valid for encoding utf-8 |
      | the description names no upstream          | the description had no "upstream"                  | architect-os deliver: the target names no upstream                   |
      | the Intent of the step is not there        | the merge of the Build removes the Intent          | architect-os deliver: the commit records no file at steps/_review/step/intent.md |

  Scenario Outline: the act <act> <token> is refused before anything is read
    When the upstream command "<arguments>" runs <token>
    Then the upstream command exited 2 and said "<reason>"

    Examples:
      | act    | token           | arguments                                       | reason                                                                                               |
      | check  | with a token in GH_TOKEN | check step <before> <after>                     | GH_TOKEN or GITHUB_TOKEN is set, and the code of the project that the checks play could read it      |
      | check  | with a token in GITHUB_TOKEN | check step <before> <after>                     | GH_TOKEN or GITHUB_TOKEN is set, and the code of the project that the checks play could read it      |
      | create | without a token | create step <before> <after> 7 <base> <commit>  | the host gives no GH_TOKEN nor GITHUB_TOKEN                                                          |

  Scenario Outline: the arguments "<arguments>" are refused
    When the upstream command "<arguments>" runs without a token
    Then the upstream command exited 2 and said its usage

    Examples:
      | arguments                                          |
      |                                                    |
      | publish step <before> <after>                      |
      | check                                              |
      | publish step <before> <after> 7 <base> <commit>    |
      | check ../step <before> <after>                     |
      | check step main <after>                            |
      | check step <before>                                |
      | check step <before> x<after>                       |
      | check step <before> <after>0                       |
      | check step <before> <after> more                   |
      | create step <before> <after> 7 <base>              |
      | create step <before> <after> 0 <base> <commit>     |
      | create step <before> <after> 7x <base> <commit>    |
      | create step <before> <after> x7 <base> <commit>    |
      | create step <before> <after> 7 main <commit>       |
      | create step <before> <after> 7 <base> HEAD         |
      | create step <before> <after> 7 <base> <commit> x   |

  Scenario: the dependencies of a process
    When I build the dependencies of the upstream command from a process
    Then they are its arguments, folder, environment, streams and signals, with git, gh and a player of checks
    And they add a text after the one a file holds

  Scenario Outline: the arguments of a process say which command it is: "<arguments>"
    When a process whose arguments are "<arguments>" asks for its command
    Then the process exits 2 with the usage "<usage>"

    Examples:
      | arguments        | usage                                                                                                                         |
      | --upstream check | deliver --upstream check <step> <before> <after>, or deliver --upstream create <step> <before> <after> <pull> <base> <commit> |
      | one two          | deliver <name> [--until ci \| --draft]                                                                                        |

  Scenario: the arguments of the act check name the step and the merge, and nothing the act create alone needs
    Then the words "check step" before two commits are read as the act, the step and the merge alone

Feature: main has one code owner, and an approval that comes late wakes the resolver
  The ruleset of main requires the approval of the code owner (docs/design/ruleset-main.json,
  docs/design/journal/404.md). GitHub finds the owner of a path in .github/CODEOWNERS, where the last matching line
  wins. The approval may come after the gate and the review: owner-approval.yml ends a run that says so, and the
  resolver of main reads the approval itself (workflows.feature). Both files are read here, with broken copies.

  Scenario: the committed code owners file gives the whole tree to the owner
    Given the committed copy of "the code owners file"
    Then its reader accepts it
    And no other place where GitHub looks for code owners holds a file

  Scenario: the committed notice holds nothing and wakes the resolver
    Given the committed copy of "the notice of an approval"
    Then its reader accepts it

  Scenario Outline: a broken copy is refused by name
    Given a copy of "<file>" "<defect>"
    Then its reader refuses it because "<reason>"

    Examples:
      | file                      | defect                                   | reason                                                                       |
      | the code owners file      | without a line                           | CODEOWNERS names nobody                                                      |
      | the code owners file      | with its line in a comment               | CODEOWNERS names nobody                                                      |
      | the code owners file      | that covers one directory                | CODEOWNERS does not cover the whole tree                                     |
      | the code owners file      | that names another owner                 | the whole tree is not owned by @cdeust alone                                 |
      | the code owners file      | that adds a second owner                 | the whole tree is not owned by @cdeust alone                                 |
      | the code owners file      | that names nobody                        | the whole tree is not owned by @cdeust alone                                 |
      | the code owners file      | that frees the workflows on a later line | a later line of CODEOWNERS takes /.github/workflows/ from the owner of the tree |
      | the code owners file      | that gives the scripts to another owner  | a later line of CODEOWNERS takes /scripts/ from the owner of the tree        |
      | the notice of an approval | under another name                       | the resolver does not wake on the name of the notice                         |
      | the notice of an approval | for a dismissed review too               | the notice has another trigger                                               |
      | the notice of an approval | that may write                           | the notice holds a permission                                                |
      | the notice of an approval | for a comment                            | the notice is not the one job of an approval of the owner on main            |
      | the notice of an approval | for the approval of anyone               | the notice is not the one job of an approval of the owner on main            |
      | the notice of an approval | for every base branch                    | the notice is not the one job of an approval of the owner on main            |
      | the notice of an approval | that checks the pull request out         | the notice uses an action or a value of the event                            |
      | the notice of an approval | that prints the review                   | the notice uses an action or a value of the event                            |

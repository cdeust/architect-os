Feature: Each day, the rules GitHub applies are compared with the ones the repository holds (docs/design/journal/434.md)
  The owner alone can change a ruleset, on a page of GitHub that no pull request shows. scripts/ci_rulesets.py reads each
  docs/design/ruleset-*.json and the ruleset GitHub applies under its name, and is red with the lines that differ
  (live.yml, job `rules`). The committed files themselves are held by ruleset-main.feature and ruleset-tag-main.feature.

  Scenario Outline: With <applied> on GitHub, the comparison ends in <end>
    Given GitHub applies <applied>
    When the rules are compared
    Then the comparison ends in <end> and says "<words>"

    Examples:
      | applied                                          | end     | words                                                                                  |
      | the committed rules                              | success | main: GitHub applies ruleset-main.json                                                 |
      | the committed rules                              | success | tag-main: GitHub applies ruleset-tag-main.json                                         |
      | the committed rules, each list in another order  | success | main: GitHub applies ruleset-main.json                                                 |
      | the committed rules beside others                | success | main: GitHub applies ruleset-main.json                                                 |
      | the committed rules, without who bypasses them   | success | main: GitHub does not show this token who may bypass the ruleset                       |
      | rules that do not require the verdict of the App | failure | -            "context": "aos-verdict",                                                 |
      | rules that do not require the verdict of the App | failure | The ruleset main is not the one of ruleset-main.json::https://github.com/o/r/rules/101 |
      | rules that do not require the verdict of the App | failure | tag-main: GitHub applies ruleset-tag-main.json                                         |
      | rules that an actor bypasses                     | failure | +      "bypass_mode": "always"                                                         |
      | rules that are only evaluated                    | failure | +  "enforcement": "evaluate",                                                          |
      | no rule for the tag main                         | failure | GitHub has 0 rulesets of this name                                                     |
      | two rulesets named main                          | failure | GitHub has 2 rulesets of this name                                                     |
      | nothing, since it refuses to answer              | failure | returned non-zero exit status 1                                                        |
      | nothing, since it gives no answer                | failure | ::error title=The rulesets of GitHub were not read::gh exited 1                        |

  Scenario Outline: With <applied>, the comparison <then>
    Given GitHub applies <applied>
    When the rules are compared
    Then the comparison <then>

    Examples:
      | applied                             | then                 |
      | nothing, since it gives no answer   | is started again     |
      | nothing, since it refuses to answer | is not started again |
      | rules that an actor bypasses        | is not started again |

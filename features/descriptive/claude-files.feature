Feature: .claude descriptive files
  The files Claude Code reads in this repository are checked against the frontmatter schemas of the subagent and
  slash command references. The Examples list the committed files: a new file in .claude/agents or
  .claude/commands adds its row.

  Scenario Outline: subagent <file> has a valid frontmatter and a prompt
    Given the committed file ".claude/agents/<file>"
    Then it has a valid subagent frontmatter and a prompt
    And its subagent name is the name of the file

    Examples:
      | file                       |
      | architecture-reviewer.md   |
      | security-reviewer.md       |
      | test-reviewer.md           |

  Scenario Outline: command <file> has a valid frontmatter, and every subagent it names exists
    Given the committed file ".claude/commands/<file>"
    Then it has a valid command frontmatter and a prompt
    And every subagent it names exists in .claude/agents

    Examples:
      | file         |
      | review-pr.md |

  Scenario: a descriptive file with an invalid frontmatter is rejected
    Then a text without frontmatter is rejected
    And a subagent frontmatter without description is rejected
    And a subagent frontmatter with the misspelt field allowed_tools is rejected

  Scenario: .claude/settings.json stays valid JSON with permission rule lists
    Then the committed .claude/settings.json is valid JSON with permission rule lists

  Scenario: .claude/settings.json enables the security plugins of the official marketplace
    Then the committed .claude/settings.json enables "security-guidance@claude-plugins-official"
    And the committed .claude/settings.json enables "claude-security@claude-plugins-official"
    And a .claude/settings.json that turns "claude-security@claude-plugins-official" off is rejected

  Scenario: .claude/settings.json denies the calls a session is spared
    Friction, not a control (docs/infrastructure.md, "What a session is spared"): what holds `main` is its ruleset.
    Then the committed .claude/settings.json denies every call a session is spared

  Scenario Outline: a .claude/settings.json without the denial <rule> is rejected
    Then a .claude/settings.json without the denial "<rule>" is rejected for it

    Examples:
      | rule                                     |
      | Bash(git merge-base *)                   |
      | Bash(gh pr update-branch *)              |
      | Bash(gh pr merge *)                      |
      | Bash(gh * pr merge*)                     |
      | Bash(gh api */merge -X PUT*)             |
      | Bash(gh api */merge --method PUT*)       |
      | Bash(gh api -X PUT */merge*)             |
      | Bash(gh api --method PUT */merge*)       |
      | Bash(gh api *mergePullRequest*)          |
      | mcp__github__merge_pull_request          |
      | mcp__github__update_pull_request_branch  |
      | Bash(git push * main)                    |
      | Bash(git push * main *)                  |
      | Bash(git push *:main)                    |
      | Bash(git push *:main *)                  |
      | Bash(git push *:refs/heads/main)         |
      | Bash(gh api *rulesets* -X P*)            |
      | Bash(gh api *rulesets* -X DELETE*)       |
      | Bash(gh api *rulesets* --method P*)      |
      | Bash(gh api *rulesets* --method DELETE*) |
      | Bash(gh api -X P* *rulesets*)            |
      | Bash(gh api -X DELETE *rulesets*)        |
      | Bash(gh api --method P* *rulesets*)      |
      | Bash(gh api --method DELETE *rulesets*)  |
      | Bash(gh api *rulesets* --input*)         |
      | Bash(gh api --input* *rulesets*)         |

  Scenario: .claude/settings.json allows ./aos commands and never bare npm or cucumber-js
    Then the committed .claude/settings.json allows the repository launcher commands

  Scenario Outline: a .claude/settings.json that allows <rule> is rejected
    Then a .claude/settings.json that allows "<rule>" is rejected

    Examples:
      | rule                     |
      | Bash(npm run *)          |
      | Bash(npm test)           |
      | Bash(npx cucumber-js *)  |

  Scenario: .claude/settings.json hooks validate and point to existing scripts
    Then the committed .claude/settings.json has valid hooks pointing to existing files

  Scenario Outline: a broken copy of .claude/settings.json hooks is rejected: <defect>
    Then a .claude/settings.json hook copy broken with "<defect>" is rejected

    Examples:
      | defect                        |
      | unknown event                 |
      | missing script                |
      | directory path                |
      | pre-tool points to formatter  |
      | bash guard matcher is Read    |
      | unanchored relative path      |

  Scenario Outline: guard-bash hook handles "<command>" with exit code <code>
    When the guard-bash hook checks the Bash command "<command>"
    Then the guard-bash hook exits with code <code>

    Examples:
      | command                                    | code |
      | npm test                                                        | 2    |
      | npm run lint                                                    | 2    |
      | npm --silent test                                               | 2    |
      | npm --prefix . run lint                                         | 2    |
      | npm --prefix ${PWD} run lint                                    | 2    |
      | npm --prefix ${PWD} test                                        | 2    |
      | npm --prefix $(pwd) run lint                                        | 2    |
      | npm --prefix $( ( (pwd) ) ) run lint                                | 2    |
      | npm --prefix $(git rev-parse --show-toplevel) run lint              | 2    |
      | ROOT=$(git rev-parse --show-toplevel) npm test                      | 2    |
      | npm -C . run lint                                                   | 2    |
      | env npm test                                                        | 2    |
      | env FOO=1 npm --silent test                                         | 2    |
      | env -S 'npm test'                                                   | 2    |
      | env -iS 'npm test'                                                  | 2    |
      | env -S 'npm\_test'                                                  | 2    |
      | env -S 'npm test\\c'                                                | 2    |
      | env -S 'A=x\\ty npm test'                                           | 2    |
      | env -S 'A=x\\ny npm test'                                           | 2    |
      | env -S 'A=x\\ry npm test'                                           | 2    |
      | env -S 'npm\\ttest'                                                 | 0    |
      | env --split-string='FOO=1 npm --silent run lint'                    | 2    |
      | echo $(npm test)                                                    | 2    |
      | echo $( ( (npm test) ) )                                            | 2    |
      | echo `npm test`                                                     | 2    |
      | echo $(echo $(pwd); npm test)                                       | 2    |
      | echo $(echo $(pwd) && ./aos -- npm test)                            | 0    |
      | echo ${var:-$(pwd)} && npm test                                     | 2    |
      | echo ok &&{ npm test; }                                             | 2    |
      | (npm test)                                                          | 2    |
      | (cd docs && npm test)                                               | 2    |
      | { npm test; }                                                       | 2    |
      | npx cucumber-js features/a.feature                                  | 2    |
      | npx --no-install cucumber-js x.feature                              | 2    |
      | npx cucumber-js --profile replay --profile default x.feature        | 2    |
      | npx cucumber-js --profile default --profile replay x.feature        | 2    |
      | npx cucumber-js --profile replay ${PWD}/x.feature --profile default | 2    |
      | npx cucumber-js -pdefault --profile replay x.feature                | 2    |
      | npx cucumber-js --profile replay -pdefault x.feature                | 2    |
      | npx cucumber-js -p=replay x.feature                                 | 2    |
      | npx cucumber-js -preplay x.feature                                  | 0    |
      | cd foo && npm test                                                  | 2    |
      | echo ok \| npm test                                                 | 2    |
      | echo ok && ./aos -- npm test                                        | 0    |
      | echo {a,b}                                                          | 0    |
      | env -S './aos -- npm test'                                          | 0    |
      | ./aos -- npm run test:files -- x.feature                        | 0    |
      | '$LAUNCHER/aos' -- npm test                                     | 0    |
      | echo 'a; npm test'                                              | 0    |
      | npx cucumber-js --profile replay x.feature                      | 0    |
      | git status --short                                              | 0    |

  Scenario: guard-bash hook allows double-quoted launcher, malformed JSON, empty stdin, and works from nested directories
    Then the guard-bash hook handles edge inputs and nested execution via CLAUDE_PROJECT_DIR

  Scenario: format-edited hook formats in-repo files with spaces and skips external aliases and protected paths
    Then the format-edited hook respects hard links, symlinks, protected paths, and nested directories

  Scenario Outline: skill <file> has a valid frontmatter, matching folder name, and no banned guidance
    Given the committed file ".claude/skills/<file>"
    Then it has a valid skill frontmatter and a prompt
    And its skill name matches its parent folder
    And the skill contains no reference to rejected tools or pushing to main

    Examples:
      | file             |
      | ub-mode/SKILL.md |
      | verify/SKILL.md  |

  Scenario: a skill with an invalid frontmatter or banned guidance is rejected
    Then a skill frontmatter without description is rejected
    And a skill that mentions crapper, dryer, or pushing to main is rejected

  Scenario Outline: rule <file> has valid path scoping and a prompt
    Given the committed file ".claude/rules/<file>"
    Then it has a valid rule frontmatter with non-empty paths and a prompt

    Examples:
      | file               |
      | testing.md         |
      | sandbox-and-ci.md  |
      | rattle-and-docs.md |

  Scenario: a rule without paths is rejected
    Then a rule frontmatter without paths is rejected

  Scenario: dev-mcp.json example defines a read-only official GitHub MCP server
    Then the committed docs/examples/dev-mcp.json is a valid read-only GitHub MCP config

  Scenario Outline: a broken copy of docs/examples/dev-mcp.json is rejected: <defect>
    Then a copy of docs/examples/dev-mcp.json broken with "<defect>" is rejected

    Examples:
      | defect                   |
      | gh mcp                   |
      | missing stdio subcommand |
      | missing read-only arg    |
      | missing read-only env    |
      | hardcoded token          |

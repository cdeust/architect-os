Feature: .claude descriptive files
  The files Claude Code reads in this repository are checked against the frontmatter schemas of the subagent and
  slash command references. The Examples list the committed files: a new file in .claude/agents or
  .claude/commands adds its row.

  Scenario Outline: subagent <file> has a valid frontmatter and a prompt
    Given the committed file ".claude/agents/<file>"
    Then it has a valid subagent frontmatter and a prompt
    And its subagent name is the name of the file
    And it can read and search, and run nothing

    Examples:
      | file                       |
      | architecture-reviewer.md   |
      | security-reviewer.md       |
      | test-reviewer.md           |

  Scenario Outline: command <file> has a valid frontmatter, and names the three reviewers
    Given the committed file ".claude/commands/<file>"
    Then it has a valid command frontmatter and a prompt
    And it names each reviewer of .claude/agents and no other
    And a copy that names no architecture-reviewer is rejected
    And a copy that names no security-reviewer is rejected
    And a copy that names no test-reviewer is rejected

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

  Scenario: .claude/settings.json allows the checks of the repository through ./aos, and nothing else
    Then the committed .claude/settings.json allows the repository launcher commands and no other

  Scenario Outline: a .claude/settings.json that allows <rule> is rejected
    Then a .claude/settings.json that allows "<rule>" is rejected

    Examples:
      | rule                     |
      | Bash(./aos -- npm run *) |
      | Bash(npm run *)          |
      | Bash(npm test)           |
      | Bash(npx cucumber-js *)  |
      | Bash(*)                  |
      | Bash                     |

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

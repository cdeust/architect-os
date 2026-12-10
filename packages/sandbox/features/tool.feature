Feature: code.json, the descriptive file of the 1a.0 tool

  Scenario: loads against the strict schema: builder profile, launcher prompt, claude --bare with every input explicit
    When I load the committed code.json
    Then the tool profile is "builder"
    And the tool command is exactly "claude --bare --settings ${config}/settings.json --strict-mcp-config --disable-slash-commands --setting-sources user"
    And the tool launcher prompt file is "prompts/build.md"
    And the tool auth proxy upstream is "https://api.anthropic.com"

  Scenario: the auth proxy options are those of code.json, the usage log under the runtime root
    When I load the committed code.json
    And I build the auth proxy options with the session token "session-t"
    Then the auth proxy options carry the upstream, routes, betas and policy of code.json
    And the auth proxy options carry the session token "session-t" and the given credential source
    And the auth proxy options carry the scheme "bearer"
    And the auth proxy usage log is "state/usage.jsonl" under the runtime root

  Scenario: the auth proxy options carry an explicit x-api-key scheme
    When I load the committed code.json
    And I build the auth proxy options with the session token "session-t" and the scheme "x-api-key"
    Then the auth proxy options carry the scheme "x-api-key"

  Scenario: accepts a copy with two routes
    When I change a copy of the committed code.json to have two routes
    Then parsing the changed code.json succeeds

  Scenario Outline: rejects a broken copy with <defect>
    When I break a copy of the committed code.json with <defect>
    Then parsing the broken code.json fails

    Examples:
      | defect                 |
      | a misspelt key         |
      | an empty command       |
      | a plain-http upstream  |
      | an xhttps upstream     |
      | an httpsx upstream     |
      | an unanchored route    |
      | no body field          |
      | a zero body size limit |
      | a fractional body size |
      | an absolute launcher prompt file |
      | a launcher prompt file outside the package |
      | an empty launcher prompt file |
      | a usage log in the old host home |
      | a usage log above persistent state |
      | no launcher prompt file |
      | a command without --disable-slash-commands |

  Scenario: a usage journal outside runtime state reports which path policy was violated
    When I break a copy of the committed code.json with a usage log above persistent state
    Then parsing the broken code.json fails with the message "invalid runtime state log path"

  Scenario Outline: a launcher prompt file outside the launcher package is refused by name: <defect>
    When I break a copy of the committed code.json with <defect>
    Then parsing the broken code.json fails with the message "chemin relatif à packages/sandbox, sans .."

    Examples:
      | defect                                     |
      | an absolute launcher prompt file           |
      | a launcher prompt file outside the package |

  Scenario Outline: a credential command whose program is not its one canonical absolute path is refused by name: <defect>
    The command runs without a shell and without PATH: its program is never looked up.

    When I break a copy of the committed code.json with <defect>
    Then parsing the broken code.json fails with the message "its program is not an absolute path in its canonical form (no \"..\", no \".\", no doubled nor trailing slash)"

    Examples:
      | defect                                     |
      | a relative credential program              |
      | a credential program with a trailing slash |
      | a credential program with ..               |

  Scenario Outline: rejects a credential command that is not a program then non-empty arguments: <defect>
    When I break a copy of the committed code.json with <defect>
    Then parsing the broken code.json fails

    Examples:
      | defect                       |
      | an empty credential command  |
      | an empty credential argument |

  Scenario: review.json loads against the strict schema: reviewer profile, launcher prompt file
    When I load the committed review.json
    Then the tool profile is "reviewer"
    And the tool launcher prompt file is "prompts/review.md"
    And the tool command is exactly "claude --bare --settings ${config}/settings.json --strict-mcp-config --setting-sources user"

  Scenario: scout.json loads against the strict schema: reviewer profile, the prompt of the scouts, the same command and proxy as review.json
    When I load the committed scout.json
    Then the tool profile is "reviewer"
    And the tool launcher prompt file is "prompts/scout.md"
    And the tool command is exactly "claude --bare --settings ${config}/settings.json --strict-mcp-config --disable-slash-commands --setting-sources user"
    And the scout.json auth proxy and command are those of review.json, with --disable-slash-commands

  Scenario: fresh.json loads against the strict schema: reviewer profile, the prompt of the fresh inputs, the same command and proxy as review.json
    When I load the committed fresh.json
    Then the tool profile is "reviewer"
    And the tool launcher prompt file is "prompts/fresh.md"
    And the tool command is exactly "claude --bare --settings ${config}/settings.json --strict-mcp-config --disable-slash-commands --setting-sources user"
    And the fresh.json auth proxy and command are those of review.json, with --disable-slash-commands

  Scenario Outline: rejects a broken copy of fresh.json with <defect>
    When I break a copy of the committed fresh.json with <defect>
    Then parsing the broken code.json fails

    Examples:
      | defect                                     |
      | a misspelt key                             |
      | an empty command                           |
      | a plain-http upstream                      |
      | an unanchored route                        |
      | an absolute launcher prompt file           |
      | a launcher prompt file outside the package |
      | no launcher prompt file                    |
      | a command without --disable-slash-commands |

  Scenario Outline: rejects a broken copy of scout.json with <defect>
    When I break a copy of the committed scout.json with <defect>
    Then parsing the broken code.json fails

    Examples:
      | defect                                     |
      | a misspelt key                             |
      | an empty command                           |
      | a plain-http upstream                      |
      | an xhttps upstream                         |
      | an httpsx upstream                         |
      | an unanchored route                        |
      | no body field                              |
      | a zero body size limit                     |
      | a fractional body size                     |
      | an absolute launcher prompt file           |
      | a launcher prompt file outside the package |
      | an empty launcher prompt file              |
      | a usage log in the old host home |
      | a usage log above persistent state |
      | no launcher prompt file                    |
      | a command without --disable-slash-commands |

  Scenario: reflect.json loads against the strict schema: reviewer profile, the prompt of the reflection, the same command and proxy as review.json
    When I load the committed reflect.json
    Then the tool profile is "reviewer"
    And the tool launcher prompt file is "prompts/reflect.md"
    And the tool command is exactly "claude --bare --settings ${config}/settings.json --strict-mcp-config --disable-slash-commands --setting-sources user"
    And the reflect.json auth proxy and command are those of review.json, with --disable-slash-commands

  Scenario Outline: rejects a broken copy of reflect.json with <defect>
    When I break a copy of the committed reflect.json with <defect>
    Then parsing the broken code.json fails

    Examples:
      | defect                                     |
      | a misspelt key                             |
      | an empty command                           |
      | a plain-http upstream                      |
      | an xhttps upstream                         |
      | an httpsx upstream                         |
      | an unanchored route                        |
      | no body field                              |
      | a zero body size limit                     |
      | a fractional body size                     |
      | an absolute launcher prompt file           |
      | a launcher prompt file outside the package |
      | an empty launcher prompt file              |
      | a usage log in the old host home |
      | a usage log above persistent state |
      | no launcher prompt file                    |
      | a command without --disable-slash-commands |

  Scenario: spec.json loads against the strict schema: reviewer profile, the prompt of the Spec planning sessions, the same command and proxy as review.json
    When I load the committed spec.json
    Then the tool profile is "reviewer"
    And the tool launcher prompt file is "prompts/spec.md"
    And the tool command is exactly "claude --bare --settings ${config}/settings.json --strict-mcp-config --disable-slash-commands --setting-sources user"
    And the spec.json auth proxy and command are those of review.json, with --disable-slash-commands

  Scenario Outline: rejects a broken copy of spec.json with <defect>
    When I break a copy of the committed spec.json with <defect>
    Then parsing the broken code.json fails

    Examples:
      | defect                                     |
      | a misspelt key                             |
      | an empty command                           |
      | a plain-http upstream                      |
      | an unanchored route                        |
      | no body field                              |
      | an absolute launcher prompt file           |
      | a launcher prompt file outside the package |
      | a usage log above persistent state         |
      | no launcher prompt file                    |
      | a command without --disable-slash-commands |

  Rule: a session of the loop loads no skill nor command of its folder (journal §229)

    Scenario Outline: a copy of <tool> without --disable-slash-commands is refused on its command, by name
      When I break a copy of the committed launcher tool "<tool>" with a command without --disable-slash-commands
      Then parsing the broken tool fails on its command alone, with the message "une session sans --disable-slash-commands ni --setting-sources user chargerait les skills, les commandes ou les réglages de son dossier"

      Examples:
        | tool         |
        | code.json    |
        | scout.json   |
        | fresh.json   |
        | reflect.json |
        | spec.json    |

    Scenario Outline: <tool> loads without --disable-slash-commands: <why>
      When I load the committed <tool>
      Then the tool launcher prompt file is "<prompt>"
      And the tool command is exactly "<command>"

      Examples:
        | tool           | prompt               | command                                                                | why                                                                                   |
        | ci-review.json | prompts/ci-review.md | claude --settings ${config}/settings.json --strict-mcp-config          | the replay of the CI review, on the base the host lays                                |
        | review.json    | prompts/review.md    | claude --bare --settings ${config}/settings.json --strict-mcp-config --setting-sources user | with the flag its specimen held 8 replays of 12, without it 11 of 11 (journal §229)    |

    Scenario Outline: review.json is exempt only with its exact command: a copy that <change> is refused
      The review keeps no --disable-slash-commands (journal §229: 8 of 12 replays held with it, 11 of 11 without).
      Its exemption is a closed list, its command word for word: under --bare Claude Code 2.1.326 still honours
      --plugin-dir, --add-dir, --agents and --settings (its help), so no word may be added, removed or changed.

      When I give a copy of the committed launcher tool "review.json" the command <command>
      Then parsing the broken tool fails on its command alone, with the message "une session sans --disable-slash-commands ni --setting-sources user chargerait les skills, les commandes ou les réglages de son dossier"

      Examples:
        | change                                   | command                                                                                                           |
        | drops --bare                             | ["claude","--settings","${config}/settings.json","--strict-mcp-config","--setting-sources","user"]                                          |
        | allows Skill with an equals sign         | ["claude","--bare","--settings","${config}/settings.json","--strict-mcp-config","--setting-sources","user","--allowedTools=Skill"]          |
        | allows Skill by the dashed option        | ["claude","--bare","--settings","${config}/settings.json","--strict-mcp-config","--setting-sources","user","--allowed-tools=Skill"]         |
        | lists Skill after a semicolon            | ["claude","--bare","--settings","${config}/settings.json","--strict-mcp-config","--setting-sources","user","--allowedTools","Bash;Skill"]   |
        | allows Skill with a pattern              | ["claude","--bare","--settings","${config}/settings.json","--strict-mcp-config","--setting-sources","user","--allowedTools","Read Skill:*"] |
        | asks for the default tools               | ["claude","--bare","--settings","${config}/settings.json","--strict-mcp-config","--setting-sources","user","--tools","default"]             |
        | loads a plugin of the worktree           | ["claude","--bare","--settings","${config}/settings.json","--strict-mcp-config","--setting-sources","user","--plugin-dir","${worktree}/.claude"] |
        | adds the worktree as a directory         | ["claude","--bare","--settings","${config}/settings.json","--strict-mcp-config","--setting-sources","user","--add-dir","${worktree}"]       |
        | defines an agent with the Skill tool     | ["claude","--bare","--settings","${config}/settings.json","--strict-mcp-config","--setting-sources","user","--agents","{\"r\":{\"description\":\"r\",\"prompt\":\"r\",\"tools\":[\"Skill\"]}}"] |
        | gives inline settings that allow Skill   | ["claude","--bare","--settings","{\"permissions\":{\"allow\":[\"Skill\"]}}","--strict-mcp-config","--setting-sources","user"]          |
        | reads its settings from the worktree     | ["claude","--bare","--settings","${worktree}/.claude/settings.json","--strict-mcp-config","--setting-sources","user"]                      |
        | loads the project's setting source       | ["claude","--bare","--settings","${config}/settings.json","--strict-mcp-config","--setting-sources","project"]    |
        | reads an MCP configuration of the worktree | ["claude","--bare","--settings","${config}/settings.json","--strict-mcp-config","--setting-sources","user","--mcp-config","${worktree}/.mcp.json"] |
        | reads every setting source               | ["claude","--bare","--settings","${config}/settings.json","--strict-mcp-config"] |
        | skips every permission                   | ["claude","--bare","--settings","${config}/settings.json","--strict-mcp-config","--setting-sources","user","--dangerously-skip-permissions"] |

    Scenario Outline: ci-review.json is exempt only with its exact command: a copy that <change> is refused
      When I give a copy of the committed launcher tool "ci-review.json" the command <command>
      Then parsing the broken tool fails on its command alone, with the message "une session sans --disable-slash-commands ni --setting-sources user chargerait les skills, les commandes ou les réglages de son dossier"

      Examples:
        | change                       | command                                                                                          |
        | is only an allow of Skill    | ["claude","--allowedTools","Skill"]                                                              |
        | adds a word                  | ["claude","--settings","${config}/settings.json","--strict-mcp-config","--add-dir","${worktree}"] |
        | takes the command of review  | ["claude","--bare","--settings","${config}/settings.json","--strict-mcp-config","--setting-sources","user"] |

    Scenario: a copy of code.json given the prompt and the exact command of the review is accepted: the exemption is that pair
      When I give a copy of the committed launcher tool "code.json" the prompt "prompts/review.md" and the command ["claude","--bare","--settings","${config}/settings.json","--strict-mcp-config","--setting-sources","user"]
      Then parsing the broken tool succeeds

    Scenario Outline: a copy of <tool> that reads more than the user settings is refused on its command, by name: <defect>
      Under --bare, Claude Code 2.1.326 still reads the env of the worktree's .claude/settings.json (journal §229).

      When I break a copy of the committed launcher tool "<tool>" with <defect>
      Then parsing the broken tool fails on its command alone, with the message "une session sans --disable-slash-commands ni --setting-sources user chargerait les skills, les commandes ou les réglages de son dossier"

      Examples:
        | tool         | defect                                          |
        | code.json    | a command that reads every setting source       |
        | scout.json   | a command that reads every setting source       |
        | fresh.json   | a command that reads every setting source       |
        | reflect.json | a command that reads every setting source       |
        | spec.json    | a command that reads every setting source       |
        | code.json    | a command that reads the project settings       |
        | code.json    | a command that names user after another option  |

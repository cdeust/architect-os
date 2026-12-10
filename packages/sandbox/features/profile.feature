Feature: Builder profile template
  profiles/builder.json is a descriptive file: strict schema, variables resolved by the adapter, closed environment.

  Scenario: loads the committed file against the strict schema
    When I load the committed builder profile
    Then the profile grants at least one write path

  Scenario: carries the builder profile adopted in decision 1 (platform-v3-srt.md, §8)
    When I load the committed builder profile
    Then the profile allows writing to at least:
      | ${worktree}                                 |
      | ${config}                                   |
      | ${tmp}                                      |
    And the profile allows writing to nothing under "${home}/.claude"
    And the profile denies writing to exactly:
      | ${repo}/.git                                               |
      | ${worktree}/.git                                           |
      | ${worktree}/.claude/settings.json                          |
      | ${worktree}/.claude/settings.local.json                    |
      | ${worktree}/steps                                          |
      | ${worktree}/reflection                                     |
      | ${config}/settings.json                                    |
      | /tmp/claude |
      | /private/tmp/claude |
      | ${runtime}/cache |
      | ${runtime}/state |
    And the profile denies reading exactly:
      | ${home}/.ssh              |
      | ${home}/.aws              |
      | ${home}/.gnupg            |
      | ${home}/.config/gh        |
      | ${home}/.config/architect-os |
      | ${home}/.npmrc            |
      | ${home}/.netrc            |
      | ${home}/.claude           |
      | ${home}/.claude.json      |
      | ${home}/Library/Keychains |
      | ${home}/.local/share/keyrings |
      | ${home}/.local/share/kwalletd |
      | ${sandboxes}               |
      | ${home}/.npm |
      | ${runtime}/run |
      | ${runtime}/state |
    And the profile allows reading exactly:
      | ${config} |
      | ${tmp} |
      | ${worktree} |
    And the profile allows a pseudo-terminal
    And the profile sets the variable "CLAUDE_CODE_TMPDIR" to "${tmp}"
    And the profile unsets exactly the variables:
      | NO_PROXY |
      | no_proxy |

  Scenario: the builder reads the history of the repository on demand, and cannot write it (I4)
    When I load the committed builder profile
    Then the profile lets a session read the history of the repository
    And the profile denies writing to exactly:
      | ${repo}/.git                                               |
      | ${worktree}/.git                                           |
      | ${worktree}/.claude/settings.json                          |
      | ${worktree}/.claude/settings.local.json                    |
      | ${worktree}/steps                                          |
      | ${worktree}/reflection                                     |
      | ${config}/settings.json                                    |
      | /tmp/claude |
      | /private/tmp/claude |
      | ${runtime}/cache |
      | ${runtime}/state |

  Scenario: reaches the model only through the host auth proxy, with a session token as API key and its own config dir and deny rules
    When I load the committed builder profile
    Then the profile allows the network domains exactly:
      | 127.0.0.1:${authProxyPort} |
      | registry.npmjs.org         |
    And the profile sets the variables:
      | ANTHROPIC_BASE_URL               | http://127.0.0.1:${authProxyPort} |
      | ANTHROPIC_API_KEY                | ${sessionToken}                   |
      | CLAUDE_CODE_SUBPROCESS_ENV_SCRUB | 1                                 |
      | CLAUDE_CONFIG_DIR                | ${config}                         |
    When I resolve the profile with the test variables
    Then the resolved file "/t/aos/config/settings.json" equals '{"sandbox":{"enabled":false},"permissions":{"allow":["Bash","Read","Edit(//r/.claude/worktrees/w/**)"],"deny":["Skill","Bash(git push *)","Bash(git config *)","Bash(security *)","Read(//h/.ssh/**)","Edit(//h/.ssh/**)","Read(//h/.aws/**)","Edit(//h/.aws/**)","Read(//h/.gnupg/**)","Edit(//h/.gnupg/**)","Read(//h/.config/gh/**)","Edit(//h/.config/gh/**)","Read(//h/.npmrc)","Edit(//h/.npmrc)","Read(//h/.netrc)","Edit(//h/.netrc)","Read(//h/.claude/**)","Edit(//h/.claude/**)","Read(//h/.claude.json)","Edit(//h/.claude.json)","Read(//h/Library/Keychains/**)","Edit(//h/Library/Keychains/**)","Edit(//r/.git/hooks/**)","Edit(//r/.git/config)","Edit(//r/.claude/worktrees/w/.claude/**)","Edit(//r/.claude/worktrees/w/steps/**)","Edit(//r/.claude/worktrees/w/reflection/**)"]}}'
    And the resolved file "/t/aos/config/.claude.json" contains '{"projects":{"/r":{"hasTrustDialogAccepted":true},"/r/.claude/worktrees/w":{"hasTrustDialogAccepted":true}}}'

  Scenario: never makes the user settings, ~/.claude.json, plugins or the main repo writable
    When I load the committed builder profile
    And I resolve the profile with the test variables
    Then none of these paths is writable:
      | /h/.claude/settings.json                                    |
      | /h/.claude.json                                             |
      | /h/.claude/plugins/x                                        |
      | /r/.git/hooks/pre-commit                                    |
      | /r/.git/config                                              |
      | /r/.git/worktrees/w/commondir                               |
      | /r/.git/worktrees/w/gitdir                                  |
      | /r/.git/worktrees/w/config.worktree                         |
      | /r/.git/refs/heads/main                                     |
      | /r/.git/packed-refs                                         |
      | /r/.git/logs/HEAD                                          |
      | /r/.git/objects/ab/cdef                                     |
      | /r/.git/refs/heads/feat/x                                   |
      | /r/.git/worktrees/w/HEAD                                    |
      | /r/.git/worktrees/w/index                                   |
      | /r/.claude/worktrees/w/.git                                 |
      | /r/.claude/worktrees/w/.claude/settings.json                |
      | /r/.claude/worktrees/w/.claude/settings.local.json          |
      | /r/node_modules/.bin/srt                                    |
      | /r/packages/sandbox/profiles/builder.json                   |
      | /t/aos/profile.json                                         |
      | /t/aos/config/settings.json                                 |
    And all of these paths are writable:
      | /r/.claude/worktrees/w/src/a.ts                             |
      | /t/aos/config/projects/p/s.jsonl                            |
      | /t/aos/config/plugins/data/builder-guard-inline/x           |
      | /t/aos/config/.claude.json                                  |
      | /t/aos/tmp/x                                                |

  Scenario Outline: rejects a broken copy with <defect>
    When I break a copy of the committed profile with <defect>
    Then parsing the broken profile fails with "PROFILE_INVALID"

    Examples:
      | defect                                  |
      | a weakening option                      |
      | a misspelt key [T-01]                   |
      | filesystem.disabled                     |
      | allowGitConfig                          |
      | an API key passed through               |
      | a config dir set                        |
      | NO_PROXY passed through                 |
      | a literal token written in the file     |
      | a base URL to another host              |
      | a host Claude variable passed through   |
      | the Skill tool allowed                  |
      | one skill allowed by a Skill rule       |

  Scenario: rejects an unknown profile name and a path-like name
    Then loading the profile "nope" fails with "PROFILE_INVALID"
    And loading the profile "../builder" fails with "PROFILE_INVALID"

  Scenario: substitutes every variable and leaves no placeholder
    When I load the committed builder profile
    And I resolve the profile with the test variables
    Then the resolved profile contains no "${" placeholder
    And the resolved write denials include "/r/.git"
    And the resolved environment sets "CLAUDE_CODE_TMPDIR" to "/t/aos/tmp"
    And the resolved environment sets "ANTHROPIC_BASE_URL" to "http://127.0.0.1:4321"
    And the resolved network domains include "127.0.0.1:4321"

  Scenario: rejects an unknown variable and a relative result
    When I resolve a copy of the profile with "${nope}/x" added to allowWrite
    Then resolving it fails with "variable inconnue"
    When I resolve a copy of the profile with "rel/${worktreeName}" added to allowWrite
    Then resolving it fails with "non absolu"
    When I resolve a copy of the profile with a file "${home}/.claude/settings.json" outside allowWrite
    Then resolving it fails with "hors de allowWrite"

  Scenario: builds a closed environment: listed names only, then the fixed values
    When I load the committed builder profile
    And I resolve the profile with the test variables
    And I build the closed environment from the host environment:
      | HOME                    | /h                |
      | PATH                    | /usr/bin          |
      | TERM                    | xterm             |
      | ANTHROPIC_API_KEY       | x                 |
      | CLAUDE_CONFIG_DIR       | /c                |
      | CLAUDE_CODE_OAUTH_TOKEN | host-token        |
      | NO_PROXY                | *                 |
      | NODE_OPTIONS            | --require x       |
      | SECRET                  | s                 |
    Then the closed environment is exactly:
      | TMPDIR | /t/aos/tmp |
      | HOME                    | /h                                |
      | PATH                    | /usr/bin                          |
      | TERM                    | xterm                             |
      | CLAUDE_CODE_TMPDIR      | /t/aos/tmp                        |
      | CLAUDE_CONFIG_DIR       | /t/aos/config                     |
      | ANTHROPIC_BASE_URL      | http://127.0.0.1:4321             |
      | ANTHROPIC_API_KEY       | session-token                     |
      | CLAUDE_CODE_SUBPROCESS_ENV_SCRUB | 1                        |
      | TMPPREFIX                        | /t/aos/tmp/zsh                    |
      | npm_config_cache        | /t/aos/tmp/npm                     |

  Scenario Outline: a copy of the <name> profile whose settings leave the closed shape is refused by name: <defect>
    The settings a profile writes hold `sandbox` and `permissions` alone, `permissions` holds `allow` and `deny` alone,
    and each allow rule gives Bash, Read or Edit, bare or with a pattern: a closed list, so no writing of the Skill
    tool, no mode and no directory more reaches a session (journal §229).

    When I break a copy of the committed <name> profile with <defect>
    Then parsing the broken profile fails with "un profil ne donne que Bash, Read et Edit, sans mode ni dossier de plus"

    Examples:
      | name     | defect                                         |
      | builder  | the Skill tool allowed                         |
      | reviewer | the Skill tool allowed                         |
      | reviewer | one skill allowed by a Skill rule              |
      | reviewer | the Skill tool allowed with a pattern          |
      | reviewer | the Skill tool allowed after a space           |
      | reviewer | an MCP tool whose name ends with Skill allowed |
      | reviewer | a tool named Skills allowed                    |
      | reviewer | a mode that bypasses permissions               |
      | builder  | a mode that bypasses permissions               |
      | reviewer | an additional directory                        |
      | builder  | an additional directory                        |
      | reviewer | hooks in the settings                          |
      | reviewer | an allow rule that is not a string             |
      | reviewer | an allow that is not a list                    |
      | reviewer | a tool whose name ends with Bash allowed       |
      | reviewer | a tool whose name begins with Bash allowed     |
      | builder  | a local settings file of the worktree that allows Skill |
      | reviewer | a deny that is not a list                      |

Feature: the SBX guest binds read-only what the Builder may never write in its worktree
  packages/sandbox/sbx/codex-guest.py starts the native client under bwrap inside the VM. Its reserved paths are the
  denied writes of the SRT profile builder: the git metadata, the configurations of the clients, steps/ and reflection/
  (docs/design/orchestration-fable-5-2.md, §4). Each is bound read-only; a missing configuration directory is bound
  empty, a missing steps/ or reflection/ refuses the build, and a link in place of any of them refuses it.

  Scenario: every reserved path present is bound read-only onto itself, reflection/ among them
    Given a guest worktree holding ".git .claude .codex steps reflection"
    When the guest computes its reserved binds
    Then the guest binds read-only ".git .claude .codex steps reflection" onto themselves

  Scenario: a missing configuration directory is bound empty and read-only
    Given a guest worktree holding ".git steps reflection"
    When the guest computes its reserved binds
    Then the guest binds the empty directory read-only onto ".claude .codex"

  Scenario Outline: the guest refuses the build: <case>
    Given a guest worktree holding "<entries>"
    And the guest worktree has <link>
    When the guest computes its reserved binds
    Then the guest refuses with "<reason>"

    Examples:
      | case                          | entries                     | link                            | reason                |
      | no base of errors             | .git .claude .codex steps   | nothing more                    | reserved path missing |
      | no step archive               | .git .claude .codex reflection | nothing more                 | reserved path missing |
      | the base of errors as a link  | .git .claude .codex steps   | "reflection" as a link outside  | reserved symlink      |
      | the step archive as a link    | .git .claude .codex reflection | "steps" as a link outside    | reserved symlink      |

  # expected because: bench/sbx/guest-contract.py runs the guest's guards and native settings against doubles, no child; each forced guard condition and each altered setting must fail one of its suites
  Scenario: the trusted bootstrap has independent witnesses for guest guards and client settings
    Then the guest bootstrap fixtures detect altered guard conditions and native options

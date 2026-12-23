Feature: The setup of the Claude Code plugin installs the engine of its own commit
  Claude Code copies the plugin alone, in a directory named by the first twelve digits of its commit. `setup` puts the
  rest beside it, in the data directory of the plugin: the engine at that same commit, its Node and its dependencies,
  the pinned Spec server and the pinned Codebase binary (docs/design/journal/428.md). Here the repository is a bare one
  on the disk, whose main branch has moved on since, and its installers are stand-ins that log what they are asked.

  Scenario: a first setup installs every part in order, and a second one has nothing to do
    Given a plugin installed from the marketplace
    And the official MCP client connects to the plugin
    When it calls setup
    Then the client was told each part before it started:
      | Fetching the engine at the commit of the plugin (1 of 4)  |
      | Installing the engine and its dependencies (2 of 4)       |
      | Installing the pinned Spec server (3 of 4)                |
      | Installing the pinned Codebase binary (4 of 4)            |
    And the engine is the commit of the plugin, not the head of the main branch
    And the installers received their own Node, then the installation, Spec and Codebase
    And setup and status both say that nothing is missing and that prepare_project comes next
    And a second setup starts nothing

  Scenario Outline: a setup that stops says why, and the next one goes on from there: <part>
    Given a plugin installed from the marketplace
    And its installation of "<part>" fails
    And the official MCP client connects to the plugin
    When it calls setup
    Then the answer is a refusal that says "<reason>"
    And status says that <missing> is missing and that setup comes next
    When the installation works again and it calls setup
    Then only <missing> was installed

    Examples:
      | part     | reason                | missing                 |
      | runtime  | npm refused           | runtime, spec, codebase |
      | spec     | SPEC_PRODUCER_REFUSED | spec, codebase          |
      | codebase | download refused      | codebase                |

  Scenario Outline: a plugin that is not the one of a merged commit installs nothing: <plugin>
    Given a plugin installed from the marketplace, <plugin>
    And the official MCP client connects to the plugin
    When it calls setup
    Then the answer is a refusal that says "<refusal>"
    And no engine is left in the data directory

    Examples:
      | plugin                                    | refusal                                          |
      | at a commit the main branch does not hold | ENGINE_COMMIT_NOT_MERGED:                        |
      | whose server was changed                  | ENGINE_PLUGIN_MISMATCH: libexec/mcp-entry.mjs    |
      | that lost a skill                         | ENGINE_PLUGIN_MISMATCH: skills/verify/SKILL.md   |
      | whose repository does not answer          | SETUP_FAILED: git                                |

  Scenario: two sessions do not install the same engine at once
    Given a plugin installed from the marketplace
    And another process is installing it
    And the official MCP client connects to the plugin
    When it calls setup
    Then the answer is a refusal that says "SETUP_RUNNING: process"
    When that other process is gone and it calls setup
    Then setup and status both say that nothing is missing and that prepare_project comes next

  Scenario: a setup without a runtime root of the operator uses the one the installer makes in the home
    Given a plugin installed from the marketplace
    And the operator chose no runtime root
    And the official MCP client connects to the plugin
    When it calls setup
    Then the runtime root is the private directory of the home, for the engine as for the command of the person

  Scenario: an engine the operator named is installed where it is, and nothing is fetched
    Given a plugin whose operator named an engine that is not installed
    And the official MCP client connects to the plugin
    When it calls setup
    Then the engine the operator named was installed in place, without a Node of its own

  Scenario: the engine of a version nobody uses any more is removed, the others are kept
    Given a plugin installed from the marketplace
    And the official MCP client connects to the plugin
    And it calls setup
    And these other engines are in the data directory:
      | engine       | last used   | installed |
      | aaaaaaaaaaaa | 15 days ago | yes       |
      | bbbbbbbbbbbb | 13 days ago | yes       |
      | cccccccccccc | 15 days ago | no        |
      | dddddddddddd | 1 day ago   | no        |
    When the plugin uses its engine
    Then the engines left are its own, "bbbbbbbbbbbb" and "dddddddddddd"

  Scenario: a dependency that changed is installed again, and nothing else
    Given a plugin installed from the marketplace
    And the official MCP client connects to the plugin
    And it calls setup
    When the lockfile of the engine changes and it calls setup
    Then only runtime was installed

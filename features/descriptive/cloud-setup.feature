Feature: the setup of a Claude Code cloud environment, scripts/cloud-setup.sh, and its SessionStart hook
  The whole text of scripts/cloud-setup.sh is pasted as the setup script of the environment on claude.ai/code
  (docs/cloud.md). It runs as root before the session, before the environment's variables are set, so it carries its
  own pins: the Node of .nvmrc and the SHA-256 of its archive and of its binary, taken from the linux-x64 row of
  tools/runtime/node-bundle-pins, and the environment it writes in the marker of the runtime root. These scenarios hold
  those values equal to the committed files, so that a moved pin turns the gate red instead of a cloud session: the
  pasted copy goes stale only on claude.ai, and the hook says so in the session. The hook of .claude/settings.json is
  the same file, run with `session-start`; outside the cloud it does nothing. Running the setup itself needs root, the
  network and Ubuntu: it is measured in a cloud session and recorded in the journal (§160), not here.

  Scenario: the pins of the committed setup script are those of .nvmrc and of the linux-x64 Node bundle
    Given the committed cloud setup script
    Then its Node pins are the version of .nvmrc and the linux-x64 row of tools/runtime/node-bundle-pins, under the first trusted location of the admission
    And it downloads only the pinned archive, over https, from nodejs.org

  Scenario Outline: a copy of the cloud setup script with <defect> is refused
    Given the committed cloud setup script
    When a copy of the cloud setup script has <defect>
    Then that copy of the cloud setup script is refused, because "<reason>"

    Examples:
      | defect                                   | reason                                                              |
      | NODE_VERSION set to 26.11.0              | NODE_VERSION is not the version of .nvmrc                           |
      | NODE_ARCHIVE_SHA256 set to 64 zeros      | NODE_ARCHIVE_SHA256 is not the archive digest of the linux-x64 pin  |
      | NODE_SHA256 set to 64 zeros              | NODE_SHA256 is not the binary digest of the linux-x64 pin           |
      | NODE_ARCHIVE set to the gz archive       | NODE_ARCHIVE is not the archive of the linux-x64 pin                |
      | NODE_VERSION assigned twice              | NODE_VERSION is assigned 2 times, not once                          |
      | NODE_PREFIX set to /usr/local            | the bin of NODE_PREFIX is not the first trusted location of tools/runtime/node-locations |
      | RUNTIME_ENVIRONMENT set to workstaton    | the marker it writes names no environment of tools/runtime/admission.json |
      | a download over http                     | it downloads something other than the pinned archive from https://nodejs.org |

  Scenario: the marker the setup writes is read by the admission as an environment of its policy
    Given the committed cloud setup script
    Then the marker it writes is read by the admission as the environment "cloud", which tools/runtime/admission.json holds

  Scenario: outside the cloud the hook does nothing
    Given a copy of the checkout files the cloud hook reads, with the .nvmrc of the repository
    When the cloud hook runs there without CLAUDE_CODE_REMOTE
    Then the cloud hook exits 0, prints nothing and leaves its environment file empty

  Scenario: in the cloud, a setup older than .nvmrc is named and does not fail the session
    Given a copy of the checkout files the cloud hook reads, with a .nvmrc that names Node "0.0.1"
    When the cloud hook runs there with CLAUDE_CODE_REMOTE "true"
    Then the cloud hook exits 0, says the cloud setup is missing or stale for Node "v0.0.1", and leaves its environment file empty

  Scenario: an unknown mode of the cloud setup script is refused
    When the cloud setup script runs with the argument "install"
    Then it exits 2 with its usage on stderr

  Scenario: .claude/settings.json runs the cloud hook at the start of a session, and only it
    Then the committed .claude/settings.json runs exactly "bash \"$CLAUDE_PROJECT_DIR/scripts/cloud-setup.sh\" session-start" at SessionStart
    And a .claude/settings.json whose SessionStart hook runs another command is refused
    And a .claude/settings.json with a second SessionStart hook is refused

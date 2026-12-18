Feature: Provisioning of the pinned Codebase binary (tools/runtime/provision-codebase.sh, journal §276)
  The operator provisions the binary once, on the host, with the network and the gh client that no session has. The
  script downloads the archive the pin names for this platform, compares its SHA-256 with the pin, has its attestation
  verified for the release workflow of Codebase at the tag of the pinned version, extracts the binary alone, compares its
  SHA-256 with the pin, and installs it read-only in a directory that did not exist. Here the script runs over a copy of
  itself beside a pin written for a scenario archive, and over a stand-in gh that serves that archive and answers the
  verification as the scenario says. Any difference installs nothing.

  Scenario: an archive, an attestation and a binary that match the pin install the binary read-only
    Given a Codebase archive pinned for this platform, served by a stand-in gh
    When the operator provisions Codebase into a new directory
    Then the provisioning prints the path of the installed binary, read-only, equal to the archived one
    And the attestation was verified for the release workflow of Codebase at tag "v0.15.0", after the archive

  Scenario Outline: the provisioning installs nothing when <case>
    Given a Codebase archive pinned for this platform, served by a stand-in gh, except that <case>
    When the operator provisions Codebase into a new directory
    Then the provisioning fails saying "<said>" and installs nothing

    Examples:
      | case                                     | said                                         |
      | the archive differs from its pin         | differs from its pin                         |
      | the attestation is refused               | attestation of                               |
      | the binary differs from its pin          | the binary differs from its pin              |
      | the archive holds another file           | holds more than the binary                   |
      | the pin names another platform           | no single pin for                            |
      | the download is refused                  | download of                                  |

  Scenario: the provisioning refuses a directory that exists, and leaves it as it was
    Given a Codebase archive pinned for this platform, served by a stand-in gh
    When the operator provisions Codebase into a directory that exists
    Then the provisioning fails saying "already exists" and the directory is as it was

  Scenario: the provisioning refuses a relative directory
    Given a Codebase archive pinned for this platform, served by a stand-in gh
    When the operator provisions Codebase into a relative directory
    Then the provisioning fails saying "the directory must be an absolute path" and installs nothing

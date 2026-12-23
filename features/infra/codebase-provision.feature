Feature: Provisioning of the pinned Codebase binary (tools/runtime/provision-codebase.sh, journal §276)
  The operator provisions the binary once, on the host, with the network and the gh client that no session has. The
  script downloads the archive the pin names for this platform, compares its SHA-256 with the pin, has its attestation
  verified for the release workflow of Codebase at the tag of the pinned version, extracts the binary alone, compares its
  SHA-256 with the pin, and installs it read-only in a directory that did not exist. The setup of the plugin asks for the
  pinned bytes alone (`--pinned`, journal §428): the pin was written after that verification, so its digest decides, and
  gh is not needed. Here the script runs over a copy of itself beside a pin written for a scenario archive, and over a
  stand-in curl that serves it and a stand-in gh that answers the verification as the scenario says. Any difference
  installs nothing.

  Scenario: an archive, an attestation and a binary that match the pin install the binary read-only
    Given a Codebase archive pinned for this platform, served by stand-ins
    When the operator provisions Codebase into a new directory
    Then the provisioning prints the path of the installed binary, read-only, equal to the archived one
    And the attestation was verified for the release workflow of Codebase at tag "v0.15.0", after the archive

  Scenario Outline: the provisioning installs nothing when <case>
    Given a Codebase archive pinned for this platform, served by stand-ins, except that <case>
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
      | its attestation is not served            | download of                                  |
      | the machine has no gh                    | attestation of                               |

  Scenario: the setup of the plugin installs the bytes of the pin on a machine without gh
    Given a Codebase archive pinned for this platform, served by stand-ins, except that the machine has no gh
    When the engine provisions its pinned Codebase
    Then the provisioning prints the path of the installed binary, read-only, equal to the archived one
    And the archive alone was downloaded, and nothing asked GitHub about it

  Scenario Outline: the setup of the plugin installs nothing either when <case>
    Given a Codebase archive pinned for this platform, served by stand-ins, except that <case>
    When the engine provisions its pinned Codebase
    Then the provisioning fails saying "<said>" and installs nothing

    Examples:
      | case                             | said                            |
      | the archive differs from its pin | differs from its pin            |
      | the binary differs from its pin  | the binary differs from its pin |

  Scenario: the provisioning refuses a directory that exists, and leaves it as it was
    Given a Codebase archive pinned for this platform, served by stand-ins
    When the operator provisions Codebase into a directory that exists
    Then the provisioning fails saying "already exists" and the directory is as it was

  Scenario: the provisioning refuses a relative directory
    Given a Codebase archive pinned for this platform, served by stand-ins
    When the operator provisions Codebase into a relative directory
    Then the provisioning fails saying "the directory must be an absolute path" and installs nothing

Feature: The pinned Node of an engine or of a preview archive (tools/runtime/fetch-node.sh, journal §428)
  The setup of the plugin and the builder of the preview archive put the Node of `.nvmrc` in `.aos-bundle`, the one place
  `./aos` takes it from when it is there. The archive is compared with the SHA-256 of `node-bundle-pins` before anything
  of it is extracted, then the binary with its own. A transfer that was cut goes on from where it stopped. Here a
  stand-in curl serves an archive of the scenario, pinned beside a copy of the script.

  Scenario: an archive and a binary that match their pins give the engine its Node
    Given a Node archive pinned for this platform
    When the script puts Node in the engine
    Then the engine has the Node of the archive with its npm and its licence
    And nothing that was downloaded is left

  Scenario: a transfer that was cut goes on from there
    Given a Node archive pinned for this platform, whose transfer is cut in the middle
    When the script puts Node in the engine
    Then it stops saying "was not downloaded whole; start again to go on" and the engine has no Node
    And the first half of the archive is kept
    When the script puts Node in the engine again
    Then the engine has the Node of the archive with its npm and its licence
    And the second transfer brought the other half alone

  Scenario Outline: the engine receives no Node when <case>
    Given a Node archive pinned for this platform, except that <case>
    When the script puts Node in the engine
    Then it stops saying "<said>" and the engine has no Node
    And nothing that was downloaded is left

    Examples:
      | case                            | said                                 |
      | the archive differs from its pin | upstream archive SHA-256 mismatch   |

  Scenario Outline: the engine receives no Node either when, in the pinned archive, <case>
    Given a Node archive pinned for this platform, except that <case>
    When the script puts Node in the engine
    Then it stops saying "<said>" and the engine has no Node

    Examples:
      | case                           | said                                 |
      | the binary differs from its pin | upstream Node binary SHA-256 mismatch |
      | node is a link                 | invalid upstream node                |
      | npm is missing                 | upstream npm or license missing      |
      | the licence is missing         | upstream npm or license missing      |
      | the pin names another archive  | unexpected upstream archive name     |
      | the version has no pin         | no digest pins for this release      |

  Scenario Outline: a call the script cannot serve changes nothing: <call>
    Given a Node archive pinned for this platform
    When the script is called with <call>
    Then it stops saying "<said>" and nothing was downloaded

    Examples:
      | call                              | said                      |
      | another system                    | unsupported target        |
      | an engine that has a Node already | .aos-bundle already exists |
      | no directory for the download     | usage: sh                 |

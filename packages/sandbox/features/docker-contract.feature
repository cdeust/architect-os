Feature: Docker is an explicit confined alternative to the native SBX VM
  Scenario Outline: The actual container inspection matches every isolation fact
    Then the Docker inspection fixture "<case>" is admitted only with the exact rootless contract
    Examples:
      | case |
      | build |
      | review |
      | rootful |
      | wrong image |
      | network |
      | privileged |
      | root writable |
      | capability |
      | mount writable |
      | recursive mount |
      | memory |
      | pid limit |
      | wrong command |
      | wrong uid |
      | log driver |
      | outside network |

  Scenario Outline: A private staged delta is rejected unless bound to the original and permitted files
    Then the staged Docker delta fixture "<case>" never changes the original before host admission
    Examples:
      | case |
      | valid |
      | drift |
      | protected path |
      | traversal |
      | bad digest |
      | symlink parent |

  Scenario: Scoped relay delivers the complete half-closed response
    Then the isolated Docker relay preserves a half-closed response and removes its socket

  Scenario: Closed private staging can be removed without modifying the original
    Then the stopped private Docker stage can be removed without following a symlink

  Scenario: Guest directories can be released without touching protected mounts or symlinks
    Then guest-owned staging cleanup ignores protected mounts and symbolic links

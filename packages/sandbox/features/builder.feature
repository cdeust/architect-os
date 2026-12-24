@sbx-offline
Feature: The Step builder

  Scenario Outline: A builder reports the native outcome and its whole stream
    Given the "<adapter>" builder receives a "<session>" native session
    Then the Builder port returns the native outcome and usage

    Examples:
      | adapter | session   |
      | Claude  | completed |
      | memory  | completed |
      | Claude  | stopped   |
      | memory  | stopped   |
      | Codex   | completed |
      | Codex   | stopped   |

  Scenario Outline: What a <adapter> builder left before a pause is read again as it was, and nothing else is
    Given the "<adapter>" builder receives a "completed" native session
    Then the outcome of the builder, written as JSON, is read again whole
    And an outcome with one more field, or of another provider, is not read

    Examples:
      | adapter |
      | Claude  |
      | Codex   |

  Scenario: A request for the other provider never enters SRT
    Then a Claude Builder rejects a Codex session before launch

  Scenario Outline: The bootstrap receipt and native completion have independent witnesses
    Given the "Codex" builder receives a "<fixture>" native session
    Then the native builder run finishes with "<result>"

    Examples:
      | fixture | result |
      | nonzero | refused |
      | no completion | refused |
      | no requests | refused |
      | bad token | refused |
      | abort during run | stopped |
      | bad request | SBX_RESULT_INVALID |
      | invalid JSON | SBX_FRAME_INVALID |
      | oversize | SBX_FRAME_LIMIT |
      | cut frame | SBX_FRAME_INCOMPLETE |
      | extra field | SBX_RESULT_INVALID |
      | extra frame | SBX_EXTRA_FRAME |
      | root | SBX_RESULT_INVALID |
      | version | SBX_CLIENT_FAILED |
      | empty | SBX_CLIENT_FAILED |
      | bad child exit | SBX_CLIENT_FAILED |
      | failed terminal | refused |
      | frame boundary | accepted |
      | invalid UTF8 | SBX_FRAME_INVALID |
      | null frame | SBX_RESULT_INVALID |
      | hardlink | SBX_WORKTREE_ENTRY |
      | wrong digest | SBX_ARCHIVE_DIGEST |
      | archive inside | SBX_HOST_ASSET_IN_WORKTREE |
      | archive symlink | SBX_ARCHIVE_REQUIRED |
      | other provider | BUILDER_PROVIDER |
      | long report | accepted |
      | over budget | refused |
      | mixed terminals | refused |
      | broken pipe | SBX_PIPE_WRITE |
      | elapsed | elapsed |

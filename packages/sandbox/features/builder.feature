@openai-offline
Feature: The Step builder

  Scenario Outline: A builder reports the native outcome and bounds its event sink
    Given the "<adapter>" builder receives a "<session>" native session
    Then the Builder port returns the native outcome and usage
    And the Builder port refuses a stream one byte over its limit

    Examples:
      | adapter | session   |
      | Claude  | completed |
      | memory  | completed |
      | Claude  | stopped   |
      | memory  | stopped   |
      | Codex   | completed |
      | Codex   | stopped   |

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
      | mute after its right ended | stopped |
      | right ended before its start | stopped |
      | bad request | OPENAI_RESULT_INVALID |
      | invalid JSON | OPENAI_FRAME_INVALID |
      | oversize | OPENAI_FRAME_LIMIT |
      | cut frame | OPENAI_FRAME_INCOMPLETE |
      | extra field | OPENAI_RESULT_INVALID |
      | extra frame | OPENAI_EXTRA_FRAME |
      | root | OPENAI_RESULT_INVALID |
      | foreign uid | OPENAI_RESULT_INVALID |
      | version | OPENAI_CLIENT_FAILED |
      | empty | OPENAI_CLIENT_FAILED |
      | bad child exit | OPENAI_CLIENT_FAILED |
      | failed terminal | stopped |
      | frame boundary | accepted |
      | invalid UTF8 | OPENAI_FRAME_INVALID |
      | null frame | OPENAI_RESULT_INVALID |
      | hardlink | DOCKER_WORKTREE_ENTRY |
      | hardlink and bad digest | DOCKER_WORKTREE_ENTRY |
      | wrong digest | OPENAI_ARCHIVE_DIGEST |
      | archive inside | OPENAI_HOST_ASSET_IN_WORKTREE |
      | archive symlink | OPENAI_ARCHIVE_REQUIRED |
      | other provider | BUILDER_PROVIDER |
      | long report | BUILDER_OUTPUT_LIMIT |
      | boundary report | accepted |
      | over budget | stopped |
      | mixed terminals | stopped |
      | mixed terminals before stop | refused |
      | broken pipe | OPENAI_PIPE_WRITE |

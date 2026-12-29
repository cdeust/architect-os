Feature: The streams of a child carry an answer of any size
  The gateway reads its children, the modules, data and the broker, on their stdout. The reader of the MCP SDK refuses
  more than 10 MiB (node_modules/@modelcontextprotocol/sdk/dist/esm/shared/stdio.js, STDIO_DEFAULT_MAX_BUFFER_SIZE).

  # expected because: journal §492, an answer is given whole whatever its size, and never ends the process of the gateway
  Scenario Outline: an answer of <mebibytes> MiB reaches its caller, and the child goes on answering
    Given a child "<child>" of the gateway whose tool "large" answers <mebibytes> MiB
    When the gateway calls the tool "large" of the child, and the tool "small" beside it
    Then the tool "large" answered <mebibytes> MiB, and the tool "small" answered "small"
    And the gateway calls the tool "small" of the child again, and it answers "small"

    Examples:
      | child  | mebibytes |
      | module | 11        |
      | data   | 11        |

  # expected because: journal §492; ten modules that wrote 500 million characters each, asked nothing, ended the gateway
  Scenario Outline: what a module writes that nobody asked for is not kept, and its next call is answered: <what>
    Given a module of the gateway that writes '<beginning>' and 11 MiB once it is started
    Then the gateway keeps nothing of it
    When the module ends its line with '<end>'
    Then the gateway calls the tool "small" of the child again, and it answers "small"

    Examples:
      | what                       | beginning                                    | end                        |
      | an answer                  | {"result":{"text":"                          | "},"jsonrpc":"2.0","id":7} |
      | a request                  | {"method":"sampling/createMessage","x":"     | ","jsonrpc":"2.0","id":7}  |
      | a notification             | {"method":"notifications/message","params":" | ","jsonrpc":"2.0"}         |

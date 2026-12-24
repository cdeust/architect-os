Feature: the usage of an answer, read as it comes (issue 333)
  The relay gives the answer of the upstream to the client byte for byte, and writes in its log what it used: its model
  and its tokens, or the type of its error. It holds nothing else of it. An answer is as long as its model writes it, and
  one longer than the longest string of Node used to stop the relay.

  Scenario: a JSON answer gives its model and its tokens, an error its type, and an unparseable body nothing
    When I read the usage of an "application/json" body '{"model":"m","content":[{"text":"x"}],"usage":{"input_tokens":1}}'
    Then the usage is '{"model":"m","input_tokens":1}'
    When I read the usage of an "application/json" body 'not json'
    Then the usage is '{}'
    When I read the usage of an "application/json" body '{"type":"error","error":{"type":"rate_limit_error","message":"m"}}'
    Then the usage is '{"error_type":"rate_limit_error"}'
    When I read the usage of an "application/json" body '{"type":"error","error":{"type":"x\\u202e\\u001b[0m","message":"m"}}'
    Then the usage is '{"error_type":"\\"x\\\\u202e\\\\u001b[0m\\""}'
    When I read the usage, the credential "host-key" sent, of an "application/json" body '{"error":{"type":"bad host-key"}}'
    Then the usage is '{}'
    When I read the usage, the credential "host-key" sent, of an "application/json" body '{"error":{"type":"key <github token>"}}'
    Then the usage is '{}'
    When I read the usage, the credential "host-key" sent, of an "application/json" body '{"error":{"type":"overloaded_error"}}'
    Then the usage is '{"error_type":"overloaded_error"}'

  Scenario: a stream: a message_start without message, a usage outside message_delta ignored
    When I read the usage of a server-sent-events body:
      """
      data: {"type":"message_start"}
      data: {"type":"message_delta","usage":{"output_tokens":7}}
      data: {"type":"ping","message":{"model":"not-the-model"},"usage":{"output_tokens":9}}
      """
    Then the usage is '{"output_tokens":7}'

  # expected because: « Lis ensuite le JSON sans pouvoir lever d'exception : une réponse `null`, un tableau, un nombre ou un objet sans `error` donnent explicitement « aucun usage » » (relecture de 5d437edd)
  Scenario Outline: a JSON answer of any form gives nothing where it has no usage: <case>
    When I read the usage of an "application/json" body '<body>'
    Then the usage is '<usage>'

    Examples:
      | case                         | body                                         | usage                            |
      | null                         | null                                         | {}                               |
      | an array                     | []                                           | {}                               |
      | a number                     | 42                                           | {}                               |
      | a string                     | "text"                                       | {}                               |
      | an object with no usage      | {"model":"m"}                                | {"model":"m"}                    |
      | a usage that is no object    | {"model":"m","usage":5}                      | {"model":"m"}                    |
      | an error that is null        | {"error":null,"usage":{"input_tokens":2}}    | {"input_tokens":2}               |
      | an empty body                |                                              | {}                               |
      | a body cut before its end    | {"model":"m","usage":{"input_tokens":1}      | {}                               |
      | a body cut in a string       | {"model":"m","id":"x                         | {}                               |
      | one bracket too many         | {"model":"m"}}                               | {}                               |
      | a word after the end         | {"model":"m"} more                           | {}                               |
      | a name that is no JSON       | {"model":"m","usage":{input_tokens:1}}       | {}                               |
      | two values without a comma   | {"model":"m" "n"}                            | {}                               |
      | the names in an array        | ["model","m",{"model":"m"}]                  | {}                               |
      | a usage in an array          | {"usage":[{"input_tokens":1}]}               | {}                               |
      | parts of no cache write      | {"usage":{"cache_creation":null}}            | {}                               |
      | a part where a count is      | {"usage":{"ephemeral_5m_input_tokens":1}}    | {}                               |
      | an array of a name and more  | ["usage",{"input_tokens":1}]                 | {}                               |
      | an empty name first          | {"":1,"model":"m"}                           | {"model":"m"}                    |
      | two values and no container  | 1,2                                          | {}                               |
      | no JSON where nothing is read | {"model":"m","content":[{oops}]}            | {"model":"m"}                    |
      | an array, then no comma      | {"id":[1,2] "model":"m"}                     | {}                               |
      | a model below                | {"message":{"model":"m"},"id":{"model":"m"}} | {}                               |
      | a name written with escapes  | {"mod\\u0065l":"m\\u0061x"}                  | {"model":"max"}                  |
      | blanks between the marks     | { "model" : "m" , "usage" : { } }            | {"model":"m"}                    |

  # expected because: « A count should be kept only as a non-negative safe integer; anything else is no usage » (issue 333)
  Scenario Outline: a count that is not a whole number from zero up is no count: <count>
    When I read the usage of an "application/json" body '{"usage":{"input_tokens":<count>,"output_tokens":2}}'
    Then the usage is '<usage>'

    Examples:
      | count            | usage                                              |
      | 0                | {"input_tokens":0,"output_tokens":2}               |
      | 9007199254740991 | {"input_tokens":9007199254740991,"output_tokens":2} |
      | 9007199254740992 | {"output_tokens":2}                                |
      | 1e400            | {"output_tokens":2}                                |
      | -1               | {"output_tokens":2}                                |
      | 1.5              | {"output_tokens":2}                                |
      | "3"              | {"output_tokens":2}                                |
      | null             | {"output_tokens":2}                                |

  # expected because: « Si le chemin SSE a un `catch` général du même genre, traite-le de la même façon » (relecture de 5d437edd) : un événement illisible ne donne rien, sans effacer ceux qui le sont
  Scenario: each event of a stream is read on its own: an event that is not JSON, or null, gives nothing, a line that is no data field is no event, and the others are kept
    When I read the usage of a server-sent-events body:
      """
      data: {"type":"message_start","message":{"model":"claude-opus-5-5","usage":{"input_tokens":3}}}
      data: {not json
      data: null
      data: 42
      data: {"type":"message_delta","usage":{"output_tokens":7}}
      event{"type":"message_delta","usage":{"output_tokens":9}}
      """
    Then the usage is '{"model":"claude-opus-5-5","input_tokens":3,"output_tokens":7}'

  # expected because: « `modelOf` écrit le `model` de la réponse dans le journal d'usage, brut » (relecture de 6536b8f3) : le modèle d'un flux passe par le même traitement que celui d'une réponse JSON
  Scenario: the model of a stream is kept as the API writes it, and none that carries the credential sent
    When I read the usage, the credential "Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU" sent, of a server-sent-events body:
      """
      data: {"type":"message_start","message":{"model":"claude-opus-5-5","usage":{"input_tokens":3}}}
      """
    Then the usage is '{"model":"claude-opus-5-5","input_tokens":3}'
    When I read the usage, the credential "Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU" sent, of a server-sent-events body:
      """
      data: {"type":"message_start","message":{"model":"Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU","usage":{"input_tokens":3}}}
      """
    Then the usage is '{"input_tokens":3}'

  # The text of each answer holds the marks of JSON, an escaped quote and a last backslash.
  Scenario Outline: <answer> cut in chunks of any size gives the usage it gives whole
    Then <answer> gives the same usage whole and in chunks of 1 to 64 bytes: '<usage>'

    Examples:
      | answer          | usage                                                                                                                                              |
      | a JSON answer   | {"model":"claude-opus-5-5","input_tokens":3,"output_tokens":7,"cache_read_input_tokens":5,"cache_creation_input_tokens":4,"ephemeral_5m_input_tokens":1,"ephemeral_1h_input_tokens":3}                         |
      | a stream        | {"model":"claude-opus-5-5","input_tokens":3,"output_tokens":7,"cache_read_input_tokens":5,"cache_creation_input_tokens":4,"ephemeral_5m_input_tokens":1,"ephemeral_1h_input_tokens":3}                         |

  # expected because: « Pin it with a scenario that uses a body over the bound, generated without allocating it in full » (issue 333)
  Scenario Outline: <answer> whose text is longer than the longest string of Node gives its usage
    Then <answer> with more text than a string of Node can hold gives '{"model":"claude-opus-5-5","input_tokens":3,"output_tokens":7,"cache_read_input_tokens":5,"cache_creation_input_tokens":4,"ephemeral_5m_input_tokens":1,"ephemeral_1h_input_tokens":3}'

    Examples:
      | answer        |
      | a JSON answer |
      | a stream      |

  Scenario Outline: of a name or a count longer than 65536 bytes nothing is kept: a model of <bytes> bytes up to the comma
    Then an answer whose model takes <bytes> bytes of JSON <outcome>

    Examples:
      | bytes | outcome             |
      | 65536 | names its model     |
      | 65537 | names no model      |
      | 70000 | names no model      |

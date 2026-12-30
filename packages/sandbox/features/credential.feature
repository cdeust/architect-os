Feature: usage reading and command credential (host side)

  Scenario: usageOf reads a JSON response and ignores unparseable bodies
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

  Scenario: usageOf reads a stream: a message_start without message, a usage outside message_delta ignored
    When I read the usage of a server-sent-events body:
      """
      data: {"type":"message_start"}
      data: {"type":"message_delta","usage":{"output_tokens":7}}
      data: {"type":"ping","message":{"model":"not-the-model"},"usage":{"output_tokens":9}}
      """
    Then the usage is '{"output_tokens":7}'

  # expected because: « Lis ensuite le JSON sans pouvoir lever d'exception : une réponse `null`, un tableau, un nombre ou un objet sans `error` donnent explicitement « aucun usage » » (relecture de 5d437edd)
  Scenario Outline: usageOf reads a JSON answer of any form, and gives nothing of a form that has no usage: <case>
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

  # expected because: « Si le chemin SSE a un `catch` général du même genre, traite-le de la même façon » (relecture de 5d437edd) : un événement illisible ne donne rien, sans effacer ceux qui le sont
  Scenario: usageOf reads each event of a stream on its own: an event that is not JSON, or null, gives nothing, a line that is no data field is no event, and the others are kept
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
  Scenario: usageOf reads the model of a stream as the API writes it, and keeps none that carries the credential sent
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

  Scenario: commandCredential reads claudeAiOauth.accessToken and caches it while it is fresh
    Given a credential command that counts its runs and prints the access token "a" valid for one hour
    When I read the credential twice
    Then both readings give the access token "a"
    And the credential command ran 1 time

  Scenario: commandCredential reads again when the token it keeps is the one just refused, and keeps the renewed one
    Given a credential command that counts its runs and prints the access token "a" at its first run and "b" afterwards
    When I read the credential, then again saying each of '["a","a"]' was just refused
    Then the readings give the access tokens '["a","b","b"]'
    And the credential command ran 2 times

  Scenario: commandCredential does not read again for a refused token that is not the one it keeps
    Given a credential command that counts its runs and prints the access token "a" at its first run and "b" afterwards
    When I read the credential, then again saying each of '["z"]' was just refused
    Then the readings give the access tokens '["a","a"]'
    And the credential command ran 1 time

  Scenario: commandCredential refuses an expired credential and never echoes the command output
    Given a credential command that prints the access token "zz-secret" expired since the epoch plus 1 ms
    Then reading the credential is refused with "expired"
    Given a credential command that prints "zz-secret not json"
    Then reading the credential is refused with "^credential is not JSON$"
    Given a credential command that prints "zz-secret" and exits with code 3
    Then reading the credential is refused with "^credential command exited with code 3$"

  Scenario Outline: commandCredential names why the command gave no credential, never with its output: <case>
    Given a credential command <command>
    Then reading the credential is refused with "<reason>"

    Examples:
      | case                                     | command                                                        | reason                                                  |
      | the keychain did not return the item     | that prints "zz-secret" and exits with code 44                 | ^credential command exited with code 44$                |
      | a command that ends on a signal          | that prints "zz-secret" then kills itself with "SIGKILL"       | ^credential command ended by signal SIGKILL$            |
      | a command that cannot be started         | that does not exist                                            | ^credential command not started: ENOENT$                |
      | a start that execFile refuses by throwing | whose argument holds a NUL byte, which execFile refuses by throwing | ^credential command not started: ERR_INVALID_ARG_VALUE$ |

  Scenario Outline: commandCredential reads <case>
    Given a credential command that prints the JSON '<json>'
    Then reading the credential gives '<credential>'

    Examples:
      | case                 | json                                                      | credential          |
      | no expiry            | {"claudeAiOauth":{"accessToken":"a"}}                     | {"accessToken":"a"} |
      | a non-numeric expiry | {"claudeAiOauth":{"accessToken":"a","expiresAt":"soon"}} | {"accessToken":"a"} |

  Scenario Outline: commandCredential refuses <case>
    Given a credential command that prints the JSON '<json>'
    Then reading the credential is refused with "^credential has no access token$"

    Examples:
      | case               | json                                 |
      | no claudeAiOauth   | {}                                   |
      | a non-string token | {"claudeAiOauth":{"accessToken":1}}  |
      | an empty token     | {"claudeAiOauth":{"accessToken":""}} |

  Scenario: commandCredential refuses an empty command
    Given a credential command with no argv
    Then reading the credential is refused with "^credential command empty$"

  Scenario Outline: commandCredential reads an output of <size> bytes whole
    The entry of the keychain is the one of Claude Code, which keeps more than its own credential there: no size of
    ours refuses it. Node stops a command after 1048576 bytes unless it is told otherwise.
    Given a credential command that prints a valid credential padded to <size> bytes
    Then reading the credential is accepted

    Examples:
      | size     |
      | 1048576  |
      | 1048577  |
      | 20000000 |

  Scenario Outline: on a clock at 1000 ms and a 60000 ms margin, a credential expiring at <expiresAt> is <verdict>
    Given a credential command that prints the access token "a" expiring at <expiresAt> ms, read with the clock at 1000 ms
    Then reading the credential is <verdict>

    Examples:
      | expiresAt | verdict  |
      | 61000     | refused  |
      | 61001     | accepted |

Feature: usage reading and command credential (host side)

  Scenario: usageOf reads a JSON response and ignores unparseable bodies
    When I read the usage of an "application/json" body '{"model":"m","content":[{"text":"x"}],"usage":{"input_tokens":1}}'
    Then the usage is '{"model":"m","input_tokens":1}'
    When I read the usage of an "application/json" body 'not json'
    Then the usage is '{}'
    When I read the usage of an "application/json" body '{"type":"error","error":{"type":"rate_limit_error","message":"m"}}'
    Then the usage is '{"error_type":"rate_limit_error"}'

  Scenario: usageOf reads a stream: a message_start without message, a usage outside message_delta ignored
    When I read the usage of a server-sent-events body:
      """
      data: {"type":"message_start"}
      data: {"type":"message_delta","usage":{"output_tokens":7}}
      data: {"type":"ping","message":{"model":"not-the-model"},"usage":{"output_tokens":9}}
      """
    Then the usage is '{"output_tokens":7}'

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
      | case               | json                                |
      | no claudeAiOauth   | {}                                  |
      | a non-string token | {"claudeAiOauth":{"accessToken":1}} |

  Scenario: commandCredential refuses an empty command and an output over 64 KiB
    Given a credential command with no argv
    Then reading the credential is refused with "^credential command empty$"
    Given a credential command that prints a valid credential padded to 65537 bytes
    Then reading the credential is refused with "^credential command output over 64 KiB$"

  Scenario Outline: on a clock at 1000 ms and a 60000 ms margin, a credential expiring at <expiresAt> is <verdict>
    Given a credential command that prints the access token "a" expiring at <expiresAt> ms, read with the clock at 1000 ms
    Then reading the credential is <verdict>

    Examples:
      | expiresAt | verdict  |
      | 61000     | refused  |
      | 61001     | accepted |

  Scenario: apiKeyCredential reads ANTHROPIC_API_KEY and trims surrounding whitespace
    Given an API key credential from the host env '{"ANTHROPIC_API_KEY":"  api-key-fixture  "}'
    Then reading the credential gives '{"accessToken":"api-key-fixture"}'

  Scenario Outline: apiKeyCredential refuses <case>
    Given an API key credential from the host env '<env>'
    Then reading the credential is refused with "^ANTHROPIC_API_KEY is missing or blank$"

    Examples:
      | case    | env                              |
      | missing | {}                               |
      | empty   | {"ANTHROPIC_API_KEY":""}         |
      | blank   | {"ANTHROPIC_API_KEY":"   "}      |

  Scenario Outline: hostCredential selects oauth (bearer) by default or when requested: <case>
    Given a credential command that prints the JSON '{"claudeAiOauth":{"accessToken":"oauth-fixture"}}'
    When I select the host credential with env '<env>'
    Then the selected host credential scheme is "bearer"
    And reading the credential gives '{"accessToken":"oauth-fixture"}'

    Examples:
      | case     | env                                  |
      | unset    | {}                                   |
      | explicit | {"ARCHITECT_OS_CLAUDE_AUTH":"oauth"} |

  Scenario: hostCredential selects api-key (x-api-key) when requested and reads ANTHROPIC_API_KEY
    Given a credential command with no argv
    When I select the host credential with env '{"ARCHITECT_OS_CLAUDE_AUTH":"api-key","ANTHROPIC_API_KEY":"api-key-fixture"}'
    Then the selected host credential scheme is "x-api-key"
    And reading the credential gives '{"accessToken":"api-key-fixture"}'

  Scenario: hostCredential in api-key mode refuses a missing ANTHROPIC_API_KEY without falling back to OAuth
    Given a credential command that prints the JSON '{"claudeAiOauth":{"accessToken":"oauth-fixture"}}'
    When I select the host credential with env '{"ARCHITECT_OS_CLAUDE_AUTH":"api-key"}'
    Then the selected host credential scheme is "x-api-key"
    And reading the credential is refused with "^ANTHROPIC_API_KEY is missing or blank$"

  Scenario Outline: hostCredential refuses an unknown ARCHITECT_OS_CLAUDE_AUTH value: <case>
    Given a credential command with no argv
    Then selecting the host credential with env '<env>' is refused with "<reason>"

    Examples:
      | case    | env                                    | reason                                                                         |
      | unknown | {"ARCHITECT_OS_CLAUDE_AUTH":"magic"}   | ^unknown ARCHITECT_OS_CLAUDE_AUTH: magic \(expected oauth or api-key\)$        |
      | empty   | {"ARCHITECT_OS_CLAUDE_AUTH":""}        | ^unknown ARCHITECT_OS_CLAUDE_AUTH:  \(expected oauth or api-key\)$             |

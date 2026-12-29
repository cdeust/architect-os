Feature: starting the broker, its process, its descriptive file
  The broker does not start without a key file that gives no permission to its group nor to others, nor without its
  port. As a process, child of the gateway, it speaks MCP on its stdio and nothing else, and ends with its stdin.
  broker.json carries what it relays.

  Scenario Outline: a key file the broker cannot trust refuses the start: <case>
    Given a key file that is <case>
    When I start a broker with that key file
    Then the start is refused with "<message>"

    Examples:
      | case                  | message                                                                             |
      | readable by its group | key file must give no permission to its group nor to others (0600 for example): KEY |
      | readable by all       | key file must give no permission to its group nor to others (0600 for example): KEY |
      | writable by others    | key file must give no permission to its group nor to others (0600 for example): KEY |
      | empty                 | key file holds no key: KEY                                                          |
      | two words             | key file holds no key: KEY                                                          |
      | a directory           | key file is not a regular file: KEY                                                 |

  Scenario: a key file of mode 0400 is trusted
    Given a key file that is readable by its owner only, read-only
    When I start a broker with that key file
    Then the broker started

  Scenario: a key file of mode 0700, with no permission for its group nor for others, is trusted
    Given a key file that is executable by its owner only
    When I start a broker with that key file
    Then the broker started

  Scenario: a key file ended by a newline, as an editor or echo writes it, is trusted
    Given a key file that is ended by a newline
    When I start a broker with that key file
    Then the broker started

  Scenario: a port already taken refuses the start, and the MCP server never opened: nothing was read from its stdin
    Given a key file that is a valid one
    When I start a broker with that key file on a port already taken, an MCP request waiting on its stdin
    Then the start is refused with code "EADDRINUSE"
    And the request that waited on the stdin of the broker is still there, unread, and nothing was written on its stdout

  Scenario: an MCP server that cannot open refuses the start and closes the listener
    Given a key file that is a valid one
    When I start a broker with that key file on a free port and a transport that cannot start because "no stdio"
    Then the start is refused with "no stdio"
    And the port given to that broker refuses connections

  Scenario: the broker listens before its MCP server answers: a token granted at the first answer is honoured at once
    Given a key file that is a valid one
    When I start a broker with that key file on a free port, and connect the gateway while it starts
    Then at the answer of the MCP server to the gateway the port of the broker accepted a connection

  Scenario: serve runs the broker of BROKER_CONFIG on its stdio until its stdin ends, then gives 0
    Given a broker configuration file with a valid key file and a free port
    When I serve the broker with that configuration over a pair of streams
    And the gateway grants a token over those streams and the worker spends it
    Then the gateway got the usage record of that spending over those streams
    When the gateway ends the broker's stdin
    Then serve of the broker gives 0 and its port refuses connections

  Scenario: serve over a stdin that ends while the broker starts gives 0 and frees its port
    Given a broker configuration file with a valid key file and a free port
    When I serve the broker with that configuration over a stdin that ends at once
    Then serve of the broker gives 0 and its port refuses connections

  Scenario: serve over a stdin whose end was read before the broker started does not wait for it: it gives 0 and frees its port
    Given a broker configuration file with a valid key file and a free port
    When I serve the broker with that configuration over a stdin that had ended, its end already read
    Then serve of the broker gives 0 and its port refuses connections

  # expected because: Node never closes a standard input that is a file, not even at its end (`autoClose: false`)
  Scenario: serve over a stdin that is a file gives 0 at its end and frees its port
    Given a broker configuration file with a valid key file and a free port
    When I serve the broker with that configuration over an empty file as its stdin
    Then serve of the broker gives 0 and its port refuses connections

  Scenario: serve over a stdin that cannot be read gives 1, says why and frees its port
    Given a broker configuration file with a valid key file and a free port
    When I serve the broker with that configuration over a stdin that fails with "EIO: i/o error, read"
    Then serve of the broker gives 1 and wrote "broker: its stdin failed: EIO: i/o error, read"
    And serve of the broker gives 1 and its port refuses connections

  Scenario: serve over a stdin that gives a line that is no message gives 1, says why and frees its port
    Given a broker configuration file with a valid key file and a free port
    When I serve the broker with that configuration over a stdin that gives the line "hello"
    Then serve of the broker gives 1 and wrote "broker: its stdin failed: a line does not begin as a message"
    And serve of the broker gives 1 and its port refuses connections

  Scenario: serve reports a broker that cannot start and gives 1
    Given a broker configuration file with a key file readable by all
    When I serve the broker with that configuration over a pair of streams
    Then serve of the broker gives 1 and wrote "broker: key file must give no permission to its group nor to others (0600 for example): KEY"

  Scenario: the configuration file is BROKER_CONFIG, or the broker.json of the module
    Then the configuration file of the environment "BROKER_CONFIG=/etc/b.json" is "/etc/b.json"
    And the configuration file of an empty environment is the committed broker.json

  Scenario: the broker process, launched as the gateway launches it, speaks MCP on its stdio
    Given a broker configuration file with a valid key file and a free port
    When the gateway launches the broker process with that configuration
    And the gateway grants a token to the process and the worker spends it
    Then the gateway got the usage record of that spending from the process
    When the gateway closes the broker process
    Then the port of the broker process refuses connections

  Scenario: the committed broker.json is valid: one upstream, POST /v1/messages, a fixed port, the key file of its uid
    Given the committed broker.json
    Then it relays to "https://api.anthropic.com" on port 8084 the routes "^/v1/messages(/count_tokens)?(\?[^#]*)?$"
    And its key file is under the home of the account

  Scenario: the home of the account is the place the system resolves, in the case the disk holds
    Then the home of an account written in another case than the disk is given in the case of the disk

  Scenario: the key file of a serving broker is under the home of the account, never under HOME
    Given HOME is diverted to a folder holding a valid key file at the place a broker configuration names under the home variable
    When I serve the broker with that configuration over a pair of streams
    Then the broker refused to start, naming the key file under the home of the account

  Scenario: the committed broker.json names no scheme: the key of the file goes upstream in x-api-key
    Given the committed broker.json
    Then the committed broker.json names no scheme, and its scheme is then "x-api-key"

  Scenario Outline: a copy of broker.json that names a scheme the broker knows is accepted: <scheme>
    Given the committed broker.json
    Then a copy where scheme is "<scheme>" is accepted with that scheme

    Examples:
      | scheme    |
      | x-api-key |
      | bearer    |

  Scenario Outline: a broken copy of broker.json is rejected: <case>
    Given the committed broker.json
    Then a copy where <change> is rejected

    Examples:
      | case                     | change                                   |
      | http upstream            | upstream is "http://api.anthropic.com"   |
      | privileged port          | port is 80                               |
      | relative route           | routes is ["/v1/messages"]               |
      | no route                 | routes is []                             |
      | an unknown field         | budget is 1                              |
      | no key file              | keyFile is ""                            |
      | a scheme led by x        | upstream is "xhttps://api.anthropic.com" |
      | a scheme ended by x      | upstream is "httpsx://api.anthropic.com" |
      | an empty beta            | betas is [""]                            |
      | an unknown scheme        | scheme is "basic"                        |
      | a scheme in another case | scheme is "Bearer"                       |
      | an empty scheme          | scheme is ""                             |

  Scenario: the committed bound of a task token: four models, a ceiling, a budget, count_tokens without max_tokens
    Given the committed broker.json
    Then its bound admits the models "claude-haiku-5-5,claude-sonnet-5-5,claude-opus-5-5,claude-fable-5-2", a ceiling of 128000, 200 requests per token
    And its bound asks no max_tokens on the routes "^/v1/messages/count_tokens(\?[^#]*)?$"

  Scenario: a copy of broker.json without its bound is rejected: no broker relays without one
    Given the committed broker.json
    Then a copy without its bound is rejected

  Scenario Outline: a broken bound in a copy of broker.json is rejected: <case>
    Given the committed broker.json
    Then a copy where the bound <field> is <value> is rejected

    Examples:
      | case                         | field                  | value             |
      | no model                     | models                 | []                |
      | an empty model               | models                 | [""]              |
      | a model that is not a string | models                 | [1]               |
      | a ceiling of 0               | maxTokens              | 0                 |
      | a negative ceiling           | maxTokens              | -1                |
      | a ceiling not whole          | maxTokens              | 1.5               |
      | a ceiling as a string        | maxTokens              | "128000"          |
      | a budget of 0                | requestsPerToken       | 0                 |
      | a budget not whole           | requestsPerToken       | 2.5               |
      | a relative route             | routesWithoutMaxTokens | ["/v1/messages"]  |
      | a one-character route        | routesWithoutMaxTokens | ["^"]             |
      | an unknown field             | perTask                | 1                 |

  Scenario Outline: the smallest bound a copy may give is accepted: <field> <value>
    Given the committed broker.json
    Then a copy where the bound <field> is <value> is accepted with it

    Examples:
      | field                  | value |
      | maxTokens              | 1     |
      | requestsPerToken       | 1     |
      | routesWithoutMaxTokens | []    |
      | models                 | ["m"] |

  Scenario: a copy of broker.json that names a beta is accepted, and relays with it
    Given the committed broker.json
    Then a copy where betas is ["a-beta-2026-01-01"] is accepted with the betas ["a-beta-2026-01-01"]

Feature: Gateway port adapters
  Every adapter of a gateway port satisfies the contract of its port. Adding an adapter means adding one Examples row.

  Scenario Outline: Authenticator contract: resolves a valid token to its identity
    Given the "<adapter>" authenticator accepting token "t-1" for subject "alice"
    Then authenticating with token "t-1" resolves to the identity '{"subject":"alice"}'

    Examples:
      | adapter   |
      | in-memory |

  Scenario Outline: Authenticator contract: rejects a missing or unknown token with UNAUTHORIZED
    Given the "<adapter>" authenticator accepting token "t-1" for subject "alice"
    Then authenticating without a token is refused with code "UNAUTHORIZED"
    And authenticating with token "nope" is refused with code "UNAUTHORIZED"

    Examples:
      | adapter   |
      | in-memory |

  Scenario Outline: QuotaPolicy contract: allows up to the limit then throws QUOTA_EXCEEDED
    Given the "<adapter>" quota policy with a limit of 2 calls
    When subject "a" consumes "recall" 2 times
    Then subject "a" consuming "recall" is refused with code "QUOTA_EXCEEDED"

    Examples:
      | adapter   |
      | in-memory |

  Scenario Outline: QuotaPolicy contract: counts per identity and per tool
    Given the "<adapter>" quota policy with a limit of 2 calls
    When subject "a" consumes "recall" 2 times
    Then subject "b" can consume "recall"
    And subject "a" can consume "remember"

    Examples:
      | adapter   |
      | in-memory |

  Scenario Outline: AuditLog contract: records entries in order without loss
    Given the "<adapter>" audit log
    When the audit log records the entry '{"tool":"recall","outcome":"ok"}'
    And the audit log records the entry '{"tool":"remember","outcome":"error","error_code":"QUOTA_EXCEEDED"}'
    Then the audit log reads back '[{"tool":"recall"},{"tool":"remember","error_code":"QUOTA_EXCEEDED"}]'

    Examples:
      | adapter    |
      | in-memory  |
      | json lines |

  Scenario Outline: ServiceClient contract: routes to the owner and returns its answer untouched
    Given the "<adapter>" service client where "memory/recall" answers '{"ok":true}'
    When the service client invokes "memory" tool "recall" with arguments '{"query":"q"}'
    Then the service client response matches '{"isError":false,"structured":{"ok":true}}'

    Examples:
      | adapter   |
      | in-memory |

  Scenario Outline: ServiceClient contract: throws SERVICE_UNAVAILABLE for a service it cannot reach
    Given the "<adapter>" service client where "memory/recall" answers '{"ok":true}'
    When the service client invokes "ghost" tool "recall" with arguments '{}'
    Then the service client invocation is refused with code "SERVICE_UNAVAILABLE"

    Examples:
      | adapter   |
      | in-memory |

  Scenario: InMemoryQuota window resets after the window elapses
    Given an in-memory quota policy with a limit of 1 call per 1000 ms on a manual clock
    When subject "a" consumes "t" 1 times
    And the quota clock moves to 1001 ms
    Then subject "a" can consume "t"

  Scenario Outline: TaskRegistry contract: a task opened is ended with its reason
    Given the "<adapter>" task registry
    When the registry opens the task '{"task":"task-1","client":"cli","profile":"local","deadline_at":"2026-11-06T10:00:00.000Z"}'
    And the registry opens the task '{"task":"task-2","client":"cli","profile":"local","deadline_at":"2026-11-06T10:00:00.000Z"}'
    And the registry ends "task-1" with "cancelled"
    And the registry ends "task-2" with "deadline"
    Then the registry reads back "task-1" ended with "cancelled"
    And the registry reads back "task-2" ended with "deadline"
    And the registry refuses to end "task-1" again

    Examples:
      | adapter   |
      | in-memory |
      | mcp       |

  Scenario Outline: TaskTokens contract: a token granted is honoured until it is retired
    Given the "<adapter>" task tokens
    When the tokens grant "token-1" to "task-1"
    Then the token "token-1" is honoured for "task-1"
    When the tokens retire "token-1"
    Then the token "token-1" is not honoured

    Examples:
      | adapter   |
      | in-memory |
      | usage forwarder |

  Scenario Outline: Ids contract: identifiers of a kind are distinct and name their kind
    Given the "<adapter>" identifiers
    Then 3 identifiers of the kind "call" are distinct and start with "call-"

    Examples:
      | adapter    |
      | sequential |
      | random     |

  Scenario Outline: ModuleClient contract: a call reaches the tool of its module and its answer comes back untouched
    Given the "<adapter>" module client
    When the module client calls "judge" tool "grade" with '{"x":1}' and the call identifier "call-1"
    Then the module answer is 'judge/grade {"x":1}'

    Examples:
      | adapter   |
      | in-memory |
      | mcp       |

  Scenario Outline: DataClient contract: an operation reaches data and its answer comes back untouched
    Given the "<adapter>" data client
    When the data client executes "memory.search" with '{"query":"q"}'
    Then the data answer is 'memory.search {"query":"q"}'

    Examples:
      | adapter   |
      | in-memory |
      | mcp       |

  Scenario Outline: DataClient contract: data down, or data without its store, is SERVICE_UNAVAILABLE: <state>
    Given the "<adapter>" data client while <state>
    When the data client executes "memory.search" with '{"query":"q"}', refused
    Then the data call is refused with code "SERVICE_UNAVAILABLE" saying "<saying>"

    Examples:
      | adapter   | state                         | saying                                     |
      | in-memory | data is down                  | data did not answer memory.search          |
      | mcp       | data is down                  | data did not answer memory.search          |
      | mcp       | data cannot reach its store   | data cannot reach its store for memory.search |

  # The SDK gives up a request after 60 s unless told (shared/protocol.js, DEFAULT_REQUEST_TIMEOUT_MSEC)
  Scenario: an operation is waited for as long as data works
    Given the "mcp" data client
    When the data client executes "runs.create", which takes data 3600 seconds
    Then the data answer is 'runs.create {}'

  # What ends a call is its deadline, which aborts its signal
  Scenario: a module is waited for as long as it works
    Given a module host over a module "judge" that works 3600 seconds on each call
    When the module client calls "judge" tool "grade" with '{"x":1}', and those seconds pass
    Then the module answer is 'judge/grade {"x":1}'

  Scenario: McpDataClient forwards a refusal of data as an answer, with its code
    Given the "mcp" data client
    When the data client executes "tasks.get" with '{"task":"task-9"}'
    Then the data answer matches '{"isError":true,"structured":{"code":"NOT_FOUND"}}'
    When the data client executes "runs.get" with '{"run_id":"r"}'
    Then the data answer matches '{"isError":true}'

  Scenario: TaskSandboxGroups stops each sandbox of a task once, and a task without sandbox at once
    Given the task sandbox groups with 2 sandboxes of "task-1"
    When the sandbox groups stop "task-1"
    And the sandbox groups stop "task-1"
    And the sandbox groups stop "task-2"
    Then each sandbox of "task-1" was stopped once

  Scenario Outline: TaskSandboxes contract: the sandboxes of a task are stopped
    Given the "<adapter>" task sandboxes of "task-1"
    When the sandboxes of "task-1" are stopped
    Then the sandboxes of "task-1" are gone

    Examples:
      | adapter   |
      | in-memory |
      | groups    |

  Scenario: ModuleHost refuses a module it has no server for, and launches nothing
    Given a module host over no server
    When the module client calls "ghost" tool "grade" with '{}' and the call identifier "call-1", refused
    Then the module call is refused with code "SERVICE_UNAVAILABLE"
    And the module call refusal says "no server for ghost"
    And the module host launched no sandbox

  Scenario: ModuleHost close waits for a module being launched, and stops it
    Given a module host over the server of "judge", whose launches are held
    When the module client calls "judge" tool "grade" with '{}' and the call identifier "call-1", without waiting
    And the module host starts to close
    Then the closing of the module host is not over
    When the held launches of the module host go on
    Then the closing of the module host is over, and the sandbox of "judge" ended

  Scenario: ModuleHost does not launch a module again once it is closing, whatever its launch under way did
    Given a module host over the server of "judge", whose launches are held and whose next launch fails
    When the module client calls "judge" tool "grade" with '{}' and the call identifier "call-1", without waiting
    And the module host starts to close
    Then the closing of the module host is not over
    When the held launches of the module host go on
    Then the closing of the module host is over, after 1 launch

  Scenario: ModuleHost launches a module at each call as long as it fails, whatever the number of failures
    Given a module host over the server of "judge", whose next 40 launches fail
    When the module client calls "judge" 40 times, each refused as "SERVICE_UNAVAILABLE"
    And the module client calls "judge" tool "grade" with '{}' and the call identifier "call-1"
    Then the module host launched 41 sandboxes, and the last answered 'judge/grade {}'

  Scenario Outline: ModuleHost stops a module that writes what is not MCP, and launches it again at its next call: <stop>
    Given a module host over the server of "judge"<stop>
    When the module client calls "judge" tool "grade" with '{}' and the call identifier "call-1"
    And the module "judge" writes what is not MCP
    And the module client calls "judge" tool "grade" with '{}' and the call identifier "call-2"
    Then the module host launched 2 sandboxes, and the last answered 'judge/grade {}'
    And the sandboxes that ended are "<ended>"

    Examples:
      | stop                             | ended |
      |                                  | judge |
      | , whose sandbox refuses to stop  |       |

  Scenario: ModuleHost launches nothing once closed
    Given a module host over the server of "judge"
    When the module host is closed
    And the module client calls "judge" tool "grade" with '{}' and the call identifier "call-1", refused
    Then the module call is refused with code "SERVICE_UNAVAILABLE"
    And the module call refusal says "the gateway is shutting down"
    And the module host launched no sandbox

  # A timer of Node set for more than 2^31 - 1 ms fires after 1 ms (nodejs.org/api/timers.html, setTimeout)
  Scenario Outline: the scheduler of production waits a delay of <ms> ms in timers of <timers>
    When the scheduler of production runs a work after <ms> ms
    Then it set timers of "<timers>" ms, none keeping the process alive, and the work ran once, at the last

    Examples:
      | ms         | timers                 |
      | 1500       | 1500                   |
      | 2147483647 | 2147483647             |
      | 2147483648 | 2147483647, 1          |
      | 4294967299 | 2147483647, 2147483647, 5 |

  Scenario: a message for a child whose stdin has ended is refused, and nothing is raised on the stream
    Given a stream transport over the streams of a child whose stdin has ended
    When a message is sent on the stream transport
    Then the sending is refused with "the other side is gone: its stream has ended"
    And no error was raised on the stdin of the child

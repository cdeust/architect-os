Feature: The MCP server of the Claude Code plugin
  Claude Code starts libexec/mcp-entry.mjs of the installed plugin with Node, as it starts the server of Spec's plugin,
  and speaks MCP over its two streams. The tools hand the commands of the engine their inputs and give back what it
  answers. They keep the files of a Step in the data directory of the plugin, and none of them approves a Plan
  (docs/design/journal/428.md). Here the client is the official one and the engine a stand-in that logs how it is called.

  Scenario: the official client reads the tools in the order of the work, and none of them approves
    Given an installed engine that answers as "default"
    When the official MCP client connects to the plugin
    Then it reads the instructions of the server and these tools:
      | tool             | reads only |
      | status           | yes        |
      | setup            |            |
      | verify           |            |
      | prepare_project  |            |
      | request          |            |
      | plan_start       |            |
      | plan_resume      |            |
      | plan_summary     | yes        |
      | plan_materialize |            |
      | admit            |            |
      | run_step         |            |
      | deliver          |            |
    And every input of every tool is described, and no other input is accepted

  Scenario Outline: a call that does not fit the schema of its tool starts nothing: <tool> with <arguments>
    Given an installed engine that answers as "default"
    And the official MCP client connects to the plugin
    When it calls "<tool>" with the arguments <arguments>
    Then the call is refused with the code -32602 and "<reason>"
    And the engine was not called

    Examples:
      | tool            | arguments                                                              | reason                                                 |
      | plan_approve    | {}                                                                     | unknown tool: plan_approve                             |
      | plan_start      | {}                                                                     | arguments.worktree is required                         |
      | plan_start      | {"worktree":7}                                                         | arguments.worktree is not of type string               |
      | plan_start      | {"worktree":""}                                                        | arguments.worktree is empty                            |
      | plan_start      | {"worktree":"/w","approve":true}                                       | arguments.approve is unknown                           |
      | plan_start      | {"worktree":"/w","toString":"x"}                                       | arguments.toString is unknown                          |
      | prepare_project | {"project":"/p","step":"Add Widget"}                                   | arguments.step does not match                          |
      | request         | {"worktree":"/w","target":"/t","size":"huge"}                          | arguments.size is not one of tiny, standard            |
      | request         | {"worktree":"/w","target":"/t","size":"tiny","fast":"yes"}             | arguments.fast is not of type boolean                  |
      | request         | {"worktree":"/w","target":"/t","size":"tiny","build_seconds":0}        | arguments.build_seconds is less than 1                 |
      | request         | {"worktree":"/w","target":"/t","size":"tiny","build_seconds":1.5}      | arguments.build_seconds is not of type integer         |
      | plan_resume     | {"worktree":"/w","answer":[]}                                          | arguments.answer is not of type object                 |
      | plan_resume     | {"worktree":"/w","answer":{"run_id":"r"}}                              | arguments.answer.action_sha256 is required             |

  Scenario: the choices of an answer are read one by one
    Given an installed engine that answers as "default"
    And the official MCP client connects to the plugin
    When it answers a question with the choices "Keep" and 7
    Then the call is refused with the code -32602 and "arguments.answer.selected[1] is not of type string"

  Scenario Outline: the server speaks the revision of the client when it knows it, else its latest: <asked>
    When a client asks the server for the revision "<asked>"
    Then the server answers with the revision "<spoken>"

    Examples:
      | asked      | spoken     |
      | 2025-11-25 | 2025-11-25 |
      | 2025-06-18 | 2025-06-18 |
      | 2025-03-26 | 2025-03-26 |
      | 2024-11-05 | 2024-11-05 |
      | 2099-01-01 | 2025-11-25 |

  Scenario Outline: a message the server cannot serve is answered with its code, and the next one is served: <message>
    When a client sends the server the line <message>
    Then the server answers <answer>
    And it still answers a ping

    Examples:
      | message                                               | answer                                                                                         |
      | {                                                     | {"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"not a JSON message"}}             |
      | 7                                                     | {"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"not a request"}}                  |
      | {"jsonrpc":"2.0","id":4}                              | {"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"not a request"}}                  |
      | {"jsonrpc":"2.0","id":4,"method":"resources/list"}    | {"jsonrpc":"2.0","id":4,"error":{"code":-32601,"message":"unknown method: resources/list"}}    |
      | {"jsonrpc":"2.0","id":4,"method":"tools/call","params":null} | {"jsonrpc":"2.0","id":4,"error":{"code":-32600,"message":"params is not an object"}} |
      | {"jsonrpc":"2.0","method":"notifications/cancelled","params":7} | nothing |
      | {"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"work","arguments":null}} | {"jsonrpc":"2.0","id":4,"error":{"code":-32602,"message":"arguments is not of type object"}} |
      | {"jsonrpc":"2.0","method":"notifications/initialized"} | nothing                                                                                       |
      | {"jsonrpc":"2.0","id":4,"result":{}}                  | nothing                                                                                        |

  Scenario: a Step goes from its request to its pull request through the tools, and each one finds what the last one kept
    Given an installed engine that answers as "default"
    And the official MCP client connects to the plugin
    When it calls the tools of the whole work for one worktree
    Then the engine received the commands of the work in order, on the files the tools kept
    And everything the tools kept is private and outside the project
    And the answer of plan_summary is the Plan, then the command the person runs to approve it

  Scenario: a question of the planning goes to the person, and their answer goes back whole
    Given an installed engine that answers as "plan-question"
    And the official MCP client connects to the plugin
    And it has requested a planning
    When it starts the planning and gives the answer of the person
    Then the question was given back as a result with the line about its cost
    And the engine received the answer in a private file

  Scenario: an intent is confirmed by the person, in their own terminal
    Given an installed engine that answers as "plan-intent"
    And the official MCP client connects to the plugin
    And it has requested a planning
    When it calls "plan_start" for the worktree
    Then the answer is a refusal that says "SPEC_INTENT_TERMINAL_REQUIRED"
    And it gives the command of the person, which starts the same planning

  Scenario: a new request starts a new attempt and keeps the first one
    Given an installed engine that answers as "default"
    And the official MCP client connects to the plugin
    And it has requested a planning
    When it requests a planning again
    Then the two attempts are both kept, under two sessions
    And "plan_summary" waits for "plan_start" again

  Scenario Outline: a tool that is called too early says which one comes first: <tool>
    Given an installed engine that answers as "default"
    And the official MCP client connects to the plugin
    When it calls "<tool>" for the worktree
    Then the answer is a refusal that says "STEP_NOT_READY: call <first> first"
    And the engine was not called

    Examples:
      | tool             | first            |
      | plan_start       | request          |
      | plan_resume      | request          |
      | plan_summary     | plan_start       |
      | plan_materialize | plan_start       |
      | admit            | plan_materialize |
      | run_step         | admit            |
      | deliver          | run_step         |

  Scenario Outline: a worktree that cannot hold a Step is refused: <worktree>
    Given an installed engine that answers as "default"
    And the official MCP client connects to the plugin
    When it calls "plan_start" for the directory "<worktree>"
    Then the answer is a refusal that says "<refusal>"

    Examples:
      | worktree  | refusal                    |
      | relative  | WORKTREE_ABSOLUTE_REQUIRED |
      | missing   | WORKTREE_MISSING           |
      | Not A Step | WORKTREE_NAME_INVALID     |

  Scenario Outline: what the engine refuses is a refusal, what it leaves to the person is a result: <answers>
    Given an installed engine that answers as "<answers>"
    And the official MCP client connects to the plugin
    When it calls the tools of the whole work until "<tool>"
    Then the last answer is <kind> that says "<words>"

    Examples:
      | answers                         | tool     | kind      | words                    |
      | admit-auto-refuse               | admit    | a refusal | ADMIT_SPECIMENS_DISAGREE |
      | step-refuse-2                   | run_step | a refusal | STEP_ADMISSION_INVALID   |
      | relaunch-STEP_NEXT_NO_PROGRESS  | run_step | a result  | no_progress              |

  Scenario Outline: a tool of the work waits for setup while the engine lacks a part: <part>
    Given an installed engine that answers as "default"
    And its "<part>" is gone
    And the official MCP client connects to the plugin
    When it calls "plan_start" for the worktree
    Then the answer is a refusal that says "ENGINE_NOT_READY: call setup first (missing: <named>)"
    And "status" names what is missing and "setup" as what comes next

    Examples:
      | part            | named                   |
      | dependencies    | runtime                 |
      | runtime root    | runtime                 |
      | record          | runtime                 |
      | Spec server     | spec                    |
      | Codebase binary | codebase                |
      | servers         | spec, codebase          |

  Scenario: the lines of a long command reach the client as they come
    Given an installed engine that answers as "step-slow"
    And the official MCP client connects to the plugin
    When it starts "run_step", which does not end
    Then the client hears "session started" while the call runs

  Scenario Outline: a Step does not outlive the one who asked for it: <end>
    Given an installed engine that answers as "step-slow"
    And the official MCP client connects to the plugin
    When it starts "run_step", which does not end
    And <end>
    Then no process of the engine is left

    Examples:
      | end                       |
      | the client cancels it     |
      | the client goes away      |
      | the server is asked to stop |

  Scenario: a command that says nothing for a while still shows the client that it goes on
    When a tool of the server says nothing for three periods
    Then the client was told three times that the call goes on, with the time since its start

  Scenario: a client that asked for no progress receives none
    When a tool says a line to a client that asked for no progress
    Then the client receives the answer alone

  Scenario Outline: the engine is the one the operator installed, never one the project holds: <plugin>
    Given a plugin that is <plugin>
    Then its engine is <engine>

    Examples:
      | plugin                                             | engine                                       |
      | added from a checkout                              | that checkout                                |
      | installed from the marketplace                     | its own commit, in the data directory        |
      | installed, with an engine named by the operator    | the one the operator named                   |
      | installed, with a relative engine named            | refused: ENGINE_NAMED_INVALID                |
      | installed, with an engine named that has no aos    | refused: ENGINE_NAMED_INVALID                |
      | installed, with an engine named whose aos is a link | refused: ENGINE_NAMED_INVALID               |
      | installed, with an engine named whose aos is no program | refused: ENGINE_NAMED_INVALID           |
      | in a directory that names no commit                | refused: ENGINE_COMMIT_UNKNOWN               |

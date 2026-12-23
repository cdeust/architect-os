Feature: The admission policy tools/runtime/admission.json (a descriptive file: its schema, the committed copy, and every broken copy)
  The policy names the bound of each output channel of a session, and how long what runs leave is kept, as canonical
  positive decimal strings. Each is provisional until step 4 measures the peaks
  (docs/design/orchestration-fable-5-2.md §14). It names no free space to ask for (docs/design/journal/427.md).

  Scenario: the committed runtime admission policy loads with its provisional bound and durations
    When the committed runtime admission policy is decoded
    Then the runtime admission policy is accepted with version 3
    And the runtime output bound is "67108864" bytes per channel, provisional, with a basis, and a review that names step 4
    And the runtime retention keeps step states "2592000" seconds, and the caches npm "2592000", xdg "2592000" and node "604800" seconds, provisional, with a basis, and a review that names step 4

  Scenario Outline: a copy of the runtime admission policy with <path> set to <value> is rejected at <field>
    Given a copy of the committed runtime admission policy
    When the runtime policy copy has <path> set to <value>
    Then the runtime policy copy is rejected at "<field>"

    Examples:
      | path                                         | value         | field                                         |
      | version                                      | 1             | $.version                                     |
      | version                                      | 2             | $.version                                     |
      | version                                      | "3"           | $.version                                     |
      | outputs                                      | []            | $.outputs                                     |
      | outputs.extra                                | 1             | $.outputs.extra                               |
      | outputs.maxBytesPerChannel                   | "0"           | $.outputs.maxBytesPerChannel                  |
      | outputs.maxBytesPerChannel                   | 67108864      | $.outputs.maxBytesPerChannel                  |
      | outputs.status                               | "measured"    | $.outputs.status                              |
      | outputs.basis                                | " "           | $.outputs.basis                               |
      | outputs.review                               | 1             | $.outputs.review                              |
      | retention                                    | null          | $.retention                                   |
      | retention.extra                              | 1             | $.retention.extra                             |
      | retention.stateSeconds                       | "0"           | $.retention.stateSeconds                      |
      | retention.stateSeconds                       | 2592000       | $.retention.stateSeconds                      |
      | retention.cacheSeconds                       | []            | $.retention.cacheSeconds                      |
      | retention.cacheSeconds.yarn                  | "1"           | $.retention.cacheSeconds.yarn                 |
      | retention.cacheSeconds.npm                   | "1.5"         | $.retention.cacheSeconds.npm                  |
      | retention.cacheSeconds.xdg                   | "-1"          | $.retention.cacheSeconds.xdg                  |
      | retention.cacheSeconds.node                  | "01"          | $.retention.cacheSeconds.node                 |
      | retention.status                             | "measured"    | $.retention.status                            |
      | retention.basis                              | ""            | $.retention.basis                             |
      | retention.review                             | " "           | $.retention.review                            |
      | description                                  | ""            | $.description                                 |
      | description                                  | " "           | $.description                                 |
      | description                                  | 1             | $.description                                 |
      | extra                                        | 1             | $.extra                                       |
      | environments                                 | {}            | $.environments                                |

  Scenario Outline: a copy of the runtime admission policy without <path> is rejected at <field>
    Given a copy of the committed runtime admission policy
    When the runtime policy copy has no <path>
    Then the runtime policy copy is rejected at "<field>"

    Examples:
      | path                                    | field                                       |
      | description                             | $.description                               |
      | version                                 | $.version                                   |
      | outputs                                 | $.outputs                                   |
      | outputs.maxBytesPerChannel              | $.outputs.maxBytesPerChannel                |
      | outputs.status                          | $.outputs.status                            |
      | outputs.basis                           | $.outputs.basis                             |
      | outputs.review                          | $.outputs.review                            |
      | retention                               | $.retention                                 |
      | retention.stateSeconds                  | $.retention.stateSeconds                    |
      | retention.cacheSeconds                  | $.retention.cacheSeconds                    |
      | retention.cacheSeconds.npm              | $.retention.cacheSeconds.npm                |
      | retention.cacheSeconds.xdg              | $.retention.cacheSeconds.xdg                |
      | retention.cacheSeconds.node             | $.retention.cacheSeconds.node               |
      | retention.status                        | $.retention.status                          |
      | retention.basis                         | $.retention.basis                           |
      | retention.review                        | $.retention.review                          |

  Scenario Outline: a copy of the runtime admission policy without <missing> and with <path> set to <value> is rejected at the missing key, judged before any value
    Given a copy of the committed runtime admission policy
    When the runtime policy copy has <path> set to <value>
    And the runtime policy copy has no <missing>
    Then the runtime policy copy is rejected at "$.<missing>"

    Examples:
      | missing                      | path                                    | value |
      | outputs                      | description                             | ""    |
      | outputs.review               | outputs.maxBytesPerChannel              | "0"   |

  Scenario Outline: a runtime policy text that is <form> is rejected as a whole
    When the runtime policy text '<text>' is decoded
    Then the runtime policy copy is rejected at "$"

    Examples:
      | form         | text       |
      | not JSON     | {"version" |
      | empty        |            |
      | an array     | []         |
      | a string     | "policy"   |
      | null         | null       |

  Scenario: a runtime policy copy with a bound above the precision of a JavaScript number keeps every byte
    Given a copy of the committed runtime admission policy
    When the runtime policy copy has outputs.maxBytesPerChannel set to "9007199254740993"
    Then the runtime admission policy copy is accepted, with the output bound 9007199254740993 bytes

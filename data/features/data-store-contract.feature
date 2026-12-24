Feature: DataStore contract
  Every DataStore adapter satisfies the same behaviour: the in-memory store and the SQL store on a real Postgres.

  Scenario Outline: creates a running run and reads it back
    Given the <adapter> data store
    When I execute "runs.create" with the input '{"service":"memory","tool":"recall","input":{"query":"q"}}'
    And I keep the answer id as "run"
    Then the answer matches '{"service":"memory","tool":"recall","status":"running","input":{"query":"q"}}'
    When I execute "runs.get" with the input '{"run_id":"$run"}'
    Then the answer matches '{"id":"$run","status":"running"}'

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: orders events by a per-run sequence starting at 0
    Given the <adapter> data store
    When I execute "runs.create" with the input '{"service":"memory","tool":"recall","input":{}}'
    And I keep the answer id as "run"
    And I execute "runs.appendEvent" with the input '{"run_id":"$run","type":"run.created","payload":{}}'
    And I execute "runs.appendEvent" with the input '{"run_id":"$run","type":"worker.started","payload":{"image":"x"}}'
    And I execute "runs.events" with the input '{"run_id":"$run"}'
    Then the answer lists events "0 run.created, 1 worker.started"
    And item 1 of the answer matches '{"payload":{"image":"x"}}'

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: completes a run once and refuses a second completion with INVALID_OPERATION
    Given the <adapter> data store
    When I execute "runs.create" with the input '{"service":"memory","tool":"recall","input":{}}'
    And I keep the answer id as "run"
    And I execute "runs.complete" with the input '{"run_id":"$run","status":"ok","result":{"memory_id":"m"}}'
    Then the answer matches '{"status":"ok","result":{"memory_id":"m"}}'
    And the answer has a string field "completed_at"
    When I execute "runs.complete" with the input '{"run_id":"$run","status":"failed","result":null}' and it is refused
    Then the failure code is "INVALID_OPERATION"

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: reports an unknown run as NOT_FOUND on every run operation
    Given the <adapter> data store
    When I execute "runs.get" with the input '{"run_id":"00000000-0000-4000-8000-000000000000"}' and it is refused
    Then the failure code is "NOT_FOUND"
    When I execute "runs.events" with the input '{"run_id":"00000000-0000-4000-8000-000000000000"}' and it is refused
    Then the failure code is "NOT_FOUND"
    When I execute "runs.appendEvent" with the input '{"run_id":"00000000-0000-4000-8000-000000000000","type":"run.created","payload":{}}' and it is refused
    Then the failure code is "NOT_FOUND"
    When I execute "runs.complete" with the input '{"run_id":"00000000-0000-4000-8000-000000000000","status":"ok","result":null}' and it is refused
    Then the failure code is "NOT_FOUND"

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: finds inserted memories by text, without non-matching ones, within the limit
    Given the <adapter> data store
    And a unique tag
    When I execute "memory.insert" with the input '{"content":"The deploy key $tag rotates monthly","tags":["ops"]}'
    And I keep the answer id as "first"
    And I execute "memory.insert" with the input '{"content":"alpha $tag two","tags":[]}'
    And I execute "memory.search" with the input '{"query":"key $tag","limit":5}'
    Then the answer ids are "$first"
    And item 0 of the answer matches '{"tags":["ops"]}'
    And the answer has no field "next"
    When I execute "memory.search" with the input '{"query":"key $tag","limit":1}'
    Then the answer ids are "$first"
    And the answer has no field "next"
    When I execute "memory.insert" with the input '{"content":"alpha $tag one","tags":[]}'
    And I execute "memory.search" with the input '{"query":"alpha $tag","limit":1}'
    Then the answer has 1 items
    And the answer has the field "next"

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: 1,000 memories are read whole and once, a page at a time, newest first, while others arrive
    Given the <adapter> data store
    When 1000 memories "note" are stored, then read by pages of 50 while one more arrives between two pages
    Then the pages held each of the 1000 memories exactly once, newest first

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: 1,000 memories are read whole and once by similarity, a page at a time, nearest first
    Given the <adapter> data store
    When 1000 memories "note" with an embedding are stored, then read by similarity by pages of 50
    Then the pages held each of the 1000 memories exactly once, nearest first

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: the groups of M2 are read whole and once, a page at a time, with the groups that name no model
    Given the <adapter> data store
    When 1200 usage records of 300 tasks are stored, then their groups read by pages of 7
    Then the pages held the 900 groups exactly once, in the order of one page of 1000

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: the events of a run are read whole and once, a page at a time
    Given the <adapter> data store
    When a run holds 250 events, then they are read by pages of 100
    Then the pages held the events 0 to 249 in order, in 3 pages
    When I execute "runs.create" with the input '{"service":"memory","tool":"recall","input":{}}'
    And I keep the answer id as "run"
    And I execute "runs.events" with the input '{"run_id":"$run"}'
    Then the answer has 0 items
    And the answer has no field "next"

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: ranks by cosine similarity when an embedding is given
    Given the <adapter> data store
    When I execute "memory.insert" with the input '{"content":"far","tags":[],"embedding":"$axis1"}'
    And I execute "memory.insert" with the input '{"content":"near","tags":[],"embedding":"$axis0"}'
    And I execute "memory.search" with the input '{"query":"","embedding":"$axis0","limit":2}'
    Then item 0 of the answer matches '{"content":"near","score":1}'
    And item 1 of the answer matches '{"content":"far","score":0}'

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: keeps usage records and sums them per task, layer and model, in bytewise order, absent model first
    Given the <adapter> data store
    When I execute "usage.append" with the input '{"at":"2026-11-05T10:00:00.000Z","layer":"broker","task":"t2","status":200,"model":"m2","output_tokens":7}'
    Then the answer has a string field "id"
    When I execute "usage.append" with the input '{"at":"2026-11-05T10:00:01.000Z","layer":"client","task":"t1","status":200,"model":"m1","input_tokens":100}'
    And I execute "usage.append" with the input '{"at":"2026-11-05T10:00:02.000Z","layer":"broker","task":"t1","parent":"c1","status":200,"route":"/v1/messages","model":"m1","input_tokens":10,"output_tokens":5,"cache_read_input_tokens":2,"cache_creation_input_tokens":8,"ephemeral_5m_input_tokens":3,"ephemeral_1h_input_tokens":5}'
    And I execute "usage.append" with the input '{"at":"2026-11-05T10:00:03.000Z","layer":"broker","task":"t1","status":200,"model":"","input_tokens":4}'
    And I execute "usage.append" with the input '{"at":"2026-11-05T10:00:04.000Z","layer":"broker","task":"t1","status":400,"error_type":"invalid_request_error"}'
    And I execute "usage.append" with the input '{"at":"2026-11-05T10:00:05.000Z","layer":"broker","task":"t1","status":200,"model":"m1","input_tokens":1,"output_tokens":1,"cache_creation_input_tokens":2,"ephemeral_5m_input_tokens":2}'
    And I execute "usage.append" with the input '{"at":"2026-11-05T10:00:06.000Z","layer":"broker","task":"t1","status":200,"model":"Z9","input_tokens":9}'
    And I execute "usage.aggregate" with the input '{}'
    Then the answer items match:
      """
      [
        {"task":"t1","layer":"broker","requests":1,"input_tokens":0,"output_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0,"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},
        {"task":"t1","layer":"broker","model":"","requests":1,"input_tokens":4,"output_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0,"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},
        {"task":"t1","layer":"broker","model":"Z9","requests":1,"input_tokens":9,"output_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0,"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},
        {"task":"t1","layer":"broker","model":"m1","requests":2,"input_tokens":11,"output_tokens":6,"cache_read_input_tokens":2,"cache_creation_input_tokens":10,"ephemeral_5m_input_tokens":5,"ephemeral_1h_input_tokens":5},
        {"task":"t1","layer":"client","model":"m1","requests":1,"input_tokens":100,"output_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0,"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0},
        {"task":"t2","layer":"broker","model":"m2","requests":1,"input_tokens":0,"output_tokens":7,"cache_read_input_tokens":0,"cache_creation_input_tokens":0,"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0}
      ]
      """
    And item 0 of the answer has no field "model"
    When I execute "usage.aggregate" with the input '{"task":"t2"}'
    Then the answer matches '{"items":[{"task":"t2","layer":"broker","model":"m2","requests":1}]}'
    When I execute "usage.aggregate" with the input '{"limit":2}'
    Then the answer has 2 items
    When I execute "usage.aggregate" with the input '{"task":"t3"}'
    Then the answer has 0 items

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: opens a task, ends it once with its reason, and knows no other
    Given the <adapter> data store
    When I execute "tasks.open" with the input '{"task":"task-1","client":"cli","profile":"local","deadline_at":"2026-11-06T10:00:00.000Z"}'
    Then the answer matches '{"task":"task-1","client":"cli","profile":"local","deadline_at":"2026-11-06T10:00:00.000Z"}'
    And the answer has a string field "opened_at"
    And the answer has no field "ending"
    And the answer holds to the output schema of "tasks.open"
    When I execute "tasks.open" with the input '{"task":"task-1","client":"other","profile":"local","deadline_at":"2026-11-06T10:00:00.000Z"}' and it is refused
    Then the failure matches '{"code":"INVALID_OPERATION","message":"tasks.open: invalid operation"}'
    When I execute "tasks.end" with the input '{"task":"task-1","ending":"deadline"}'
    Then the answer matches '{"task":"task-1","ending":"deadline"}'
    And the answer has a string field "ended_at"
    And the answer holds to the output schema of "tasks.end"
    When I execute "tasks.end" with the input '{"task":"task-1","ending":"completed"}' and it is refused
    Then the failure matches '{"code":"INVALID_OPERATION","message":"tasks.end: invalid operation"}'
    When I execute "tasks.get" with the input '{"task":"task-1"}'
    Then the answer matches '{"task":"task-1","client":"cli","ending":"deadline"}'
    And the answer holds to the output schema of "tasks.get"
    When I execute "tasks.get" with the input '{"task":"task-2"}' and it is refused
    Then the failure matches '{"code":"NOT_FOUND","message":"tasks.get: no such record"}'
    When I execute "tasks.end" with the input '{"task":"task-2","ending":"error"}' and it is refused
    Then the failure matches '{"code":"NOT_FOUND","message":"tasks.end: no such record"}'

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: reserves a Step once, keeps its events in order and its artifacts once each, with their bytes and SHA-256
    Given the <adapter> data store
    When I execute "steps.reserve" with the input '{"run":"run-1","step":"store"}'
    Then the answer matches '{"run":"run-1","step":"store"}'
    And the answer holds to the output schema of "steps.reserve"
    When I execute "steps.reserve" with the input '{"run":"run-1","step":"store"}' and it is refused
    Then the failure matches '{"code":"INVALID_OPERATION","message":"steps.reserve: invalid operation"}'
    When I execute "steps.reserve" with the input '{"run":"run-2","step":"store"}'
    Then the answer matches '{"run":"run-2","step":"store"}'
    When I execute "steps.appendEvent" with the input '{"run":"run-1","step":"store","type":"phase.started","phase":"build"}'
    Then the answer matches '{"run":"run-1","step":"store","seq":0,"type":"phase.started","phase":"build"}'
    And the answer holds to the output schema of "steps.appendEvent"
    When I execute "steps.appendEvent" with the input '{"run":"run-1","step":"store","type":"phase.ended","phase":"build"}'
    Then the answer matches '{"seq":1,"type":"phase.ended"}'
    When I execute "steps.recordArtifact" with the input '{"run":"run-1","step":"store","kind":"build.report","bytes":"aGVsbG8Ad29ybGQ="}'
    Then the answer matches '{"run":"run-1","step":"store","kind":"build.report","sha256":"b206899bc103669c8e7b36de29d73f95b46795b508aa87d612b2ce84bfb29df2"}'
    And the answer has no field "name"
    And the answer holds to the output schema of "steps.recordArtifact"
    When I execute "steps.recordArtifact" with the input '{"run":"run-1","step":"store","kind":"check","name":"types","bytes":"eyJhIjoxfQo="}'
    Then the answer matches '{"kind":"check","name":"types","sha256":"e346432021b04179518d9614f3560ccd71354a4ee101ddcb893d6959a9d6301c"}'
    When I execute "steps.recordArtifact" with the input '{"run":"run-1","step":"store","kind":"review.brief","bytes":"YWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYQ=="}'
    Then the answer matches '{"kind":"review.brief","sha256":"2816597888e4a0d3a36b82b83316ab32680eb8f00f8cd3b904d681246d285a0e"}'
    When I execute "steps.recordArtifact" with the input '{"run":"run-1","step":"store","kind":"check","name":"alpha","bytes":"eyJhIjoxfQo="}'
    And I execute "steps.recordArtifact" with the input '{"run":"run-1","step":"store","kind":"review.measure","name":"types","bytes":"eyJhIjoxfQo="}'
    Then the answer matches '{"kind":"review.measure","name":"types"}'
    When I execute "steps.recordArtifact" with the input '{"run":"run-1","step":"store","kind":"check","name":"types","bytes":"eyJhIjoxfQo="}' and it is refused
    Then the failure matches '{"code":"INVALID_OPERATION","message":"steps.recordArtifact: invalid operation"}'
    When I execute "steps.get" with the input '{"run":"run-1","step":"store"}'
    Then the answer matches:
      """
      {
        "run": "run-1",
        "step": "store",
        "events": [{"seq":0,"type":"phase.started","phase":"build"}, {"seq":1,"type":"phase.ended","phase":"build"}],
        "artifacts": [
          {"kind":"build.report","sha256":"b206899bc103669c8e7b36de29d73f95b46795b508aa87d612b2ce84bfb29df2"},
          {"kind":"check","name":"alpha","sha256":"e346432021b04179518d9614f3560ccd71354a4ee101ddcb893d6959a9d6301c"},
          {"kind":"check","name":"types","sha256":"e346432021b04179518d9614f3560ccd71354a4ee101ddcb893d6959a9d6301c"},
          {"kind":"review.brief","sha256":"2816597888e4a0d3a36b82b83316ab32680eb8f00f8cd3b904d681246d285a0e"},
          {"kind":"review.measure","name":"types","sha256":"e346432021b04179518d9614f3560ccd71354a4ee101ddcb893d6959a9d6301c"}
        ]
      }
      """
    And item 0 of the answer field "artifacts" has no field "name"
    And item 0 of the answer field "artifacts" has no field "bytes"
    And the answer holds to the output schema of "steps.get"
    When I execute "steps.readArtifact" with the input '{"run":"run-1","step":"store","kind":"build.report"}'
    Then the answer matches '{"run":"run-1","step":"store","kind":"build.report","bytes":"aGVsbG8Ad29ybGQ=","sha256":"b206899bc103669c8e7b36de29d73f95b46795b508aa87d612b2ce84bfb29df2"}'
    And the answer has no field "name"
    And the answer holds to the output schema of "steps.readArtifact"
    When I execute "steps.readArtifact" with the input '{"run":"run-1","step":"store","kind":"check","name":"alpha"}'
    Then the answer matches '{"kind":"check","name":"alpha","bytes":"eyJhIjoxfQo="}'
    When I execute "steps.readArtifact" with the input '{"run":"run-1","step":"store","kind":"check","name":"beta"}' and it is refused
    Then the failure matches '{"code":"NOT_FOUND","message":"steps.readArtifact: no such record"}'
    When I execute "steps.readArtifact" with the input '{"run":"run-3","step":"store","kind":"build.report"}' and it is refused
    Then the failure matches '{"code":"NOT_FOUND","message":"steps.readArtifact: no such record"}'
    When I execute "steps.readArtifact" with the input '{"run":"run-1","step":"store","kind":"review.brief"}'
    Then the answer matches '{"bytes":"YWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYQ=="}'
    When I execute "steps.get" with the input '{"run":"run-2","step":"store"}'
    Then the answer matches '{"run":"run-2","events":[],"artifacts":[]}'
    When I execute "steps.get" with the input '{"run":"run-3","step":"store"}' and it is refused
    Then the failure matches '{"code":"NOT_FOUND","message":"steps.get: no such record"}'
    When I execute "steps.appendEvent" with the input '{"run":"run-3","step":"store","type":"phase.started","phase":"scouts"}' and it is refused
    Then the failure matches '{"code":"NOT_FOUND","message":"steps.appendEvent: no such record"}'
    When I execute "steps.recordArtifact" with the input '{"run":"run-3","step":"store","kind":"build.brief","bytes":""}' and it is refused
    Then the failure matches '{"code":"NOT_FOUND","message":"steps.recordArtifact: not found"}'

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

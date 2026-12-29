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
    When I execute "memory.insert" with the input '{"content":"alpha $tag one","tags":[]}'
    And I execute "memory.search" with the input '{"query":"alpha $tag","limit":1}'
    Then the answer has 1 items

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  # expected because: journal §492, a list is read a page at a time, and a part is never taken for the whole
  Scenario Outline: gives every memory a page at a time, each once, whatever is stored between two pages
    Given the <adapter> data store
    And a unique tag
    When I insert 250 memories "note $tag" with the embedding "$axis2"
    And I read every page of "memory.search" with the input '{"query":"note $tag","limit":100}', storing a memory "note $tag" after each
    Then the pages hold "100, 100, 50" items: the 250 memories stored before, each once, the newest first
    When I read every page of "memory.search" with the input '{"query":"note $tag","limit":126}', storing a memory "other" after each
    Then the pages hold "126, 126, 1" items
    When I read every page of "memory.search" with the input '{"query":"note $tag","limit":253}', storing a memory "other" after each
    Then the pages hold "253" items

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: gives every memory that has an embedding a page at a time, each once, the closest first
    Given the <adapter> data store
    When I insert 30 memories "far" with the embedding "$axis1"
    And I insert 30 memories "near" with the embedding "$axis0"
    And I read every page of "memory.search" with the input '{"query":"","embedding":"$axis0","limit":25}', storing a memory "far" after each
    Then the pages hold the 30 memories "near" then the 30 memories "far", each once

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: gives every sum a page at a time
    Given the <adapter> data store
    When I append usage records for 250 tasks
    And I read every page of "usage.aggregate" with the input '{"limit":100}'
    Then the pages hold "100, 100, 50" items, as one page of 1000 does

    @in-memory
    Examples:
      | adapter   |
      | in-memory |

    @postgres
    Examples:
      | adapter  |
      | postgres |

  Scenario Outline: refuses a page after a place that no page gave: <after> of <input>
    Given the <adapter> data store
    When I execute "memory.search" with the input '<input>' after the place '<after>' and it is refused
    Then the failure matches '{"code":"INVALID_OPERATION","message":"memory.search: invalid operation"}'

    @in-memory
    Examples:
      | adapter   | input                                       | after                                           |
      | in-memory | {"query":"","limit":1}                      | ["soon","00000000-0000-4000-8000-000000000000"] |
      | in-memory | {"query":"","embedding":"$axis0","limit":1} | ["near","00000000-0000-4000-8000-000000000000"] |

    @postgres
    Examples:
      | adapter  | input                                       | after                                                   |
      | postgres | {"query":"","limit":1}                      | ["soon","00000000-0000-4000-8000-000000000000"]         |
      | postgres | {"query":"","limit":1}                      | ["999999-01-01","00000000-0000-4000-8000-000000000000"] |
      | postgres | {"query":"","embedding":"$axis0","limit":1} | ["near","00000000-0000-4000-8000-000000000000"]         |
      | postgres | {"query":"","embedding":"$axis0","limit":1} | ["1e999","00000000-0000-4000-8000-000000000000"]        |

  Scenario Outline: ranks by cosine similarity when an embedding is given
    Given the <adapter> data store
    When I execute "memory.insert" with the input '{"content":"far","tags":[],"embedding":"$axis1"}'
    And I execute "memory.insert" with the input '{"content":"near","tags":[],"embedding":"$axis0"}'
    And I execute "memory.search" with the input '{"query":"","embedding":"$axis0","limit":2}'
    Then item 0 of the answer matches '{"content":"near","score":1}'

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
    And I execute "usage.append" with the input '{"at":"2026-11-05T10:00:02.000Z","layer":"broker","task":"t1","parent":"c1","status":200,"route":"/v1/messages","model":"m1","input_tokens":10,"output_tokens":5,"cache_read_input_tokens":2,"cache_creation_input_tokens":1}'
    And I execute "usage.append" with the input '{"at":"2026-11-05T10:00:03.000Z","layer":"broker","task":"t1","status":200,"model":"","input_tokens":4}'
    And I execute "usage.append" with the input '{"at":"2026-11-05T10:00:04.000Z","layer":"broker","task":"t1","status":400,"error_type":"invalid_request_error"}'
    And I execute "usage.append" with the input '{"at":"2026-11-05T10:00:05.000Z","layer":"broker","task":"t1","status":200,"model":"m1","input_tokens":1,"output_tokens":1}'
    And I execute "usage.append" with the input '{"at":"2026-11-05T10:00:06.000Z","layer":"broker","task":"t1","status":200,"model":"Z9","input_tokens":9}'
    And I execute "usage.aggregate" with the input '{}'
    Then the answer matches:
      """
      {"items":[
        {"task":"t1","layer":"broker","requests":1,"input_tokens":0,"output_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0},
        {"task":"t1","layer":"broker","model":"","requests":1,"input_tokens":4,"output_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0},
        {"task":"t1","layer":"broker","model":"Z9","requests":1,"input_tokens":9,"output_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0},
        {"task":"t1","layer":"broker","model":"m1","requests":2,"input_tokens":11,"output_tokens":6,"cache_read_input_tokens":2,"cache_creation_input_tokens":1},
        {"task":"t1","layer":"client","model":"m1","requests":1,"input_tokens":100,"output_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0},
        {"task":"t2","layer":"broker","model":"m2","requests":1,"input_tokens":0,"output_tokens":7,"cache_read_input_tokens":0,"cache_creation_input_tokens":0}
      ]}
      """
    And item 0 of the answer has no field "model"
    When I read every page of "usage.aggregate" with the input '{"limit":1}'
    Then the pages hold "1, 1, 1, 1, 1, 1" items, as one page of 1000 does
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
          {"kind":"build.report","bytes":"aGVsbG8Ad29ybGQ=","sha256":"b206899bc103669c8e7b36de29d73f95b46795b508aa87d612b2ce84bfb29df2"},
          {"kind":"check","name":"alpha","bytes":"eyJhIjoxfQo=","sha256":"e346432021b04179518d9614f3560ccd71354a4ee101ddcb893d6959a9d6301c"},
          {"kind":"check","name":"types","bytes":"eyJhIjoxfQo=","sha256":"e346432021b04179518d9614f3560ccd71354a4ee101ddcb893d6959a9d6301c"},
          {"kind":"review.brief","bytes":"YWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYQ==","sha256":"2816597888e4a0d3a36b82b83316ab32680eb8f00f8cd3b904d681246d285a0e"},
          {"kind":"review.measure","name":"types","bytes":"eyJhIjoxfQo=","sha256":"e346432021b04179518d9614f3560ccd71354a4ee101ddcb893d6959a9d6301c"}
        ]
      }
      """
    And item 0 of the answer field "artifacts" has no field "name"
    And the answer holds to the output schema of "steps.get"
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

  # expected because: a Step keeps the names and the bytes it is given, whatever their size; migration 0011 took the
  # bounds of 0006 away and left the form of the names
  Scenario Outline: keeps a Step under a long name, with artifacts of more than a mebibyte
    Given the <adapter> data store
    And the variable "large" holds 1048577 bytes in base64
    When I execute "steps.reserve" with the input '{"run":"<run>","step":"<step>"}'
    And I execute "steps.recordArtifact" with the input '{"run":"<run>","step":"<step>","kind":"build.report","bytes":"$large"}'
    And I execute "steps.recordArtifact" with the input '{"run":"<run>","step":"<step>","kind":"check","name":"<step>","bytes":"$large"}'
    And I execute "steps.get" with the input '{"run":"<run>","step":"<step>"}'
    Then the answer matches '{"run":"<run>","step":"<step>","artifacts":[{"kind":"build.report","bytes":"$large"},{"kind":"check","name":"<step>","bytes":"$large"}]}'

    @in-memory
    Examples:
      | adapter   | step                                                          | run                                                                                                                                                 |
      | in-memory | change-the-reader-of-the-intent-so-that-it-keeps-the-whole-of | run-of-more-than-one-hundred-and-twenty-eight-characters-0123456789-0123456789-0123456789-0123456789-0123456789-0123456789-0123456789-0123456789 |

    @postgres
    Examples:
      | adapter  | step                                                          | run                                                                                                                                                 |
      | postgres | change-the-reader-of-the-intent-so-that-it-keeps-the-whole-of | run-of-more-than-one-hundred-and-twenty-eight-characters-0123456789-0123456789-0123456789-0123456789-0123456789-0123456789-0123456789-0123456789 |

  # The form 0011 writes again is still what the database holds the names to.
  @postgres
  Scenario Outline: the database refuses <what> that is not of the form of one
    Given the postgres data store
    Then the database refuses "<statement>" with SQLSTATE "23514"

    Examples:
      | what        | statement                                                                                                    |
      | a run       | INSERT INTO steps (run, step) VALUES ('a b', 's')                                                            |
      | an empty run | INSERT INTO steps (run, step) VALUES ('', 's')                                                              |
      | a Step name | INSERT INTO steps (run, step) VALUES ('r', '../s')                                                           |

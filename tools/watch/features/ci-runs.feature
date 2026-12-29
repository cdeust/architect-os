Feature: The runs the CI system kept (the CiRuns port, journal §406)

  Scenario Outline: the <adapter> adapter gives the runs of a workflow between two days, both included
    Given a CI of the <adapter> adapter that kept these runs:
      | id | workflow      | created              | repository          | branch | event             | conclusions     | status      |
      | 11 | gate-push.yml | 2026-02-28T23:59:59Z | cdeust/architect-os | main   | push              | success         | completed   |
      | 12 | gate-push.yml | 2026-03-01T00:00:00Z | cdeust/architect-os | main   | push              | failure success | completed   |
      | 13 | gate-push.yml | 2026-03-20T23:59:59Z | other/architect-os  | other  | pull_request      | failure         | completed   |
      | 14 | gate-push.yml | 2026-03-20T10:00:00Z |                     | main   | workflow_dispatch | null            | in_progress |
      | 15 | gate-push.yml | 2026-03-21T00:00:00Z | cdeust/architect-os | main   | push              | success         | completed   |
      | 16 | bands.yml     | 2026-03-05T00:00:00Z | cdeust/architect-os | main   | schedule          | success         | completed   |
      | 17 | gate-push.yml | 2026-03-06T00:00:00Z | cdeust/architect-os |        | push              | success         | completed   |
    Then the runs of "gate-push.yml" from "2026-03-01" to "2026-03-20" are:
      | 12 | 2026-03-01T00:00:00Z | cdeust/architect-os | main  | push              | success | completed   | 2 |
      | 13 | 2026-03-20T23:59:59Z | other/architect-os  | other | pull_request      | failure | completed   | 1 |
      | 14 | 2026-03-20T10:00:00Z |                     | main  | workflow_dispatch | null    | in_progress | 1 |
      | 17 | 2026-03-06T00:00:00Z | cdeust/architect-os |       | push              | success | completed   | 1 |
    And attempt 1 of the run 12 ended in "failure" and attempt 2 in "success"
    And the jobs of the run 12 are those of its two attempts, with their steps and their runners

    Examples:
      | adapter   |
      | in-memory |
      | GitHub    |

  Scenario Outline: the <adapter> adapter gives 230 runs of one day whole
    Given a CI of the <adapter> adapter that kept 230 runs on "2026-03-02"
    Then it gives 230 different runs of "gate-push.yml" from "2026-03-01" to "2026-03-20"

    Examples:
      | adapter   |
      | in-memory |
      | GitHub    |

  Scenario: 1000 results, the most GitHub gives to one search, are read whole
    Given a CI of the GitHub adapter that kept 1000 runs on "2026-03-02"
    Then it gives 1000 different runs of "gate-push.yml" from "2026-03-01" to "2026-03-20"
    And its searches were:
      | 2026-03-01T00:00:00Z | 2026-03-20T23:59:59Z |

  Scenario: a time with more runs than one search gives is searched by halves that share no second
    Given a CI of the GitHub adapter that kept 1001 runs on "2026-03-02"
    Then it gives 1001 different runs of "gate-push.yml" from "2026-03-02" to "2026-03-02"
    And its searches were:
      | 2026-03-02T00:00:00Z | 2026-03-02T23:59:59Z |
      | 2026-03-02T00:00:00Z | 2026-03-02T11:59:59Z |
      | 2026-03-02T00:00:00Z | 2026-03-02T05:59:59Z |
      | 2026-03-02T06:00:00Z | 2026-03-02T11:59:59Z |
      | 2026-03-02T06:00:00Z | 2026-03-02T08:59:59Z |
      | 2026-03-02T09:00:00Z | 2026-03-02T11:59:59Z |
      | 2026-03-02T09:00:00Z | 2026-03-02T10:29:59Z |
      | 2026-03-02T09:00:00Z | 2026-03-02T09:44:59Z |
      | 2026-03-02T09:45:00Z | 2026-03-02T10:29:59Z |
      | 2026-03-02T09:45:00Z | 2026-03-02T10:07:29Z |
      | 2026-03-02T10:07:30Z | 2026-03-02T10:29:59Z |
      | 2026-03-02T10:30:00Z | 2026-03-02T11:59:59Z |
      | 2026-03-02T12:00:00Z | 2026-03-02T23:59:59Z |

  Scenario: more runs than one search gives are read whole, by halves of the time asked for
    Given a CI of the GitHub adapter that kept 2500 runs on "2026-03-02"
    Then it gives 2500 different runs of "gate-push.yml" from "2026-03-01" to "2026-03-20"

  Scenario: a list that grows while it is read
    Then a run created while the pages of 150 are read is not in the list, and none of them is there twice

  Scenario: more jobs than a search gives are read whole, since they are no search
    Given a CI of the GitHub adapter that kept a run of 1300 jobs
    Then it gives the 1300 jobs of that run

  Scenario: what the GitHub adapter asks
    Given a CI of the GitHub adapter that kept 70 runs on "2026-03-02"
    When it is asked for the runs of "gate-push.yml" from "2026-03-01" to "2026-03-20"
    Then it sent only these GET requests, each with the token and no redirect followed:
      | /workflows/gate-push.yml/runs?created=2026-03-01T00:00:00Z..2026-03-20T23:59:59Z&per_page=30&page=1 |
      | /workflows/gate-push.yml/runs?created=2026-03-01T00:00:00Z..2026-03-20T23:59:59Z&per_page=30&page=2 |
      | /workflows/gate-push.yml/runs?created=2026-03-01T00:00:00Z..2026-03-20T23:59:59Z&per_page=30&page=3 |

  Scenario: a last page that is full is known to be the last
    Given a CI of the GitHub adapter that kept 30 runs on "2026-03-02"
    When it is asked for the runs of "gate-push.yml" from "2026-03-01" to "2026-03-15"
    Then it sent only these GET requests, each with the token and no redirect followed:
      | /workflows/gate-push.yml/runs?created=2026-03-01T00:00:00Z..2026-03-15T23:59:59Z&per_page=30&page=1 |

  Scenario Outline: an answer that is <answer> is refused by name, never read as fewer failures
    Then GitHub answering <answer> is refused as "<refusal>"

    Examples:
      | answer                         | refusal                             |
      | with status 403                | METRIC_UNREAD: status 403           |
      | with status 404                | METRIC_UNREAD: status 404           |
      | with status 429                | METRIC_UNREAD: status 429           |
      | with status 502 and a page     | METRIC_UNREAD: status 502           |
      | with a network error           | METRIC_UNREAD: network              |
      | with a body that is not JSON   | METRIC_UNREAD: not JSON             |
      | without a count                | METRIC_UNREAD: unexpected shape     |
      | with a run without a commit    | METRIC_UNREAD: unexpected shape     |
      | with a commit of 41 characters | METRIC_UNREAD: unexpected shape     |
      | with a letter before the commit | METRIC_UNREAD: unexpected shape    |
      | with a run without a repository | METRIC_UNREAD: unexpected shape    |
      | with a run without an event    | METRIC_UNREAD: unexpected shape     |
      | with fewer runs than announced | METRIC_UNREAD: incomplete list      |
      | with more runs than announced  | METRIC_UNREAD: incomplete list      |
      | with a full page, 20 announced | METRIC_UNREAD: incomplete list      |
      | with 1001 results for one second | METRIC_UNREAD: too many results     |

  Scenario Outline: a job that has the time waits for GitHub: <answer>
    It is 05:43:00 for the job, and later after each wait. The list is then read as if nothing had happened.
    When GitHub answers <answer>, twice, to a job that waits
    Then the job waited "<seconds>" seconds, and has the run

    Examples:
      | answer                                                                              | seconds |
      | 403 with "retry-after: 30"                                                          | 30 30   |
      | 429 with "retry-after: 7"                                                           | 7 8     |
      | 429 with "retry-after: 0"                                                           | 4 8     |
      | 503 with "retry-after: 120"                                                         | 120 120 |
      | 403 with "x-ratelimit-remaining: 0, x-ratelimit-reset: 1774935000"                  | 4 8     |
      | 403 with "retry-after: 30, x-ratelimit-remaining: 0, x-ratelimit-reset: 1774935000" | 30 30   |
      | 503 with "retry-after: 30, x-ratelimit-remaining: 0, x-ratelimit-reset: 1774937580" | 30 30   |
      | 500 with ""                                                                         | 4 8     |
      | 500 with "" and a message that names the limit                                      | 4 8     |
      | 599 with ""                                                                         | 4 8     |
      | nothing                                                                             | 4 8     |
      | 200 with "" and a body that is not JSON                                              | 4 8     |

  Scenario Outline: a job waits for the limit of the hour to end: <answer>
    When GitHub answers <answer>, 1 time, to a job that waits
    Then the job waited "1801" seconds, and has the run

    Examples:
      | answer                                                                              |
      | 403 with "x-ratelimit-remaining: 0, x-ratelimit-reset: 1774937580"                  |
      | 429 with "x-ratelimit-remaining: 0, x-ratelimit-reset: 1774937580"                  |
      | 403 with "retry-after: 30, x-ratelimit-remaining: 0, x-ratelimit-reset: 1774937580" |

  Scenario Outline: a limit that gives no time is waited for twice as long each time: <answer>
    When GitHub answers <answer> and a message that names the limit, <times> times, to a job that waits
    Then the job waited "<seconds>" seconds, and has the run

    Examples:
      | answer                              | times | seconds                      |
      | 403 with ""                         | 5     | 60 120 240 480 960           |
      | 403 with "x-ratelimit-remaining: 9" | 7     | 60 120 240 480 960 1920 3840 |
      | 429 with "x-ratelimit-remaining: 0" | 2     | 60 120                       |
      | 429 with ""                         | 2     | 60 120                       |
      | 429 with "retry-after: in 30"       | 2     | 60 120                       |
      | 429 with "retry-after: 30 s"        | 2     | 60 120                       |

  # expected because: journal §492, a limit ends by itself, and what a job reads then is what it was asked for
  Scenario Outline: a job waits until GitHub answers it, however long and however often it refuses: <what>
    When GitHub goes on answering <what> to a job that waits
    Then the job made each wait whole, and has the run

    Examples:
      | what                                                |
      | a limit that says when, each time                   |
      | limits that say when and limits that do not         |
      | a limit that ends past the hour                     |
      | a limit that ends past what a timer takes           |
      | a limit that says when beside the limit of the hour |
      | the limit of the hour, over each time               |
      | nothing                                             |
      | the limit of the hour, then one without a time      |

  # expected because: journal §492; every 4 seconds, an outage took 900 of the 1,000 requests of the hour, without a word
  Scenario: a job that waits says why, once at each change of the reason, and never what the network said
    When GitHub answers a job that waits, in this order:
      | nothing            |
      | nothing            |
      | 503                |
      | 502                |
      | 502                |
      | 200 that is no JSON |
      | nothing            |
      | 403 for 90 seconds |
    Then the job waited "4 8 16 32 64 128 256 512" seconds, and has the run
    And the job said:
      | waiting for GitHub: network    |
      | waiting for GitHub: status 503 |
      | waiting for GitHub: status 502 |
      | waiting for GitHub: not JSON   |
      | waiting for GitHub: network    |
      | waiting for GitHub: status 403 |

  Scenario: a job says again why it waits when GitHub answered in between
    When GitHub answers a job that waits after 2 times 503, then the next question after 2 times 503
    Then the job waited "4 8 4 8" seconds, and has the run
    And the job said:
      | waiting for GitHub: status 503 |
      | waiting for GitHub: status 503 |

  Scenario Outline: a job that has the time does not wait for what waiting does not change: <answer>
    When GitHub answers <answer>, twice, to a job that waits
    Then the job did not wait, and the refusal is "<refusal>"

    Examples:
      | answer                                                             | refusal                   |
      | 403 with ""                                                        | METRIC_UNREAD: status 403 |
      | 403 with "x-ratelimit-remaining: 9, x-ratelimit-reset: 1774937580" | METRIC_UNREAD: status 403 |
      | 404 with "x-ratelimit-remaining: 0, x-ratelimit-reset: 1774937580" | METRIC_UNREAD: status 404 |
      | 499 with ""                                                        | METRIC_UNREAD: status 499 |

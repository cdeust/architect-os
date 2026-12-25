Feature: Hosted runtime admission
  Scenario: each hosted runner privately provisions its own root
    Then separate hosted jobs publish only their own private marked root and refuse reuse

  Scenario: every invocation in a hosted job allocates a fresh run
    Then two payloads in a hosted job receive distinct matching admission receipts

  Scenario Outline: the host removes the broker credential after <outcome> exchange
    Given the committed workflow "broker-live.yml"
    Then the broker workflow removes its synthetic credential after <outcome> exchange

    Examples:
      | outcome    |
      | successful |
      | failed     |

  Scenario: hosted npm install disables the package lifecycle
    Given the committed workflow "watch.yml"
    Then the hosted install leaves the lifecycle witness untouched

  Scenario: the hosted advisory capture runs under one admission
    Then the watch advisory capture preserves the one admitted audit and its exit status

  Scenario: Provider access stays inside the admitted retrieval steps
    Then every Gate download keeps its token scoped to an admitted retrieval step

  Scenario Outline: Gate restores evidence through admission for <source>
    Then the "<source>" Gate download refuses before touching reports and restores its own evidence when admitted

    Examples:
      | source     |
      | linux base |
      | macos base |
      | first run  |
      | lanes      |
      | judge      |

  Scenario Outline: the base lookup distinguishes an unavailable count from a failed retrieval for <situation>
    Then the Gate fetches its Linux base for "<situation>" with outcome "<outcome>"

    Examples:
      | situation          | outcome  |
      | current            | restored |
      | legacy             | restored |
      | dispatched         | restored |
      | dispatched with the event of a push | error |
      | root               | fallback |
      | no run             | fallback |
      | missing            | fallback |
      | expired            | fallback |
      | API error          | error    |
      | malformed          | error    |
      | truncated          | error    |
      | invalid id         | error    |
      | unrelated invalid id | error  |
      | inconsistent total | error    |
      | duplicate page     | error    |
      | missing path       | error    |
      | empty path         | error    |
      | wrong event        | error    |
      | wrong branch       | error    |
      | wrong sha          | error    |
      | artifact API error | error    |
      | download error     | error    |

  # A refusal of GitHub stays one: only a silence starts the job again (docs/design/journal/445.md).
  Scenario Outline: a job of the Gate that GitHub leaves without an answer about <what> says so, and it starts again
    Then "<script>", which gh stops at "<call>" with "HTTP 502", says that no answer came
    And "<script>", which gh stops at "<call>" with "HTTP 404", does not

    Examples:
      | what                       | script                      | call                              |
      | its run                    | fetch-ci-artifacts.sh lanes | runs/51 --jq                      |
      | an attempt of its run      | fetch-ci-artifacts.sh lanes | attempts/1                        |
      | the jobs of an attempt     | fetch-ci-artifacts.sh lanes | attempts/1/jobs                   |
      | the artifacts of its run   | fetch-ci-artifacts.sh lanes | runs/51/artifacts                 |
      | the runs of main           | fetch-gate-base.sh linux    | actions/runs?branch=main          |
      | the count of a run of main | fetch-gate-base.sh linux    | runs/33/artifacts                 |
      | the file of the count      | fetch-gate-base.sh linux    | run download 33 -n gate-base-linux |

  Scenario Outline: the judge reads the producers of its own plan and refuses a run that holds another set: <situation>
    Then the judge chooses the producers of its own plan alone, for "<situation>"

    Examples:
      | situation                                                         |
      | the plan the run followed                                         |
      | a run that started fewer lanes, the plan being its lanes          |
      | a plan of fewer lanes than the run started                        |
      | a plan of more lanes than the run started                         |
      | a plan of fewer Cucumber shards than the run started              |
      | a plan of fewer parts of the first run than the run started       |
      | fewer units announced than the run started                        |
      | more units announced than the run started                         |
      | a run whose units GitHub skipped                                 |
      | no unit announced by a run that started two                       |
      | units announced that skip one                                     |
      | units announced that are no list                                  |
      | more units announced than a matrix holds                          |
      | an artifact of a lane outside the plan, without its job           |
      | a job of a lane outside the plan, without its artifact            |
      | a job under a number no plan gives                                |
      | an artifact under a number no plan gives                          |
      | a planned producer that GitHub skipped                            |
      | an artifact that is expired                                       |
      | a run whose producers are jobs of the entry itself                |
      | a run whose producers are under another calling job               |
      | a run whose Cucumber producers alone are jobs of the entry itself |
      | no plan                                                           |
      | a plan without lanes                                              |
      | a plan whose lanes are a list                                     |
      | a plan of a lane and a half                                       |
      | a plan that does not count the first run                          |
      | a plan larger than a matrix                                       |

  Scenario Outline: what to read is named in the words of its three readers alone
    Then the choice of the artifacts to read refuses "<words>"

    Examples:
      | words        |
      |              |
      | judge        |
      | lanes [1]    |
      | first run    |
      | mutation 1   |

  Scenario Outline: the Gate reader checks the entire REST collection before fetching evidence
    Then the Gate reader sees "<situation>" for "<source>" and "<outcome>" its evidence

    Examples:
      | source          | situation                                           | outcome                      |
      | historical jobs | complete pages                                      | chooses                    |
      | current jobs    | complete pages                                      | chooses                    |
      | run artifacts   | complete pages                                      | chooses                    |
      | historical jobs | a total above its rows on the first three reads     | chooses on the fourth read |
      | current jobs    | a total above its rows on the first three reads       | chooses on the fourth read |
      | current jobs    | a producer still in progress on the first three reads | chooses on the fourth read |
      | current jobs    | a producer still in progress on every read            | refuses on the fourth read   |
      | current jobs    | a producer that completed in failure                  | refuses                      |
      | current jobs of the lanes | a producer still in progress on the first three reads | chooses on the fourth read |
      | current jobs of the lanes | a producer still in progress on every read            | refuses on the fourth read   |
      | current jobs of the lanes | a producer that completed in failure                  | refuses                      |
      | run artifacts   | a total above its rows on the first three reads       | chooses on the fourth read |
      | run artifacts   | a repeated ID across pages on the first three reads | chooses on the fourth read |
      | historical jobs | an omitted outside-plan entry                       | refuses on the fourth read   |
      | current jobs    | an omitted outside-plan entry                       | refuses on the fourth read   |
      | run artifacts   | an omitted outside-plan entry                       | refuses on the fourth read   |
      | historical jobs | a different total on the second page                | refuses on the fourth read   |
      | historical jobs | a repeated ID across pages                          | refuses on the fourth read   |
      | run artifacts   | a repeated ID across pages                          | refuses on the fourth read   |
      | historical jobs | a fractional ID on an unrelated entry               | refuses                      |
      | historical jobs | a zero ID on an unrelated entry                     | refuses                      |
      | historical jobs | no pages                                            | refuses                      |
      | historical jobs | a missing total                                     | refuses                      |

  Scenario Outline: the matrices are given lists of jobs, and nothing that is not one
    Then the announcement "<jobs>" gives the matrices "<given>"

    Examples:
      | jobs                                | given                               |
      | suite=[1,2], first=[1], lanes=[1,2] | suite=[1,2], first=[1], lanes=[1,2] |
      | units=[1,2,3]                       | units=[1,2,3]                       |
      | units=[]                            | units=[]                            |
      | lanes=[]                            | nothing                             |
      | lanes=[0]                           | nothing                             |
      | lanes=[01]                          | nothing                             |
      | lanes=[1,2,]                        | nothing                             |
      | lanes=[2]                           | nothing                             |
      | lanes=1                             | nothing                             |
      | lanes=[a]                           | nothing                             |
      | lanes=[1]]                          | nothing                             |
      | other=[1]                           | nothing                             |
      |                                     | nothing                             |

  Scenario Outline: what the download left goes where the gate reads it, for <count> lanes
    An artifact alone is extracted in the directory of the download, without a directory of its name.

    Then the files of <count> lanes go where the gate reads them

    Examples:
      | count |
      | 1     |
      | 2     |
      | 256   |

  Scenario Outline: a download that is not whole moves nothing
    Then a download that left <fault> is refused before any file moves

    Examples:
      | fault                        |
      | a file that is missing       |
      | an artifact that is missing  |
      | a symbolic link              |
      | a file with a second name    |
      | the files of another commit  |
      | files already in their place |

  Scenario Outline: partial reruns bind the downloaded evidence to its physical producer
    Then the Gate resolves the producer history for "<history>"

    Examples:
      | history                          |
      | repeated reuse                   |
      | missing attempt field            |
      | reuse after a genuine rerun      |
      | genuine rerun                    |
      | genuine rerun without artifact   |
      | conflicting alias artifact       |
      | changed runner                   |
      | changed steps                    |
      | missing completion               |
      | missed newer execution           |
      | copied failed producer           |
      | missing origin                   |
      | missing reused row               |
      | artifact without a job           |
      | duplicate attempt row            |
      | first attempt                    |

Feature: The code graph of a repository, read from a pinned Codebase the host launches (journal §276)
  The port CodeGraph gives the files of a repository as the graph of Codebase holds them. Its in-memory adapter serves
  the suite without the binary. Its sandbox adapter compares the SHA-256 of the binary with the committed pin, launches
  it under the `codebase` profile, speaks MCP on its stdio, has its graph written in a private folder outside the
  repository, and removes that folder after the reading. Here the sandbox adapter runs over a scripted server in
  process; features/sandbox/code-graph.feature runs it under srt. A failure is a value with a named code.

  Scenario Outline: Define takes only verified identities from the graph of this request
    Then the Define projection handles "<reply>" from Codebase
    And the graph folder is removed and the sandbox stopped

    Examples:
      | reply       |
      | answers     |
      | wrong-count |
      | wrong-mode  |
      | unverified  |

  Scenario: Define refuses an invalid snapshot and any failed cleanup
    Then the Define projection stops on invalid evidence or a sandbox left behind

  Scenario Outline: Define reads a single prepared bundle across the seven ordered lists of Codebase
    The match count belongs to the whole bundle. A page may contain only unresolved references and paths, or
    split verified declarations across pages. The first lexical candidate marks the end of the verified list.
    Then Define reads Codebase with "<reply>" and reports "<result>"
    And the graph folder is removed and the sandbox stopped

    Examples:
      | reply                               | result                        |
      | an older complete answer            | two matches                   |
      | all entries on one page             | two matches and a path        |
      | three pages                         | two matches and a path        |
      | only candidates left                | two matches and a path        |
      | no identities                       | only a path                   |
      | an empty graph                      | no matches                    |
      | paths cut by a page                 | a match and three paths       |
      | a path outside the repository       | invalid Define observations   |
      | a path that is not a text           | invalid page                  |
      | a failed analysis                   | invalid graph                 |
      | another analysis stage              | invalid graph                 |
      | another analysis tool               | invalid graph                 |
      | another graph                       | invalid graph                 |
      | an unpaged answer on the new pin    | invalid page                  |
      | another preparer                    | invalid page                  |
      | a missing cursor                    | invalid page                  |
      | a missing list                      | invalid page                  |
      | an empty preparation time           | invalid page                  |
      | an empty artifact name              | invalid page                  |
      | a negative count                    | invalid page                  |
      | a fractional offset                 | invalid page                  |
      | a lexical identity                  | invalid page                  |
      | a changed match count               | bundle changed                |
      | a changed total                     | bundle changed                |
      | changed graph statistics            | bundle changed                |
      | a different artifact                | bundle changed                |
      | a new preparation                   | bundle changed                |
      | a repeated page                     | wrong offset                  |
      | a list that resumes too late        | lists out of order            |
      | an unannounced continuation         | inconsistent truncation       |
      | a continuation without a cursor     | inconsistent truncation       |
      | a gap in the cursor                 | inconsistent cursor           |
      | no progress                         | inconsistent cursor           |
      | a continuation at the total         | inconsistent cursor           |
      | a page past the total               | inconsistent cursor           |
      | a short last page                   | inconsistent cursor           |
      | a long last page                    | inconsistent cursor           |
      | missing declared matches            | inconsistent feature response |
      | more matches than declared          | inconsistent feature response |
      | an extra identity after the count   | inconsistent feature response |
      | premature terms                     | inconsistent feature response |
      | premature candidates                | inconsistent feature response |
      | the same verified name twice        | invalid Define observations   |
      | a thousand matches                  | a thousand matches            |

  Scenario Outline: contract: the <adapter> adapter reads the files of a repository, sorted, with their producer
    Given the "<adapter>" code graph over a repository holding "src/index.js, 😀.js, README.md, ａ.js, bin/cli.js"
    When the host reads the code graph of that repository
    Then the code graph holds exactly "README.md, bin/cli.js, src/index.js, ａ.js, 😀.js" from the pinned binary

    Examples:
      | adapter   |
      | in-memory |
      | sandbox   |

  Scenario Outline: contract: the <adapter> adapter names its failure for a repository it cannot read
    Given the "<adapter>" code graph over a repository it cannot read
    When the host reads the code graph of that repository
    Then the code graph reading failed with "CODE_GRAPH_UNAVAILABLE"

    Examples:
      | adapter   |
      | in-memory |
      | sandbox   |

  Scenario: the sandbox adapter launches the pinned binary under its profile, its graph outside the repository
    Given the "sandbox" code graph over a repository holding "a.js"
    When the host reads the code graph of that repository
    Then the binary was launched once, under profile "codebase", from the repository, given only its graph folder
    And the analysis read the real path of the repository and wrote its graph in that folder, outside the repository
    And the graph folder is removed and the sandbox stopped

  Scenario: the sandbox adapter reads every page and skips the notifications of the server
    Given the "sandbox" code graph over a repository holding "e.js, d.js, c.js, b.js, a.js", in pages of two that count only the rows up to their end, with notifications
    When the host reads the code graph of that repository
    Then the code graph holds exactly "a.js, b.js, c.js, d.js, e.js" from the pinned binary

  Scenario: a frame of more than 32 MiB is read whole
    Given the "sandbox" code graph over a repository holding "a.js", sending first a notification of more than 32 MiB
    When the host reads the code graph of that repository
    Then the code graph holds exactly "a.js" from the pinned binary

  Scenario Outline: the sandbox adapter refuses a reading whose <case>, with <code>
    Given the sandbox code graph whose <case>
    When the host reads the code graph of that repository
    Then the code graph reading failed with "<code>", saying "<said>"
    And no graph folder is left

    Examples:
      | case                                       | code                   | said                                              |
      | binary differs from its pin                | CODE_GRAPH_UNPINNED    | binary SHA-256                                    |
      | platform has no pin                        | CODE_GRAPH_UNPINNED    | no pin for this platform                          |
      | binary is absent                           | CODE_GRAPH_UNPINNED    | no binary at                                      |
      | server reports another version             | CODE_GRAPH_UNPINNED    | server version \"0.14.0\", pinned 0.16.0          |
      | server answers initialize with no version  | CODE_GRAPH_INVALID     | initialize: no server version                     |
      | server answers with a JSON-RPC error       | CODE_GRAPH_INVALID     | initialize: \"refused\"                           |
      | server reports a tool error                | CODE_GRAPH_INVALID     | analyze_codebase: \"analysis failed\"             |
      | server answers a tool with no text         | CODE_GRAPH_INVALID     | analyze_codebase: not a text tool result          |
      | server writes a line that is not JSON      | CODE_GRAPH_INVALID     | a line that is not JSON                           |
      | server answers another request             | CODE_GRAPH_INVALID     | initialize: not the answer to request 1           |
      | server sends a request of its own          | CODE_GRAPH_INVALID     | initialize: not the answer to request 1           |
      | server answers a page that is not of files | CODE_GRAPH_INVALID     | query_graph: not a page of files                  |
      | server skips rows between two pages        | CODE_GRAPH_INVALID     | query_graph: a page that does not follow the last |
      | server announces more files than it pages  | CODE_GRAPH_INVALID     | query_graph: pages short of the count             |
      | server ends before it answers              | CODE_GRAPH_UNAVAILABLE | the process ended before it answered              |
      | server pages without end                   | CODE_GRAPH_INVALID     | query_graph: more files than the count            |
      | server repeats its page                    | CODE_GRAPH_INVALID     | query_graph: an id that does not follow the last  |
      | server pages its ids out of order          | CODE_GRAPH_INVALID     | query_graph: an id that does not follow the last  |
      | server announces another page after an empty one | CODE_GRAPH_INVALID | query_graph: a page that does not follow the last |
      | server pages a file with an empty id       | CODE_GRAPH_INVALID     | query_graph: not a page of files                  |
      | server counts its files with a negative number | CODE_GRAPH_INVALID | query_graph: not a count of files |
      | server counts its files with a fraction    | CODE_GRAPH_INVALID     | query_graph: not a count of files                 |
      | server counts its files with a JSON number | CODE_GRAPH_INVALID     | query_graph: not a count of files                 |
      | server counts more files than a safe integer holds | CODE_GRAPH_INVALID | query_graph: not a count of files |
      | server counts as many files as a safe integer holds | CODE_GRAPH_INVALID | query_graph: pages short of the count |
      | server announces a next offset of zero     | CODE_GRAPH_INVALID     | query_graph: not a page of files                  |
      | server announces a next offset that is not whole | CODE_GRAPH_INVALID | query_graph: not a page of files                |
      | sandbox refuses to start                   | CODE_GRAPH_UNAVAILABLE | ISOLATION_UNAVAILABLE: scripted refusal           |
      | graph folder cannot be made                | CODE_GRAPH_UNAVAILABLE | no private graph folder:                          |

  Scenario: a process that ends before it answers is named with the whole of its stderr
    Given the sandbox code graph whose server ends before it answers, after much on its stderr
    When the host reads the code graph of that repository
    Then the reading failed, with the whole of the stderr of the process

  # expected because: journal §492, a text too long for JavaScript refuses the reading and never ends the command
  Scenario Outline: the <stream> of the process, when no text can hold it, refuses the reading and leaves nothing behind
    Given the sandbox code graph whose <case>, over a host that holds no text of more than 4000 bytes
    When the host reads the code graph of that repository
    Then the code graph reading failed with "<code>", saying "<said>"
    And no graph folder is left

    Examples:
      | stream | case                                                     | code                   | said                                                                          |
      | output | server writes a line of 5000 characters                  | CODE_GRAPH_INVALID     | a line that cannot be read: Error: no text can hold it                        |
      | stderr | server ends before it answers, after much on its stderr  | CODE_GRAPH_UNAVAILABLE | the process ended before it answered; its stderr cannot be read: Error: no text can hold it |

  Scenario: a text of the server reaches the host as quoted data, never as terminal control
    Given the sandbox code graph whose server reports a version holding terminal escapes
    When the host reads the code graph of that repository
    Then the refusal names the version as data, with no control character

  Scenario Outline: contract: the <adapter> adapter interrupted before the reading launches nothing
    Given the "<adapter>" code graph of a reading interrupted by "SIGINT" before it starts
    When the host reads the code graph of that repository, interruptible
    Then the reading was interrupted by "SIGINT", launching nothing

    Examples:
      | adapter   |
      | in-memory |
      | sandbox   |

  Scenario Outline: the sandbox adapter interrupted by <signal> <when> stops its sandbox and removes its graph folder
    Given the sandbox code graph of a reading interrupted by <signal> <when>
    When the host reads the code graph of that repository, interruptible
    Then the reading was interrupted by "<signal>", its sandbox stopped and its graph folder removed

    Examples:
      | signal  | when                      |
      | SIGINT  | while the sandbox starts  |
      | SIGINT  | while the server analyses |
      | SIGTERM | while the server analyses |

  Scenario Outline: the sandbox adapter keeps its outcome and names what it left when <case>
    The sandbox is stopped and the graph folder removed after every reading. When either cannot be done, the reading
    keeps its outcome and carries, beside it, a leftover named CODE_GRAPH_LEFTOVER: nothing is thrown across the port.
    Given the sandbox code graph of a reading after which <case>
    When the host reads the code graph of that repository
    Then the reading is "<outcome>" and names, beside it, what it left: "<left>"

    Examples:
      | case                                                            | outcome                            | left         |
      | its sandbox does not stop                                       | ok: a.js, b.js                     | stop         |
      | its graph folder cannot be removed                              | ok: a.js, b.js                     | graph        |
      | its sandbox does not stop and its graph folder cannot be removed | ok: a.js, b.js                     | stop; graph  |
      | the server ends before it answers and its sandbox does not stop | failed: CODE_GRAPH_UNAVAILABLE     | stop         |

  Scenario: the committed pin names one archive and one binary for each platform the launcher runs on
    When I read the committed Codebase pin for "darwin-arm64" and "linux-x64"
    Then each names version "0.17.0", its release archive and two SHA-256

  Scenario Outline: a broken copy of the committed pin names no pin: <change>
    Given the committed Codebase pin with <change>
    Then the pin names nothing for "darwin-arm64"

    Examples:
      | change                                |
      | a line that is not a pin              |
      | the target darwin-arm64 twice         |
      | a second version for linux-x64        |
      | no line for darwin-arm64              |
      | a sixth field after a pin             |
      | a character before a pin              |
      | an upper-case digest for darwin-arm64 |

  Scenario: a pin of a version and a target of several characters each is read whole
    Given a Codebase pin line "12.34.56 linux-x64 ai-architect-mcp-codebase-linux-x86_64.tar.gz aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    Then it is read whole for "linux-x64": version "12.34.56", archive "ai-architect-mcp-codebase-linux-x86_64.tar.gz"

  Scenario: the production code graph without its pin file names no pin, and launches nothing
    When the production code graph reads a repository with no pin file
    Then the code graph reading failed with "CODE_GRAPH_UNPINNED", saying "no pin for this platform"

  Scenario: the production code graph refuses a binary other than the one the committed pin names, before any launch
    When the production code graph reads a repository with a binary that is not the pinned one
    Then the code graph reading failed with "CODE_GRAPH_UNPINNED", naming the committed digest of this platform

  Scenario: the production code graph refuses an absent binary
    When the production code graph reads a repository with an absent binary
    Then the code graph reading failed with "CODE_GRAPH_UNPINNED"

  Scenario Outline: plan prepare-graph prints the Plan as prepare does, and beside it what the <adapter> graph holds of its files
    Given a Plan proposal naming the files "src/index.js, src/created.js, README.md"
    When I prepare that Plan with the "<adapter>" code graph of a repository holding "README.md, src/index.js"
    Then the printed Plan is the one plan prepare prints
    And the code graph part names known "src/index.js, README.md" and unknown "src/created.js", with no approval binding

    Examples:
      | adapter   |
      | in-memory |
      | sandbox   |

  Scenario: plan prepare-graph of a Plan that names no file names none, known or unknown
    Given the bundled first Plan example, which names no file
    When I prepare that Plan with the "in-memory" code graph of a repository holding "README.md"
    Then the code graph part names no known and no unknown file

  Scenario: plan prepare-graph prints the preview and names, on its error output, what the reading left
    Given a Plan proposal naming the files "src/index.js"
    When I prepare that Plan with a sandbox code graph whose sandbox does not stop
    Then plan prepare-graph exits 0, prints the preview, and says on its error output only "PLAN_CODE_GRAPH_LEFTOVER: the sandbox did not stop: Error: scripted stop failure"

  Scenario Outline: plan prepare-graph interrupted by <signal> stops Codebase, removes its graph and exits with the name of it
    Given a Plan proposal naming the files "src/index.js"
    When I prepare that Plan with a sandbox code graph and the operator sends "<signal>" during the reading
    Then plan prepare-graph exits 2 saying only "PLAN_CODE_GRAPH_INTERRUPTED: interrupted by <signal>", and listens to no signal any more

    Examples:
      | signal  |
      | SIGINT  |
      | SIGTERM |

  Scenario: plan prepare-graph prints nothing and names the failure when the graph cannot be read
    Given a Plan proposal naming the files "src/index.js"
    When I prepare that Plan with the "in-memory" code graph of another repository
    Then plan prepare-graph exits 2 with "PLAN_CODE_GRAPH_UNAVAILABLE" and prints nothing

  Scenario Outline: plan prepare-graph refuses a <path> that is not absolute, before any reading
    Given a Plan proposal naming the files "src/index.js"
    When I prepare that Plan with a relative <path>
    Then plan prepare-graph exits 2 with its usage, reading no code graph

    Examples:
      | path   |
      | repo   |
      | binary |

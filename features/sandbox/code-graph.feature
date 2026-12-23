Feature: Codebase under srt, through the production code graph of plan (journal §276)
  A stand-in for the Codebase binary (features/fixtures/codebase/stand-in-codebase.mjs), a program that speaks the MCP of
  Codebase on its stdio, is pinned for this platform and read by the production composition of tools/plan: the real
  srt runner, the committed codebase profile, a private graph folder under the tmp of the run. The stand-in writes its
  graph in the folder it is given and reads it back, then tries to write into the repository it reads. What the profile
  allows and refuses is observed on the host. The rows of features/sandbox/escape.feature hold the rest: no network, no
  secret of the home, no folder of another sandbox.

  Scenario: the production code graph reads a repository under srt and leaves it unchanged
    Given a repository holding "README.md, src/index.js" and a stand-in Codebase pinned for this platform
    When the production code graph reads that repository under srt
    Then the code graph under srt holds exactly "README.md, src/index.js"
    And the repository read under srt holds exactly what it held before
    And no graph folder is left under the tmp of the run

  Scenario: Define uses the private graph prepared by the same pinned process
    Given a repository holding "src/index.js" and a stand-in Codebase pinned for this platform
    Then the production Define reader returns only the named symbol from that graph under srt
    And the repository read under srt holds exactly what it held before
    And no graph folder is left under the tmp of the run

  Scenario: a Codebase that writes much on its stderr is read to its end, its stderr drained by the host
    Given a repository holding ".noisy, README.md" and a stand-in Codebase pinned for this platform
    When the production code graph reads that repository under srt
    Then the code graph under srt holds exactly ".noisy, README.md"
    And no graph folder is left under the tmp of the run

  Scenario Outline: plan prepare-graph interrupted by <signal> under srt leaves no process of Codebase and no folder
    Given a repository holding ".hang, README.md" and a stand-in Codebase pinned for this platform, at a path of its own
    When plan prepare-graph reads that repository under srt and the operator sends "<signal>" once Codebase analyses
    Then plan prepare-graph under srt exits 2 saying only "PLAN_CODE_GRAPH_INTERRUPTED: interrupted by <signal>"
    And no process of that Codebase is left, and no graph folder nor sandbox folder

    Examples:
      | signal  |
      | SIGINT  |
      | SIGTERM |
      | SIGHUP  |

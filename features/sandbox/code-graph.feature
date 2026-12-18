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

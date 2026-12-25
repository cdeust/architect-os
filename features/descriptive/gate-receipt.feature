Feature: the gate signs the receipt of its run, and the resolver reads who signed it
  A pull request holds its own copy of gate.yml: it can write two jobs of the right names that succeed, or are skipped,
  without playing the gate, and the ruleset of main, which knows names, is satisfied (docs/infrastructure.md, "The
  receipt of the gate"; docs/design/journal/206.md). The jobs of the gate are therefore in gate-run.yml, a file the
  entries call, whose job sign attests what GitHub records of the run: its event, its head, its id and its attempt. The
  certificate of that attestation names the file that ran and the reference it was called at. The resolver, which GitHub
  runs from the default branch, rebuilds those bytes for the run it is about to merge on, and asks for an attestation of
  them signed by gate-run.yml at refs/heads/main.

  What is signed beside those bytes (its predicate, gate-receipt/v3) says what only the run knows. First what it judged: the
  number of the pull request, as GitHub gave it with the event, the base it was judged against and the results of the two
  verdict jobs (docs/design/journal/445.md). A commit can be the head of several pull requests, and one branch can go to two
  bases: the number says whose gate it is, and it is read in a run that failed as well. Then what the job that proves
  rattle/ proved: the commit it tested, the one whose files judged it, what decides there, the record of the proof, and the
  run and the attempt that proved (docs/design/journal/430.md). A receipt of the kind before, gate-receipt/v2, names no pull
  request: the merge waits, and says to run the gate again.

  The entries call the file of the default branch (journal 218), so a pull request cannot change what signs, and the
  receipt is required (journal 259): a gate run without the receipt of the file of main is never merged on, and a
  failed attestation leaves the run red where it failed, so that rerunning its failed jobs signs the next attempt.

  No scenario reaches GitHub or Sigstore: `gh attestation verify` is replaced by an answer of the scenario. The one call
  of gh, its arguments and its endings are played by tools/workflow-programs/features/ports.feature. What the real
  command does was read on real runs, on a workstation (journal 218: it refuses the receipt a pull request's copy signed,
  and accepts the one the file of the default branch signed).

  Rule: the job sign writes what GitHub records of the run, and nothing a pull request writes but the results of the jobs

    Scenario Outline: the receipt of a <event> run on the base "<base>" whose verdicts are <linux> and <macos>
      Given the committed workflow "gate-run.yml"
      When its job sign writes the receipt of the "<event>" run 51, attempt 2, of the commit "<commit>" for the pull request "<number>", head "<head>" on the base "<base>", with the verdicts "<linux>" and "<macos>"
      Then the receipt written is '<receipt>'
      And beside it, what the run judged is signed: '<judged>'

      Examples:
        | event             | commit | number | head | base    | linux   | macos     | receipt                                                                                                                            | judged                                                                                         |
        | pull_request      | merge  | 7      | head | main    | success | success   | {"event":"pull_request","head_sha":"1111111111111111111111111111111111111111","repository":"o/r","run_attempt":2,"run_id":51}      | {"base_ref":"main","jobs":{"gate-linux":"success","gate-macos":"success"},"pull_request":7}    |
        | pull_request      | merge  | 7      | head | main    | failure | success   | {"event":"pull_request","head_sha":"1111111111111111111111111111111111111111","repository":"o/r","run_attempt":2,"run_id":51}      | {"base_ref":"main","jobs":{"gate-linux":"failure","gate-macos":"success"},"pull_request":7}    |
        | pull_request      | merge  | 7      | head | main    | success | skipped   | {"event":"pull_request","head_sha":"1111111111111111111111111111111111111111","repository":"o/r","run_attempt":2,"run_id":51}      | {"base_ref":"main","jobs":{"gate-linux":"success","gate-macos":"skipped"},"pull_request":7}    |
        | pull_request      | merge  | 8      | head | trial/x | success | success   | {"event":"pull_request","head_sha":"1111111111111111111111111111111111111111","repository":"o/r","run_attempt":2,"run_id":51}      | {"base_ref":"trial/x","jobs":{"gate-linux":"success","gate-macos":"success"},"pull_request":8} |
        | push              | merge  |        |      |         | success | success   | {"event":"push","head_sha":"9999999999999999999999999999999999999999","repository":"o/r","run_attempt":2,"run_id":51}              | {"base_ref":"","jobs":{"gate-linux":"success","gate-macos":"success"},"pull_request":null}     |
        | push              | merge  |        |      | main    | success | success   | {"event":"push","head_sha":"9999999999999999999999999999999999999999","repository":"o/r","run_attempt":2,"run_id":51}              | {"base_ref":"","jobs":{"gate-linux":"success","gate-macos":"success"},"pull_request":null}     |
        | workflow_dispatch | merge  |        |      |         | success | cancelled | {"event":"workflow_dispatch","head_sha":"9999999999999999999999999999999999999999","repository":"o/r","run_attempt":2,"run_id":51} | {"base_ref":"","jobs":{"gate-linux":"success","gate-macos":"cancelled"},"pull_request":null}   |
        | workflow_dispatch | merge  |        |      | main    | success | success   | {"event":"workflow_dispatch","head_sha":"9999999999999999999999999999999999999999","repository":"o/r","run_attempt":2,"run_id":51} | {"base_ref":"","jobs":{"gate-linux":"success","gate-macos":"success"},"pull_request":null}     |

    Scenario Outline: the proof is signed beside the receipt of a run <what>
      Given the committed workflow "gate-run.yml"
      When its job sign writes the receipt of a green run of a pull request "<what>"
      Then beside it and what the run judged, the proof is signed: '<proof>'

      Examples:
        | what                      | proof                                                                                                                                                                                                                                                                                                                                                                                                                       |
        | proved by this run        | {"tested_sha":"9999999999999999999999999999999999999999","proof":{"commit":"9999999999999999999999999999999999999999","judge":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","record":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","run_attempt":2,"run_id":51,"surface":{"gate.yml":"100644 8888888888888888888888888888888888888888","rattle":"040000 5555555555555555555555555555555555555555"}}}      |
        | proved by a former run    | {"tested_sha":"9999999999999999999999999999999999999999","proof":{"commit":"9999999999999999999999999999999999999999","judge":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","record":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","run_attempt":1,"run_id":7,"surface":{"gate.yml":"100644 8888888888888888888888888888888888888888","rattle":"040000 5555555555555555555555555555555555555555"}}}       |
        | whose proof failed        | {"tested_sha":"9999999999999999999999999999999999999999","proof":{"commit":"9999999999999999999999999999999999999999","judge":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","record":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","run_attempt":null,"run_id":null,"surface":{"gate.yml":"100644 8888888888888888888888888888888888888888","rattle":"040000 5555555555555555555555555555555555555555"}}} |
        | whose proof named nothing | {"tested_sha":"9999999999999999999999999999999999999999","proof":{"commit":null,"judge":null,"record":null,"run_attempt":null,"run_id":null,"surface":null}}                                                                                                                                                                                                                                                                |

    Scenario Outline: no receipt is written for <situation>
      Given the committed workflow "gate-run.yml"
      When its job sign writes the receipt of the "<event>" run 51, attempt 2, of the commit "<commit>" for the pull request "<number>", head "<head>" on the base "<base>", with the verdicts "success" and "success"
      Then its job sign fails and writes no receipt

      Examples:
        | situation                                       | event               | commit | number | head | base   |
        | an event the gate has no entry for              | pull_request_target | merge  | 7      | head | main   |
        | a scheduled run                                 | schedule            | merge  |        |      | main   |
        | a pull request whose number GitHub did not give | pull_request        | merge  |        | head | main   |
        | a pull request whose head GitHub did not give   | pull_request        | merge  | 7      |      | main   |
        | a head that is not a commit                     | pull_request        | merge  | 7      | main | main   |
        | a pushed commit that is not a full SHA          | push                | short  |        |      |        |
        | a pull request whose base GitHub did not give   | pull_request        | merge  | 7      | head |        |
        | a base with a character the form refuses        | pull_request        | merge  | 7      | head | main;x |
        | a base that ends in a slash                     | pull_request        | merge  | 7      | head | main/  |

    Scenario Outline: the bytes the resolver searches for are those the job sign writes, whatever the run came to: <linux>
      Given the committed workflow "gate-run.yml"
      When its job sign writes the receipt of the "pull_request" run 51, attempt 2, of the commit "merge" for the pull request "7", head "head" on the base "<base>", with the verdicts "<linux>" and "success"
      Then the resolver of the merge chain rebuilds the same bytes for that run

      Examples:
        | linux   | base   |
        | success | main   |
        | failure | step/x |

  Rule: the resolver accepts the receipt of the default branch's file for this run and this attempt, and no other

    The resolver reads the jobs of the run and then the run, as GitHub gives them, then asks for the receipt. That a
    refusal, or a wait, posts and merges nothing is played by verdict-check.feature; the form of the answer it reads, field by field, by
    tools/workflow-programs/features/domain.feature.

    Scenario Outline: the resolver meets a gate run whose receipt is <receipt>
      Given the committed workflow "pipeline-after-merge.yml"
      When its resolver reads a gate run whose receipt is "<receipt>"
      Then it asked for the receipt of that run, signed by gate-run.yml of the default branch
      And it looked for the receipt of the kind before by the bytes signed then: <the kind before>
      And the source run is "<outcome>" with the word "<word>"

      Examples:
        | receipt                                          | the kind before | outcome                    | word                                                                                                                                                                                                  |
        | signed by the file of main                       | no              | accepted, its proof read   | Claude approves this head: the check of the verdict, then the merge                                                                                                                                   |
        | signed by the file of main, after another one    | no              | accepted, its proof read   | Claude approves this head: the check of the verdict, then the merge                                                                                                                                   |
        | absent                                           | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: gh attestation verify refused the receipt                        |
        | signed by the copy of the pull request           | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: receipt does not bind this run and attempt                       |
        | signed by gate.yml of main                       | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: receipt does not bind this run and attempt                       |
        | signed by the file of a trial branch             | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: receipt does not bind this run and attempt                       |
        | signed by the file of a tag named main           | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: receipt does not bind this run and attempt                       |
        | signed by the file of main in another repository | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: receipt does not bind this run and attempt                       |
        | that of another run                              | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: receipt does not bind this run and attempt                       |
        | that of an earlier attempt                       | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: receipt does not bind this run and attempt                       |
        | of another predicate type                        | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: receipt does not bind this run and attempt                       |
        | that of another head                             | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: receipt does not bind this run and attempt                       |
        | that of a push run                               | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: receipt does not bind this run and attempt                       |
        | one with a field more                            | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: receipt does not bind this run and attempt                       |
        | one that names no pull request                   | yes             | refused, its proof read    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: it names none                                                    |
        | of the kind that names no pull request           | yes             | waited for                 | merge held: the receipt of the gate run 51 attempt 2 is of the kind that names no pull request; merge main into its branch: the gate of that new head names it, and with its review and its approval it merges                                                                                |
        | that of another pull request                     | no              | waited for, its proof read | merge held: no gate of this pull request ran on this head                                                                                                                                             |
        | one that says gate-macos failed                  | no              | refused                    | the receipt of the gate run 51 attempt 2 does not say that both verdict jobs passed on a merge into main, with the proof of its decisions: close the pull request and open it again, or push a commit |
        | one that says gate-macos was skipped             | no              | refused                    | the receipt of the gate run 51 attempt 2 does not say that both verdict jobs passed on a merge into main, with the proof of its decisions: close the pull request and open it again, or push a commit |
        | one that names no gate-macos                     | no              | refused                    | the receipt of the gate run 51 attempt 2 does not say that both verdict jobs passed on a merge into main, with the proof of its decisions: close the pull request and open it again, or push a commit |
        | that of a run judged against another base        | no              | refused                    | the receipt of the gate run 51 attempt 2 does not say that both verdict jobs passed on a merge into main, with the proof of its decisions: close the pull request and open it again, or push a commit |
        | one that names no base                           | no              | refused                    | the receipt of the gate run 51 attempt 2 does not say that both verdict jobs passed on a merge into main, with the proof of its decisions: close the pull request and open it again, or push a commit |
        | one of this kind that names no proof             | no              | refused                    | the receipt of the gate run 51 attempt 2 does not say that both verdict jobs passed on a merge into main, with the proof of its decisions: close the pull request and open it again, or push a commit |
        | one with the proof of another commit             | no              | refused                    | the receipt of the gate run 51 attempt 2 does not say that both verdict jobs passed on a merge into main, with the proof of its decisions: close the pull request and open it again, or push a commit |
        | an empty list                                    | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: no verified receipt                                              |
        | not a list                                       | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: no verified receipt                                              |
        | a list of words                                  | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: receipt does not bind this run and attempt                       |
        | a verification that breaks                       | yes             | refused                    | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch that names its pull request: the verification broke                                           |

  Rule: the resolver may read attestations, and writes nothing

    Scenario: the job resolve of pipeline-after-merge.yml holds the reads of its decision, and no write
      Given the committed workflow "pipeline-after-merge.yml"
      Then its job resolve holds exactly the permissions:
        | contents      | read |
        | pull-requests | read |
        | actions       | read |
        | attestations  | read |

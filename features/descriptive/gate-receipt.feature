Feature: the gate signs the receipt of its run, and the resolver reads who signed it
  A pull request holds its own copy of gate.yml: it can write two jobs of the right names that succeed, or are skipped,
  without playing the gate, and the ruleset of main, which knows names, is satisfied (docs/infrastructure.md, "The
  receipt of the gate"; docs/design/journal/206.md). The jobs of the gate are therefore in gate-run.yml, a file the
  entries call, whose job sign attests what GitHub records of the run: its event, the base a pull request was judged
  against, its head, its id, its attempt and the results of the two verdict jobs. The certificate of that attestation names the file that ran and the reference it was
  called at. The resolver, which GitHub runs from the default branch, rebuilds the bytes of the receipt of two
  successes for the run it is about to merge on, and asks for an attestation of those bytes signed by gate-run.yml at
  refs/heads/main.

  Three times (docs/design/journal/218.md). In the first (journal 206), the entries called the file of the commit the
  run judges: a receipt signed by a pull request's copy was seen refused on every run that signed one. In the second
  (journal 218), the entries call the file of the default branch, so the receipt of a pull-request run is signed in its
  name, and the resolver reported what it verified without requiring it. The third, which this tree holds (journal
  259), sets RECEIPT_ENFORCED: a gate run without the receipt of the file of main is never merged on, and the job sign
  no longer keeps a failed attestation from the verdict of the gate, so such a run is red where it failed. The
  scenarios play both values of that word on the committed resolver: as committed, and observing only.

  No scenario reaches GitHub or Sigstore: `gh attestation verify` is replaced by an answer of the scenario, or by a
  program of the scenario named gh. What the real command does was read on real runs, on a workstation (journal 218:
  it refuses the receipt a pull request's copy signed, and accepts the one the file of the default branch signed).

  Rule: the job sign writes what GitHub records of the run, and nothing a pull request writes but the results of the jobs

    Scenario Outline: the receipt of a <event> run on the base "<pull request base>" whose verdicts are <linux> and <macos>
      Given the committed workflow "gate-run.yml"
      When its job sign writes the receipt of the "<event>" run 51, attempt 2, of the commit "<commit>" for the pull request head "<pull request head>" on the base "<pull request base>" with the verdicts "<linux>" and "<macos>"
      Then the receipt written is '<receipt>'

      Examples:
        | event             | commit | pull request head | pull request base | linux   | macos     | receipt                                                                                                                                                                                                   |
        | pull_request      | merge  | head              | main              | success | success   | {"base_ref":"main","event":"pull_request","head_sha":"1111111111111111111111111111111111111111","jobs":{"gate-linux":"success","gate-macos":"success"},"repository":"o/r","run_attempt":2,"run_id":51}    |
        | pull_request      | merge  | head              | main              | failure | success   | {"base_ref":"main","event":"pull_request","head_sha":"1111111111111111111111111111111111111111","jobs":{"gate-linux":"failure","gate-macos":"success"},"repository":"o/r","run_attempt":2,"run_id":51}    |
        | pull_request      | merge  | head              | main              | success | skipped   | {"base_ref":"main","event":"pull_request","head_sha":"1111111111111111111111111111111111111111","jobs":{"gate-linux":"success","gate-macos":"skipped"},"repository":"o/r","run_attempt":2,"run_id":51}    |
        | pull_request      | merge  | head              | trial/x           | success | success   | {"base_ref":"trial/x","event":"pull_request","head_sha":"1111111111111111111111111111111111111111","jobs":{"gate-linux":"success","gate-macos":"success"},"repository":"o/r","run_attempt":2,"run_id":51} |
        | push              | merge  |                   |                   | success | success   | {"base_ref":"","event":"push","head_sha":"9999999999999999999999999999999999999999","jobs":{"gate-linux":"success","gate-macos":"success"},"repository":"o/r","run_attempt":2,"run_id":51}                |
        | push              | merge  |                   | main              | success | success   | {"base_ref":"","event":"push","head_sha":"9999999999999999999999999999999999999999","jobs":{"gate-linux":"success","gate-macos":"success"},"repository":"o/r","run_attempt":2,"run_id":51}                |
        | workflow_dispatch | merge  |                   |                   | success | cancelled | {"base_ref":"","event":"workflow_dispatch","head_sha":"9999999999999999999999999999999999999999","jobs":{"gate-linux":"success","gate-macos":"cancelled"},"repository":"o/r","run_attempt":2,"run_id":51} |
        | workflow_dispatch | merge  |                   | main              | success | success   | {"base_ref":"","event":"workflow_dispatch","head_sha":"9999999999999999999999999999999999999999","jobs":{"gate-linux":"success","gate-macos":"success"},"repository":"o/r","run_attempt":2,"run_id":51}   |

    Scenario: a tested revision receipt needs the base, judged commit, and reusable workflow commit
      Given the committed workflow "gate-run.yml"
      Then an incomplete revision identity writes neither receipt

    Scenario Outline: no receipt is written for <situation>
      Given the committed workflow "gate-run.yml"
      When its job sign writes the receipt of the "<event>" run 51, attempt 2, of the commit "<commit>" for the pull request head "<pull request head>" on the base "<pull request base>" with the verdicts "success" and "success"
      Then its job sign fails and writes no receipt

      Examples:
        | situation                                     | event               | commit | pull request head | pull request base |
        | an event the gate has no entry for            | pull_request_target | merge  | head              | main              |
        | a scheduled run                               | schedule            | merge  |                   | main              |
        | a pull request whose head GitHub did not give | pull_request        | merge  |                   | main              |
        | a head that is not a commit                   | pull_request        | merge  | main              | main              |
        | a pushed commit that is not a full SHA        | push                | short  |                   |                   |
        | a pull request whose base GitHub did not give | pull_request        | merge  | head              |                   |
        | a base with a character the form refuses      | pull_request        | merge  | head              | main;x            |
        | a base that ends in a slash                   | pull_request        | merge  | head              | main/             |

    Scenario Outline: the bytes the resolver searches for are those the job sign writes for a green <event> run
      Given the committed workflow "gate-run.yml"
      When its job sign writes the receipt of the "<event>" run 51, attempt 2, of the commit "merge" for the pull request head "<pull request head>" on the base "<pull request base>" with the verdicts "success" and "success"
      Then the resolver of pipeline-after-merge.yml rebuilds the same bytes for that run

      Examples:
        | event             | pull request head | pull request base |
        | pull_request      | head              | main              |
        | push              |                   |                   |
        | workflow_dispatch |                   |                   |

  Rule: the resolver accepts the receipt of the default branch's file for this run and this attempt, and no other

    The resolver reads the source run and its jobs as GitHub gives them, then asks for the receipt. "as committed" is
    the resolver of this tree, which requires it; "observing only" is the same resolver with RECEIPT_ENFORCED set back
    to the value of the first two times, which reports and requires nothing.

    Scenario Outline: the resolver, <mode>, meets a gate run whose receipt is <receipt>
      Given the committed workflow "pipeline-after-merge.yml"
      When its resolver, "<mode>", reads a gate run whose receipt is "<receipt>"
      Then it asked for the receipt of two successes of that run, signed by gate-run.yml of the default branch
      And the source run is "<outcome>" with the word "<word>"

      Examples:
        | mode           | receipt                                          | outcome  | word                                                                                                                                                         |
        | as committed   | signed by the file of main                       | accepted | receipt of run 51 attempt 2 verified                                                                                                                         |
        | as committed   | signed by the file of main, after another one    | accepted | receipt of run 51 attempt 2 verified                                                                                                                         |
        | observing only | signed by the file of main                       | accepted | receipt of run 51 attempt 2 verified; observed, not required                                                                                                 |
        | as committed   | absent                                           | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: gh attestation verify refused the receipt           |
        | observing only | absent                                           | accepted | refused (gh attestation verify refused the receipt); observed, not required                                                                                  |
        | as committed   | signed by the copy of the pull request           | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | observing only | signed by the copy of the pull request           | accepted | refused (receipt does not bind this run, attempt and subject); observed, not required                                                                        |
        | as committed   | signed by gate.yml of main                       | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | signed by the file of a trial branch             | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | signed by the file of a tag named main           | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | signed by the file of main in another repository | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | that of another run                              | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | that of an earlier attempt                       | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | of another predicate type                        | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | one that says gate-macos failed                  | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | one that says gate-macos was skipped             | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | one that names no gate-macos                     | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | that of another head                             | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | that of a push run                               | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | that of a run judged against another base        | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | one that names no base                           | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | one with a field more                            | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | as committed   | an empty list                                    | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: no verified receipt                                 |
        | as committed   | not a list                                       | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: no verified receipt                                 |
        | as committed   | a list of words                                  | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: receipt does not bind this run, attempt and subject |
        | observing only | a verification that breaks                       | accepted | refused (the verification broke); observed, not required                                                                                                     |
        | as committed   | a verification that breaks                       | refused  | the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: the verification broke                              |

    Scenario: as committed, a run without the receipt merges nothing and fails the resolver; observing only, the resolver would go on to the pull request
      Given the committed workflow "pipeline-after-merge.yml"
      Then its resolver, as committed, ends in failure on a gate run without a receipt, having read the run and its jobs and nothing else
      And its resolver, observing only, goes on to read the pull request of a gate run without a receipt

    Scenario Outline: a copy of the resolver <kind> is rejected
      Given the committed workflow "pipeline-after-merge.yml"
      Then a copy of the resolver <kind> does not keep the rule of the receipt

      Examples:
        | kind                                                           |
        | that never asks for the receipt                                |
        | that asks for the receipt of the pull request's reference      |
        | that asks for a receipt signed by the entry of the gate        |
        | that does not compare who signed                               |
        | that does not compare the run and the attempt                  |
        | that does not compare what the receipt says                    |
        | that does not compare the type of the receipt                  |
        | that searches the receipt of one verdict job only              |
        | that takes an empty answer for a receipt                       |
        | that reports a refused receipt when it is required             |
        | that only observes the receipt                                 |
        | that asks for the receipt of a run judged against another base |
        | that does not bind the base                                    |

  Rule: a failed attestation is kept from the verdict of the gate exactly while the resolver does not require the receipt

    Required, as this tree holds it, a run without a receipt must be red where it failed, so that rerunning its failed
    jobs signs the next attempt: the job sign does not isolate the step that attests, and a run whose attestation
    failed concludes in failure, which wakes no resolver. Observed, in the first two times, the receipt decided nothing:
    were the job sign red when Sigstore or the record of attestations does not answer, the run would have concluded in
    failure with both verdict jobs green, and the resolver, which wakes on a successful gate run only, would have
    merged nothing; the step that attests was therefore isolated, and reported its failure on the run. The pull request
    of the third time set RECEIPT_ENFORCED and removed the isolation together, and neither changes without the other.

    Scenario Outline: gate-run.yml <jobs>, with the resolver <resolver>, is <held>
      Given the committed workflow "gate-run.yml"
      Then its attestation "<jobs>" with the resolver "<resolver>" is "<held>"

      Examples:
        | jobs                          | resolver                       | held                                                                                                              |
        | as committed                  | as committed                   | accepted                                                                                                          |
        | whose attestation is isolated | that only observes the receipt | accepted                                                                                                          |
        | whose attestation is isolated | as committed                   | refused: a failed attestation must be kept from the verdict of the gate exactly while the receipt is not required |
        | as committed                  | that only observes the receipt | refused: a failed attestation must be kept from the verdict of the gate exactly while the receipt is not required |
        | whose attestation is isolated | that names no time             | refused: the resolver does not say once whether it requires the receipt                                           |
        | as committed                  | that names no time             | refused: the resolver does not say once whether it requires the receipt                                           |

  Rule: the verification is one call of gh attestation verify, with the signer, its issuer and the type written

    Scenario: the resolver calls gh attestation verify with the exact identity, the issuer of GitHub Actions, the type of the receipt, and no self-hosted runner
      Given the committed workflow "pipeline-after-merge.yml"
      Then its verification of a receipt runs exactly:
        | gh                                                                  |
        | attestation                                                         |
        | verify                                                              |
        | <receipt>                                                           |
        | --repo                                                              |
        | o/r                                                                 |
        | --cert-identity                                                     |
        | https://github.com/o/r/.github/workflows/gate-run.yml@refs/heads/main |
        | --cert-oidc-issuer                                                  |
        | https://token.actions.githubusercontent.com                        |
        | --predicate-type                                                    |
        | https://github.com/cdeust/architect-os/gate-receipt/v1              |
        | --deny-self-hosted-runners                                          |
        | --format                                                            |
        | json                                                                |

    Scenario Outline: a gh attestation verify that <ending> is a refusal: "<refusal>"
      Given the committed workflow "pipeline-after-merge.yml"
      Then its verification of a receipt, when gh "<ending>", is refused: "<refusal>"

      Examples:
        | ending                       | refusal                                        |
        | exits 1                      | gh attestation verify refused the receipt      |
        | prints what is not JSON      | gh attestation verify returned unreadable JSON |
        | is not installed             | gh attestation verify did not complete         |
        | is killed by a signal        | gh attestation verify did not complete         |
        | does not end before the cap  | gh attestation verify did not complete         |

  Rule: the resolver may read attestations, and gains no other right

    Scenario: the job resolve of pipeline-after-merge.yml holds the rights of a merge, the read of the runs and the read of attestations
      Given the committed workflow "pipeline-after-merge.yml"
      Then its job resolve holds exactly the permissions:
        | contents      | write |
        | pull-requests | write |
        | actions       | read  |
        | attestations  | read  |

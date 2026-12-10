Feature: the review signs the receipt of its verdict, and the resolver says what it verified of it
  The verdict of a Claude review is the step GitHub marks in success in a run of the default branch's
  claude-review.yml (docs/design/journal/201.md). Since journal §219 that run also signs a receipt of it: the job
  attest, with the identity GitHub gives a run of that file on workflow_run, which no pull request can run, attests a
  subject the resolver rebuilds alone (the pull request, its head, the run and its attempt) and a predicate that adds
  the verdict, the tally by severity and the count of Codex reviews of the head. The tally and the count are written by
  .github/claude-review/receipt.py from the answer the publisher checked, by the publisher's own functions; never a
  word of the model as it came.

  Two times, as for the receipt of the gate. In the first, which this tree holds, the resolver verifies and reports the
  receipt of the run that decides, and the step of the verdict still decides (VERDICT_ENFORCED is False); no step on
  the path of the receipt may change the conclusion of a review run, which the budget and the resolver read. The
  second sets VERDICT_ENFORCED and removes the three isolations in the same change. The scenarios play both values of
  that word on the committed resolver.

  No scenario reaches GitHub, Sigstore or a model: gh is a program of the scenario, and `gh attestation verify` an
  answer of the scenario. That the real command accepts the receipt of a run of main, and refuses another signer, is
  proven by the first real run, not here.

  Rule: the fields of the receipt are the verdict the publisher wrote and the tally of the answer it checked

    Scenario Outline: the fields of an answer <answer>, for an input <input>, the publisher having written "<verdict>"
      Given the reader of the fields of the receipt
      When it reads an answer "<answer>" for an input "<input>", the publisher having written the verdict "<verdict>"
      Then it exits <code> and writes '<outputs>'

      Examples:
        | answer                             | input           | verdict | code | outputs                                |
        | that approves                      | said to be whole | approve | 0    | blockers=0\nnotes=0\ncodex=0\n         |
        | that approves with two notes       | said to be whole | approve | 0    | blockers=0\nnotes=2\ncodex=0\n         |
        | that blocks with two blockers      | said to be whole | block   | 0    | blockers=2\nnotes=0\ncodex=0\n         |
        | that approves and holds a blocker  | said to be whole | block   | 0    | blockers=1\nnotes=0\ncodex=0\n         |
        | that approves                      | whose diff was cut | block | 0    | blockers=0\nnotes=0\ncodex=0\n         |
        | that approves                      | said to be whole | block   | 2    |                                        |
        | that blocks with two blockers      | said to be whole | approve | 2    |                                        |
        | that approves                      | said to be whole |         | 2    |                                        |
        | that is not JSON                   | said to be whole | approve | 2    |                                        |
        | with a key the shape does not hold | said to be whole | approve | 2    |                                        |

    Scenario: the reader of the fields is called with one word, fields
      Given the reader of the fields of the receipt
      Then called with another word than fields, it exits 2 and writes nothing

    Scenario: for every answer, the verdict the reader of the fields accepts is the one the publisher writes
      Given the reader of the fields of the receipt
      Then for each answer the publisher posts, the reader of the fields accepts the verdict the publisher wrote, and no other

  Rule: the Codex reviews of the head are counted, never read, and a read that fails is unread

    Scenario Outline: the reviews of the pull request are <reviews>, and the count is <codex>
      Given the reader of the fields of the receipt
      When it counts the Codex reviews of the head where GitHub answers <reviews>
      Then the count of Codex reviews written is "<codex>"

      Examples:
        | reviews                                              | codex  |
        | none                                                 | 0      |
        | one review of Codex on the head                      | 1      |
        | two reviews of Codex on the head, on two pages       | 2      |
        | one review of Codex on an older commit               | 0      |
        | one review on the head by another account            | 0      |
        | one review on the head by the login of Codex as a user | 0    |
        | one review on the head by the login of Codex with another id | 0 |
        | one review on the head by the login of Codex with its id as text | 0 |
        | one review on the head by the login of Codex with its id as a decimal number | 0 |
        | a review without its account                         | unread |
        | what is not JSON                                     | unread |
        | pages that are not lists                             | unread |
        | with gh ending in failure                            | unread |
        | with no gh installed                                 | unread |

    Scenario: the count asks GitHub once, for the reviews of this pull request, with the token alone
      Given the reader of the fields of the receipt
      When it counts the Codex reviews of the head where GitHub answers one review of Codex on the head
      Then gh was called exactly "api --paginate --slurp repos/o/r/pulls/7/reviews?per_page=100", with the token and no other variable of the job

    Scenario Outline: the count is unread, without a call, when <wrong>
      Given the reader of the fields of the receipt
      Then the count is unread, and gh is never called, when <wrong>

      Examples:
        | wrong                                |
        | the pull request is not a number     |
        | the head is not a commit             |
        | the repository is not an owner and a name |

  Rule: the job attest signs what the job publish wrote, each value held by a closed pattern

    Scenario Outline: the receipt of a <verdict> with <blockers> blockers, <notes> notes and Codex <codex>
      Given the committed workflow "claude-review.yml"
      When its job attest writes the receipt of run 81, attempt 3, of the pull request "7" at the head "head" for the fields "<verdict>", "<blockers>", "<notes>" and "<codex>"
      Then the subject written is '{"head_sha":"1111111111111111111111111111111111111111","pull_request":7,"repository":"o/r","run_attempt":3,"run_id":81}'
      And the predicate written is '<predicate>'

      Examples:
        | verdict | blockers | notes | codex  | predicate                                                                                                                                                                                    |
        | approve | 0        | 0     | 0      | {"codex":0,"head_sha":"1111111111111111111111111111111111111111","pull_request":7,"repository":"o/r","run_attempt":3,"run_id":81,"severity":{"blocker":0,"note":0},"verdict":"approve"}     |
        | approve | 0        | 3     | 2      | {"codex":2,"head_sha":"1111111111111111111111111111111111111111","pull_request":7,"repository":"o/r","run_attempt":3,"run_id":81,"severity":{"blocker":0,"note":3},"verdict":"approve"}     |
        | block   | 20       | 1     | unread | {"codex":null,"head_sha":"1111111111111111111111111111111111111111","pull_request":7,"repository":"o/r","run_attempt":3,"run_id":81,"severity":{"blocker":20,"note":1},"verdict":"block"} |
        | block   | 0        | 0     | 999    | {"codex":999,"head_sha":"1111111111111111111111111111111111111111","pull_request":7,"repository":"o/r","run_attempt":3,"run_id":81,"severity":{"blocker":0,"note":0},"verdict":"block"}   |

    Scenario Outline: no receipt is written for <situation>
      Given the committed workflow "claude-review.yml"
      When its job attest writes the receipt of run 81, attempt 3, of the pull request "<pr>" at the head "<head>" for the fields "<verdict>", "<blockers>", "<notes>" and "<codex>"
      Then its job attest writes no receipt, and its step fails

      Examples:
        | situation                                  | pr | head  | verdict | blockers | notes | codex  |
        | an approval that counts a blocker          | 7  | head  | approve | 1        | 0     | 0      |
        | a verdict of another word                  | 7  | head  | merge   | 0        | 0     | 0      |
        | a verdict in capitals                      | 7  | head  | Approve | 0        | 0     | 0      |
        | more blockers than the shape holds         | 7  | head  | block   | 21       | 0     | 0      |
        | a count of blockers with a sign            | 7  | head  | block   | -1       | 0     | 0      |
        | more notes than the shape holds            | 7  | head  | approve | 0        | 4     | 0      |
        | a Codex count that is a word               | 7  | head  | approve | 0        | 0     | none   |
        | a Codex count with a leading zero          | 7  | head  | approve | 0        | 0     | 01     |
        | a Codex count of four digits               | 7  | head  | approve | 0        | 0     | 1000   |
        | fields the reader did not write            | 7  | head  | approve |          |       |        |
        | a pull request that is not a number        | x7 | head  | approve | 0        | 0     | 0      |
        | a pull request numbered zero               | 0  | head  | approve | 0        | 0     | 0      |
        | a head that is not a commit                | 7  | short | approve | 0        | 0     | 0      |

    Scenario Outline: the bytes the resolver rebuilds are the subject the job attest writes, and it accepts its predicate: <verdict>
      Given the committed workflow "claude-review.yml"
      When its job attest writes the receipt of run 81, attempt 3, of the pull request "7" at the head "head" for the fields "<verdict>", "<blockers>", "1" and "unread"
      Then the resolver of pipeline-after-merge.yml rebuilds that subject, and reads that predicate as "<said>"

      Examples:
        | verdict | blockers | said                                                                                                |
        | approve | 0        | receipt of review run 81 attempt 3 verified: approve, 0 blockers, 1 notes, Codex reviews of the head unread |
        | block   | 4        | receipt of review run 81 attempt 3 verified: block, 4 blockers, 1 notes, Codex reviews of the head unread   |

    Scenario Outline: the job attest says on the run a receipt that was not attested: written <written>, attested <attested>
      Given the committed workflow "claude-review.yml"
      Then its job attest reports, for the outcomes "<written>" and "<attested>", "<warning>"

      Examples:
        | written | attested | warning                                                                                                                                                                 |
        | success | success  |                                                                                                                                                                         |
        | success | failure  | ::warning title=Review receipt::the receipt of this run was not attested (written: success, attested: failure); observed, not required: the verdict of the review does not depend on it |
        | failure |          | ::warning title=Review receipt::the receipt of this run was not attested (written: failure, attested: none); observed, not required: the verdict of the review does not depend on it    |
        |         |          | ::warning title=Review receipt::the receipt of this run was not attested (written: none, attested: none); observed, not required: the verdict of the review does not depend on it       |

    Scenario: the job attest holds the identity token and the right to attest, and nothing else
      Given the committed workflow "claude-review.yml"
      Then its job attest is as the receipt requires

    Scenario Outline: a claude-review.yml whose job attest <kind> is refused
      Given the committed workflow "claude-review.yml"
      Then a copy of it whose job attest <kind> is not as the receipt requires

      Examples:
        | kind                                                  |
        | may also read the contents                            |
        | may also read the pull requests                       |
        | checks out the repository                             |
        | attests with an action named by a tag                 |
        | attests another type of receipt                       |
        | attests another file as the subject                   |
        | names a secret                                        |
        | writes the receipt from an expression in its script   |
        | reads the answer of the reviewer                      |
        | runs when the publisher wrote no verdict              |
        | does not wait for the publisher                       |
        | attests a receipt that was not written                |
        | has a step more                                       |
        | runs without a time limit                             |
        | names an environment                                  |

    Scenario Outline: a claude-review.yml whose reader of the fields <kind> is refused
      Given the committed workflow "claude-review.yml"
      Then a copy of it whose reader of the fields <kind> is not as the receipt requires

      Examples:
        | kind                                       |
        | runs before the steps of the verdict       |
        | is not told the verdict the publisher wrote |
        | runs another script                        |
        | runs when the publisher wrote no verdict   |
        | runs without a time limit                  |

  Rule: the resolver accepts the receipt of the default branch's review file for this run, attempt, pull request and head, and no other

    The resolver reads the review runs of the head and their steps as GitHub gives them, then asks for the receipt of
    the run that decides. "as committed" is the resolver of this tree, which reports; "required" is the same resolver
    with VERDICT_ENFORCED set.

    Scenario Outline: the resolver, <mode>, meets a review that <step> whose receipt is <receipt>
      Given the committed workflow "pipeline-after-merge.yml"
      When its resolver, "<mode>", reads a review run of the head that "<step>" whose receipt is "<receipt>"
      Then it asked for the receipt of that run, that pull request and that head, signed by claude-review.yml of the default branch
      And the resolver "<ends>" with "<word>"

      Examples:
        | mode         | step     | receipt                                       | ends     | word                                                                                                                                                         |
        | as committed | approves | signed by the file of main                    | merges   | receipt of review run 61 attempt 2 verified: approve, 0 blockers, 1 notes, Codex reviews of the head 1; agrees with the step; observed, not required       |
        | required     | approves | signed by the file of main                    | merges   | receipt of review run 61 attempt 2 verified: approve, 0 blockers, 1 notes, Codex reviews of the head 1; agrees with the step                               |
        | required     | approves | signed by the file of main, after another one | merges   | receipt of review run 61 attempt 2 verified: approve, 0 blockers, 1 notes, Codex reviews of the head 1; agrees with the step                               |
        | required     | approves | one whose Codex count was unread              | merges   | receipt of review run 61 attempt 2 verified: approve, 0 blockers, 1 notes, Codex reviews of the head unread; agrees with the step                          |
        | as committed | blocks   | one that says block                           | holds    | receipt of review run 61 attempt 2 verified: block, 2 blockers, 0 notes, Codex reviews of the head 1; agrees with the step; observed, not required          |
        | required     | blocks   | one that says block                           | holds    | receipt of review run 61 attempt 2 verified: block, 2 blockers, 0 notes, Codex reviews of the head 1; agrees with the step                                 |
        | as committed | approves | one that says block                           | merges   | receipt of review run 61 attempt 2 verified: block, 2 blockers, 0 notes, Codex reviews of the head 1; disagrees with the step (approve); observed, not required |
        | required     | approves | one that says block                           | fails    | the review run 61 signed block, its step says approve                                                                                                        |
        | as committed | approves | absent                                        | merges   | refused (gh attestation verify refused the receipt); observed, not required                                                                                  |
        | required     | approves | absent                                        | fails    | the review run 61 has no receipt signed by .github/workflows/claude-review.yml of the default branch: gh attestation verify refused the receipt            |
        | as committed | blocks   | absent                                        | holds    | refused (gh attestation verify refused the receipt); observed, not required                                                                                  |
        | as committed | approves | a verification that breaks                    | merges   | refused (the verification broke); observed, not required                                                                                                     |
        | required     | approves | a verification that breaks                    | fails    | the review run 61 has no receipt signed by .github/workflows/claude-review.yml of the default branch: the verification broke                               |

    Scenario Outline: required, the resolver refuses a receipt <receipt>
      Given the committed workflow "pipeline-after-merge.yml"
      When its resolver, "required", reads a review run of the head that "approves" whose receipt is "<receipt>"
      Then it asked for the receipt of that run, that pull request and that head, signed by claude-review.yml of the default branch
      And the resolver "fails" with "the review run 61 has no receipt signed by .github/workflows/claude-review.yml of the default branch: <why>"

      Examples:
        | receipt                                          | why                                                                         |
        | signed by the copy of the pull request           | no receipt of the review binds this run, attempt, pull request and head     |
        | signed by the file of a branch                   | no receipt of the review binds this run, attempt, pull request and head     |
        | signed by claude.yml of main                     | no receipt of the review binds this run, attempt, pull request and head     |
        | signed by the file of main in another repository | no receipt of the review binds this run, attempt, pull request and head     |
        | that of another run                              | no receipt of the review binds this run, attempt, pull request and head     |
        | that of an earlier attempt                       | no receipt of the review binds this run, attempt, pull request and head     |
        | of the type of the gate                          | no receipt of the review binds this run, attempt, pull request and head     |
        | that of another head                             | no receipt of the review binds this run, attempt, pull request and head     |
        | that of another pull request                     | no receipt of the review binds this run, attempt, pull request and head     |
        | that of another repository                       | no receipt of the review binds this run, attempt, pull request and head     |
        | whose run is written as a decimal number         | no receipt of the review binds this run, attempt, pull request and head     |
        | whose pull request is written as text            | no receipt of the review binds this run, attempt, pull request and head     |
        | with a field more                                | no receipt of the review binds this run, attempt, pull request and head     |
        | without its Codex count                          | no receipt of the review binds this run, attempt, pull request and head     |
        | that approves and counts a blocker               | no receipt of the review binds this run, attempt, pull request and head     |
        | whose verdict is another word                    | no receipt of the review binds this run, attempt, pull request and head     |
        | whose severity holds a third level               | no receipt of the review binds this run, attempt, pull request and head     |
        | whose severity is not an object                  | no receipt of the review binds this run, attempt, pull request and head     |
        | whose blockers are a truth value                 | no receipt of the review binds this run, attempt, pull request and head     |
        | with more blockers than the shape holds          | no receipt of the review binds this run, attempt, pull request and head     |
        | with a negative count of notes                   | no receipt of the review binds this run, attempt, pull request and head     |
        | with more notes than the shape holds             | no receipt of the review binds this run, attempt, pull request and head     |
        | whose Codex count is a word                      | no receipt of the review binds this run, attempt, pull request and head     |
        | whose Codex count is negative                    | no receipt of the review binds this run, attempt, pull request and head     |
        | whose Codex count is above the bound             | no receipt of the review binds this run, attempt, pull request and head     |
        | whose predicate is a list                        | no receipt of the review binds this run, attempt, pull request and head     |
        | without its certificate                          | no receipt of the review binds this run, attempt, pull request and head     |
        | whose verification is not an object              | no receipt of the review binds this run, attempt, pull request and head     |
        | an empty list                                    | no receipt of the review binds this run, attempt, pull request and head     |
        | not a list                                       | no receipt of the review binds this run, attempt, pull request and head     |
        | a list of words                                  | no receipt of the review binds this run, attempt, pull request and head     |

    Scenario: required, a review run that names no attempt has no receipt
      Given the committed workflow "pipeline-after-merge.yml"
      When its resolver, "required", reads a review run of the head that "approves" without its attempt
      Then the resolver "fails" with "the review run 61 has no receipt signed by .github/workflows/claude-review.yml of the default branch: the review run names no attempt"

    Scenario Outline: a copy of the resolver <kind> is rejected
      Given the committed workflow "pipeline-after-merge.yml"
      Then a copy of the resolver <kind> does not keep the rule of the review receipt

      Examples:
        | kind                                                          |
        | that never asks for the receipt of the review                 |
        | that asks for the receipt of the pull request's reference     |
        | that asks for a receipt signed by another file                |
        | that asks for the receipt of the gate                         |
        | that does not compare who signed                              |
        | that does not compare the run and the attempt                 |
        | that does not compare the type of the receipt                 |
        | that does not compare the fields of the subject               |
        | that compares the fields of the subject without their type    |
        | that does not close the fields of the predicate               |
        | that accepts an approval that counts a blocker                |
        | that does not bound the blockers                              |
        | that does not bound the notes                                 |
        | that does not bound the Codex count                           |
        | that takes a verdict of any word                              |
        | that reports a refused receipt when it is required            |
        | that merges on a receipt that disagrees when it is required   |
        | that requires the receipt before the second time              |
        | that reads the receipt of the first verdict                   |

    Scenario: the resolver verifies the review receipt with the exact identity, the issuer of GitHub Actions and the type of the review
      Given the committed workflow "pipeline-after-merge.yml"
      Then its verification of the review receipt runs exactly:
        | gh                                                                       |
        | attestation                                                              |
        | verify                                                                   |
        | <receipt>                                                                |
        | --repo                                                                   |
        | o/r                                                                      |
        | --cert-identity                                                          |
        | https://github.com/o/r/.github/workflows/claude-review.yml@refs/heads/main |
        | --cert-oidc-issuer                                                       |
        | https://token.actions.githubusercontent.com                             |
        | --predicate-type                                                         |
        | https://github.com/cdeust/architect-os/review-verdict/v1                 |
        | --deny-self-hosted-runners                                               |
        | --format                                                                 |
        | json                                                                     |

  Rule: no step on the path of the receipt may change the conclusion of a review run exactly while the resolver does not require it

    Observed, the receipt decides nothing: a review run made red by a step of its receipt would not be counted by the
    budget (a round of the model spent outside the cap) and would give no verdict to the resolver (a merge held). The
    three steps that read, write and attest it are therefore isolated in claude-review.yml. Required, a run without a
    receipt must be red where it failed, so that rerunning its failed jobs signs the next attempt: the pull request that
    sets VERDICT_ENFORCED removes the three isolations, and neither change passes without the other.

    Scenario Outline: claude-review.yml <steps>, with the resolver <resolver>, is <held>
      Given the committed workflow "claude-review.yml"
      Then its steps of the receipt "<steps>" with the resolver "<resolver>" are "<held>"

      Examples:
        | steps                                         | resolver                  | held     |
        | as committed                                  | as committed              | accepted |
        | none isolated                                 | that requires the receipt | accepted |
        | none isolated                                 | as committed              | refused  |
        | as committed                                  | that requires the receipt | refused  |
        | with the fields alone isolated                | that requires the receipt | refused  |
        | with the fields not isolated                  | as committed              | refused  |
        | with the writing not isolated                 | as committed              | refused  |
        | with the attestation not isolated             | as committed              | refused  |
        | with the attestation isolated by a condition  | as committed              | refused  |
        | with the attestation unbounded in time        | as committed              | refused  |
        | with the job attest isolated as well          | as committed              | refused  |
        | with a step of the verdict isolated as well   | as committed              | refused  |
        | as committed                                  | that names no time        | refused  |

  Rule: no pull request merges without the verdict of a review

    Scenario: the resolver holds a Dependabot update of uv.lock that no review ran on
      Given the committed workflow "pipeline-after-merge.yml"
      When its resolver meets a pull request where "Dependabot updates uv.lock, minor, in one signed commit, and no review ran"
      Then the resolver of that pull request waits with the notice "merge held: no Claude review ran on this head"
      And the resolver merges nothing

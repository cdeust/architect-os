Feature: The production issuer admits a step:next refusal-brief pass from its verified previous receipt and retained host state
  After a refused Step, `npm run step:next` writes the next pass folder with the host-built refusal brief appended to
  `brief.md` and `pass` advanced in `step.json`. `npm run admit -- next` verifies the previous sealed admission receipt
  in the host authority directory, confirms the refused `steps/<name>/record.json` carries that `admission_sha256`,
  binds the exact refused commit and retained bytes, re-derives `nextPass` deterministically from the published step folder and host-retained state, verifies the next
  folder matches byte-for-byte, carries forward the verified planning, approval, specimen and target evidence, binds
  the current clean worktree, launcher and inputs, and seals a new private receipt that Step admits.

  Scenario: A refused pass 1 keeps the original approval through next-pass admission
    Given a refused pass 1 Step with its sealed receipt, retained state and step:next folder "delivery-p2" using approval version 2
    When the host issues the next-pass admission receipt
    Then the next-pass receipt is a private file named for "delivery-p2" in the authority directory
    And the Step authority reads the next-pass receipt and admits "delivery-p2"
    And the next-pass receipt carries forward define, plan, approval, manifest, specimens and target with relaunch pass 2 after "delivery"

  Scenario: A receipt sealed before the approval was recorded in the authority, with a version 1 approval, is not carried into a new one
    Given a refused pass 1 Step with its sealed receipt, retained state and step:next folder "delivery-p2" using approval version 1
    When the host issues the next-pass admission receipt
    Then the next-pass issuer refuses with "ADMIT_APPROVAL_VERSION_REFUSED" and writes no new receipt

  Scenario: A series admitted before §282, whose folders hold no plan.md, is refused by name and not carried on
    Given a refused pass 1 Step admitted before §282, without plan.md, with its sealed receipt, retained state and step:next folder "delivery-p2"
    When the host issues the next-pass admission receipt
    Then the next-pass issuer refuses with "ADMIT_PLAN_DOCUMENT_MISMATCH" and writes no new receipt

  Scenario: A series whose approval the authority does not hold resumes once the same Plan is approved again
    Given a refused pass 1 Step with its sealed receipt, retained state and step:next folder "delivery-p2"
    And the authority directory no longer holds the approval of the Plan
    And the operator approves the same Plan again, which records the same decision
    When the host issues the next-pass admission receipt
    Then the next-pass receipt is a private file named for "delivery-p2" in the authority directory
    And the Step authority reads the next-pass receipt and admits "delivery-p2"

  Scenario: An approval the authority no longer holds is not carried into a next-pass receipt
    Given a refused pass 1 Step with its sealed receipt, retained state and step:next folder "delivery-p2"
    And the authority directory no longer holds the approval of the Plan
    When the host issues the next-pass admission receipt
    Then the next-pass issuer refuses with "ADMIT_NOT_APPROVED" and writes no new receipt

  Scenario: A previous receipt is read where the floor of the authority puts it, and an absent authority is not created
    Given a refused pass 1 Step with its sealed receipt, retained state and step:next folder "delivery-p2"
    And the authority directory of the host is gone, its receipts with it
    When the host issues the next-pass admission receipt
    Then the next-pass issuer refuses with "ADMIT_PREVIOUS_RECEIPT_INVALID" and the authority directory is not created again

  Scenario: A refused pass the production Step played is relaunched through step:next, the issuer and Step again
    Given a pass "relaunch" with one scout, admitted by the issuer, that the production Step played and refused
    And step:next wrote the pass folder "relaunch-p2" from what the production Step published and kept
    When the host issues the next-pass admission receipt
    Then the next-pass receipt is a private file named for "relaunch-p2" in the authority directory
    And the next-pass receipt carries forward define, plan, approval, manifest, specimens and target with relaunch pass 2 after "relaunch"
    And the production Step admits the pass folder "relaunch-p2" by the next-pass receipt and its pass passes

  Scenario: Under a diverted HOME, step:next and the issuer both write the home of the account as <home>, and leave HOME as any other path
    A next brief that step:next wrote with one home and the issuer derived with another would differ byte for byte:
    the issuer would refuse it (ADMIT_INPUTS_MISMATCH). Both take the home of the account database (journal, §197).
    Given the admitted command uses a HOME distinct from the account home
    And a refused pass 1 Step with its sealed receipt, retained state and step:next folder "delivery-p2", whose review cites a file under the home of the account and one under HOME
    When the host issues the next-pass admission receipt
    Then the brief of the next folder cites the first as "<home>/cited.ts", and the second, under HOME, by another name
    And the Step authority reads the next-pass receipt and admits "delivery-p2"

  Scenario: A refused pass whose build declared a departure is admitted again with that departure in its brief
    Given a refused pass 1 Step whose build declared a departure that no review verified, with its sealed receipt, retained state and step:next folder "delivery-p2"
    When the host issues the next-pass admission receipt
    Then the brief of the next folder gives the departure back with what the build said of it
    And the Step authority reads the next-pass receipt and admits "delivery-p2"

  Scenario: The previous private receipt is also readable with a UTF-8 byte order mark
    Given a refused pass 1 Step with its sealed receipt, retained state and step:next folder "delivery-p2"
    And the previous private receipt has a UTF-8 byte order mark
    When the host issues the next-pass admission receipt
    Then the Step authority reads the next-pass receipt and admits "delivery-p2"

  Scenario: A refused pass 2 folder prepared by step:next is admitted as pass 3
    Given a refused pass 1 Step with its sealed receipt, retained state and step:next folder "delivery-p2"
    When the host issues the next-pass admission receipt
    And pass 2 "delivery-p2" is also refused and step:next writes "delivery-p3"
    And the host issues the next-pass admission receipt
    Then the next-pass receipt is a private file named for "delivery-p3" in the authority directory
    And the Step authority reads the next-pass receipt and admits "delivery-p3"
    And the next-pass receipt carries forward define, plan, approval, manifest, specimens and target with relaunch pass 3 after "delivery-p2"

  Scenario Outline: Every tampered or invalid next-pass admission is refused by name: <defect>
    Given a refused pass 1 Step with its sealed receipt, retained state and step:next folder "delivery-p2"
    And the next-pass admission is altered by "<defect>"
    When the host issues the next-pass admission receipt
    Then the next-pass issuer refuses with "<code>" and writes no new receipt

    Examples:
      | defect                                                       | code                            |
      | a tampered brief.md in the next folder                       | ADMIT_INPUTS_MISMATCH           |
      | a tampered step.json in the next folder                      | ADMIT_INPUTS_MISMATCH           |
      | a tampered plan.md in the next folder                        | ADMIT_INPUTS_MISMATCH           |
      | a next folder without its plan.md                            | ADMIT_INPUTS_MISMATCH           |
      | a previous step whose outcome is passed                      | ADMIT_NEXT_NOT_REFUSED          |
      | a previous receipt from another step                         | ADMIT_PREVIOUS_RECEIPT_MISMATCH |
      | a previous receipt from another step with matching digest    | ADMIT_PREVIOUS_RECEIPT_MISMATCH |
      | a published record without admission_sha256                  | ADMIT_PREVIOUS_RECEIPT_MISMATCH |
      | a previous receipt with a broken seal                        | ADMIT_PREVIOUS_RECEIPT_INVALID  |
      | a missing previous receipt                                   | ADMIT_PREVIOUS_RECEIPT_INVALID  |
      | a specimen receipt used as previous receipt                  | ADMIT_PREVIOUS_RECEIPT_INVALID  |
      | a missing published record.json                              | ADMIT_NEXT_RECORD_INVALID       |
      | a published record.json for another step                     | ADMIT_NEXT_RECORD_INVALID       |
      | a relative published folder                                  | ADMIT_NEXT_RECORD_INVALID       |
      | a symlinked brief.md in the published folder                 | ADMIT_NEXT_COMMIT_MISMATCH      |
      | the worktree advanced after the refused pass                 | ADMIT_NEXT_COMMIT_MISMATCH      |
      | the host did not retain a pass completion proof              | ADMIT_NEXT_COMMIT_MISMATCH      |
      | a record without a retained run                               | ADMIT_NEXT_RETAINED_REFUSED      |
      | a record naming another retained run                         | ADMIT_NEXT_RETAINED_REFUSED      |
      | a record with an inconsistent start commit                    | ADMIT_PREVIOUS_RECEIPT_MISMATCH  |
      | a record with an inconsistent start tree                      | ADMIT_PREVIOUS_RECEIPT_MISMATCH  |
      | a record with an inconsistent input digest                    | ADMIT_PREVIOUS_RECEIPT_MISMATCH  |
      | a record with an input the previous receipt does not name     | ADMIT_PREVIOUS_RECEIPT_MISMATCH  |
      | a record without an input the previous receipt names          | ADMIT_PREVIOUS_RECEIPT_MISMATCH  |
      | a completion proof with another record digest                 | ADMIT_NEXT_COMMIT_MISMATCH       |
      | a completion proof whose commit is not lowercase hex          | ADMIT_NEXT_COMMIT_MISMATCH       |
      | a missing retained check report                              | ADMIT_NEXT_RETAINED_REFUSED      |
      | a retained check report with a byte order mark                | ADMIT_NEXT_RETAINED_REFUSED      |
      | an archived folder outside steps                             | ADMIT_NEXT_RECORD_INVALID       |
      | a missing published brief after host publication              | ADMIT_NEXT_INPUTS_MISMATCH      |
      | an unreadable published brief after host publication          | ADMIT_NEXT_INPUTS_MISMATCH      |
      | a record under a noncanonical fixture directory             | ADMIT_NEXT_RECORD_INVALID       |
      | a previous receipt naming a different checkout               | ADMIT_PREVIOUS_RECEIPT_MISMATCH  |
      | new valid specimens disagree with the previous proof         | ADMIT_SPECIMENS_DISAGREE         |
      | a launcher with no committed specimens                       | ADMIT_SPECIMENS_UNCOMMITTED     |
      | a missing retained state folder                              | ADMIT_NEXT_RETAINED_REFUSED     |
      | an unreadable retained verdict file                          | ADMIT_NEXT_RETAINED_REFUSED     |
      | an unreadable retained check file                            | ADMIT_NEXT_RETAINED_REFUSED     |
      | a tampered retained verdict                                  | ADMIT_NEXT_RETAINED_REFUSED     |
      | a tampered retained check                                    | ADMIT_NEXT_RETAINED_REFUSED       |
      | a credential shape in the retained state                     | ADMIT_NEXT_RETAINED_REFUSED           |
      | a dirty worktree                                             | ADMIT_TREE_DIRTY                |
      | a next folder named the same as the previous                 | ADMIT_FOLDER_INVALID            |
      | a relative next folder                                       | ADMIT_FOLDER_INVALID            |
      | a non-normalized next folder                                 | ADMIT_FOLDER_INVALID            |
      | a next folder with an invalid name                           | ADMIT_FOLDER_INVALID            |
      | a launcher inside the worktree                               | ADMIT_LAUNCHER_INSIDE_WORKTREE  |
      | a launcher whose place cannot be read                        | ADMIT_LAUNCHER_INSIDE_WORKTREE  |
      | the target was edited since the refused pass                 | ADMIT_POLICY_CHANGED            |
      | a previous receipt whose target is inside the worktree       | ADMIT_TARGET_INSIDE_WORKTREE    |
      | an unreadable launcher file                                  | ADMIT_LAUNCHER_UNREADABLE       |
      | a launcher prompt changed since the previous receipt         | ADMIT_SPECIMENS_NOT_HELD        |
      | a previous receipt whose approval does not match its manifest | ADMIT_EVIDENCE_MISMATCH           |

  Scenario: Step revalidation enforces relaunch invariants and scout digest order
    Given a refused pass 1 Step with its sealed receipt, retained state and step:next folder "delivery-p2"
    When the host issues the next-pass admission receipt
    Then requireStepAdmission refuses the pass 1 receipt on "delivery-p2"
    And requireStepAdmission refuses the pass 2 receipt on the pass 1 folder
    And requireStepAdmission enforces every relaunch invariant and scout digest check

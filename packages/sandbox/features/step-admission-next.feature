Feature: The production issuer admits a step:next refusal-brief pass from its verified previous receipt and retained host state
  After a refused Step, `npm run step:next` writes the next pass folder with the host-built refusal brief appended to
  `brief.md` and `pass` advanced in `step.json`. `npm run admit -- next` verifies the previous sealed admission receipt
  in the host authority directory, confirms the refused `steps/<name>/record.json` carries that `admission_sha256`,
  re-derives `nextPass` deterministically from the published step folder and host-retained state, verifies the next
  folder matches byte-for-byte, carries forward the verified planning, approval, specimen and target evidence, binds
  the current clean worktree, launcher and inputs, and seals a new private receipt that Step admits.

  Scenario: A refused pass 1 folder prepared by step:next is admitted and passes Step revalidation
    Given a refused pass 1 Step with its sealed receipt, retained state and step:next folder "delivery-p2"
    When the host issues the next-pass admission receipt
    Then the next-pass receipt is a private file named for "delivery-p2" in the authority directory
    And the Step authority reads the next-pass receipt and admits "delivery-p2"
    And the next-pass receipt carries forward define, plan, approval, manifest, specimens and target with relaunch pass 2 after "delivery"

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
      | defect                                          | code                            |
      | a tampered brief.md in the next folder          | ADMIT_INPUTS_MISMATCH           |
      | a tampered step.json in the next folder         | ADMIT_INPUTS_MISMATCH           |
      | a previous step whose outcome is passed         | ADMIT_NEXT_NOT_REFUSED          |
      | a previous receipt from another step            | ADMIT_PREVIOUS_RECEIPT_MISMATCH |
      | a published record without admission_sha256     | ADMIT_PREVIOUS_RECEIPT_MISMATCH |
      | a previous receipt with a broken seal           | ADMIT_PREVIOUS_RECEIPT_INVALID  |
      | a specimen receipt used as previous receipt     | ADMIT_PREVIOUS_RECEIPT_INVALID  |
      | a missing retained state folder                 | ADMIT_NEXT_RETAINED_REFUSED     |
      | a tampered retained verdict                     | ADMIT_NEXT_VERDICT_MISMATCH     |
      | a tampered retained check                       | ADMIT_NEXT_CHECK_MISMATCH       |
      | a credential shape in the retained state        | ADMIT_NEXT_CREDENTIAL           |
      | a dirty worktree                                | ADMIT_TREE_DIRTY                |
      | a next folder named the same as the previous    | ADMIT_FOLDER_INVALID            |

  Scenario: Step revalidation refuses cross-pass receipt reuse
    Given a refused pass 1 Step with its sealed receipt, retained state and step:next folder "delivery-p2"
    When the host issues the next-pass admission receipt
    Then requireStepAdmission refuses the pass 1 receipt on "delivery-p2"
    And requireStepAdmission refuses the pass 2 receipt on the pass 1 folder

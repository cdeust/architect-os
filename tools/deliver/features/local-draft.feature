Feature: Local delivery holds a draft without claiming hosted authority
  A local draft has the same admission, host Gate and CI requirements, and cannot advance a branch
  whose existing Ready pull request might thereby trigger a paid provider.

  Background:
    Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"

  Scenario Outline: an explicit draft is an entire delivery
    Then the local draft parser accepts "<argv>"
    Examples:
      | argv |
      | step --draft |
      | --draft step |

  Scenario Outline: refuse a malformed or partial draft
    Then the local draft parser refuses "<argv>"
    Examples:
      | argv |
      | --draft |
      | step --draft --draft |
      | step --draft --until ci |
      | step --until ci --draft |
      | step --draft --force |

  Scenario: A missing publication decision cannot release a ready branch
    Then delivery refuses an unrecognized publication decision before any push

  Scenario Outline: A local OpenAI Build opens only a draft for the commit witnessed by the host
    Given the local draft CI answers "green"
    Then a local OpenAI publication with "<condition>" yields "<outcome>"

    Examples:
      | condition             | outcome                                             |
      | no terminal           | published                                           |
      | ready requested       | DELIVER_DRAFT_REQUIRED                              |
      | CI only               | DELIVER_DRAFT_REQUIRED                              |
      | draft and CI only     | DELIVER_DRAFT_REQUIRED                              |
      | draft forced          | DELIVER_DRAFT_REQUIRED                              |
      | ready forced          | DELIVER_DRAFT_REQUIRED                              |
      | nonlocal admission    | DELIVER_BUILD_PROOF_REQUIRED                        |
      | no run                | DELIVER_BUILD_PROOF_REQUIRED                        |
      | unbound runtime       | DELIVER_BUILD_PROOF_REQUIRED                        |
      | no proof port         | DELIVER_BUILD_PROOF_REQUIRED                        |
      | missing witness       | DELIVER_BUILD_PROOF_REQUIRED                        |
      | malformed witness     | DELIVER_BUILD_PROOF_REQUIRED                        |
      | linked witness        | DELIVER_BUILD_PROOF_REQUIRED                        |
      | public witness        | DELIVER_BUILD_PROOF_REQUIRED                        |
      | another commit        | DELIVER_BUILD_PROOF_REQUIRED                        |
      | changed record bytes  | DELIVER_BUILD_PROOF_REQUIRED                        |
      | changed worktree      | DELIVER_BUILD_CHANGED                               |
      | changed HEAD          | DELIVER_BUILD_CHANGED                               |
      | changed requirements  | la cible n'est pas celle du reçu d'admission        |
      | additional parent     | l'enregistrement n'est pas celui de ce commit       |
      | permissive refusal    | l'étape n'a pas l'issue exigée                      |

  Scenario: a full draft retains the actual local Gate and exact CI
    Given the local draft CI answers "green"
    When I deliver "step" as a local draft
    Then the draft delivery has a green Gate and exact CI
    And the body of the delivery pull request holds "requested a draft on the workstation"
    And the body of the delivery pull request does not hold "hosted Build and Step review"
    And the delivery remote holds the branch "deliver/step" at "h1"

  Scenario: a red CI cannot deliver a draft
    Given the local draft CI answers "failed"
    When I deliver "step" as a local draft
    Then the delivery stopped at the phase "CI" because "CI rouge"
    And the delivery forge holds 0 pull requests, none a draft
    And the delivery remote holds no branch "deliver/step"

  Scenario: a red host Gate cannot deliver a draft
    Given the delivery gate exits 1 and then leaves the verdict "none"
    When I deliver "step" as a local draft
    Then the delivery outcome is "stopped"
    And the delivery forge holds 0 pull requests, none a draft
    And the delivery remote holds no branch "deliver/step"

  Scenario: a pre-existing Ready PR cannot be advanced by a draft
    Given the local draft CI answers "green"
    And the delivery remote branch "deliver/step" is at "p0"
    And a ready pull request for the work branch is open
    When I deliver "step" as a local draft
    Then the delivery stopped at the phase "publication" because "push refusé"
    And the delivery remote holds the branch "deliver/step" at "p0"
    And the delivery forge holds 1 pull request, none a draft

  Scenario: a Ready PR at the same commit is not converted or taken over
    Given the local draft CI answers "green"
    And the delivery remote branch "deliver/step" is at "h1"
    And a ready pull request for the work branch is open
    When I deliver "step" as a local draft
    Then the delivery stopped at the phase "publication" because "la forge ne confirme pas le brouillon demandé"
    And the delivery remote holds the branch "deliver/step" at "h1"
    And the delivery forge holds 1 pull request, none a draft

  Scenario: a real App identity is still required by the target
    Given the local draft CI answers "green"
    And the delivery target requires the identity of the application "aos-livraison-cdeust"
    And the forge of the delivery answers for the account "aos-livraison-cdeust[bot]"
    When I deliver "step" as a local draft
    Then the draft delivery has a green Gate and exact CI
    And the delivery entry names the identity '{"app":"aos-livraison-cdeust"}'

  Scenario: the draft switch never accepts another account instead of the required App
    Given the delivery target requires the identity of the application "aos-livraison-cdeust"
    And the forge of the delivery answers for the account "cdeust"
    When I deliver "step" as a local draft
    Then the delivery stopped at the phase "préalables" because "la forge n'agit pas sous l'identité que la cible exige"
    And the delivery acts are:
      """
      """
    And the delivery log holds no entry

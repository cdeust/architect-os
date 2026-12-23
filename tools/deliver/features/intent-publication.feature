Feature: the host offers the originator's intent to a new step on GitHub
  # §353 requires a developer approval of the merged head. A sole operator must use the delivery App.
  Scenario: the intent becomes a pull request from an operator branch based on the destination
    Given the launcher and the forge for a "ready" intent
    When the host proposes the intent
    Then the only publication is a request to merge the exact intent into the new step

  Scenario Outline: an invalid intent cannot reach GitHub
    Given the launcher and the forge for a "<condition>" intent
    When the host proposes the intent
    Then the intent stops before publication with "<reason>"

    Examples:
      | condition       | reason                                                                   |
      | committed App   | INTENT_OPERATOR_REQUIRED                                                 |
      | relative        | usage: deliver --intent <name> <file>                                    |
      | no name         | usage: deliver --intent <name> <file>                                    |
      | moved target    | the target description of the launcher is not the one its commit records |
      | bad config      | the descriptive file cannot be read                                      |
      | bad environment | INTENT_ENVIRONMENT_INVALID                                               |
      | checkout        | INTENT_INSIDE_CHECKOUT                                                   |
      | draft           | INTENT_FIELD_VALUE_NOT_ACCEPTED: Status                                  |
      | missing         | INTENT_FILE_REFUSED                                                      |
      | bad name        | usage: deliver --intent <name> <file>                                    |
      | extra           | usage: deliver --intent <name> <file>                                    |
      | no file         | usage: deliver --intent <name> <file>                                    |

  Scenario: a tree GitHub cuts is read folder by folder
    Given the launcher and the forge for a "cut tree-extra" intent
    Then the paths of the base are "README.md, steps/demo-extra/docs/plan.md"
    When the host proposes the intent
    Then the only publication is a request to merge the exact intent into the new step

  Scenario: a retry finds the same tree with the same parent and an existing PR
    Given the launcher and the forge for a "resume" intent
    When the host proposes the intent
    Then the intent request is reused without writing a commit, a branch or a pull request

  Scenario Outline: the forge reports <condition>
    Given the launcher and the forge for a "<condition>" intent
    When the host proposes the intent
    Then the intent exits <code> with "<reason>" after <refs> branch and <pulls> PR attempts

    Examples:
      | condition          | code | reason                     | refs | pulls |
      | unknown repository | 2    | INTENT_REPOSITORY_MISMATCH | 0    | 0     |
      | different actor    | 2    | INTENT_OPERATOR_UNDECLARED | 0    | 0     |
      | only operator      | 2    | INTENT_USE_DELIVERY_APP    | 0    | 0     |
      | prefix only        | 2    | INTENT_DESTINATION_MISSING | 0    | 0     |
      | step moved         | 2    | INTENT_STEP_OCCUPIED       | 0    | 0     |
      | changed            | 2    | INTENT_HEAD_OCCUPIED       | 0    | 0     |
      | wrong parent       | 2    | INTENT_HEAD_OCCUPIED       | 0    | 0     |
      | extra parent       | 2    | INTENT_HEAD_OCCUPIED       | 0    | 0     |
      | unrelated retry    | 3    | INTENT_PUBLICATION_FAILED  | 0    | 0     |
      | failed write       | 3    | INTENT_PUBLICATION_FAILED  | 0    | 0     |
      | prefixed id        | 3    | INTENT_PUBLICATION_FAILED  | 0    | 0     |
      | suffixed id        | 3    | INTENT_PUBLICATION_FAILED  | 0    | 0     |
      | occupied directory | 2    | INTENT_PATH_OCCUPIED       | 0    | 0     |
      | cut tree           | 2    | INTENT_PATH_OCCUPIED       | 0    | 0     |
      | unrelated tree     | 3    | INTENT_PUBLICATION_FAILED  | 0    | 0     |
      | unrelated commit   | 3    | INTENT_PUBLICATION_FAILED  | 0    | 0     |
      | truncated          | 3    | INTENT_PUBLICATION_FAILED  | 0    | 0     |
      | malformed          | 3    | INTENT_PUBLICATION_FAILED  | 0    | 0     |
      | wrong ref          | 3    | INTENT_PUBLICATION_FAILED  | 1    | 0     |
      | wrong sha          | 3    | INTENT_PUBLICATION_FAILED  | 1    | 0     |
      | other author       | 2    | INTENT_AUTHOR_MISMATCH     | 2    | 1     |

  Scenario Outline: the adapter names a failed read without disclosing the response
    Given the launcher and the forge for a "<condition>" intent
    Then the intent adapter refuses the "<read>" read with "the forge did not answer: <method>"

    Examples:
      | condition        | read     | method   |
      | invalid operator | operator | operator |
      | unrelated commit | snapshot | commit   |
      | unrelated tree   | snapshot | tree     |
      | truncated        | snapshot | tree     |
      | unrelated retry  | retry    | commit   |

  Scenario: the same pull request survives an interrupted publication
    Then the intent can resume across each publication boundary in memory

  Scenario Outline: the originator cannot replace another change
    Then the intent in memory refuses "<condition>" with "<reason>"

    Examples:
      | condition         | reason                            |
      | missing operators | INTENT_OPERATOR_REQUIRED          |
      | no operators      | INTENT_OPERATOR_REQUIRED          |
      | only operator     | INTENT_USE_DELIVERY_APP           |
      | application       | INTENT_OPERATOR_REQUIRED          |
      | parent            | INTENT_PATH_OCCUPIED              |
      | review root       | INTENT_PATH_OCCUPIED              |
      | review folder     | INTENT_PATH_OCCUPIED              |
      | review alias      | INTENT_PATH_OCCUPIED              |
      | execution         | INTENT_PATH_OCCUPIED              |
      | folder            | INTENT_PATH_OCCUPIED              |
      | document          | INTENT_PATH_OCCUPIED              |
      | alias             | INTENT_PATH_OCCUPIED              |
      | move              | INTENT_STEP_MOVED                 |
      | refused           | la forge a refusé la pull request |

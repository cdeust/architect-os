Feature: the delivery App opens the pull request of a working session
  A session pushes with the owner's credential, and GitHub lets nobody approve a pull request they opened. The owner
  dispatches pull-request-delivery.yml from main and the App opens it (docs/design/journal/404.md). These scenarios run
  its script with a substitute for gh. A refusal has a name, stops at the call shown and links nothing.
  review-from-main.feature reads who may dispatch the workflow and what its token holds.

  Scenario Outline: one pull request per branch, found again when the run is repeated
    Then the pull request publisher with "<case>" calls "<calls>" and links a "<state>" pull request

    Examples:
      | case               | calls  | state |
      | new                | new    | ready |
      | draft              | new    | draft |
      | retry              | reused | ready |
      | retry-ready        | reused | ready |
      | owner-closed       | new    | ready |
      | app-closed-earlier | new    | ready |

  # The job starts again for a silence (docs/design/journal/445.md): it takes the pull request that it opened again.
  Scenario Outline: a publisher that GitHub leaves without an answer about <what> says so
    Then the pull request publisher without an answer at "<call>" says so, and not when GitHub refuses

    Examples:
      | what                      | call   |
      | the branch                | branch |
      | its pull requests         | list   |
      | the one it opens          | post   |
      | the one it opened         | verify |

  Scenario Outline: a wrong input is refused before any call
    Then the pull request publisher with "<case>" is refused with "<refusal>" after "none"

    Examples:
      | case           | refusal                 |
      | app            | DELIVERY_APP_INVALID    |
      | no-token       | DELIVERY_APP_INVALID    |
      | branch-main    | DELIVERY_BRANCH_INVALID |
      | branch-query   | DELIVERY_BRANCH_INVALID |
      | branch-parent  | DELIVERY_BRANCH_INVALID |
      | branch-option  | DELIVERY_BRANCH_INVALID |
      | branch-empty   | DELIVERY_BRANCH_INVALID |
      | short-sha      | DELIVERY_HEAD_INVALID   |
      | blank-title    | DELIVERY_TEXT_INVALID   |
      | two-line-title | DELIVERY_TEXT_INVALID   |
      | blank-body     | DELIVERY_TEXT_INVALID   |
      | draft-value    | DELIVERY_DRAFT_INVALID  |

  Scenario Outline: an answer of GitHub that is not the requested pull request is refused
    Then the pull request publisher with "<case>" is refused with "<refusal>" after "<calls>"

    Examples:
      | case        | refusal                       | calls                              |
      | no-branch   | DELIVERY_BRANCH_UNREAD        | branch                             |
      | moved       | DELIVERY_BRANCH_MOVED         | branch                             |
      | unavailable | DELIVERY_LIST_UNREAD          | branch, list                       |
      | malformed   | DELIVERY_LIST_UNREAD          | branch, list                       |
      | two-open    | DELIVERY_LIST_UNREAD          | branch, list                       |
      | owner-open  | DELIVERY_OPEN_BY_ANOTHER_AUTHOR | branch, list                     |
      | app-closed  | DELIVERY_ALREADY_DECIDED      | branch, list                       |
      # A hundred older ones fill the first page: the one it closed on this commit is on the second.
      | app-closed-next-page | DELIVERY_ALREADY_DECIDED | branch, list                      |
      | no-page     | DELIVERY_LIST_UNREAD          | branch, list                       |
      | rejected    | DELIVERY_NOT_OPENED           | branch, list, post                 |
      | no-number   | DELIVERY_NUMBER_INVALID       | branch, list, post                 |
      | closed      | DELIVERY_NOT_VERIFIED         | branch, list, post, verify         |
      | author      | DELIVERY_NOT_VERIFIED         | branch, list, post, verify         |
      | human       | DELIVERY_NOT_VERIFIED         | branch, list, post, verify         |
      | other-draft | DELIVERY_NOT_VERIFIED         | branch, list, post, verify         |
      | target      | DELIVERY_NOT_VERIFIED         | branch, list, post, verify         |
      | base        | DELIVERY_NOT_VERIFIED         | branch, list, post, verify         |
      | fork        | DELIVERY_NOT_VERIFIED         | branch, list, post, verify         |
      | branch      | DELIVERY_NOT_VERIFIED         | branch, list, post, verify         |
      | head        | DELIVERY_NOT_VERIFIED         | branch, list, post, verify         |
      | moved-after | DELIVERY_BRANCH_MOVED         | branch, list, post, verify, branch |

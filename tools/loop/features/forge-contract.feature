Feature: the forge of the loop reads one history alike in memory and through the API of GitHub
  The decision reads the forge through a port, read only (docs/design/journal/336.md). Its adapters are the memory
  and the REST API of GitHub; the scenarios serve the API on the loopback from the same history the memory holds. An
  answer the API gives otherwise than it documents, or a status the call does not expect, is refused by name, and
  what the API cuts is read whole by another way (docs/design/journal/492.md).

  Rule: both adapters give the same answers

    Scenario: the Build can inspect ordinary files without downloading reports
      Then the GitHub forge lists only ordinary non-executable blobs of the requested commit

    Scenario: a file is read whole from the requested tree
      Then both forges read every byte of a file, and only of one the tree lists

    # expected because: journal §336, the contract of the port: one history, every read, the same answer; a review of
    # a deleted account, which the API gives without a user, is no review of an operator
    Scenario: every read of a history agrees
      Given a history that holds merges, a squash, a rebase, a revert, a fork, an open pull request, cut trees and changes of 3001 files
      Then every read of the forge in memory and through the API of GitHub gives the same answer
      And every request carried the token of the run

    # expected because: journal §336, what the forge does not hold is refused by name on both adapters; a branch that
    # does not exist has no head and no change; the descent of a commit the forge does not hold is refused, never read
    # as "no", which would read as no pull request of output and open a stage (review of #336)
    Scenario: every read of what the forge does not hold agrees
      Given a step branch into which 1 pull requests were opened
      Then every read of what the forge does not hold is refused alike in memory and through the API of GitHub

    # expected because: journal §336, a list of the API comes in pages: it is read page after page
    Scenario: a list longer than a page is read whole
      Given a step branch into which 205 pull requests were opened
      When the forge reads the pull requests into the step branch through the API of GitHub
      Then it reads 205 pull requests, as in memory

    # source: https://docs.github.com/en/rest/pulls/pulls#list-pull-requests, the newest pull request comes first: one
    # that opens between two pages moves the last one of a page to the next
    Scenario: a pull request that two pages give is read once
      Given a step branch into which 95 pull requests were opened, and one more after each page the API lists
      When the forge reads the pull requests into the step branch through the API of GitHub
      Then it reads each of the 95 first pull requests once

    Scenario: the files of a commit longer than a page are read whole
      Given a step branch whose head changes 250 files
      When the forge reads the head of the step branch through the API of GitHub
      Then it reads the 250 files of the head, as in memory

    # source: https://docs.github.com/en/rest/commits/commits#get-a-commit, the list of the files of a commit ends at
    # 3000 and nothing in the answer says so
    Scenario Outline: a change of <count> files is read whole
      Given a step branch whose head changes <count> files
      When the forge reads the head of the step branch through the API of GitHub
      Then it reads the <count> files of the head, as in memory

      Examples:
        | count |
        | 2999  |
        | 3000  |
        | 3001  |

    Scenario: a change of more files than the API lists is read whole when it only changes what they hold
      Given a step branch whose head changes 3001 files it already held
      When the forge reads the head of the step branch through the API of GitHub
      Then it reads the 3001 files of the head, as in memory

  Rule: what only the API can do is read or refused by name

    # source: https://docs.github.com/en/rest/git/trees#get-a-tree, a folder read alone is given whole
    Scenario: a folder that the API cuts even when it is read alone is refused by name
      Given a step branch whose head changes 1 files
      And the API cuts a folder of the head even when it is read alone
      When the forge reads the tree of the head through the API of GitHub
      Then the tree of the head is refused as cut

    Scenario Outline: a comparison that misses files the API listed is not the change of the pull request: <missed>
      Given a pull request of 3001 files, of which <held> are already where the API compares it from
      When the forge reads the files of the pull request 1 through the API of GitHub
      Then the read is refused with "LOOP_FORGE_UNREADABLE: GET /pulls/1/files truncated"

      Examples:
        | missed      | held |
        | one of them | 1    |
        | all of them | 3001 |

    # expected because: journal §336, a rename changes two paths, and both count
    Scenario: a renamed file is read under both of its names
      Given a step branch whose head changes 1 files
      And the API answers the head with a file renamed from "steps/_review/demo/spec.md" to "steps/_review/demo/intent.md"
      When the forge reads the head of the step branch through the API of GitHub
      Then it reads the head as changing "steps/_review/demo/intent.md, steps/_review/demo/spec.md"

    # expected because: journal §336, a failed call is refused by its call and its status, never its body
    Scenario Outline: an answer of the API that is not the one documented is refused (<case>)
      Given a step branch into which 1 pull requests were opened
      And the API answers the pull request 1 with the status <status> and the body '<body>'
      When the forge reads who merged the pull request 1 through the API of GitHub
      Then the read is refused with "<reason>"

      Examples:
        | case            | status | body                     | reason                                         |
        | a server error  | 500    | {"message":"boom"}       | LOOP_FORGE_UNREADABLE: GET /pulls/1 500        |
        | a missing pull  | 404    | {"message":"Not Found"}  | LOOP_FORGE_UNREADABLE: GET /pulls/1 404        |
        | a wrong field   | 200    | {"merged_by":{"id":"one"}} | LOOP_FORGE_UNREADABLE: GET /pulls/1 malformed |
        | no merger field | 200    | {"number":1}             | LOOP_FORGE_UNREADABLE: GET /pulls/1 malformed  |
        | no JSON         | 200    | <html>                   | LOOP_FORGE_UNREADABLE: GET /pulls/1 malformed  |

    # expected because: journal §336, the changes of a branch are paged by a cursor the API gives in the link of each
    # answer, and read whole; a link outside the API is never followed, so the token of the run goes nowhere else
    Scenario: the changes of a branch are read until its last page links only to the previous one
      Given a step branch on which 205 commits were pushed
      When the forge reads the changes of the step branch through the API of GitHub
      Then it reads 205 changes of the step branch, as in memory

    Scenario: a commit with no file list is not evidence of an empty commit
      Given a step branch whose head changes 1 files
      And the API omits the changed files of the head
      When the forge reads the head of the step branch through the API of GitHub
      Then the head is refused as an incomplete commit

    Scenario: an unknown update time cannot establish the history at merge
      Given a step branch on which 1 commits were pushed
      And the API dates the update "unknown"
      When the forge reads the changes of the step branch through the API of GitHub
      Then the read is refused with "LOOP_FORGE_UNREADABLE: GET /activity?ref=refs%2Fheads%2Fstep%2Fdemo&per_page=30 malformed"

    Scenario: a response that mixes branches only supplies evidence for the requested branch
      Given a step branch on which 1 commits were pushed
      And the API reports a change of another branch alongside the requested one
      When the forge reads the changes of the step branch through the API of GitHub
      Then only the requested activity is returned

    Scenario: a link to the next changes outside the API is not followed
      Given a step branch on which 1 commits were pushed
      And the API answers the changes of the step branch with a link to "https://elsewhere.invalid/activity?after=1"
      When the forge reads the changes of the step branch through the API of GitHub
      Then the read is refused with "LOOP_FORGE_UNREADABLE: GET /activity?ref=refs%2Fheads%2Fstep%2Fdemo&per_page=30 foreign link"
      And the API was asked for the changes of the step branch once

    # expected because: journal §336, a commit is forty lower-case hexadecimal digits, and nothing else is read as one
    Scenario Outline: a head commit that is no commit is refused: <case>
      Given a step branch into which 1 pull requests were opened
      And the API lists into the step branch one pull request whose head commit is "<sha>"
      When the forge reads the pull requests into the step branch through the API of GitHub
      Then the read is refused with "LOOP_FORGE_UNREADABLE: GET /pulls?state=all&base=step%2Fdemo&per_page=30&page=1 malformed"

      Examples:
        | case               | sha                                       |
        | a name             | main                                      |
        | upper case         | AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA  |
        | one character more | aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa |
        | one character less | aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa   |
        | a prefix           | zaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa |
        | a suffix           | aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaz |

    Scenario: a head commit of forty hexadecimal digits is read
      Given a step branch into which 1 pull requests were opened
      And the API lists into the step branch one pull request whose head commit is "0123456789abcdef0123456789abcdef01234567"
      When the forge reads the pull requests into the step branch through the API of GitHub
      Then the read gives the head commit "0123456789abcdef0123456789abcdef01234567"

    Scenario: an API that does not answer is refused
      Given a step branch into which 1 pull requests were opened
      When the forge reads a branch through an API that does not answer
      Then the read is refused with "LOOP_FORGE_UNREADABLE: GET /git/ref/heads/step/demo unreachable"

  Rule: the decision is published as one check on the head

    # expected because: journal §336, the decision is a check on the head commit: a stage succeeds and names the
    # commit it starts from, which is not the head when a commit that changes no document follows it; a refusal is
    # neutral, so that a refusal never reads as a failed run of the code
    Scenario Outline: the decision <decision> is published as a check
      Given a step branch into which 1 pull requests were opened
      When the decision '<decision>' is published on the head through the API of GitHub
      Then the API received the check "<title>" concluded "<conclusion>"

      Examples:
        | decision                                                            | title                                                     | conclusion |
        | {"stage":"plan","since":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"} | triggers plan at bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb | success    |
        | {"refusal":"LOOP_OUTPUT_EXISTS: spec"}                              | triggers nothing: LOOP_OUTPUT_EXISTS: spec                | neutral    |

    Scenario: a check the API refuses is refused by name
      Given a step branch into which 1 pull requests were opened
      When the API refuses the check with the status 403
      Then the read is refused with "LOOP_FORGE_UNREADABLE: POST /check-runs 403"

    Scenario: a successful status with no check identifier does not prove publication
      Given a step branch into which 1 pull requests were opened
      When the API acknowledges a check without its identifier
      Then the read is refused with "LOOP_FORGE_UNREADABLE: POST /check-runs malformed"

Feature: A refused Spec or Plan leaves what explains it
  A hosted job reported only the category of its refusal, and its texts went with the runner (§411). The job now keeps
  the texts under review, beside the reasons, and nothing else of the planning session.

  Scenario: Every reviewed text is kept with the reasons of the last review
    When a review refuses a session after two revisions
    Then the job keeps the exported documents of the three reviews and the reasons, byte for byte
    And it keeps neither the journal, the prompts, the intent nor the handoff of the session

  # expected because: Spec asks its host to write no file in a Plan run, so the drafts and their reviews are
  # only in the replies the host received.
  Scenario: A refused Plan keeps each draft and each review in order
    When a review refuses a Plan after one revision
    Then the job keeps the two drafts and the two reviews as the models wrote them, and the reasons

  Scenario: Only the regular files of the session are read
    When a refused session holds a link and a folder under the names of documents
    Then the job keeps neither the link nor the folder

  Scenario Outline: A session stopped by an error keeps its texts and names the cause
    When a session throws "<message>" after Spec wrote a document
    Then the job keeps the document with the reason "<reason>" and the error goes on to the job

    Examples:
      | message                                 | reason                      |
      | SPEC_PENDING_ACTION_CHANGED             | SPEC_PENDING_ACTION_CHANGED |
      | SPEC_TOOL_REFUSED: submit_action_result | SPEC_TOOL_REFUSED           |
      | SPEC_TOOL_REFUSED by a quoted request   | UNNAMED_ERROR               |
      | the provider quoted a request           | UNNAMED_ERROR               |

  Scenario: A reviewed text leaves no refusal
    When a session ends on a reviewed text
    Then nothing is handed over as a refusal

  Scenario: A run that stopped before any document keeps its reason
    When a session fails before Spec writes a document
    Then the job keeps only the reason and the step that failed

  Scenario Outline: One credential shape withholds the whole refusal
    When a refused session holds a credential shape in "<place>"
    Then the job reports the refusal as "withheld" and creates no folder

    Examples:
      | place                 |
      | the reviewed text     |
      | a report of a review  |
      | a reply of the Plan   |
      | a reason              |

  Scenario Outline: A refusal that cannot be kept is named and hides no cause
    When a refused session cannot be kept because "<fault>"
    Then the job reports the refusal as "unavailable" and leaves the folder as it was

    Examples:
      | fault                      |
      | the session folder is lost |
      | the output already exists  |

  # expected because: the documents of a Define carry their own reasons and do not need the journal.
  Scenario Outline: A session without a readable journal keeps its documents and says so
    When a refused session has a "<state>" journal
    Then the job keeps the documents and says the journal is "<state>"

    Examples:
      | state      |
      | missing    |
      | unreadable |

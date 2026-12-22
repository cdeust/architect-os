Feature: A refused Spec or Plan leaves what explains it
  A hosted job reported only the category of its refusal, and its texts went with the runner (§411). The job now keeps
  what Spec wrote for each review, beside the reasons, and nothing else of the planning session.

  Scenario: Every reviewed text is kept with the reasons of the last review
    When a review refuses a session after two revisions
    Then the job keeps the exported documents of the three reviews and the reasons, byte for byte
    And it keeps neither the journal, the prompts, the intent nor the handoff of the session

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
      | a reason              |

  Scenario Outline: A refusal that cannot be kept is named and hides no cause
    When a refused session cannot be kept because "<fault>"
    Then the job reports the refusal as "unavailable" and leaves the folder as it was

    Examples:
      | fault                      |
      | the session folder is lost |
      | the output already exists  |

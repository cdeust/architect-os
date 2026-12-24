Feature: the hosted part of the recurring scan of the codebase
  Journal §421, brick `codebase-scans` (the playbook, "Recurring codebase scans"). tools/watch picks the parts and
  holds the intent (tools/watch/features/scan.feature). Here: the names the four workflows share with that code, and the
  instructions of the session that reads. The script that turns two answers of a model into code scanning alerts is in
  codebase-scan-report.feature. Who may start the workflows, and the one way a finding travels, is in
  review-from-main.feature; the permissions, in subprocess-token.feature.

  Scenario: the workflows and the choice of the parts name the same jobs, the same step, the same files and the same queue
    The rhythm is counted from these names: a job renamed on one side alone would leave its part due for ever.
    Then the workflows of the scan agree with its code on every name they share

  Scenario Outline: a workflow of the scan with <change> no longer agrees with the code
    Then a workflow of the scan with <change> is refused

    Examples:
      | change                                                    |
      | another name for the job of the model                     |
      | another name for the step of the model                    |
      | another name for the job that reports                     |
      | another name for the job that asks for the publication    |
      | another name for the job that publishes                   |
      | another name for the job that says a part was read whole  |
      | another name for the step that says a part was read whole |
      | another name for the job that tells the owner             |
      | a publication that may wait for ever                      |
      | another name for the queue                                |
      | one name for the intents of all its parts                 |
      | a list of files under another name                        |
      | a list of files that quotes a path                        |
      | a list of parts nobody reads                              |
      | a step that runs another entry                            |
      | a session that is not told what is published              |
      | a validation that does not ask what other runs read       |
      | the two runs side by side                                 |
      | a session that goes on under debug logging                |
      | a judge that goes on under debug logging                  |
      | a publisher that goes on under debug logging              |

  Scenario Outline: a rerun of all the jobs keeps the commit of its run, and is <outcome> when main is <state>
    Then a rerun of all the jobs of the scan is <outcome> when main is <state>

    Examples:
      | state                  | outcome |
      | still at that commit   | made    |
      | at a later commit      | refused |
      | not there              | refused |

  Scenario: the instructions of the session lead to files, headings and categories that exist
    Then the first session of the scan is sent to read its instructions, which lead only to what exists

  Scenario Outline: instructions <kind> are refused
    Then a copy of the instructions of the scan <kind> is refused

    Examples:
      | kind                                            |
      | empty                                           |
      | without a final newline                         |
      | with a GitHub expression                        |
      | that name a file that is not there              |
      | that forget what is already published           |
      | that name a heading its file does not have      |
      | that name the headings in the other order       |
      | without one of the categories of the answer     |
      | with a category the answer refuses              |

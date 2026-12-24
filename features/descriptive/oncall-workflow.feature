Feature: the workflows on call and their script agree
  Journal §423. The script `.github/claude-oncall/oncall.py` reads the names of jobs and steps other files choose, and the
  workflows call it by the names of its entries. Its behaviour is in oncall.feature.

  Scenario: each entry of the script is run where it is written for, and an answer of the model never stops the report
    Then the workflows on call run the entries of the script as written, and read the failed steps by their names

  Scenario Outline: a workflow with <change> no longer agrees with the script
    Then a workflow on call with <change> is refused

    Examples:
      | change                                                     |
      | an answer of the diagnosis that was refused                |
      | the answer of the model in the report that comes before it |
      | a job that ends before the look-ups do                     |
      | a live version reported as a day of the gate               |
      | another name for the step that installs                    |
      | no cap for the step that installs                          |
      | a cap of the machine that comes first                      |
      | another name for the machines that install                 |
      | a session that does not read the standing instructions     |
      | a session that does not read the lessons                   |

  Scenario: the resolver closes what a pull request repairs, and leaves an incident to a person
    Then the merge of a pull request that names them closes 12 and leaves the incident 40

  Scenario: the resolver closes what each pull request repairs when there are two
    Then the merges of two pull requests, by a run that was lost and by this one, close the issues of each, 12 and 13

  Scenario: the resolver reads the issues and their labels to the last page
    Then the merge of a pull request that names 1000 issues closes each, but the last, an incident under 1000 other labels
    And the merge of a pull request that names no issue closes none

  Scenario: a byte that is no text does not stop the resolver
    Then the merge of a pull request closes the issue 12, a label of which holds such a byte

  Scenario Outline: <answer> is no answer on the issues that a pull request repairs
    The issues that GitHub did not give would stay open, and nothing would say so. The new run finds the pull request
    merged and reads them again (journal 445).
    When GitHub answers the job that closes the issues with <answer>
    Then the job fails, closes no issue, and its chain starts a new run

    Examples:
      | answer                                              |
      | an error and no data                                |
      | an error beside the whole data                      |
      | an error beside a part of the data                  |
      | an error on the second page                         |
      | nothing at all                                      |
      | no data and no error                                |
      | a pull request without its issues and no error      |
      | a merge without the one who made it and no error    |
      | nothing in the place of the last issue and no error |
      | the last issue without its labels and no error      |

  Scenario Outline: <answer> on the issues that a pull request repairs is the same for a new run
    GitHub says that the job may not read them. The job is red, a person reads it, and no run asks again (journal 445).
    When GitHub answers the job that closes the issues with <answer>
    Then the job fails, closes no issue, and its chain starts nothing

    Examples:
      | answer                          |
      | a refusal and no data           |
      | a refusal beside the whole data |
      | a refusal on the second page    |

  Scenario: the chain reads what the job that closes the issues says of itself
    Then a copy of the chain whose job close-issues hides that it is settled starts a new run

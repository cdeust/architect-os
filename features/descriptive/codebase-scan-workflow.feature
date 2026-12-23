Feature: the hosted part of the recurring scan of the codebase
  Journal §421, brick `codebase-scans` (the playbook, "Recurring codebase scans"). tools/watch picks the area and holds
  the intent (tools/watch/features/scan.feature). Here: the names the two workflows share with that code, and the script
  that turns two answers of a model into code scanning alerts. Nothing here reaches GitHub or a model: the script is run
  by python3 as the job runs it, over a checkout of this machine and a `gh` that answers from a table. The repository is
  public, so what the script prints is read back each time: never a text of a finding. Who may start the workflows, and
  the one way a finding travels, is in review-from-main.feature; the permissions, in subprocess-token.feature.

  Scenario: the workflows and the choice of the area name the same jobs, the same step and the same queue
    The rhythm is counted from these names: a job renamed on one side alone would leave its area due for ever.
    Then the workflows of the scan agree with its code on every name they share

  Scenario Outline: a workflow of the scan with <change> no longer agrees with the code
    Then a workflow of the scan with <change> is refused

    Examples:
      | change                                       |
      | another name for the job of the model        |
      | another name for the step of the model       |
      | another name for the job that reports        |
      | another name for the job that publishes      |
      | another name for the queue                   |
      | a step that runs another entry               |
      | the two runs side by side                    |
      | a session that goes on under debug logging   |
      | a publisher that goes on under debug logging |

  Scenario: what the second session confirmed becomes one alert, on the line it quotes
    Given an area whose file "src/run.py" holds:
      """
      import os

      def run(name):
          os.system("tool " + name)
      """
    When the scan found "    os.system("tool " + name)" at line 3 of "src/run.py", confirmed at 0.8
    Then the analysis of the area holds 1 alert
    And its alert 1 is "injection-high", "error", at line 4 from column 5 to column 30 of "src/run.py"
    And its message says the description, the scenario, the recommendation and "confirmed by a second session, confidence 0.80"
    And the counts of the scan are 1 found, 1 confirmed, 0 carried over, 0 without their line, 0 said twice
    And the analysis is of the category "codebase-scan/steps" and gives a rule to each category and each severity

  Scenario Outline: a finding is not published when <case>
    Given an area whose file "src/run.py" holds "eval(name)"
    When the scan found "<quote>" at line 1 of "<file>", <verdict> at <confidence>
    Then the analysis of the area holds 0 alerts
    And the counts of the scan are 1 found, <confirmed> confirmed, 0 carried over, <unplaced> without their line, 0 said twice

    Examples:
      | case                                     | quote       | file         | verdict   | confidence | confirmed | unplaced |
      | the second session proved it wrong       | eval(name)  | src/run.py   | refuted   | 1          | 0         | 0        |
      | the second session could not follow it   | eval(name)  | src/run.py   | unproven  | 1          | 0         | 0        |
      | the second session doubts                | eval(name)  | src/run.py   | confirmed | 0.79       | 0         | 0        |
      | no line of the file is the one it quotes | eval(names) | src/run.py   | confirmed | 1          | 1         | 1        |
      | it quotes a part of a line               | eval(       | src/run.py   | confirmed | 1          | 1         | 1        |
      | its quote is made of spaces              | \u0020      | src/run.py   | confirmed | 1          | 1         | 1        |
      | its file is out of the area              | eval(name)  | other/run.py | confirmed | 1          | 1         | 1        |
      | its file is a link                       | eval(name)  | src/link.py  | confirmed | 1          | 1         | 1        |
      | its file does not exist                  | eval(name)  | src/gone.py  | confirmed | 1          | 1         | 1        |

  Scenario Outline: of two lines that hold the quote, the alert is on the nearest to the line named: <named>
    Given an area whose file "src/run.py" holds "eval(name)\npass\neval(name)"
    When the scan found "eval(name)" at line <named> of "src/run.py", confirmed at 1
    Then its alert 1 is "injection-high", "error", at line <line> from column 1 to column 11 of "src/run.py"

    Examples:
      | named | line |
      | 1     | 1    |
      | 2     | 1    |
      | 3     | 3    |
      | 900   | 3    |

  Scenario Outline: two flaws on one line are <alerts> when they are <case>
    Given an area whose file "src/run.py" holds "eval(name)"
    When the scan found two confirmed flaws on that line, <first> and <second>
    Then the analysis of the area holds <alerts>
    And the counts of the scan are 2 found, 2 confirmed, 0 carried over, 0 without their line, <twice> said twice

    Examples:
      | case                                 | first                   | second                      | alerts   | twice |
      | of two categories                    | "injection" at "HIGH"   | "authorization" at "HIGH"   | 2 alerts | 0     |
      | one flaw said with two severities    | "injection" at "HIGH"   | "injection" at "MEDIUM"     | 1 alert  | 1     |

  Scenario: a scan that finds much still reaches the script
    GitHub gives the candidates to the step in one variable of its environment, whose size Linux bounds.
    Given an area whose file "src/run.py" holds "eval(name)"
    Then the longest answer of the scan fits in one variable of the environment, and is read

  Scenario: a text of the model reaches the alert without a credential and without a character nobody sees
    Given an area whose file "src/run.py" holds "eval(name)"
    When the scan describes its finding with a credential, a line break and a character nobody sees
    Then the message of its alert shows "[credential]" in the place of the credential, on one line

  Scenario Outline: an answer of a model is refused whole when <case>
    Given an area whose file "src/run.py" holds "eval(name)"
    When the scan answers <case>
    Then the script refuses it, exits 2 and prints nothing of the finding

    Examples:
      | case                                        |
      | candidates that are not JSON                |
      | a candidate with a key nobody asked for     |
      | a candidate of another severity             |
      | a candidate without its quote               |
      | verdicts for fewer candidates               |
      | verdicts in another order                   |
      | a verdict with a text                       |
      | a confidence that is not a number           |

  Scenario Outline: an alert of the analysis before is <kept> when <case>
    GitHub closes an alert that is absent from the next analysis, and a model may miss what it saw before.
    Given an area whose file "src/run.py" holds "eval(name)"
    And the analysis before held an alert on that line
    When <change> and the scan finds nothing
    Then the analysis of the area holds <alerts> of the analysis before

    Examples:
      | case                         | change                       | kept         | alerts               |
      | nothing changed              | nothing changes              | carried over | 1 alert at line 1    |
      | its line moved               | a line is added above        | carried over | 1 alert at line 2    |
      | its line changed             | the line is corrected        | left out     | 0 alerts at line 0   |
      | its file is gone             | the file is removed          | left out     | 0 alerts at line 0   |
      | its file left the area       | the file leaves the area     | left out     | 0 alerts at line 0   |

  Scenario: a finding of the analysis before that is found again stays one alert
    Given an area whose file "src/run.py" holds "eval(name)"
    And the analysis before held an alert on that line
    When the scan found "eval(name)" at line 1 of "src/run.py", confirmed at 1
    Then the analysis of the area holds 1 alert of the analysis before at line 1
    And the counts of the scan are 1 found, 1 confirmed, 1 carried over, 0 without their line, 1 said twice

  Scenario Outline: the analysis is sent to GitHub, and the new alerts are given by their numbers: <case>
    Given an area whose file "src/run.py" holds "eval(name)"
    And a code scanning where <case>
    When the scan is published with one confirmed finding
    Then it exits 0, gives the alerts "<new>" and says <said>
    And GitHub received one analysis of main at the commit of the run, with <sent> alert
    And nothing it printed is a text of the finding

    Examples:
      | case                                          | new  | sent | said                                                                                                                                      |
      | nothing was ever sent                         | [7]  | 1    | {"event":"scan-published","area":"steps","candidates":1,"confirmed":1,"carried":0,"unplaced":0,"repeated":0,"new":1,"open":1} |
      | the area has an analysis with that alert      | []   | 1    | {"event":"scan-published","area":"steps","candidates":1,"confirmed":1,"carried":1,"unplaced":0,"repeated":1,"new":0,"open":1} |
      | another tool and another area have alerts     | [7]  | 1    | {"event":"scan-published","area":"steps","candidates":1,"confirmed":1,"carried":0,"unplaced":0,"repeated":0,"new":1,"open":1} |
      | GitHub does not know the upload at once       | [7]  | 1    | {"event":"scan-published","area":"steps","candidates":1,"confirmed":1,"carried":0,"unplaced":0,"repeated":0,"new":1,"open":1} |
      | GitHub fails once to list the alerts of the analysis | [7]  | 1    | {"event":"scan-published","area":"steps","candidates":1,"confirmed":1,"carried":0,"unplaced":0,"repeated":0,"new":1,"open":1} |

  Scenario Outline: the publication fails by name, without a text of the finding, when <case>
    Given an area whose file "src/run.py" holds "eval(name)"
    And a code scanning where <case>
    When the scan is published with one confirmed finding
    Then it exits 3, gives no alert and says only "<said>"

    Examples:
      | case                                      | said                                                                  |
      | GitHub refuses the token                  | unavailable: GitHub refused a call to code scanning (analyses)        |
      | GitHub refuses the analysis               | unavailable: GitHub refused a call to code scanning (sarifs)          |
      | GitHub cannot process the analysis        | unavailable: GitHub could not process the analysis                    |
      | GitHub no longer lists the alerts         | unavailable: the analysis is published, but GitHub did not list its alerts: no intent names the new ones |
      | GitHub answers another shape              | unavailable: an answer of GitHub has another shape                    |
      | GitHub answers what is not JSON           | unavailable: an answer of GitHub has another shape                    |

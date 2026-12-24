Feature: the script that turns what a scan found into code scanning alerts
  Journal §421. Nothing here reaches GitHub or a model: .github/claude-scan/report.py is run by python3 as its jobs
  run it, over a checkout of this machine and a `gh` that answers from a table. The repository is public, so what the
  script prints is read back each time: never a text of a finding, and no count but that of the new alerts, whose
  numbers the intent of the owner gives.

  Scenario: what the second session confirmed becomes one alert, on the line it quotes
    Given an area whose file "src/run.py" holds:
      """
      import os

      def run(name):
          os.system("tool " + name)
      """
    When the scan found "    os.system("tool " + name)" at line 3 of "src/run.py", confirmed at 0.8
    Then the analysis of the area holds 1 alert
    And its alert 1 is "injection", "error", at line 4 from column 5 to column 30 of "src/run.py"
    And its message says the description, the scenario, the recommendation and "confirmed by a second session, confidence 0.80"
    And the analysis counts "1 candidates, 1 new"
    And the analysis is of the category "codebase-scan/steps" and gives one rule to each category, whatever the severity

  Scenario Outline: a finding is not published when <case>
    Given an area whose file "src/run.py" holds "eval(name)"
    When the scan found "<quote>" at line 1 of "<file>", <verdict> at <confidence>
    Then the analysis of the area holds 0 alerts
    And the analysis counts "<counts>"

    Examples:
      | case                                     | quote       | file         | verdict   | confidence | counts                   |
      | the second session proved it wrong       | eval(name)  | src/run.py   | refuted   | 1          | 1 candidates, 1 refuted  |
      | the second session could not follow it   | eval(name)  | src/run.py   | unproven  | 1          | 1 candidates, 1 unproven |
      | the second session doubts                | eval(name)  | src/run.py   | confirmed | 0.79       | 1 candidates, 1 doubted  |
      | no line of the file is the one it quotes | eval(names) | src/run.py   | confirmed | 1          | 1 candidates, 1 unplaced |
      | it quotes a part of a line               | eval(       | src/run.py   | confirmed | 1          | 1 candidates, 1 unplaced |
      | its quote is made of spaces              | \u0020      | src/run.py   | confirmed | 1          | 1 candidates, 1 unplaced |
      | its file is out of the area              | eval(name)  | other/run.py | confirmed | 1          | 1 candidates, 1 unplaced |
      | its file is a link                       | eval(name)  | src/link.py  | confirmed | 1          | 1 candidates, 1 unplaced |
      | its file does not exist                  | eval(name)  | src/gone.py  | confirmed | 1          | 1 candidates, 1 unplaced |

  Scenario Outline: of two lines that hold the quote, the alert is on the nearest to the line named: <named>
    Given an area whose file "src/run.py" holds "eval(name)\npass\neval(name)"
    When the scan found "eval(name)" at line <named> of "src/run.py", confirmed at 1
    Then its alert 1 is "injection", "error", at line <line> from column 1 to column 11 of "src/run.py"

    Examples:
      | named | line |
      | 1     | 1    |
      | 2     | 1    |
      | 3     | 3    |
      | 900   | 3    |

  Scenario: the same flaw on two lines of the same text is two alerts
    Given an area whose file "src/run.py" holds "eval(name)\npass\neval(name)"
    When the scan found "eval(name)" at the lines 1 and 3, both confirmed
    Then its alerts are at the lines 1 and 3, one identity each

  Scenario Outline: a line is counted as GitHub counts it, by its line feeds alone: "<before>"
    Given an area whose file "src/run.py" holds "<before>\neval(name)"
    When the scan found "eval(name)" at line 2 of "src/run.py", confirmed at 1
    Then its alert 1 is "injection", "error", at line 2 from column 1 to column 11 of "src/run.py"

    Examples:
      | before |
      | a\fb   |
      | a\rb   |
      | a\r    |

  Scenario Outline: two flaws on one line are <alerts> when they are <case>
    Given an area whose file "src/run.py" holds "eval(name)"
    When the scan found two confirmed flaws on that line, <first> and <second>
    Then the analysis of the area holds <alerts>
    And the analysis counts "<counts>"

    Examples:
      | case                               | first                   | second                    | alerts   | counts                          |
      | of two categories                  | "injection" at "HIGH"   | "authorization" at "HIGH" | 2 alerts | 2 candidates, 2 new             |
      | one flaw said with two severities  | "injection" at "HIGH"   | "injection" at "MEDIUM"   | 1 alert  | 2 candidates, 1 repeated, 1 new |
      | one flaw, the more severe one last | "injection" at "MEDIUM" | "injection" at "HIGH"     | 1 alert  | 2 candidates, 1 raised, 1 new   |

  Scenario Outline: when the second session judged <verdicts>, the others are not published and not forgotten
    Given an area whose file "src/run.py" holds "eval(name)"
    When the scan found two flaws, and the second session judged <verdicts>
    Then the analysis holds the flaw "<published>" and the part <next>

    Examples:
      | verdicts                   | published | next              |
      | the second one alone       | other     | is read again     |
      | none                       |           | is read again     |
      | both, the second one first | other     | is not read again |

  Scenario: a session that finds 1,000 flaws loses none
    GitHub gives the candidates to a step in one variable of its environment, whose size Linux bounds. What does not fit
    is looked for by the next pass, which knows what is published.
    Given a session that finds 1000 flaws on as many lines, one in ten of them HIGH
    When passes follow one another for as long as one asks for the next
    Then every one of the 1000 flaws is an alert, the HIGH ones after the first pass

  Scenario Outline: a flaw no variable holds stops none of the others, and does not end as a clean part: <others>
    Its text, once compressed, is longer than what Linux gives one variable. The part is read again, and its run ends red:
    no alert names that flaw.
    Given an area whose file "src/run.py" holds "eval(name)"
    When the first session of the scan finds a flaw no variable holds and then <others>
    Then the pass sends <others>, has <left> to judge, leaves something out and says that a flaw is in no alert

    Examples:
      | others   | left      |
      | nothing  | nothing   |
      | one flaw | something |

  Scenario Outline: a text of the model reaches the alert as text: <case>
    Given an area whose file "src/run.py" holds "eval(name)"
    When the scan describes its finding with <case>
    Then the message of its alert starts with "<message>"

    Examples:
      | case                                                      | message                                           |
      | a credential, a line break and a character nobody sees    | The key [credential] is sent.                     |
      | a link                                                    | See [the fix] (https://example.com/fix).          |
      | a link whose two halves a character nobody sees separates | See [the fix] (https://example.com/fix).          |
      | a link whose text is a credential                         | See [the [credential]] (https://example.com/fix). |

  Scenario Outline: an answer of a model is refused whole when it is <case>
    Given an area whose file "src/run.py" holds "eval(name)"
    When a session of the scan answers <case>
    Then the script refuses it, exits 2 and prints nothing of the finding

    Examples:
      | case                                    |
      | no structured output                    |
      | a list where the object is              |
      | a candidate with a key nobody asked for |
      | a candidate of another severity         |
      | a candidate without its quote           |
      | a verdict with a text                   |
      | a confidence that is not a number       |
      | a verdict for the rank zero             |

  Scenario Outline: the verdicts are refused whole when the second session judges <case>
    Given an area whose file "src/run.py" holds "eval(name)"
    When the second session judges <case>
    Then the script refuses it, exits 2 and prints nothing of the finding

    Examples:
      | case                     |
      | one finding twice        |
      | a finding nobody sent it |

  Scenario Outline: an alert of the analysis before is <place> when <case>
    GitHub closes an alert that is absent from the next analysis, and a model may miss what it saw before. The line is
    followed through the change: another line of the same text is another line.
    Given an area whose file "src/run.py" holds "eval(name)\npass\neval(name)"
    And the analysis before held an alert on its line <line>
    When the file becomes "<now>" and the scan finds nothing
    Then the alert of the analysis before is <place>

    Examples:
      | case                                                | line | now                                   | place     |
      | nothing changed                                     | 1    | eval(name)\npass\neval(name)          | at line 1 |
      | nothing changed, and it is on the second of the two | 3    | eval(name)\npass\neval(name)          | at line 3 |
      | a line was added above                              | 1    | # added\neval(name)\npass\neval(name) | at line 2 |
      | its block was indented                              | 3    | eval(name)\nif name:\n    eval(name)  | at line 3 |
      | its line was corrected, and the other one stays     | 3    | eval(name)\npass\nparse(name)         | closed    |
      | the other line was corrected                        | 3    | parse(name)\npass\neval(name)         | at line 3 |
      | its line moved below                                | 1    | pass\neval(name)\nreturn\neval(name)  | at line 4 |
      | both lines were corrected                           | 1    | parse(name)\npass\nparse(name)        | closed    |

  Scenario Outline: an alert of the analysis before is <place> when its file <change>
    Given an area whose file "src/run.py" holds "eval(name)"
    And the analysis before held an alert on its line 1
    When the file <change> and the scan finds nothing
    Then the alert of the analysis before is <place>

    Examples:
      | change          | place     |
      | is removed      | closed    |
      | leaves the area | at line 1 |

  Scenario: a finding of the analysis before that is found again stays one alert
    Given an area whose file "src/run.py" holds "eval(name)"
    And the analysis before held an alert on its line 1
    When the scan found "eval(name)" at line 1 of "src/run.py", confirmed at 1
    Then the alert of the analysis before is at line 1
    And the analysis counts "1 candidates, 1 carried, 1 repeated"

  Scenario: a published flaw that is confirmed as more severe raises its alert, and keeps its identity
    A rule of its own for each severity would make a second alert, and drop the decision a maintainer took on the first.
    Given an area whose file "src/run.py" holds "eval(name)"
    And the analysis before held an alert on its line 1 as "MEDIUM"
    When the scan found "eval(name)" at line 1 of "src/run.py", confirmed at 1
    Then its alert is the one of the analysis before, now "error", and says both what shows it and what it said before
    And the analysis counts "1 candidates, 1 carried, 1 raised"

  Scenario Outline: a text of a model that looks like the end of an alert changes nothing of it: <text>
    Given an area whose file "src/run.py" holds "eval(name)"
    And the analysis before held an alert on its line 1, whose text holds "<text>"
    When the scan found it again as "MEDIUM", confirmed
    Then the alert of the analysis before is at line 1
    And the analysis counts "1 candidates, 1 carried, 1 repeated"

    Examples:
      | text                                                                      |
      | It ends so [MEDIUM, run 1 of x                                            |
      | It ends so [MEDIUM, run 1 of x, told, identity 0123456789abcdef:1] again. |

  Scenario: a published flaw that is confirmed as less severe stays as it is
    Given an area whose file "src/run.py" holds "eval(name)"
    And the analysis before held an alert on its line 1
    When the scan found it again as "MEDIUM", confirmed
    Then the alert of the analysis before is at line 1
    And the analysis counts "1 candidates, 1 carried, 1 repeated"

  Scenario: the first session is told its files and what is published, the second one what it judges
    Given an area whose file "src/run.py" holds "eval(name)"
    And a code scanning where the area has an analysis with that alert
    When the first session of the scan is prepared
    Then it is given the files of its part, and of the area the flaw published already
    When the second session of the scan is prepared for two findings
    Then it is given both, each with its rank

  Scenario Outline: the analysis is sent to GitHub, and the new alerts are given by their numbers: <case>
    Given an area whose file "src/run.py" holds "eval(name)"
    And a code scanning where <case>
    When the scan is published with one confirmed finding
    Then it exits 0, gives the alerts "<new>" and says that the part is <next>
    And GitHub received one analysis of main at the commit of the run, with 1 alert
    And nothing it printed is a text of the finding

    Examples:
      | case                                                                   | new    | next       |
      | nothing was ever sent                                                  | [7]    | read again |
      | the area has an analysis with that alert                               | []     | done       |
      | the area has that alert as MEDIUM                                      | [7]    | read again |
      | a maintainer dismissed that alert as MEDIUM                            | []     | done       |
      | this run sent that alert and stopped there                             | [7]    | read again |
      | another part of this run gave that alert                               | []     | done       |
      | the run that gave that alert could not tell the owner                  | [7]    | read again |
      | the run that gave that alert stopped before it told the owner          | [7]    | read again |
      | the run that gave that alert told the owner of an attempt before alone | [7]    | read again |
      | GitHub no longer has the run that gave that alert                      | [7]    | read again |
      | another tool and another area have alerts                              | [7]    | read again |
      | the area has 1000 alerts                                               | [1001] | read again |
      | GitHub does not know the upload at once                                | [7]    | read again |
      | GitHub leaves the first call without an answer                         | [7]    | read again |
      | GitHub answers each call later                                         | [7]    | read again |

  Scenario: a publication started again after a later commit was published sends nothing, and the part is read again
    A verdict says something of the text it was given on. At the later commit, what stops the flaw may be there; and the
    commit of the run no longer has the line of an alert found since, which its text would close.
    Given an area whose file "src/run.py" holds "eval(name)"
    And a code scanning where the area has an analysis of a later commit, with a flaw on a line this one has not
    When the scan is published with one confirmed finding
    Then it exits 0, sends GitHub nothing, gives no alert and says that the part is read again

  Scenario: a first session that found nothing asks for no second one
    Given an area whose file "src/run.py" holds "eval(name)"
    When the first session of the scan finds nothing
    Then there is nothing to judge
    And the verdicts are an empty list, without an answer of a second session

  Scenario: a pass that found nothing is published, though the candidates are a secret of the job of the verdicts
    GitHub withholds the output of a job that holds one of its secrets. Two empty lists written alike would be such an
    output: no pass without a finding could end, and no corrected flaw would close its alert.
    Given an area whose file "src/run.py" holds "eval(name)"
    And a code scanning where the area has an analysis with that alert
    When the first session of the scan finds nothing
    And its verdicts are written and published, each job given what GitHub hands it
    Then it exits 0, gives the alerts "[]" and says that the part is done
    And GitHub received one analysis of main at the commit of the run, with 1 alert

  Scenario: a line of the text GitHub gives is counted by its line feeds alone too
    Given an area whose file "src/run.py" holds "a\rb\neval(name)"
    And a code scanning where the area has an analysis with that alert
    When the first session of the scan finds nothing
    And its verdicts are written and published, each job given what GitHub hands it
    Then it exits 0, gives the alerts "[]" and says that the part is done
    And GitHub received one analysis of main at the commit of the run, with 1 alert

  Scenario: a first session that found something asks for the second one
    Given an area whose file "src/run.py" holds "eval(name)"
    When the first session of the scan finds one flaw
    Then there is something to judge

  Scenario Outline: a session is asked only while no other run asked one about the part: <case>
    GitHub starts a run again for 30 days, without the job that chose its parts: what was due then may be read since.
    The jobs of a run that can take nothing are not listed: each part of a scan would list them again.
    Given an area whose file "src/run.py" holds "eval(name)"
    And a list of the parts, written by the job "select" of "2026-03-31T05:43:00Z", where "steps 2" is one
    And a scan of main where <case>
    When a session about the part "steps 2" is asked for
    Then it exits 0 and says that the part is <read>
    And it listed the jobs of <listed> of the runs

    Examples:
      | case                                                    | read     | listed |
      | no other run was made                                   | read     | 0      |
      | this run asked one, in an attempt before                | read     | 0      |
      | a run asked one before the choice                       | read     | 0      |
      | a run asked one after the choice                        | not read | 1      |
      | a run asked one after the choice, and it failed         | not read | 1      |
      | an older run was started again after it, and asked one  | not read | 1      |
      | a run came to the part after the choice, and asked none | read     | 1      |
      | a run asked one about another part                      | read     | 1      |
      | a run of a pull request asked one after the choice      | read     | 0      |
      | a run of a fork asked one after the choice              | read     | 0      |
      | the run that asked one is the last of 101               | not read | 1      |
      | the job that asked one is the last of 101               | not read | 1      |

  Scenario Outline: a session of attempt <attempt> is <read> when <case>
    An old commit would count as read today what is no longer there. The first attempt reads the commit its run was made
    for, wherever main goes meanwhile: on a busy day, no reading would ever be made.
    Given an area whose file "src/run.py" holds "eval(name)"
    And a list of the parts, written by the job "select" of "2026-03-31T05:43:00Z", where "steps 2" is one
    And a scan of main where <case>
    When a session about the part "steps 2" is asked for, in attempt <attempt> of its run
    Then it exits 0 and says that the part is <read>

    Examples:
      | attempt | case                                   | read     |
      | 1       | main is at a later commit              | read     |
      | 2       | main is still at the commit of the run | read     |
      | 2       | main is at a later commit              | not read |
      | 10      | main is at a later commit              | not read |

  Scenario Outline: no session is asked when GitHub does not say what the other runs did: <case>
    Given an area whose file "src/run.py" holds "eval(name)"
    And a list of the parts, written by the job "select" of "2026-03-31T05:43:00Z", where "steps 2" is one
    And a scan of main where <case>
    When a session about the part "steps 2" is asked for
    Then it exits 3, gives no alert and says only "<said>"

    Examples:
      | case                                | said                                            |
      | GitHub refuses the list of the runs | unavailable: GitHub refused a call to workflows |
      | GitHub does not know the workflow   | unavailable: an answer has another shape        |

  Scenario: a run is asked once whether it told the owner of an alert
    An area keeps its open alerts for as long as nobody closes them: to ask about each of them at each publication would
    take longer every week.
    Given an area whose file "src/run.py" holds "eval(name)"
    And a code scanning where the area has an analysis with that alert
    When the scan finds nothing, is published, and is published again by the next run
    Then the second publication asks nothing of the run that gave the alert

  Scenario: a finding nobody judged asks for another pass though nothing new is published
    Given an area whose file "src/run.py" holds "eval(name)"
    And a code scanning where the area has an analysis with that alert
    When the scan is published with one finding nobody judged
    Then it exits 0, gives the alerts "[]" and says that the part is read again

  Scenario Outline: the publication fails by name, without a text of the finding, when <case>
    Given an area whose file "src/run.py" holds "eval(name)"
    And a code scanning where <case>
    When the scan is published with one confirmed finding
    Then it exits 3, gives no alert and says only "<said>"

    Examples:
      | case                                      | said                                               |
      | GitHub refuses the token                  | unavailable: GitHub refused a call to analyses     |
      | GitHub refuses the token, with calls left | unavailable: GitHub refused a call to analyses     |
      | GitHub lists an analysis it has not       | unavailable: the analysis before is not on GitHub  |
      | GitHub refuses the analysis               | unavailable: GitHub refused a call to sarifs       |
      | GitHub cannot process the analysis        | unavailable: GitHub could not process the analysis |
      | GitHub answers another shape              | unavailable: an answer has another shape           |
      | GitHub answers what is not JSON           | unavailable: an answer has another shape           |

  Scenario Outline: the publication starts again when GitHub gave no answer in the time of a call: <case>
    A limit that ends past the hour is no refusal: the same call is answered later, by another attempt of the job.
    Given an area whose file "src/run.py" holds "eval(name)"
    And a code scanning where GitHub has a limit, by <case>, longer than a call
    When the scan is published with one confirmed finding
    Then it exits 3, gives no alert and says only "unavailable: GitHub did not answer a call to analyses", and starts again

    Examples:
      | case       |
      | its status |
      | a header   |
      | its hour   |

  Scenario Outline: a call GitHub did not answer is made again when GitHub says to: <case>
    Then a call that ends with status <status> and <headers> is made again after <seconds> seconds

    Examples:
      | case                                     | status | headers                                                                          | seconds |
      | no answer                                | 0      | {}                                                                               | 4       |
      | an error of GitHub                       | 500    | {}                                                                               | 4       |
      | an error that says when                  | 503    | {"retry-after": "7"}                                                             | 7       |
      | the limit of the hour                    | 403    | {"x-ratelimit-remaining": "0", "x-ratelimit-reset": "1030"}                      | 31      |
      | the limit of the hour, just ended        | 429    | {"x-ratelimit-remaining": "0", "x-ratelimit-reset": "990"}                       | 4       |
      | both, the limit of the hour ends last    | 403    | {"retry-after": "12", "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1030"} | 31      |
      | both, the limit of the hour ends first   | 403    | {"retry-after": "12", "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1005"} | 12      |
      | an error, whatever the limit of the hour | 503    | {"retry-after": "7", "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1030"}  | 7       |
      | a time that is none                      | 403    | {"retry-after": "-7", "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1030"} | 31      |
      | a limit that ends at once                | 429    | {"retry-after": "0"}                                                             | 4       |
      | a limit that says when                   | 403    | {"retry-after": "12", "x-ratelimit-remaining": "9"}                              | 12      |
      | a limit that says nothing                | 429    | {}                                                                               | 60      |

  Scenario Outline: a call to <path> that GitHub ends with status <status> and <headers> is over
    Past a limit the calls left are none: that alone is no limit, since the last call allowed can be refused.
    Then a call to <path> that GitHub ends with status <status> and <headers> says "<said>", and starts <starts>

    Examples:
      | path         | status | headers                        | said                                   | starts        |
      | issues/1     | 0      | {}                             | GitHub did not answer a call to issues | the job again |
      | issues/1     | 502    | {}                             | GitHub did not answer a call to issues | the job again |
      | issues/1     | 403    | {"retry-after": "1"}           | GitHub did not answer a call to issues | the job again |
      | issues/1     | 403    | {"x-ratelimit-remaining": "0"} | GitHub did not answer a call to issues | the job again |
      | issues/1     | 422    | {"x-ratelimit-remaining": "0"} | GitHub refused a call to issues        | nothing       |
      | issues/1     | 403    | {"x-ratelimit-remaining": "9"} | GitHub refused a call to issues        | nothing       |
      | actions/runs | 403    | {}                             | GitHub refused a call to runs          | nothing       |

  Scenario Outline: a limit that gives no time is waited for twice as long each time, while the hour holds it: status <status>
    Then a call that meets a limit without a time, with status <status>, is made again after "60 120 240 480 960" seconds, then no more

    Examples:
      | status |
      | 403    |
      | 429    |

  Scenario Outline: a call that goes on failing ends, whatever GitHub answers each time: <case>
    A wait is made whole or not at all. The limit of the hour ends by itself, at a time GitHub gives: it is waited for
    beside the hour of the other waits, for one more.
    Then a call that meets <case> waits no longer than it has, each wait a whole one

    Examples:
      | case                                                |
      | a limit that says when, each time                   |
      | limits that say when and limits that do not         |
      | a limit that ends past the hour                     |
      | no answer, 900 times                                |
      | the limit of the hour, then one without a time      |
      | a limit that says when beside the limit of the hour |
      | the limit of the hour, over each time               |

  Scenario Outline: the part is said to be read whole on what the jobs before said, and on nothing else: <case>
    Reading, handing over, publishing and finding nothing new are each said by a job. What a job did not say is empty.
    Then after a reading that ended "<scan>" and left "<left>", and a report that ended "<report>" and says again "<again>", the part is <end>

    Examples:
      | case                                | scan      | left  | report  | again | end       |
      | all was read, sent, and nothing new | success   | false | success | false | whole     |
      | the reading failed                  | failure   | false | success | false | due_again |
      | the reading was cancelled           | cancelled |       | skipped |       | due_again |
      | a flaw was left out                 | success   | true  | success | false | due_again |
      | the report failed after its answer  | success   | false | failure | false | due_again |
      | another run read the part           | success   |       | skipped |       | due_again |
      | something new was found             | success   | false | success | true  | due_again |
      | the report never said               | success   | false | success |       | due_again |

  Scenario Outline: the script decides nothing by itself: <case>
    Then with <case> the script exits 3 and says only "<said>"

    Examples:
      | case                                     | said                                                                                          |
      | no table of the rhythm                   | unavailable: no table decides scan_rhythm: it has no table                                    |
      | a table without one of its lines         | unavailable: no table decides scan_rhythm, end: read handed_over published nothing_new answer |
      | a table whose facts are in another order | unavailable: no table decides scan_rhythm, end: read handed_over published nothing_new answer |

  Scenario Outline: a call GitHub refused is not made again: <case>
    Then a call that ends with status <status> and <headers> is not made again

    Examples:
      | case                      | status | headers                        |
      | a right the token has not | 403    | {"x-ratelimit-remaining": "9"} |
      | a body it does not take   | 422    | {"x-ratelimit-remaining": "0"} |
      | the last of the 4xx       | 499    | {}                             |

Feature: No committed file stands where a workflow writes

  A job writes some folders in its checkout: the input of a review, what an earlier job kept, a second checkout. The
  program that makes one ends when it is there already, or when a file is there in its place. A pull request that commits
  a file at such a path is judged by the files of main, where that path is free, and would stop every job after its
  merge. It is red here before it (journal 429).

  The folders are read from the workflows and from the programs in Python that a job starts from the files of main. The
  tools of the gate are those of the commit that it judges: a file in their way stops the gate of its own pull request.

  Scenario: no file that git tracks or would track here stands in a folder that a job of the CI writes
    When I look for the files of the repository that stand where its jobs write
    Then "review-input" and "review-config" are among the folders that the jobs write
    And "review-input" and ".scan" are among the folders that the programs make
    And no file is found there

  Scenario Outline: a file "<file>" stands where the jobs write "review-input", "a/b" and "made"
    Given a repository whose jobs write "review-input", "a/b" and "made", which holds the file "<file>"
    When I look for the files of that repository that stand where its jobs write
    Then the file "<file>" is found there

    Examples: in the folder, in its place, above it
      | file                 |
      | review-input/pull.md |
      | a/b/c/d              |
      | made/one             |
      | review-input         |
      | a/b                  |
      | made                 |
      | a                    |

  Scenario Outline: a file "<file>" stands beside what the jobs write
    Given a repository whose jobs write "review-input", "a/b" and "made", which holds the file "<file>"
    When I look for the files of that repository that stand where its jobs write
    Then no file is found there

    Examples:
      | file                  |
      | review-inputs/pull.md |
      | docs/review-input     |
      | a/c                   |
      | a/bc                  |
      | ab                    |
      | c/a/b                 |

  Scenario Outline: a step <step> writes, in its checkout, <folders>
    A path outside the checkout, or one that a step gives while it runs, is no name that a commit can choose.
    Then a workflow whose step is "<step>" with the path "<path>" writes "<folders>" in its checkout

    Examples:
      | step                         | path                         | folders           |
      | actions/upload-artifact@v0   | given/                       | given             |
      | actions/upload-artifact@v0   | ./given/                     | given             |
      | actions/upload-artifact@v0   | one.txt, last/of/it/, first/ | last/of/it, first |
      | actions/upload-artifact@v0   | reports/of-*.json            |                   |
      | actions/upload-artifact@v0   | ${{ runner.temp }}/x/        |                   |
      | actions/upload-artifact@v0   | /tmp/x/                      |                   |
      | actions/upload-artifact@v0   | ${{ github.workspace }}/x/   | x                 |
      | actions/download-artifact@v0 | taken                        | taken             |
      | actions/download-artifact@v0 | ${{ steps.a.outputs.path }}  |                   |
      | actions/checkout@v0          | beside                       | beside            |
      | actions/checkout@v0          |                              |                   |
      | actions/cache@v0             | kept/, ~/.npm                | kept              |
      | actions/cache/restore@v0     | kept                         | kept              |
      | actions/setup-node@v0        |                              |                   |

  Scenario: a path given to an action that this rule does not know is refused
    Whether that action writes there is to be said here, before a workflow uses it.
    Then a workflow whose step is "actions/other@v0" with the path "kept" is refused, by the name of the action

  Scenario Outline: the command <command> makes, in the checkout, <folders>
    Then a workflow whose step runs "<command>" in "<folder>" writes "<folders>" in its checkout

    Examples:
      | command                                 | folder | folders        |
      | mkdir made                              |        | made           |
      | mkdir -p one/two ./three && touch other |        | one/two, three |
      | mkdir -m 0700 made; echo done           |        | made           |
      | mkdir made                              | bench  | bench/made     |
      | sudo install -d -m 0755 'made'          |        | made           |
      | sudo install -D -m 0644 a.json /etc/x/a |        |                |
      | mkdir $temp/home /tmp/x                 |        |                |
      | mkdir $GITHUB_WORKSPACE/made            | bench  | made           |

  Scenario Outline: a program that <does> makes, in the checkout, <folders>
    Then a program of the text "<text>" makes "<folders>" in its checkout

    Examples:
      | does                       | text                                 | folders |
      | makes the folder it names  | out = Path('.made'); out.mkdir()     | .made   |
      | makes a folder elsewhere   | out = Path('/tmp/made'); out.mkdir() |         |
      | only reads the paths named | out = Path('.made'); out.read_text() |         |

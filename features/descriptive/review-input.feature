Feature: The input of a Claude review: a pull request of any size, given whole and in parts

  The reviewer has no shell and works in the default branch's checkout: what it knows of a pull request is what
  scripts/ci_review_input.py writes under review-input/. Each scenario makes a pull request, in a repository the
  committed script fetches it from, and reads what the script wrote (docs/design/journal/429.md).

  Scenario: the input is written from the head commit asked for and from where it left its base
    When the input of a review is written for a pull request that "changes one file and adds another"
    Then the input holds the diff as GitHub presents it, the paths it changes, and nothing else
    And the writer says to the job that the input is "complete", in 1 part

  Scenario Outline: the writer says to the job that the input of a pull request that <situation> is "<said>"
    Whether the reviewer was given the whole pull request is computed by the writer, by a closed rule that asks nothing
    of the model: the files of the diff are those GitHub lists. A cut is said in the writer's fixed words and numbers,
    never with a path.
    When the input of a review is written for a pull request that "<situation>"
    Then the writer says to the job that the input is "<said>", in <parts> part

    Examples:
      | situation                                                | said                                                 | parts |
      | adds one file and removes another                        | complete                                             | 1     |
      | adds an image whose bytes hold 0x1B and 0x9B             | complete                                             | 1     |
      | removes a program whose bytes hold 0x1B and 0x9B         | complete                                             | 1     |
      | adds a script with a NUL byte                            | complete                                             | 1     |
      | adds a program whose bytes hold 0x1B and 0x9B            | 1 file of no known type not displayed                | 1     |
      | adds a script with the name of an image                  | 1 file of no known type not displayed                | 1     |
      | adds an image with the name of a script                  | 1 file of no known type not displayed                | 1     |
      | adds an image that can be run                            | 1 file of no known type not displayed                | 1     |
      | puts an image in the place of a script                   | 1 file of no known type not displayed                | 1     |
      | adds two such programs, and a file GitHub does not list  | the diff and the list of github differ in 1 file; 2 files of no known type not displayed | 1 |
      | renames a file and changes a line of it                  | complete                                             | 1     |
      | renames a file that GitHub lists as one removed and one added | complete                                        | 1     |
      | writes a file again that GitHub lists as renamed         | complete                                             | 1     |
      | makes a link of a file                                   | complete                                             | 1     |
      | moves a submodule to another commit                      | complete                                             | 1     |
      | writes Czech, a symbol and CJK in its diff               | complete                                             | 1     |
      | changes more files than GitHub lists                     | complete                                             | 1     |
      | has a file GitHub does not list                          | the diff and the list of github differ in 1 file     | 1     |
      | lacks two of the files GitHub lists                      | the diff and the list of github differ in 2 files    | 1     |

  Scenario Outline: a pull request that <situation> is given in <parts> parts, each line of it once
    GitHub presents no diff over 300 files or 20,000 lines, and one session reads about a million tokens. Neither is a
    size a pull request has to keep: a part is what one session answers for, and the parts together are the diff.
    When the input of a review is written for a pull request that "<situation>"
    Then the writer says to the job that the input is "complete", in <parts> parts
    And the parts hold every line of the diff once, with the number it has in its file, and name the files they hold

    Examples:
      | situation                                                | parts |
      | adds 1,200 files                                         | 3     |
      | changes 60,000 lines of one file                         | 9     |
      | ends a file larger than a part with no newline           | 2     |
      | changes a line of 810 kilobytes                          | 2     |

  Scenario Outline: a renamed file is shown and judged the same in a pull request of any size: one that <situation>
    By itself git gives up, above 1,000 files that are gone and as many new ones, on those whose name and content both
    changed: it would give each as one removed and one added, whole. These programs hold a terminal control byte in a
    line the pull request leaves, so nobody could have been shown them, and the verdict would have been `block`.
    When the input of a review is written for a pull request that "<situation>"
    Then the writer says to the job that the input is "complete", in <parts> parts
    And each renamed file is given as renamed, with the line it adds

    Examples:
      | situation                                      | parts |
      | renames 1 program and adds a line to it        | 1     |
      | renames 1,001 programs and adds a line to each | 1     |

  Scenario Outline: a line too long to be read at once is written as several, when a pull request <situation>
    Claude Code gives nothing of a line past 25,000 tokens, whatever part of the file it is asked for. A change behind
    such a prefix was in the input, and no session could read it.
    When the input of a review is written for a pull request that "<situation>"
    Then every line of the diff can be read, and the long one is whole once put together

    Examples:
      | situation                       |
      | changes a line of 810 kilobytes |
      | adds a line of 60 kilobytes     |

  Scenario: a part grows when there would be more of them than a matrix has jobs
    When the input of a review is written, by a writer of parts of 1024 bytes in a matrix of 4 jobs, for a pull request that "adds 40 files"
    Then the writer says to the job that the input is "complete", in 3 parts
    And the parts hold every line of the diff once, with the number it has in its file, and name the files they hold

  Scenario: how much one session answers for is written once, for the reviews and for the recurring scan
    Then a part of a review is as large as a part of the recurring scan, and a matrix has the jobs GitHub allows

  Scenario: a session is given its part under the names its prompt reads, and the whole diff beside
    When the input of a review is written for a pull request that "adds 1,200 files"
    And a session takes the part "2" of the input
    Then the diff and the paths of the session are those of the part "2", and the whole ones are under whole/

  Scenario: the only part is the whole input
    When the input of a review is written for a pull request that "changes one file and adds another"
    And a session takes the part "1" of the input
    Then the input holds the diff as GitHub presents it, the paths it changes, and nothing else

  Scenario Outline: a session that asks for the part "<part>" of a pull request that <situation> is given none
    When the input of a review is written for a pull request that "<situation>"
    And a session takes the part "<part>" of the input
    Then no part is given, and the session is told "<refusal>"

    Examples:
      | part     | situation                         | refusal                                |
      | 2        | changes one file and adds another | the input of the review has one part   |
      | 4        | adds 1,200 files                  | the input of the review has no such part |
      | ../pr    | adds 1,200 files                  | the input of the review has no such part |

  Scenario: no attribute a pull request writes hides a file from the diff
    A .gitattributes that names a file `-diff` or `binary` makes git, and GitHub, say of it that binary files differ.
    When the input of a review is written for a pull request that "hides a file behind an attribute"
    Then the diff shows the line the pull request changes in the file it hides

  Scenario Outline: no byte hides a file from the diff: a pull request that <situation>
    Git shows no line of a file that holds a NUL byte among its first 8,000, and ripgrep, which the sessions search with,
    none of a file that holds one anywhere. The lines are given all the same, unless they could act on a terminal. A
    file that is not shown is said not to be, under the line that opens it, where no pull request can write
    (docs/design/journal/429.md).
    When the input of a review is written for a pull request that "<situation>"
    Then the diff says of "<file>": "<note>", and holds "<line>"

    Examples:
      | situation                                                 | file  | note                                          | line        |
      | adds a script with a NUL byte                             | a.sh  | each NUL byte of this file is written ␀ here  | +run evil   |
      | adds a file with a NUL byte that git does not look for    | a.ts  | each NUL byte of this file is written ␀ here  | +run evil   |
      | adds a script in another encoding                         | a.ps1 | each NUL byte of this file is written ␀ here  | +r␀u␀n␀ ␀e␀v␀i␀l␀ |
      | makes a link of a script with a NUL byte                  | a.sh  | each NUL byte of this file is written ␀ here  | -run evil   |
      | renames a script with a NUL byte and changes a line of it | a.sh  | the bytes of this file are shown as text      | +run evil   |
      | changes a line far from the NUL byte of a script          | a.sh  | the bytes of this file are shown as text      | +run evil   |
      | removes a script with a NUL byte                          | a.sh  | each NUL byte of this file is written ␀ here  | -run evil   |
      | adds an image whose bytes hold 0x1B and 0x9B              | a.png | NOT SHOWN: an image or a font, by its first bytes and by its name; its content is not read | Binary files /dev/null and b/a.png differ |
      | changes an image                                          | a.PNG | NOT SHOWN: an image or a font, by its first bytes and by its name; its content is not read | Binary files a/a.PNG and b/a.PNG differ |
      | removes a program whose bytes hold 0x1B and 0x9B          | a.bin | NOT SHOWN: the pull request removes this file, and the default branch has it | Binary files a/a.bin and /dev/null differ |
      | renames a program whose bytes hold 0x1B and 0x9B          | a.bin | NOT SHOWN: the pull request changes the name or the mode of this file, and not its bytes, which the default branch has | rename to a.bin |
      | lets a file whose bytes hold 0x1B and 0x9B be run         | a.bin | NOT SHOWN: the pull request changes the name or the mode of this file, and not its bytes, which the default branch has | new mode 100755 |
      | adds a program whose bytes hold 0x1B and 0x9B             | a.bin | NOT READ: a file of no known type, with terminal control characters among its bytes; the review blocks for it | Binary files /dev/null and b/a.bin differ |

  Scenario: a thousand files that git does not show cost no more calls than one
    When the input of a review is written for a pull request that "adds a thousand scripts with a NUL byte"
    Then git is called as many times for it as for the pull request that "adds one script with a NUL byte"

  Scenario: what the base became since is no part of the pull request
    When the input of a review is written for a pull request that "changes one file and adds another"
    Then the diff says nothing of the file its base was given since

  Scenario: the input of a later review is the whole pull request again
    The reviewer is given nothing of an earlier review, so a diff narrowed to the last push would hide the commit an
    earlier Blocker sits in. The writer reads no commit of an earlier review, even one its environment names.
    When the input of a review is written for a pull request that "was reviewed before"
    Then the input holds the diff as GitHub presents it, the paths it changes, and nothing else

  Scenario Outline: a copy of the writer <kind> does not pass
    Then a copy of the writer <kind> does not pass for the pull request that "<situation>"

    Examples:
      | kind                                                  | situation                                      |
      | that says nothing to the job                          | has a file GitHub does not list                |
      | that always says the input is complete                | has a file GitHub does not list                |
      | that does not hold the diff against the list          | lacks two of the files GitHub lists            |
      | that holds the new names alone against the list       | renames a file that GitHub lists as one removed and one added |
      | that looks for no more renames than git does by itself | renames 1,001 programs and adds a line to each |
      | that starts the diff at the tip of the base           | changes one file and adds another              |
      | that reads the attributes of the head                 | hides a file behind an attribute               |
      | that numbers each piece of a hunk from its start      | changes 60,000 lines of one file               |
      | that loses the line it cuts at                        | changes 60,000 lines of one file               |
      | that parts a line from what is said of its end        | ends a file larger than a part with no newline |
      | that leaves a line as long as it is                   | adds a line of 60 kilobytes                    |
      | that cuts a character in two                          | adds a line of 60 kilobytes                    |
      | that never parts a long line                          | changes a line of 810 kilobytes                |
      | that says nothing of the lines it writes as several   | adds a line of 60 kilobytes                    |
      | that gives the first part alone                       | adds 1,200 files                               |
      | that counts no file nobody reads                      | adds a program whose bytes hold 0x1B and 0x9B  |
      | that knows an image by its name                       | adds a script with the name of an image        |
      | that knows an image by its first bytes                | adds an image with the name of a script        |
      | that knows an image by one of its versions            | puts an image in the place of a script         |
      | that lets an image be run                             | adds an image that can be run                  |
      | that says nothing of what it leaves out               | adds an image whose bytes hold 0x1B and 0x9B   |
      | that leaves a NUL byte in the diff                    | adds a script with a NUL byte                  |
      | that says shown of the bytes a pull request leaves as they are | renames a program whose bytes hold 0x1B and 0x9B |
      | that does not ask where the pull request goes         | goes to another branch than the default one     |
      | that does not read the pull request again after the diff | is sent to another branch while the diff is written |
      | that refuses a control byte whichever way it goes     | takes a terminal control byte out of a line    |
      | that gives a control byte that is kept as if it were taken out | keeps a terminal control byte beside a line it changes |
      | that refuses a name the pull request takes away       | renames a file whose name held a terminal control byte |

  Scenario: the writer of the input fails when the job gives it no file for its outputs
    When the input of a review is written for a pull request that "is written where the job reads no output"
    Then the writer of the input fails with "GITHUB_OUTPUT is not set: the job could not be told whether the input is complete"

  Scenario: no file of the head is written under a name the pull request chose
    A CLAUDE.md, a .claude directory, a .mcp.json, a path that climbs out: Claude Code loads some by their name, and a
    list of the names to refuse would be open. The names are made by the script; the index says which path each holds.
    When the input of a review is written for a pull request that "changes files Claude Code would load by their name"
    Then every file of the input is one the script names, and the index gives the path of each file of the head
    And a file the pull request removes and a submodule are in the index without a file, each with its reason

  Scenario: a file of the head of any size is given whole
    When the input of a review is written for a pull request that "adds a file of 9 MiB"
    Then the head of the input holds that file whole
    And the writer says to the job that the input is "complete", in 19 parts

  Scenario: the token of the job reaches git in its environment alone, for the fetch alone
    When the input of a review is written for a pull request that "is fetched with the token of the job"
    Then no argument of git and no file of the input holds the token, and only the fetch is given it, as a header
    And git reads no configuration of the machine

  Scenario: a pull request that rewrites the review policy is given the policy of the default branch
    The action restores CLAUDE.md and the .claude directory from the base of a pull request, and not REVIEW.md
    (src/github/operations/restore-config.ts at the pinned commit): read in a tree of the head, the policy would be
    the one the author of the pull request wrote. The writer copies REVIEW.md from the checkout it runs in, which is
    the default branch's commit of the run, before it asks anything of the pull request. The REVIEW.md of the head is
    one of the files under head/, to review like any other (journal §210).
    When the input of a review is written for a pull request that "rewrites the review policy"
    Then the policy of the input is the one of the default branch, and the one the pull request wrote is a file of its head
    And the writer says to the job that the input is "complete", in 1 part
    When the input of a review is written for a pull request that "changes files Claude Code would load by their name"
    Then no policy is written for a review that does not ask for one

  Scenario Outline: no review input is written when the default branch <holds> its policy
    Without a whole policy the step fails and no review runs: the copy of the head is never a fallback.
    When the input of a review is written for a pull request that "rewrites the policy of a default branch <holds>"
    Then the writer of the input fails for want of a policy, and nothing of the pull request was asked for

    Examples:
      | holds                   |
      | that holds none         |
      | where it is a link      |
      | where it is a directory |
      | where it is not UTF-8   |

  Scenario Outline: a copy of the writer <kind> gives a policy the default branch does not hold
    Then a copy of the writer <kind> writes another policy, or one where none is due, for the pull request that "<situation>"

    Examples:
      | kind                                                             | situation                                                     |
      | that takes the policy from the head of the pull request          | rewrites the review policy                                    |
      | that follows a link at the name of the policy                    | rewrites the policy of a default branch where it is a link    |
      | that goes on without a policy when the default branch holds none | rewrites the policy of a default branch that holds none       |
      | that takes a policy that is not UTF-8                            | rewrites the policy of a default branch where it is not UTF-8 |

  Scenario Outline: the writer refuses a pull request that <situation>, by name, and gives nothing of it
    Terminal control bytes in a pull request are refused, never let through: the reviewer is given one fixed line, the
    job the cut that says why, and the publisher renders block with it (journal §232).
    When the input of a review is written for a pull request that "<situation>"
    Then the writer gives nothing of that pull request, says why, and the job is told it is refused

    Examples:
      | situation                                                           |
      | carries terminal control bytes in its diff                          |
      | carries the C1 control CSI, U+009B, in its diff                     |
      | carries terminal control bytes in a line it leaves of a file it changes |
      | names a file with a terminal control byte                           |
      | names a file with the C1 control NEL, U+0085                        |
      | keeps a terminal control byte beside a line it changes              |

  Scenario Outline: a pull request that <situation> is reviewed
    Its author can do nothing more about a byte that the default branch holds and that the pull request takes away.
    Refused for it, nothing could ever clean the default branch.
    When the input of a review is written for a pull request that "<situation>"
    Then the writer says to the job that the input is "complete", in 1 part
    And no file of the input holds a terminal control byte, and the diff holds "<text>"

    Examples:
      | situation                                                                        | text                             |
      | takes a terminal control byte out of a line                                      | -x<U+001B>[2Jy<U+009B>z          |
      | changes a line far under one that holds a terminal control byte, and takes it out | -x<U+001B>[2Jy                   |
      | takes the NUL and the terminal control bytes out of a script                     | -␀<U+001B>[0m                    |
      | removes a script with a terminal control byte                                    | -run <U+001B>[8mevil             |
      | puts a script in the place of an image                                           | +run                             |
      | renames a file whose name held a terminal control byte                           | rename to a.ts                   |
      | renames a file whose name held the C1 control NEL, U+0085                        | rename to a.ts                   |
      | removes a file whose name holds the C1 control NEL, U+0085                       | -run evil                        |

  Scenario Outline: the writer stops with a named line when <program> fails
    When the input of a review is written for a pull request that "<situation>"
    Then the writer stops with the one line "<line>", no traceback and no byte of the program that failed

    Examples:
      | program | situation                            | line                                        |
      | GitHub  | has files GitHub fails to list       | CI_REVIEW_GH_FAILED: gh exited 1            |
      | git     | has a head its repository has lost   | CI_REVIEW_GIT_FAILED: git exited 128        |

  Scenario Outline: the input of a review is not written for a pull request that <situation>
    A verdict on a head is one of its merge into the default branch. A pull request sent to another branch has another
    diff, and the verdict on that diff would stay good for the head once the pull request is sent back to the default one.
    When the input of a review is written for a pull request that "<situation>"
    Then the writer of the input fails with "<refusal>"

    Examples:
      | situation                                           | refusal                                                                                 |
      | has another head than the one asked for             | the head of the pull request is not, or no longer, the commit this review was asked for |
      | moves its head while the diff is written            | the head of the pull request is not, or no longer, the commit this review was asked for |
      | goes to another branch than the default one         | the pull request does not go, or no longer goes, to the default branch                  |
      | goes to a branch whose name holds the space U+00A0  | the pull request does not go, or no longer goes, to the default branch                  |
      | is sent to another branch while the diff is written | the pull request does not go, or no longer goes, to the default branch                  |
      | is named by something else than a number            | PR is not a number or HEAD_SHA is not a commit                                          |

  Scenario Outline: one session of "<file>" answers for each part, and the review is that of all of them
    Then "<file>" gives each part to one session and publishes when they all answered

    Examples:
      | file                       |
      | claude-review.yml          |
      | claude-security-review.yml |

  Scenario Outline: a copy of "<file>" <kind> is refused by the rule of the parts
    Then a copy of "<file>" <kind> is refused by the rule of the parts

    Examples:
      | file                       | kind                                                             |
      | claude-review.yml          | whose writer of the input is given the token of the subscription |
      | claude-security-review.yml | whose writer of the input is given the token of the subscription |
      | claude-review.yml          | that writes the diff with commands of its own                    |
      | claude-security-review.yml | that writes the diff with commands of its own                    |
      | claude-review.yml          | whose sessions start on an input that was refused                |
      | claude-security-review.yml | whose sessions start on an input that was refused                |
      | claude-review.yml          | that reviews the first part alone                                |
      | claude-security-review.yml | that reviews the first part alone                                |
      | claude-review.yml          | that stops the other sessions when one fails                     |
      | claude-security-review.yml | that stops the other sessions when one fails                     |
      | claude-review.yml          | whose sessions all take the first part                           |
      | claude-security-review.yml | whose sessions all take the first part                           |
      | claude-review.yml          | whose model does not wait for its part                           |
      | claude-security-review.yml | whose model does not wait for its part                           |
      | claude-review.yml          | whose answers all have one name                                  |
      | claude-security-review.yml | whose answers all have one name                                  |
      | claude-review.yml          | whose session is a success without an answer                     |
      | claude-security-review.yml | whose session is a success without an answer                     |
      | claude-review.yml          | whose session without an answer hands nothing over               |
      | claude-security-review.yml | whose session without an answer hands nothing over               |
      | claude-review.yml          | whose session started again takes the place of the one before    |
      | claude-security-review.yml | whose session started again takes the place of the one before    |
      | claude-review.yml          | that publishes the answers another input had                     |
      | claude-security-review.yml | that publishes the answers another input had                     |
      | claude-review.yml          | whose publisher waits for every session to succeed               |
      | claude-security-review.yml | whose publisher waits for every session to succeed               |
      | claude-review.yml          | that says nothing of an input that could not be written          |
      | claude-security-review.yml | that says nothing of an input that could not be written          |
      | claude-review.yml          | that does not tell its publisher how the input ended             |
      | claude-security-review.yml | that does not tell its publisher how the input ended             |
      | claude-review.yml          | that does not tell its publisher how the sessions ended          |
      | claude-security-review.yml | that does not tell its publisher how the sessions ended          |
      | claude-security-review.yml | that posts a review its sessions had no token for                |
      | claude-review.yml          | that does not tell its publisher that something was cut          |
      | claude-security-review.yml | that does not tell its publisher that something was cut          |
      | claude-review.yml          | that does not tell its publisher what was cut                    |
      | claude-security-review.yml | that does not tell its publisher what was cut                    |
      | claude-review.yml          | whose writer does not hand on what was cut                       |
      | claude-security-review.yml | whose writer does not hand on what was cut                       |
      | claude-review.yml          | that tells its publisher of one part                             |
      | claude-security-review.yml | that tells its publisher of one part                             |

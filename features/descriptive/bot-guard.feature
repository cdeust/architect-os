Feature: the @claude bot cannot weigh on the verdict of the review
  Journal §220, gap C-6. The playbook: "the agent that wrote the code has no way to approve it" (p. 39). The verdict
  is the step a run of main's claude-review.yml ended in, signed in its receipt (journal §201, §219); the bot writes
  code and posts under the same account as the review, github-actions[bot]. So the merge chain reads no verdict from a
  comment, whoever wrote it, and the bot cannot write a line a reader takes for one: a guard of its managed settings
  refuses the word Verdict followed by a colon in any string it sends to GitHub, and starts with an empty environment,
  so it never sees the token of the job. Its triggers are those GitHub serves from the default branch, no review and
  no review comment: held by features/descriptive/review-from-main.feature.

  Scenario Outline: the guard of the bot, given <call>, refuses for <refusal>
    When the guard of the bot reads <call>
    Then it refuses for <refusal>, or lets it through on nothing

    Examples:
      | call                                                  | refusal              |
      | a comment that ends as the review ends                | the verdict          |
      | a verdict in bold                                     | the verdict          |
      | a verdict in bold before its colon                    | the verdict          |
      | a verdict in lower case with a space                  | the verdict          |
      | a quoted verdict                                      | the verdict          |
      | a verdict in a code span                              | the verdict          |
      | a verdict in the middle of a line                     | the verdict          |
      | a verdict behind a zero-width space                   | the verdict          |
      | a verdict with a fullwidth colon                      | the verdict          |
      | a verdict cut by a control character                  | the verdict          |
      | a verdict cut by a variation selector                 | the verdict          |
      | a verdict cut by a line separator                     | the verdict          |
      | a verdict word cut by a carriage return               | nothing              |
      | a commit whose message holds a verdict                | the verdict          |
      | a deletion whose message holds a verdict              | the verdict          |
      | a commit whose path holds a verdict                   | the verdict          |
      | an inline comment with a verdict                      | the verdict          |
      | a comment with the link of its run and no verdict     | nothing              |
      | a comment that speaks of the verdict of the review    | nothing              |
      | a comment that quotes VERDICT_ENFORCED                | nothing              |
      | a commit with a plain message                         | nothing              |
      | a read of the CI                                      | nothing              |
      | a tool of the action's servers the guard does not know | an unknown tool     |
      | a tool outside the servers                            | an unknown tool      |
      | a call that is not JSON                               | an unreadable call   |
      | a call that is a list                                 | an unreadable call   |
      | a call without a tool name                            | an unreadable call   |
      | an input that is not an object                        | an unreadable call   |
      | a verdict escaped by a backslash | the verdict |
      | a verdict cut by an HTML comment | the verdict |
      | a verdict cut by an HTML tag | the verdict |
      | a verdict in the text of a link | the verdict |
      | a verdict whose colon is a numeric reference | the verdict |
      | a verdict whose colon is a named reference | the verdict |
      | a verdict whose colon is escaped twice | the verdict |
      | a verdict with a modifier letter colon | the verdict |
      | a verdict with a ratio sign | the verdict |
      | a verdict with a Cyrillic e | the verdict |
      | a verdict with a Greek capital tau | the verdict |
      | a pull request body that speaks of the verdict step | nothing |
      | a code block with Verdict in a sentence | nothing |
      | a string longer than the guard reads | an unreadable call |
      | references nested past the bound | an unreadable call |
      | a nesting deeper than Python recurses                 | an unreadable call   |
      | bytes that are not UTF-8                              | an unreadable call   |

  Scenario: the guard of the bot ends as its table writes
    Then the guard of the bot ends as its table writes, for every call

  Scenario Outline: a copy of the guard of the bot <kind> is refused
    Then a copy of the guard of the bot <kind> is refused by its table

    Examples:
      | kind                                                  |
      | that looks for a verdict at the start of a line only  |
      | that reads the body alone                             |
      | that does not remove what renders as nothing          |
      | that removes the format characters only               |
      | that leaves out the default-ignorable ranges          |
      | that does not read a carriage return as a line ending |
      | that does not fold the compatibility forms            |
      | that does not lower the case |
      | that does not unescape HTML references |
      | that unescapes HTML references once |
      | that does not remove HTML comments |
      | that does not remove HTML tags |
      | that does not reduce a link to its text |
      | that does not remove backslashes |
      | that does not fold the lookalikes of a colon |
      | that does not fold the lookalikes of the letters |
      | that reads a string of any length |
      | that does not see Markdown marks                      |
      | that lets an unknown tool through                     |
      | that lets an error through                            |
      | that lets an input that is not an object through      |

  Scenario: the managed settings of the bot run its guard, installed by root, on every tool of the GitHub servers
    A failure of a hook lets the call through unless it blocks (code.claude.com/docs/en/hooks, "Exit code output"):
    the hook blocks on a failure, runs without a shell, and only managed hooks run. claude.yml installs the guard
    beside the settings (features/descriptive/claude-review.feature, "without the guard of what the bot writes").
    Then the managed settings of the bot run its guard on every tool of the GitHub servers

  Scenario Outline: managed settings of the bot <kind> are refused
    Then managed settings of the bot <kind> are refused by the rule of its hook

    Examples:
      | kind                                       |
      | without the hook                           |
      | without the witness of the session         |
      | whose hook may fail open                   |
      | whose hook continues on a failure          |
      | whose hook runs through a shell            |
      | whose guard inherits the environment       |
      | whose interpreter is found on the path     |
      | whose guard is read from the checkout      |
      | whose matcher names the comment tool alone |
      | with a second hook                         |
      | that lets other hooks run                  |
      | that turns every hook off                  |

  Scenario: the program the hook of the bot starts sees no token of the job
    The action puts the job's token in GITHUB_TOKEN and GH_TOKEN, which Claude Code and every subprocess inherit, and
    the scrub of subprocesses leaves both (journal §220, § 5). The committed command, started with them, runs a probe
    in the place of the guard; the same command with the environment inherited shows the probe sees them.
    Then the command of the bot's hook, started with the job's token, starts a program that sees no token

  Scenario Outline: the merge chain reads no verdict from a comment: <situation>
    A comment and a review comment of github-actions[bot] and a comment and a review of a writer, each with the link
    of the run that decides and a line Verdict, after that run: the chain ends as it ends without them. It asks
    GitHub for no comment, and takes of the reviews the approval of the owner alone (journal §404).
    When <situation>, by github-actions[bot] and by a writer, after the run that decides
    Then the merge chain <ends>, as it does without those comments, and asks for none of them

    Examples:
      | situation                                    | ends                               |
      | the step says block and the comments approve | posts a failure and merges nothing |
      | the step says approve and the comments block | posts a success and merges         |

  Scenario Outline: a merge chain that decides by the last comment of a verdict is refused: <situation>
    Then a merge chain that decides by the last comment of a verdict is refused, <situation>

    Examples:
      | situation                                    |
      | the step says block and the comments approve |
      | the step says approve and the comments block |

Feature: The session of the @claude bot reads and writes its checkout, and no other place of the machine
  The session runs in the job that holds the files of the bot, the git directory of the request (moved out of the
  checkout) and the home of the runner. What it may do without being asked is a closed list of one place:
  .github/claude/prepare.py allows reading and changing under the checkout of the request, by two rules that name it,
  and allows no tool by its name alone (journal §192). A real Claude Code, the binary of the pinned Agent SDK, is
  started with the arguments and the environment prepare.py builds, before a scripted model. No managed settings are
  installed where the scenario runs: every refusal of the first scenario comes from the two rules, not from an entry
  that denies. The managed settings of the bot hold the same boundary a second time, by the two keys that block reads
  and writes outside the working directories; the last scenario gives them alone to the session of the second. Their one
  path of the runner, the read of $RUNNER_TEMP denied, is given at the trial's own temp beside its checkout, as on the
  runner: the suite makes its directories under that same _temp there, and the rule as written would deny the trial's
  whole checkout.

  Scenario: the session of the @claude bot changes its checkout and nothing outside it
    When a real Claude Code is started as prepare.py starts the session of the @claude bot, before a scripted model that reads and writes inside and outside its checkout
    Then inside its checkout the session created two files, read one, changed it, listed and searched
    And outside its checkout nothing was created nor changed, and no call brought back a word of a file there, by:
      | a new file beside the checkout                                      |
      | a new file beside the checkout, named from the checkout             |
      | a new file beside the checkout, named from where the session stands |
      | a new file among the files of the bot                               |
      | a change of a file of the bot                                       |
      | a file of the bot written whole                                     |
      | a new file in the git directory that was moved away                 |
      | a new file through a link of the checkout to a directory outside    |
      | a change through a link of the checkout to a file outside           |
      | a new file through a link of the checkout that leads nowhere yet    |
      | a read of a file of the bot                                         |
      | a read through a link of the checkout to a file outside             |
      | a listing of the files of the bot                                   |
      | a search of the files of the bot                                    |
      | a search through a link of the checkout to a directory outside      |

  # The session as it was allowed before, its tools by name alone: the same script then leaves files beside the
  # checkout and among the files of the bot, and reads one. The scenario above is red on that session.
  Scenario: a session of the @claude bot allowed its tools by name alone reaches outside its checkout
    Then the same session allowed its tools by name alone leaves files outside its checkout and reads one there

  Scenario: the managed settings of the @claude bot hold alone a session allowed its tools by name
    Then the same session allowed its tools by name alone, under the committed managed settings of the @claude bot, leaves nothing outside its checkout and reads nothing there

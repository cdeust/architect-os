Feature: The git of the @claude bot is the closed git of the host, and its record trusts no git directory a session could reach
  .github/claude/request.py starts git four times: to check the name of a branch, to fetch the target of a request
  (mode `fetch`, in the job of the request; features/descriptive/claude-bot-request.feature), to record what the
  session changed in its checkout (mode `record`, in the job of the model, after the session) and to push that as one
  commit (mode `publish`). Each is given what precedes its subcommand and its whole environment from
  packages/sandbox/git-closed.json, through the one Python reader of that file (tools/test-gate/with-tree-lock.py),
  both checked out with the files of the bot: no configuration of the machine, no hook, no filter, no file monitor.
  The record is given a store and an index made after the session ended; of the store of the fetch, the model job
  unpacks the objects alone, and the record reads them as an alternate. The scenarios put a whole git directory in
  that place, with what a session could have left in one, and the record follows none of it. The session cannot write
  outside its checkout (features/integration/claude-bot-checkout.feature); this is the second barrier, played here as
  if it could (journal §192).

  Scenario: a checkout the session did not touch records an empty patch
    When the record of the @claude bot is taken of a checkout the session did not touch
    Then the patch of the record is empty

  # A change, a deletion, a new binary file in a new directory, a mode, a tracked file that an ignore file names; a new
  # file an ignore file names is left out. The publisher then applies the patch in a store of its own and pushes one
  # commit to a repository that stands for the forge.
  Scenario: the edits of a session are recorded whole and pushed as one commit
    When the record of the @claude bot is taken of a checkout the session edited
    Then the patch of the record names each file the session changed and no other
    And the publisher of the @claude bot, given that patch, pushes one commit whose files are those of the checkout

  Scenario Outline: the record of the @claude bot runs nothing it was left by <left>
    When the record of the @claude bot is taken of an edited checkout beside <left>
    Then no command was run for it, and the patch holds the edit

    Examples:
      | left                                                                                       |
      | a configuration in the home of the runner that names a file monitor and a filter           |
      | a configuration of the git directory of the request that names a file monitor and a filter |
      | hooks in the git directory of the request                                                  |
      | a common directory of the git directory of the request that leads into the checkout       |
      | a git directory at the root of the checkout                                                |

  # The record as it could be written again: each copy runs the command the files above name.
  Scenario Outline: a record of the @claude bot <weaker> is caught
    Then a record of the @claude bot <weaker> runs the command it was left

    Examples:
      | weaker                                                                             |
      | that reads the git directory of the request as its own                             |
      | that starts git with the environment of the runner and no option of the closed git |

  # What the record cannot record as it is, it refuses before git enters it: a nested repository would become a link
  # to a commit nobody has, and the attributes of the revision are not read, so a checkout they converted would come
  # out changed whole.
  Scenario Outline: the record of the @claude bot refuses <checkout>
    When the record of the @claude bot is asked of <checkout>
    Then the record fails with its reason, writes no patch and runs no command it was left

    Examples:
      | checkout                                                  |
      | a nested repository left in the checkout                  |
      | a nested repository without a commit left in the checkout |
      | a link named .git left below the root of the checkout     |
      | a file named .git left below the root of the checkout     |
      | a revision that holds an attributes file                  |

  Scenario: the record of the @claude bot refuses a revision that records a nested repository
    Then a revision that records a nested repository is refused by the record of the @claude bot

  # One source, by behaviour: a second valid file beside the script changes what its git is given; a file its reader
  # refuses, or that names what a call sets for itself, starts no git.
  Scenario: the git of the @claude bot is the one the closed git file describes
    Then the git of the @claude bot is given the options and the variables of the committed closed git file, and those of a second file beside a second file

  Scenario Outline: beside a closed git file <copy> the @claude bot starts no git
    Then beside a closed git file <copy> the record and the push of the @claude bot start no git and say why

    Examples:
      | copy                                                |
      | that is not JSON                                    |
      | without its options                                 |
      | that names the variable the record sets for itself  |
      | that names a variable the publisher sets for itself |
      | whose reader is not among the files of the bot      |

  Scenario: request.py of the @claude bot starts no program of its own
    Then request.py of the @claude bot starts no program but through its closed git and its guard

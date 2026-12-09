Feature: The target of a request reaches the job that holds the token of the bot as data, never by a checkout
  The job of .github/workflows/claude.yml that names the subscription token checks out nothing of a request: a commit
  a pull request wrote is fetched by another job, which holds no credential of the model, and handed on as one
  archive (.github/claude/request.py, modes `fetch` and `unpack`; journal §192, after journal §201, § 6). The fetch
  is given the closed git of the host, so nothing of the commit nor of the runner is run, and it writes the files of
  the commit as they are: what the record then compares. The model job unpacks the archive by a closed list of what a
  member may be, since the names in it are those of a pull request. The archive is a tar because an artifact keeps
  neither the mode of a file nor a hidden file. What the session may reach once the target is unpacked is held by its
  own rules (features/integration/claude-bot-checkout.feature); the files Claude Code would load by their name travel
  like any other, and the session is started with no setting source of its directory
  (features/descriptive/claude-bot.feature).

  Scenario: a target fetched by one job and unpacked by the other is the commit, file for file, and records an empty patch
    When the target of a request to the @claude bot is fetched by one job and unpacked by the other
    Then the model job holds every file of the target with its mode, its bytes and its links as links, the objects of the fetch and the comments of the owner, and no git directory
    And the record of that target, which no session touched, is an empty patch

  Scenario: what a session changed in an unpacked target is recorded, and nothing else
    When the target of a request to the @claude bot is fetched by one job and unpacked by the other
    Then the record of that target, once a session changed a file, a mode and a link of it, names those and no other

  Scenario: the fetch of the @claude bot runs nothing a configuration of the runner names
    When the target of a request to the @claude bot is fetched on a runner whose home names a file monitor and a filter for every file
    Then the fetch ran no command it was left, and its archive is written

  # What the record could not record against is refused where it is fetched, before any session is paid for.
  Scenario Outline: the fetch of the @claude bot refuses a target <target>
    Then the fetch of a target <target> is refused, and no archive is written

    Examples:
      | target                           |
      | that holds an attributes file    |
      | that records a nested repository |

  Scenario Outline: the model job of the @claude bot refuses an archive <archive>
    When the model job of the @claude bot is given an archive <archive>
    Then it stops with the fixed reason of the archive, and nothing is written outside its three places

    Examples:
      | archive                                                |
      | with a member above its root                           |
      | with a member at an absolute path                      |
      | with a member among the files of the bot               |
      | with a file under a link of the target that leads out  |
      | with a name that comes twice, a link then a file       |
      | with a hard link                                       |
      | with a named pipe                                      |
      | with a device                                          |
      | with a link among the objects                          |
      | with a link in place of the files of the target        |
      | with a directory in place of the comments of the owner |
      | without the objects                                    |
      | that is not a tar                                      |

  Scenario: the model job of the @claude bot unpacks into places it makes itself
    Then the model job of the @claude bot refuses an archive whose places exist already

  # The unpacker as it could be written again: each copy writes a file outside the places of the model job.
  Scenario Outline: an unpacker of the @claude bot <weaker> is caught
    Then an unpacker of the @claude bot <weaker> writes outside its places

    Examples:
      | weaker                                                     |
      | that does not ask what a member stands under               |
      | that lets a name come twice and follows what stands there  |

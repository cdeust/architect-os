Feature: the hosted part of deploy, status and rollback
  Journal §422, brick `deploy-rollback` (the playbook, "CI/CD integration and deployment"). tools/release decides and
  changes (tools/release/features). Here: what each job of release.yml may do, which jobs run for a plan, and the
  script that downloads a version as a user does. Nothing here reaches GitHub. The conditions of the jobs are evaluated
  by this machine as GitHub documents them; a hosted run is what proves them there.

  Scenario: what each job may do
    One job waits for the owner, and does nothing else. One job changes what is live, one change at a time.
    Then the workflow of the releases and the one that tries a version keep their rules

  Scenario Outline: a copy of <file> <change> is refused
    Then a copy of the release workflow "<file>" <change> is refused

    Examples:
      | file            | change                                                      |
      | release.yml     | that runs on another branch                                 |
      | release.yml     | started by a push too                                       |
      | release.yml     | that deploys each week                                      |
      | release.yml     | that rehearses on users                                     |
      | release.yml     | that asks nobody before production                          |
      | release.yml     | that changes production in the job that waits               |
      | release.yml     | whose rollback waits behind a deployment nobody approved    |
      | release.yml     | that drops a change that waits                              |
      | release.yml     | whose plan may write                                        |
      | release.yml     | whose publication looks for the archives of its own attempt |
      | release.yml     | that applies something else than the plan                   |
      | release.yml     | that holds a secret                                         |
      | release-try.yml | that runs on another branch                                 |
      | release-try.yml | started by a push too                                       |
      | release-try.yml | that gives a token to the program it tries                  |
      | release-try.yml | that tries a version with a right to write                  |

  Scenario Outline: <case>: the jobs that run
    Then for the plan "<plan>" the jobs that run are "<jobs>"

    Examples:
      | case                                    | plan                          | jobs                         |
      | staging takes a new version             | build 3, try 3, change 3      | plan build publish try apply |
      | staging takes a version already built   | try 3, change 3               | plan try apply               |
      | production takes what staging runs      | try 3, authorise, change 3    | plan try authorise apply     |
      | a rollback waits for nothing            | change 2, check 2             | plan apply check             |
      | a rehearsal goes back and forward again | change 2, change 3, check 2 3 | plan apply check             |
      | a status installs what is live          | check 3                       | plan check                   |
      | nothing is due                          |                               | plan                         |

  Scenario Outline: <failing> fails: nothing that depends on it runs
    Then for the plan "<plan>" with <failing> in failure the jobs that run are "<jobs>"

    Examples:
      | failing   | plan                       | jobs                   |
      | plan      | build 3, try 3, change 3   | plan                   |
      | plan      | change 2, check 2          | plan                   |
      | build     | build 3, try 3, change 3   | plan build             |
      | publish   | build 3, try 3, change 3   | plan build publish     |
      | try       | build 3, try 3, change 3   | plan build publish try |
      | try       | try 3, authorise, change 3 | plan try               |
      | authorise | try 3, authorise, change 3 | plan try authorise     |
      | apply     | change 2, check 2          | plan apply             |

  Scenario Outline: a version is published once, for no user yet, beside <before>
    Given a version to publish, where there is <before>
    When the run publishes it
    Then it is one release with every file, that no user is sent to, and nothing else has moved

    Examples:
      | before                                                     |
      | nothing                                                    |
      | a release of another tag of this run, on the second page   |
      | a draft of another run for the same tag                    |
      | a draft of a run whose number begins with that of this one |
      | a draft without a word for the same tag                    |

  Scenario Outline: the answer about <call> is lost, which GitHub <did>: the job that starts again publishes one release
    What a lost attempt left is a draft that may not hold every file, or the release itself (docs/design/journal/445.md).
    Given a version to publish, where there is <before>
    And GitHub does not answer about <call>, which it <did>
    When the job is lost, and the run publishes it again
    Then it is <what>

    Examples:
      | before                 | call            | did           | what                                                 |
      | nothing                | the list        | did not do    | one release with every file, that no user is sent to |
      | nothing                | the draft       | did           | one release with every file, that no user is sent to |
      | nothing                | the draft       | did a part of | one release with every file, that no user is sent to |
      | nothing                | the draft       | did not do    | one release with every file, that no user is sent to |
      | nothing                | the publication | did           | the release that the attempt before published        |
      | nothing                | the publication | did not do    | one release with every file, that no user is sent to |
      | two drafts of this run | the deletion    | did           | one release with every file, that no user is sent to |
      | two drafts of this run | the deletion    | did not do    | one release with every file, that no user is sent to |

  Scenario Outline: GitHub does not list yet the draft that it has just made, beside <before>: that is no answer
    Given a version to publish, where there is <before>
    And GitHub does not list yet what was just made
    When the job is lost, and the run publishes it again
    Then it is one release with every file, that no user is sent to, and nothing else has moved

    Examples:
      | before                                  |
      | nothing                                 |
      | a draft of another run for the same tag |

  Scenario: a run whose version is published does nothing more
    Given a version to publish, where there is the release of this run
    When the run publishes it
    Then it is left as it is, with the words "v0.1.0-alpha.3 was published by an earlier attempt of this run"

  Scenario: a tag that another run took is refused before anything is made
    Given a version to publish, where there is the release of another run for the same tag
    When the run publishes it
    Then the job is red and nothing is made: "v0.1.0-alpha.3 is the release of another run"

  Scenario Outline: a refusal of <call> is red, and starts nothing again
    Given a version to publish, where there is two drafts of this run
    And the release is refused <call>
    When the run publishes it
    Then the job is red for what GitHub refused, and it does not start again

    Examples:
      | call            |
      | the list        |
      | the deletion    |
      | the draft       |
      | the publication |

  Scenario: a version is downloaded as a user does
    Given a published version whose archive is "the program" and whose digest is of "the program"
    When the script downloads it with "<tag> linux-x64 <directory>"
    Then it prints where the archive is, taken from its public address without a credential

  Scenario: an archive that is not the one published is refused
    Given a published version whose archive is "another program" and whose digest is of "the program"
    When the script downloads it with "<tag> linux-x64 <directory>"
    Then it refuses with "the archive is not the one that was published"

  Scenario Outline: the script refuses <case> before it downloads
    Given a published version whose archive is "the program" and whose digest is of "<signed>"
    When the script downloads it with "<operands>"
    Then it refuses with "<message>"
    And it downloads nothing

    Examples:
      | case                         | signed      | operands                      | message                                                                                   |
      | a version without an archive |             | <tag> linux-x64 <directory>   | no archive for this target                                                                |
      | another system               | the program | <tag> windows-x64 <directory> | unsupported target                                                                        |
      | a relative directory         | the program | <tag> linux-x64 download      | use an absolute directory                                                                 |
      | a missing operand            | the program | <tag> linux-x64               | usage: sh scripts/fetch-preview-version <tag> darwin-arm64\|linux-x64 /absolute/directory |

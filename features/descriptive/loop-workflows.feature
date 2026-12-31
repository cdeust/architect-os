Feature: the loop on GitHub is entered by a file that holds nothing and decided by one from the default branch
  The push of `step/<name>` runs loop-entry.yml, a file of the pushed branch: it holds no permission, no secret and no
  action, and only completes. Its completion runs loop-stage.yml, which GitHub serves from the default branch. The decision job,
  guarded by the push of this repository, which checks out the default branch, may read the contents and the pull
  requests and write a check, and runs `npm run loop -- decide` (docs/design/journal/336.md). The entry declares no
  concurrency: a group would let a later push cancel the entry of a merge, and the stage it would have asked for.

  # expected because: journal §336, the entry is the one file of the loop the branch writes, so it holds nothing a
  # branch could use; the stage believes only the head of the run, from the default branch, with the least privilege
  # journal 420: the two jobs that start sessions are the only ones in the environment that holds the owner's
  # subscription token. Only the dedicated OpenAI jobs may exchange an identity token on main.
  # Each publisher requires the selected job to succeed and the other to be skipped.
  Scenario: only a complete stage decision reaches the two jobs that hold the subscription
    Then the loop accepts the step entry alone and gives the subscription to its two model jobs

  Scenario Outline: an entry of the loop <kind> is refused
    Then a copy of the entry of the loop <kind> is refused

    Examples:
      | kind                     |
      | with a permission        |
      | that names a secret      |
      | with a checkout          |
      | that cancels an entry    |
      | in a concurrency group   |
      | with a limit of time     |
      | on every branch          |
      | on a pull request target |

  Scenario Outline: a stage of the loop <kind> is refused
    Then a copy of the stage of the loop <kind> is refused

    Examples:
      | kind                                |
      | with a shared OpenAI key |
      | whose decision ignores the entry on failure |
      | whose decision loads an untrusted action |
      | whose decision exposes the account to every step |
      | whose decision disables the global namespace policy for OpenAI |
      | whose decision treats an unknown provider as Claude |
      | whose decision substitutes Claude for the selected provider |
      | without its workspace build         |
      | without the occupancy check         |
      | without the reservation             |
      | with a substituted graph            |
      | with an unpinned reader             |
      | with a recycled attempt             |
      | without producer verification       |
      | with a moving generation head       |
      | with a different artifact           |
      | without a verified file digest      |
      | with the app key during generation  |
      | that exports the reporting head     |
      | that replaces the original base     |
      | that confuses the two digests       |
      | that exports the unparsed branch    |
      | that disconnects the decision       |
      | that writes the contents            |
      | that writes the pull requests       |
      | that asks for an identity token     |
      | that names a secret                 |
      | that checks out the head            |
      | that runs the code of the repository that calls it |
      | whose Build runs the launcher of a branch |
      | that a target calls without naming a launcher |
      | whose decision reads a target nothing placed |
      | whose Build does not name the launcher it places a target for |
      | whose preparation of a target holds the subscription |
      | whose preparation of a target is told the token of its job |
      | whose preparation of a target enters an environment |
      | whose preparation of a target can write its repository |
      | that installs a target in the job that holds the subscription |
      | that builds a target whose preparation failed |
      | whose Build takes the environment of no digest |
      | that hides the launcher from the delivery of a Build |
      | that hides the launcher from the delivery of a Spec |
      | that keeps the credentials          |
      | that runs another command           |
      | without the guard of the repository |
      | without the guard of the push       |
      | waiting for another workflow        |
      | that hides main from history        |
      | with an undecided stage             |
      | that publishes an unverified Build  |
      | that reuses a Build attempt         |
      | that skips the delivery of a Build started again |
      | that uploads the whole Build workspace |
      | whose refused Build is not kept |
      | whose Build has the whole time of its job |
      | whose Build is not kept when its run is cancelled |
      | that selects a different Build workflow |
      | whose generation is outside the environment of the subscription |
      | whose build is outside the environment of the subscription |
      | whose decision holds the subscription |
      | whose generation asks for an identity token |
      | whose generation has no sandbox for its sessions |
      | whose OpenAI Spec takes a Claude secret |
      | whose OpenAI Build takes a stored key |
      | whose OpenAI Spec can run for another provider |
      | whose OpenAI Build weakens main |
      | whose OpenAI Spec lacks the protected environment |
      | whose OpenAI Build has no identity |
      | whose OpenAI Build weakens the global namespace policy |
      | whose OpenAI Build uses the head checkout |
      | whose OpenAI Build takes the wrong account |
      | whose OpenAI Spec lacks a trusted attempt |
      | whose OpenAI Spec can restore a cache |
      | whose OpenAI Build runner can publish |
      | that publishes a failed OpenAI Build |
      | that publishes both Spec producers |
      | that substitutes a Claude digest for OpenAI |
      | that substitutes a Claude artifact for OpenAI |
      | whose reservation lacks the grant declaration |
      | whose reservation checks the wrong OpenAI identity |
      | whose reservation requests an identity token |
      | on a run of main |
      | that groups two branches |
      | that cancels a running stage |

  # expected because: the rules of every workflow of the repository (features/descriptive/workflows.feature), for the
  # two files of the loop, kept here so that the list of the gate does not grow past its file
  Scenario Outline: workflow <file> of the loop pins its actions, installs without scripts and checks out without credentials
    Given the committed workflow "<file>"
    Then every action it uses is pinned by a commit SHA
    And every npm ci in it has --ignore-scripts
    And every checkout in it has persist-credentials false

    Examples:
      | file           |
      | loop-entry.yml |
      | loop-stage.yml |
      | openai-qualification.yml |

  Scenario: the stage of the loop admits its own project commands
    Given the committed workflow "loop-stage.yml"
    Then each hosted package job provisions its root before setup and admits its project commands

  Scenario: the owner qualification admits each command from main
    Given the committed workflow "openai-qualification.yml"
    Then each hosted package job provisions its root before setup and admits its project commands

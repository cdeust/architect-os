Feature: Publish a restored Build with the proof of another job in this attempt
  Scenario: Bind the successful Build to the current launcher, attempt and committed target
    Then every hosted publication binding is required
    And the forge attests only the completed Build naming this run, attempt and launcher commit

  # expected because: journal §510, the launcher delivers the Build of the repository that called it, never another one
  Scenario: Bind the Build of another repository to its own branch, workflow, application and jobs
    Then a Build of another repository is bound to the branch and the workflow of that repository
    And the forge of another repository attests the Build under the job that calls the launcher

  Scenario Outline: The Build of another repository is delivered by the description placed for its job, and by no other
    Given a delivery command over a throwaway repository, the commit "h1" ahead of the destination at "p0"
    Then the delivery of a Build of another repository, whose receipt names "<named>", stops for "<reason>"

    Examples:
      | named                               | reason                                    |
      | the description beside the launcher | la cible n'est pas celle du reçu d'admission |
      | the description of the launcher     | reçu d'admission absent ou refusé         |

  Scenario: Only the App token reaches git
    Given a delivery command over a throwaway repository, the commit "h1" ahead of the destination at "p0"
    And the git of the delivery command records the configuration its environment gives it
    Then hosted delivery with "green jobs" leaves "published"
    And every fetch and push of the git of the delivery command received the configuration of the token "application" for the https address of its target, entry by entry

  # Every case is the second attempt of a run whose first one built: GitHub started its failed jobs again. The body of
  # the pull request names the attempt that built, so a job started again finds the pull request it had already opened.
  Scenario Outline: Keep the real trial and PR behind the App, the checked commit and the live gate
    Given a delivery command over a throwaway repository, the commit "h1" ahead of the destination at "p0"
    Then hosted delivery with "<case>" leaves "<effect>"

    Examples:
      | case                          | effect    |
      | accepted after a refused pass | published |
      | other start                   | refused   |
      | previous failed trial         | published |
      | occupied work branch  | stopped   |
      | ready response        | stopped   |
      | occupied trial        | trial     |
      | trial of the job before | published |
      | green jobs            | waited    |
      | no admission          | refused   |
      | broken launcher       | refused   |
      | broken configuration  | refused   |
      | external receipt      | refused   |
      | missing receipt       | refused   |
      | operator target       | refused   |
      | wrong application     | refused   |
      | no gate declared      | published |
      | an append-only file rewritten | trial |
      | no CI                 | refused   |
      | stale receipt         | refused   |
      | other approved SHA    | refused   |
      | other parent          | refused   |
      | other build           | refused   |
      | moved main            | refused   |
      | reverted step         | refused   |
      | moved main during CI  | trial     |
      | revert during CI      | trial     |
      | no run yet            | published |
      | no run yet, GitHub silent | published |
      | no run yet, branch late | published |
      | git silent at the end | published |
      | head late, main moved | published |
      | Build jobs unread at the end | published |
      | no Linux runner       | published |
      | no macOS runner       | published |
      | macOS still queued    | published |
      | Linux still running   | published |
      | stale run             | refused   |
      | stale Build           | refused   |
      | partial rerun         | trial     |
      | changed Build         | trial     |
      | red trial CI          | trial     |
      | cancelled trial       | trial     |

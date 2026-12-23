Feature: Publish a restored Build with the proof of another job in this attempt
  Scenario: Bind both successful jobs to the current launcher, attempt, Build and committed target
    Then every hosted publication binding is required
    And the forge attests only the two completed jobs naming this run, attempt and launcher commit

  Scenario: Only the App token reaches git
    Given a delivery command over a throwaway repository, the commit "h1" ahead of the destination at "p0"
    And the git of the delivery command records the configuration its environment gives it
    Then hosted delivery with "green jobs" leaves "published"
    And every fetch and push of the git of the delivery command received the configuration of the token "application" for the https address of its target, entry by entry

  Scenario Outline: Keep the real trial and PR behind the App, the checked commit and the live gate
    Given a delivery command over a throwaway repository, the commit "h1" ahead of the destination at "p0"
    Then hosted delivery with "<case>" leaves "<effect>"

    Examples:
      | case                               | effect    |
      | accepted after a refused pass      | published |
      | moved main                         | published |
      | moved main during CI               | published |
      | publisher run again                | published |
      | publisher run again, another trial | trial     |
      | rewritten main                     | refused   |
      | rewritten main during CI           | trial     |
      | main removed during CI             | trial     |
      | later build                        | refused   |
      | other start                        | refused   |
      | previous failed trial              | published |
      | occupied work branch               | stopped   |
      | ready response                     | stopped   |
      | occupied trial                     | trial     |
      | no admission                       | refused   |
      | broken launcher                    | refused   |
      | broken configuration               | refused   |
      | external receipt                   | refused   |
      | missing receipt                    | refused   |
      | operator target                    | refused   |
      | wrong application                  | refused   |
      | changed requirement                | refused   |
      | no CI                              | refused   |
      | stale receipt                      | refused   |
      | other approved SHA                 | refused   |
      | other parent                       | refused   |
      | other build                        | refused   |
      | reverted step                      | refused   |
      | revert during CI                   | trial     |
      | runner unavailable                 | trial     |
      | stale run                          | refused   |
      | stale gate                         | refused   |
      | partial rerun                      | trial     |
      | changed gate                       | trial     |
      | red trial CI                       | trial     |

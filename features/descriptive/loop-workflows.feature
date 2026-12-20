Feature: the loop on GitHub is entered by a file that holds nothing and decided by one from the default branch
  The push of `step/<name>` runs loop-entry.yml, a file of the pushed branch: it holds no permission, no secret and no
  action, and only completes. Its completion runs loop-stage.yml, which GitHub serves from the default branch. The decision job,
  guarded by the push of this repository, which checks out the default branch, may read the contents and the pull
  requests and write a check, and runs `npm run loop -- decide` (docs/design/journal/336.md). The entry declares no
  concurrency: a group would let a later push cancel the entry of a merge, and the stage it would have asked for.

  # expected because: journal §336, the entry is the one file of the loop the branch writes, so it holds nothing a
  # branch could use; the stage believes only the head of the run, from the default branch, with the least privilege
  Scenario: only a complete stage decision or a main integration can ask for the isolated exchange
    Then the loop accepts the step entry and the main gate and isolates the Spec identity check

  # §358. A changed loop-stage.yml. B merged before A's dispatch and C follows a green B.
  Scenario Outline: a successful main gate checks the running version unless its proof is visible
    Then the main identity filter with "<input>" reports "<result>"

    Examples:
      | input                 | result  |
      | gate B after A        | true    |
      | B still current       | true    |
      | C after verified B    | false   |
      | oldest proof first    | false   |
      | oldest proof last     | false   |
      | expired proof         | true    |
      | other version         | true    |
      | step run              | true    |
      | skipped identity      | true    |
      | failed identity       | true    |
      | failed blob read      | refused |
      | failed current read   | refused |
      | malformed blob        | refused |
      | failed history        | refused |
      | failed listing        | refused |
      | empty listing         | refused |
      | incomplete page       | refused |
      | failed attempt read   | refused |
      | wrong attempt         | refused |
      | empty jobs            | refused |
      | incomplete jobs       | refused |

  # GitHub keeps one pending run per group. The workflow contract above isolates each main SHA and conclusion.
  Scenario Outline: while A runs, a late green gate for old version B cannot displace current version C
    Then the loop accepts the step entry and the main gate and isolates the Spec identity check
    And the main identity filter with "<first>" reports "<one>"
    And the main identity filter with "<second>" reports "<two>"

    Examples:
      | first        | one   | second       | two   |
      | B superseded | false | C current    | true  |
      | C current    | true  | B superseded | false |

  Scenario Outline: an entry of the loop <kind> is refused
    Then a copy of the entry of the loop <kind> is refused

    Examples:
      | kind                     |
      | with a permission        |
      | that names a secret      |
      | with a checkout          |
      | that cancels an entry    |
      | in a concurrency group   |
      | on every branch          |
      | on a pull request target |

  Scenario Outline: a stage of the loop <kind> is refused
    Then a copy of the stage of the loop <kind> is refused

    Examples:
      | kind                                |
      | without its workspace build         |
      | without the occupancy check         |
      | without the reservation             |
      | with a recycled attempt             |
      | without producer verification       |
      | that drops failed costs             |
      | that uploads private files          |
      | that reuses a cost artifact         |
      | without independent identity        |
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
      | that keeps the credentials          |
      | that runs another command           |
      | without the guard of the repository |
      | without the guard of the push       |
      | waiting for another workflow        |
      | with a probe outside main           |
      | with a probe from another gate      |
      | without resolver merges             |
      | with write access to Actions        |
      | that loses the verified blob        |
      | that groups red and green gates     |
      | that drops a newer green gate       |
      | that cancels a running probe        |
      | that hides main from history        |
      | with unchecked workflow changes     |
      | with an undecided stage             |
      | with a shared identity              |
      | with an identity output             |
      | that publishes an unverified Build  |
      | that reuses a Build attempt         |
      | that uploads the whole Build workspace |
      | that selects a different Build workflow |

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

  Scenario: the stage of the loop admits its own project commands
    Given the committed workflow "loop-stage.yml"
    Then each hosted package job provisions its root before setup and admits its project commands

  # §350. Exercise the committed script with only jq and a simulated transport.
  Scenario Outline: no credential or provider response reaches the log or summary
    Then the Spec exchange with "<case>" ends at "<last>"

    Examples:
      | case          | last     |
      | configuration | none     |
      | oidc-error    | oidc     |
      | empty         | oidc     |
      | redirect      | oidc     |
      | denied        | exchange |
      | malformed     | exchange |
      | expired       | exchange |
      | missing       | exchange |
      | multiple      | exchange |
      | success       | exchange |

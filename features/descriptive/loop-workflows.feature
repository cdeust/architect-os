Feature: the loop on GitHub is entered by a file that holds nothing and decided by one from the default branch
  The push of `step/<name>` runs loop-entry.yml, a file of the pushed branch: it holds no permission, no secret and no
  action, and only completes. Its completion runs loop-stage.yml, which GitHub serves from the default branch: one job,
  guarded by the push of this repository, which checks out the default branch, may read the contents and the pull
  requests and write a check, and runs `npm run loop -- decide` (docs/design/journal/336.md).

  # expected because: journal §336, the entry is the one file of the loop the branch writes, so it holds nothing a
  # branch could use; the stage believes only the head of the run, from the default branch, with the least privilege
  Scenario: the entry holds nothing and the stage waits for it alone
    Then the entry of the loop holds no permission, no secret and no action, and the stage waits for it alone

  Scenario Outline: an entry of the loop <kind> is refused
    Then a copy of the entry of the loop <kind> is refused

    Examples:
      | kind                     |
      | with a permission        |
      | that names a secret      |
      | with a checkout          |
      | on every branch          |
      | on a pull request target |

  Scenario Outline: a stage of the loop <kind> is refused
    Then a copy of the stage of the loop <kind> is refused

    Examples:
      | kind                                |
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

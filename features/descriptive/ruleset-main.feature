Feature: The committed description of the ruleset of main
  docs/design/ruleset-main.json is the body that recreates the ruleset GitHub applies to `main`
  (docs/infrastructure.md, "How a pull request reaches main"): a pull request is required, its code owner approves the
  commits it merges (docs/design/journal/404.md), both jobs of the gate are required, and so is the verdict of the
  GitHub App (docs/design/journal/419.md), the branch is neither deleted nor rewritten, and no actor bypasses. The
  scenarios read the committed file, not the setting of the repository: a copy that weakens it is refused here, and a
  change of the setting itself is seen by whoever compares the two (same section).

  Scenario: the committed ruleset of main has no bypass and requires a pull request, the approval of the code owner, the gate and the verdict of the App
    Given the committed description of the ruleset of main
    Then it describes a ruleset that no actor bypasses and that requires a pull request, the approval of the code owner, the gate and the verdict of the App

  Scenario Outline: a ruleset of main <kind> is refused
    Given the committed description of the ruleset of main
    Then a description of the ruleset of main <kind> is refused with "<words>"

    Examples:
      | kind                                                     | words                                                                                                   |
      | that the administrator role always bypasses              | an actor may bypass the ruleset                                                                         |
      | that an app bypasses for pull requests                   | an actor may bypass the ruleset                                                                         |
      | without the pull request rule                            | no rule pull_request                                                                                    |
      | without the required checks                              | no rule required_status_checks                                                                          |
      | that does not require gate-linux                         | gate-linux is not a required check                                                                      |
      | that does not require gate-macos                         | gate-macos is not a required check                                                                      |
      | that does not require the verdict                        | the verdict of the App is not a required check                                                          |
      | that takes the verdict from any source                   | the verdict is taken from another source than its App                                                   |
      | that takes the verdict from GitHub Actions               | the verdict is taken from another source than its App                                                   |
      | that is disabled                                         | the ruleset is not enforced: disabled                                                                   |
      | that only evaluates                                      | the ruleset is not enforced: evaluate                                                                   |
      | that includes another branch only                        | refs/heads/main is not among the included refs                                                          |
      | that excludes main                                       | a ref is excluded from the ruleset                                                                      |
      | that excludes a pattern                                  | a ref is excluded from the ruleset                                                                      |
      | that lets main be deleted                                | no rule deletion                                                                                        |
      | that lets main be rewritten                              | no rule non_fast_forward                                                                                |
      | with an unknown key                                      | Unrecognized key: \"current_user_can_bypass\"                                                           |
      | with an unknown key in the pull request rule             | Unrecognized key: \"automatic\"                                                                         |
      | with a rule of an unknown type                           | rules.4.type: Invalid discriminator value                                                               |
      | without its bypass list                                  | bypass_actors: Invalid input: expected array                                                            |
      | that includes a pattern beside main                      | a ref other than refs/heads/main is included                                                            |
      | with a second rule of required checks that names none    | the rule required_status_checks is written 2 times                                                      |
      | with the deletion rule twice                             | the rule deletion is written 2 times                                                                    |
      | that requires a fourth check                             | a check other than the two jobs of the gate and the verdict is required                                 |
      | that takes a job of the gate from one app only           | rules.2.parameters.required_status_checks.0.integration_id is not the value decided on 22 December 2026 |
      | that does not require the checks when the ref is created | the checks are not required when the ref is created                                                     |
      | that allows the merge commit alone                       | the resolver merges by squash, which the ruleset does not allow                                         |
      | that requires no approval                                | a pull request merges without an approval                                                               |
      | that takes the approval of any account                   | the approval of the code owner is not required                                                          |
      | that keeps an approval after a push                      | an approval stands for commits pushed after it                                                          |
      | that requires another account to approve the last push   | the last push needs the approval of another account, which main does not have: nothing could merge      |
      | that requires two approvals                              | rules.3.parameters.required_approving_review_count is not the value decided on 22 December 2026         |
      | that requires a branch up to date                        | rules.2.parameters.strict_required_status_checks_policy is not the value decided on 22 December 2026    |
      | under another name                                       | name is not the value decided on 22 December 2026                                                       |
      | with its rules in another order                          | rules.0.type is not the value decided on 22 December 2026                                               |
      | that says disabled, then active                          | the text is not the canonical form of what it parses to: a key written twice                            |
      | on one line                                              | the text is not the canonical form of what it parses to                                                 |

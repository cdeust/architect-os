Feature: The committed description of the ruleset that forbids a tag named main
  docs/design/ruleset-tag-main.json is the body that recreates the ruleset GitHub applies to the tag `main`
  (docs/infrastructure.md, "The receipt of the gate", "The name `main`"). Both entries of the gate call
  gate-run.yml at `@main`, and GitHub gives a tag precedence over a branch of the same name in that reference: an
  account with write access that pushed a tag `main` would have the entries run the file of that tag. The ruleset
  forbids creating, moving and deleting that tag, and no actor bypasses it (docs/design/journal/218.md, line S;
  docs/design/journal/259.md). The scenarios read the committed file, not the setting of the repository: a copy that
  weakens it is refused here, and a change of the setting itself is seen the next day (live-rules.feature).

  Scenario: the committed ruleset of the tag main has no bypass and forbids creating the tag
    Given the committed description of the ruleset of the tag main
    Then it describes a ruleset that no actor bypasses and that forbids creating the tag main

  Scenario Outline: a ruleset of the tag main <kind> is refused
    Given the committed description of the ruleset of the tag main
    Then a description of the ruleset of the tag main <kind> is refused with "<words>"

    Examples:
      | kind                                        | words                                                                        |
      | that the administrator role always bypasses | an actor may bypass the ruleset                                              |
      | that is disabled                            | the ruleset is not enforced: disabled                                        |
      | that only evaluates                         | the ruleset is not enforced: evaluate                                        |
      | that applies to branches                    | the ruleset applies to a branch, not to tags                                 |
      | that includes the branch main instead       | refs/tags/main is not among the included refs                                |
      | that includes every tag                     | a ref other than refs/tags/main is included                                  |
      | that excludes the tag main                  | a ref is excluded from the ruleset                                           |
      | without the rule of creation                | no rule creation                                                             |
      | without the rule of update                  | no rule update                                                               |
      | without the rule of deletion                | no rule deletion                                                             |
      | with the rule of creation twice             | the rule creation is written 2 times                                         |
      | with an unknown key                         | Unrecognized key: \"current_user_can_bypass\"                                |
      | with a parameter on the rule of update      | rules.1: Unrecognized key: \"parameters\"                                    |
      | with a rule of another type                 | rules.3.type: Invalid discriminator value                                    |
      | without its bypass list                     | bypass_actors: Invalid input: expected array                                 |
      | under another name                          | name is not the value decided on 15 December 2026                            |
      | with its rules in another order             | rules.0.type is not the value decided on 15 December 2026                    |
      | that says disabled, then active             | the text is not the canonical form of what it parses to: a key written twice |
      | on one line                                 | the text is not the canonical form of what it parses to                      |

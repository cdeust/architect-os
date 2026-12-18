Feature: The specification and the plan a person reads, laid out by the host from the validated contract

  The host lays out spec.md from the Define and plan.md from the whole Plan, in the words of the Plan form, without a
  model (journal, §282). spec.md is a file of the bundle, so the manifest binds it; plan.md shows the digest of that
  manifest and the approval binds its own bytes. A document is checked by laying it out again from its contract and
  comparing the bytes, never by reading a fingerprint out of it.

  Scenario: the documents of a small change to clsx are the reference renders
    Given the Plan fixture "clsx-set"
    When the host lays out its documents
    Then its "plan.md" is the reference render "clsx-set.plan.md"
    And its "spec.md" is the reference render "clsx-set.spec.md"

  Scenario: each document shows the fingerprint of the contract it was laid out from, and the approval binds both
    Given the Plan fixture "clsx-set"
    When the host lays out its documents
    Then spec.md shows the digest of the Define source, and the manifest binds the digest of spec.md
    And plan.md shows the digest of the manifest, and the approval of plan.md binds both digests

  Scenario Outline: a plan.md that is not the one laid out from its contract is not approved: <fault>
    Given the Plan fixture "clsx-set"
    When the host lays out its documents
    And its plan.md is replaced by <fault>
    Then the approval recorded for that plan.md does not approve the Plan

    Examples:
      | fault                                 |
      | the Markdown with one word changed    |
      | the Markdown without its fingerprint  |
      | the Markdown of another contract      |

  Scenario Outline: text a model wrote is shown as text, never as the structure of the page: <text>
    Given the Plan fixture "clsx-set"
    When its first requirement reads "<text>"
    And the host lays out its documents
    Then spec.md shows the requirement as "<shown>", and holds no heading or tag of its own

    Examples:
      | text                               | shown                                     |
      | # Fake heading                     | \\# Fake heading                          |
      | [a link](http://e.test)            | \\[a link\\](http\\://e.test)             |
      | ![an image](http://e.test/x.png)   | !\\[an image\\](http\\://e.test/x.png)    |
      | a \| b                             | a \\\| b                                  |
      | <img src=x onerror=alert(1)>       | \\<img src=x onerror=alert(1)\\>          |
      | 1. an ordered item                 | 1\\. an ordered item                      |
      | - a list item                      | \\- a list item                           |
      | **bold** and _emphasis_            | \\*\\*bold\\*\\* and \\_emphasis\\_       |
      | &amp; an entity                    | \\&amp; an entity                         |
      | `code` and ~~strike~~              | \\`code\\` and \\~\\~strike\\~\\~         |

  Scenario: text a model wrote reaches GitHub as the same text: no link, image, mention or formula
    GitHub turns a bare address, a www name, an e-mail address and a mention into a link, and a text between dollar
    signs into a formula, even once escaped. The render is GitHub's own, captured once with gh api markdown (mode gfm)
    and committed beside its source and the Markdown it was given.

    Then the hostile lines of "hostile.txt", laid out as list items, are the Markdown "hostile.md"
    And the GitHub render "hostile.github.html" holds no link, image, mention or formula, and shows each line of "hostile.txt" as written

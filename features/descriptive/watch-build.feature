Feature: Every hosted job builds Watch before it starts it
  The tool of Watch loads `@architect-os/contracts` from its build, which a fresh runner does not have. On 28 December
  2026 the weekly job started it without one: node ended with 1, the code that also says a source moved
  (docs/design/journal/482.md). The jobs are found from the committed files: a new one follows the rule without a row here.

  Scenario: each job that starts Watch builds it in an earlier step
    Then every hosted job that starts Watch builds it in an earlier step

  Scenario Outline: a copy of <file> <fault> is refused
    Then a copy of "<file>" "<fault>" is refused because Watch is not built first

    Examples:
      | file                   | fault                         |
      | watch.yml              | without its builds            |
      | bands.yml              | without its builds            |
      | codebase-scan.yml      | without its builds            |
      | codebase-scan-part.yml | without its builds            |
      | watch.yml              | that builds after it starts   |
      | watch.yml              | that lets its builds fail     |
      | watch.yml              | that builds on some runs only |

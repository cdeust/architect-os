Feature: the host compares the bytes it measured to the bytes it attributes a result to
  The input is an ordinary copy. A second, independently prepared copy contains the bytes to compare.
  A report in fixture scratch is not a tested module. A rearranged module under the output directory is.

  Scenario Outline: compare two fixture trees without operating on a running process
    Given two copies of a project with a tracked source, compiled module and configuration
    When the second project copy contains "<difference>"
    Then the evidence comparison of the two project copies says "<verdict>"

    Examples:
      | difference                    | verdict                       |
      | the same bytes and paths      | unchanged                     |
      | a report in fresh scratch     | unchanged                     |
      | another tracked source        | the tested copy changed       |
      | another compiled module       | the tested copy changed       |
      | no configuration              | the tested copy changed       |
      | a further nested built module | the tested copy gained        |
      | a different linked workspace  | the tested copy changed       |
      | different executable bits     | the tested copy changed       |

  Scenario: the compiler output root covers initially empty subdirectories, not the entire workspace
    Given a source tree already containing a package and a top-level module
    When its compiler emits into a new nested output and alongside the top-level source
    Then the measured output roots are the new output directory and the project root

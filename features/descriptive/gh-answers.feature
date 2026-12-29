Feature: What gh says is read whole, whatever its bytes

  A title, the name of a step, a path or a message of GitHub can hold a byte that is no text. A program of the CI that
  reads the answer of gh reads the rest of it then, as it reads any other answer (journal 429).

  Scenario Outline: <reader> reads an answer that holds a byte that is no text
    Given a gh that writes such a byte in its answer and in its messages, on a machine without a language
    Then <reader> gives the answer, with a mark in the place of the byte

    Examples:
      | reader                                    |
      | .github/claude/mention.py                 |
      | .github/claude-review/receipt.py          |
      | .github/claude-scan/report.py             |
      | .github/claude-security-review/publish.py |
      | rattle/record.py                          |
      | scripts/ci_job_retry.py                   |
      | scripts/ci_review_input.py                |
      | scripts/ci_review_runs.py                 |

  Scenario Outline: <reader> reads an answer that holds U+0085
    Python ends a line there. JSON, git and HTTP do not, and JSON writes that character as it is.
    Given a gh that writes U+0085 in its answer
    Then <reader> gives the answer, with that character as it is

    Examples:
      | reader                                    |
      | .github/claude/mention.py                 |
      | .github/claude-review/receipt.py          |
      | .github/claude-scan/report.py             |
      | .github/claude-security-review/publish.py |
      | rattle/record.py                          |
      | scripts/ci_job_retry.py                   |
      | scripts/ci_review_input.py                |
      | scripts/ci_review_runs.py                 |

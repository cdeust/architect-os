Feature: The hosted Build checks a candidate without publication authority
  The trusted launcher alone names the gate. Installation and execution share one admitted
  environment. A successful child process still needs a verdict on this commit and destination.

  Scenario Outline: Run the hosted gate with <case>
    Then the hosted gate with "<case>" gives "<result>" after "<calls>"

    Examples:
      | case                      | result                         | calls         |
      | current receipt           | passed                         | install, gate |
      | missing admission         | BUILD_GATE_CONTEXT_INVALID     | none          |
      | bad config                | BUILD_GATE_CONTEXT_INVALID     | none          |
      | malformed commit          | BUILD_GATE_CONTEXT_INVALID     | none          |
      | malformed destination     | BUILD_GATE_CONTEXT_INVALID     | none          |
      | aliased checkout          | BUILD_GATE_CONTEXT_INVALID     | none          |
      | launcher as candidate     | BUILD_GATE_CONTEXT_INVALID     | none          |
      | candidate under launcher  | BUILD_GATE_CONTEXT_INVALID     | none          |
      | launcher under candidate  | BUILD_GATE_CONTEXT_INVALID     | none          |
      | uncommitted target        | BUILD_GATE_TARGET_INVALID      | none          |
      | missing git               | BUILD_GATE_TARGET_INVALID      | none          |
      | no gate                   | BUILD_GATE_REQUIREMENT_INVALID | none          |
      | partial gate              | BUILD_GATE_REQUIREMENT_INVALID | none          |
      | failed installation       | BUILD_GATE_INSTALL_FAILED      | install       |
      | failed gate with receipt  | BUILD_GATE_COMMAND_FAILED      | install, gate |
      | no receipt                | BUILD_GATE_RECEIPT_INVALID     | install, gate |
      | other commit              | BUILD_GATE_RECEIPT_INVALID     | install, gate |
      | other destination         | BUILD_GATE_RECEIPT_INVALID     | install, gate |
      | no destination            | BUILD_GATE_RECEIPT_INVALID     | install, gate |

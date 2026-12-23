Feature: code.json, the descriptive file of the 1a.0 tool

  Scenario: loads against the strict schema: builder profile, launcher prompt, claude --bare with every input explicit
    When I load the committed code.json
    Then the tool profile is "builder"
    And the tool command is exactly "claude --bare --settings ${config}/settings.json --strict-mcp-config"
    And the tool launcher prompt file is "prompts/build.md"
    And the tool auth proxy upstream is "https://api.anthropic.com"

  Scenario: the auth proxy options are those of code.json, the usage log under the runtime root
    When I load the committed code.json
    And I build the auth proxy options with the session token "session-t"
    Then the auth proxy options carry the upstream, routes, betas and policy of code.json
    And the auth proxy options carry the session token "session-t" and the given credential source
    And the auth proxy options carry the scheme "bearer"
    And the auth proxy usage log is "state/usage.jsonl" under the runtime root

  Scenario Outline: the usage journal a planning reads is the one the proxy of <tool> appends to, named by the tool file
    When I take the usage journal of "<tool>" under the runtime root "/fixture"
    Then that usage journal is "<journal>" under the runtime root, as the proxy options of "<tool>" name it

    Examples:
      | tool      | journal           |
      | spec.json | state/usage.jsonl |
      | code.json | state/usage.jsonl |

  Scenario: the auth proxy options carry an explicit x-api-key scheme
    When I load the committed code.json
    And I build the auth proxy options with the session token "session-t" and the scheme "x-api-key"
    Then the auth proxy options carry the scheme "x-api-key"

  Scenario: accepts a copy with two routes
    When I change a copy of the committed code.json to have two routes
    Then parsing the changed code.json succeeds

  Scenario Outline: rejects a broken copy with <defect>
    When I break a copy of the committed code.json with <defect>
    Then parsing the broken code.json fails

    Examples:
      | defect                 |
      | a misspelt key         |
      | an empty command       |
      | a plain-http upstream  |
      | an xhttps upstream     |
      | an httpsx upstream     |
      | an unanchored route    |
      | no body field          |
      | a zero body size limit |
      | a fractional body size |
      | an absolute launcher prompt file |
      | a launcher prompt file outside the package |
      | an empty launcher prompt file |
      | a usage log in the old host home |
      | a usage log above persistent state |
      | no launcher prompt file |

  Scenario: a usage journal outside runtime state reports which path policy was violated
    When I break a copy of the committed code.json with a usage log above persistent state
    Then parsing the broken code.json fails with the message "invalid runtime state log path"

  Scenario Outline: a launcher prompt file outside the launcher package is refused by name: <defect>
    When I break a copy of the committed code.json with <defect>
    Then parsing the broken code.json fails with the message "chemin relatif à packages/sandbox, sans .."

    Examples:
      | defect                                     |
      | an absolute launcher prompt file           |
      | a launcher prompt file outside the package |

  Scenario Outline: a credential command whose program is not its one canonical absolute path is refused by name: <defect>
    The command runs without a shell and without PATH: its program is never looked up.

    When I break a copy of the committed code.json with <defect>
    Then parsing the broken code.json fails with the message "its program is not an absolute path in its canonical form (no \"..\", no \".\", no doubled nor trailing slash)"

    Examples:
      | defect                                     |
      | a relative credential program              |
      | a credential program with a trailing slash |
      | a credential program with ..               |

  Scenario Outline: rejects a credential command that is not a program then non-empty arguments: <defect>
    When I break a copy of the committed code.json with <defect>
    Then parsing the broken code.json fails

    Examples:
      | defect                       |
      | an empty credential command  |
      | an empty credential argument |

  Scenario: review.json loads against the strict schema: reviewer profile, launcher prompt file
    When I load the committed review.json
    Then the tool profile is "reviewer"
    And the tool launcher prompt file is "prompts/review.md"
    And the tool command is exactly "claude --bare --settings ${config}/settings.json --strict-mcp-config"

  Scenario: scout.json loads against the strict schema: reviewer profile, the prompt of the scouts, the same command and proxy as review.json
    When I load the committed scout.json
    Then the tool profile is "reviewer"
    And the tool launcher prompt file is "prompts/scout.md"
    And the tool command is exactly "claude --bare --settings ${config}/settings.json --strict-mcp-config"
    And the scout.json auth proxy and command are those of review.json

  Scenario: fresh.json loads against the strict schema: reviewer profile, the prompt of the fresh inputs, the same command and proxy as review.json
    When I load the committed fresh.json
    Then the tool profile is "reviewer"
    And the tool launcher prompt file is "prompts/fresh.md"
    And the tool command is exactly "claude --bare --settings ${config}/settings.json --strict-mcp-config"
    And the fresh.json auth proxy and command are those of review.json

  Scenario Outline: rejects a broken copy of fresh.json with <defect>
    When I break a copy of the committed fresh.json with <defect>
    Then parsing the broken code.json fails

    Examples:
      | defect                                     |
      | a misspelt key                             |
      | an empty command                           |
      | a plain-http upstream                      |
      | an unanchored route                        |
      | an absolute launcher prompt file           |
      | a launcher prompt file outside the package |
      | no launcher prompt file                    |

  Scenario Outline: rejects a broken copy of scout.json with <defect>
    When I break a copy of the committed scout.json with <defect>
    Then parsing the broken code.json fails

    Examples:
      | defect                                     |
      | a misspelt key                             |
      | an empty command                           |
      | a plain-http upstream                      |
      | an xhttps upstream                         |
      | an httpsx upstream                         |
      | an unanchored route                        |
      | no body field                              |
      | a zero body size limit                     |
      | a fractional body size                     |
      | an absolute launcher prompt file           |
      | a launcher prompt file outside the package |
      | an empty launcher prompt file              |
      | a usage log in the old host home |
      | a usage log above persistent state |
      | no launcher prompt file                    |

  Scenario: reflect.json loads against the strict schema: reviewer profile, the prompt of the reflection, the same command and proxy as review.json
    When I load the committed reflect.json
    Then the tool profile is "reviewer"
    And the tool launcher prompt file is "prompts/reflect.md"
    And the tool command is exactly "claude --bare --settings ${config}/settings.json --strict-mcp-config"
    And the reflect.json auth proxy and command are those of review.json

  Scenario Outline: rejects a broken copy of reflect.json with <defect>
    When I break a copy of the committed reflect.json with <defect>
    Then parsing the broken code.json fails

    Examples:
      | defect                                     |
      | a misspelt key                             |
      | an empty command                           |
      | a plain-http upstream                      |
      | an xhttps upstream                         |
      | an httpsx upstream                         |
      | an unanchored route                        |
      | no body field                              |
      | a zero body size limit                     |
      | a fractional body size                     |
      | an absolute launcher prompt file           |
      | a launcher prompt file outside the package |
      | an empty launcher prompt file              |
      | a usage log in the old host home |
      | a usage log above persistent state |
      | no launcher prompt file                    |

  Scenario: spec.json loads against the strict schema: reviewer profile, the prompt of the Spec planning sessions, the proxy of review.json and its command without a tool
    When I load the committed spec.json
    Then the tool profile is "reviewer"
    And the tool launcher prompt file is "prompts/spec.md"
    And the tool command is exactly "claude --bare --settings ${config}/settings.json --strict-mcp-config --tools="
    And spec.json is review.json without a tool, but for its description and its prompt

  Scenario Outline: rejects a broken copy of spec.json with <defect>
    When I break a copy of the committed spec.json with <defect>
    Then parsing the broken code.json fails

    Examples:
      | defect                                     |
      | a misspelt key                             |
      | an empty command                           |
      | a plain-http upstream                      |
      | an unanchored route                        |
      | no body field                              |
      | an absolute launcher prompt file           |
      | a launcher prompt file outside the package |
      | a usage log above persistent state         |
      | no launcher prompt file                    |

Feature: the recurring scan reads every file of the repository, or says it does not (journal §421)
  tools/watch/scans.json cuts the repository into areas by expressions over the paths, and names what no area reads. The
  rule asks git for the files, so it stays out of the mutation profile, whose copy has no git directory.

  Scenario: the areas take every file of the repository once, or say it is not read
    A file no area reads and no rule leaves out would be code nobody scans.
    Then every file of the repository is in one area of the scan or is left out by name, and no area is empty

  Scenario: a session can be shown every line of every file the scan reads
    The Read tool gives a session nothing of a line of more than 25,000 tokens, even alone: 24 December 2026, Claude Code
    2.1.357, a line of 194,702 bytes, "File content (89780 tokens) exceeds maximum allowed tokens (25000)". A token has
    one byte at least. The file would be on the list of its part, and what is behind the line would be read by nobody.
    Then no line of a file in an area of the scan is over 25000 bytes

  Scenario Outline: the scan reads <file>, a text an agent is told to follow
    A text that steers an agent and its tools is as exposed as code: only what a person reads is left out.
    Then the area "<area>" of the scan reads "<file>"

    Examples:
      | file                                              | area      |
      | CLAUDE.md                                         | maintain  |
      | REVIEW.md                                         | maintain  |
      | .claude/agents/security-reviewer.md               | maintain  |
      | plugins/architect-os/skills/plan-preview/SKILL.md | maintain  |
      | agents/memory.md                                  | maintain  |
      | packages/sandbox/prompts/build.md                 | steps     |
      | packages/sandbox/docker/app-server.py             | isolation |
      | packages/sandbox/docker/isolation.json            | isolation |
      | tools/evidence/skill/SKILL.md                     | delivery  |

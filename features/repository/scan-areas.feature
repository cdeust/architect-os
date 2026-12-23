Feature: the recurring scan reads every file of the repository, or says it does not (journal §421)
  tools/watch/scans.json cuts the repository into areas by expressions over the paths, and names what no area reads. The
  rule asks git for the files, so it stays out of the mutation profile, whose copy has no git directory.

  Scenario: the areas take every file of the repository once, or say it is not read
    A file no area reads and no rule leaves out would be code nobody scans.
    Then every file of the repository is in one area of the scan or is left out by name, and no area is empty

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
      | tools/evidence/skill/SKILL.md                     | delivery  |

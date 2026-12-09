Feature: The @claude bot can record against this repository
  The record of the @claude bot (.github/claude/request.py, mode record) reads no attributes and enters no nested
  repository: it refuses a revision that holds an attributes file or records a nested repository
  (features/descriptive/claude-bot-record.feature). This repository holds neither. The pull request that adds one makes
  this scenario red, and decides then whether the record reads the attributes of the revision or the file goes.

  Scenario: the commit of this checkout holds no attributes file and records no nested repository
    Then the record of the @claude bot finds nothing it refuses in the commit of this checkout

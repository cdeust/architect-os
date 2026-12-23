Feature: the recurring scan reads every file of the repository, or says it does not (journal §421)
  tools/watch/scans.json cuts the repository into areas by expressions over the paths, and names what no area reads. The
  rule asks git for the files, so it stays out of the mutation profile, whose copy has no git directory.

  Scenario: the areas take every file of the repository once, or say it is not read
    A file no area reads and no rule leaves out would be code nobody scans.
    Then every file of the repository is in one area of the scan or is left out by name, and no area is empty

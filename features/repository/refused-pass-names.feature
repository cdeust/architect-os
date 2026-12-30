Feature: What a hosted Build keeps of a refused pass is found whatever the length of a name
  A disk gives a name 255 bytes. The file and the record of a Step still refuse the name of a review beyond 32 characters:
  these scenarios call the scripts with a longer one. Step would write its file by its fingerprint, and the job that keeps
  the pass reads and writes it the same way.

  Scenario: The evidence of a refused pass has the verdict of a review whose name is too long for a disk
    Given a refused pass whose review has a name of 300 letters
    When the job keeps the evidence of that pass
    Then every file it says it kept is on the disk, the verdict of that review among them

  Scenario: The runner that publishes has the verdict of a review whose name is too long for a disk
    Given a refused pass whose review has a name of 300 letters
    When the job keeps that pass for the runner that publishes, which puts it back on its machine
    Then the private state of that machine holds the verdict of that review

  Scenario: A review whose name is too long for a disk, and that no model served, is named with its incident
    Given a refused pass whose review has a name of 300 letters
    When no model served that review
    Then the job names that review and the incident "rate-limit"

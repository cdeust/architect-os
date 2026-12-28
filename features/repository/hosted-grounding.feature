Feature: Architect OS owns the observations used by Define
  # The graph reflects the decision's revision, even on a runner with another checkout.
  Scenario: Only exact ordinary Git blobs reach the pinned reader
    Then Define observes the committed intent and cleans its copy on success and refusal

  Scenario: Workstation inputs and producers stay outside the code they qualify
    Then the workstation refuses a different checkout, an exposed policy and an unpinned Spec

  Scenario: A new job has neither the previous runner nor its graph
    Then Plan and Build recover the original Spec reservation across pushes and reverts

  Scenario: The public receipt cannot supply its own expected digest
    Then the loop accepts only the unique matching Spec reservation from GitHub Actions

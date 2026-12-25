Feature: The jobs of the gate, played as gate-run.yml writes them
  Every command of the jobs of .github/workflows/gate-run.yml is run as it is written, by a player that hands each step
  what the steps and the jobs before it wrote, and nothing else. Each job has a checkout of its own, without a build:
  what a job needs built, it builds. The tree is this one, with a suite and a change of a few lines. What a hosted
  machine alone has is left out: its packages, its settings, PostgreSQL, the installation, and the proof of rattle/.

  Scenario: a job that builds nothing loads its command from a tree without a build
    Given a commit of this tree with a small suite and a change
    Then the commands of the gate load in a checkout that was never built

  Scenario: a change goes from its commit to a green verdict through the values the jobs give each other
    Given a commit of this tree with a small suite and a change
    When a player runs the jobs of the gate, each in a checkout of its own
    Then every job of the change ended, and the last one says "VERTE"
    And each value they gave each other is of the kind that its reader takes

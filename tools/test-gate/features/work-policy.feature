Feature: The numbers the hosted gate divides its work by are measured, sourced and complete
  tools/test-gate/hosted-work.json, read by tools/test-gate/src/infrastructure/work-policy.ts. They decide where a
  scenario or a mutant runs, never whether it is judged.

  Scenario: the committed file loads, without its prose
    Then the committed work policy is:
      | jobMs  | jobStartMs | scenarioMs | mutantMs | runStartMs | runnerRatio | runners | maxJobs |
      | 600000 | 90000      | 91         | 27000    | 1940       | 1.995       | 16      | 256     |

  Scenario: what the committed file says of each number is the number it holds
    Then the cost of a scenario is the mean of the Cucumber lots that were measured, to the next millisecond
    And the cost of a mutant is the mean of the lanes that were measured and one control more, to the next second
    And the start of a job is between that of a job of the suite and that of one that judges mutants
    And the most a job is given is one part in fifty at most from the best share of the largest stage that was measured

  Scenario: the limits of the jobs in the workflows are those its numbers give, to the next five minutes
    Then the workflows limit the jobs that share the work to:
      | job                 | minutes |
      | gate-linux-cucumber | 35      |
      | gate-linux-first    | 40      |
      | gate-linux-lane     | 50      |
      | gate-linux-unit     | 135     |
    And each of them is the worst job of its kind on the slowest runner

  Scenario: docs/infrastructure.md gives each job of the gate its limit in the workflows
    Then the table of the jobs in "docs/infrastructure.md" has one row for each job of gate-run.yml, with its limit
    And a copy of "docs/infrastructure.md" with another limit for one job, without its row or with its row twice is refused by the name of that job

  Scenario: the documents repeat the numbers of the file, and the limits, as they are
    Then these documents say, with the numbers of the work policy and the limits of the workflows:
      | document                       | sentence                                                                                                                                                                                 |
      | docs/infrastructure.md         | {runners} jobs run at once and opening one costs {jobStartMs s} s                                                                                                                        |
      | docs/infrastructure.md         | nor over {jobMs s} s, except past the {maxJobs} jobs of a matrix                                                                                                                         |
      | docs/infrastructure.md         | The estimate is now {mutantMs s} s                                                                                                                                                       |
      | docs/technical-reference.md    | up to {jobMs min} minutes of work each. Only a stage that fills the {maxJobs} jobs of a matrix gives them more                                                                           |
      | docs/technical-reference.md    | of {jobMs min} minutes of work at most until a matrix is full at {maxJobs} jobs                                                                                                          |
      | docs/technical-reference.md    | where the plan counts {mutantMs s}                                                                                                                                                       |
      | docs/testing.md                | after three times the {jobMs s} s that a job is given at most, plus ten seconds                                                                                                          |
      | docs/design/platform-v3-srt.md | La porte en lance {runners} à la fois (`runners`, tenu par `max-parallel` dans `gate-run.yml`)                                                                                        |
      | docs/design/platform-v3-srt.md | Un job coûte `jobStartMs`, {jobStartMs s} s |
      | docs/design/platform-v3-srt.md | Aucun job ne reçoit plus que `jobMs`, {jobMs s} s                                                                                                                                        |
      | docs/design/platform-v3-srt.md | Une matrice en tient {maxJobs}                                                                                                                                                           |
      | docs/design/platform-v3-srt.md | {gate-linux-cucumber-<n>} minutes pour un lot de suite, {gate-linux-first-<n>} pour un lot du premier run, {gate-linux-lane-<n>} pour des regards, {gate-linux-unit-<n>} pour des restes |

  Scenario Outline: a work policy with <fault> is refused
    Then the work policy with <fault> is refused with "<refusal>"

    Examples:
      | fault                          | refusal                                                                             |
      | no JSON                        | JSON invalide                                                                       |
      | no description                 | hors schéma : ✖ Too small: expected string to have >=1 characters   → at description |
      | a share of zero                | hors schéma : ✖ Too small: expected number to be >0   → at jobMs                    |
      | a start of zero                | hors schéma : ✖ Too small: expected number to be >0   → at jobStartMs               |
      | a scenario of zero             | hors schéma : ✖ Too small: expected number to be >0   → at scenarioMs               |
      | a mutant below zero            | hors schéma : ✖ Too small: expected number to be >0   → at mutantMs                 |
      | a run of a fraction            | hors schéma : ✖ Invalid input: expected int, received number   → at runStartMs      |
      | a slowest runner that is faster | hors schéma : ✖ Too small: expected number to be >=1   → at runnerRatio            |
      | no runner                      | hors schéma : ✖ Too small: expected number to be >0   → at runners                  |
      | a matrix of 257 jobs           | hors schéma : ✖ Too big: expected number to be <=256   → at maxJobs                 |
      | a matrix of no job             | hors schéma : ✖ Too small: expected number to be >=1   → at maxJobs                 |
      | a number nobody reads          | hors schéma : ✖ Unrecognized key:                                                   |
      | a source nobody reads          | hors schéma : ✖ Unrecognized key:                                                   |
      | no run to read again           | hors schéma : ✖ Too small: expected array to have >=1 items   → at provenance.runs  |
      | a run that is no address       | hors schéma : ✖ Invalid string: must start with                                     |
      | a number without its source    | hors schéma : ✖ Too small: expected string to have >=1 characters   → at provenance.<source> |

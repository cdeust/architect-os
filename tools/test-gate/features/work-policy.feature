Feature: The numbers the hosted gate divides its work by are measured, sourced and complete
  tools/test-gate/hosted-work.json, read by tools/test-gate/src/infrastructure/work-policy.ts. They decide where a
  scenario or a mutant runs, never whether it is judged.

  Scenario: the committed file loads, without its prose
    Then the committed work policy is:
      | jobMs  | jobStartMs | scenarioMs | mutantMs | runStartMs | runnerRatio | runners | maxJobs |
      | 600000 | 90000      | 91         | 27000    | 1940       | 1.995       | 20      | 256     |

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

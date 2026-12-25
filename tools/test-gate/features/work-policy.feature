Feature: The numbers the hosted gate divides its work by are measured, sourced and complete
  tools/test-gate/hosted-work.json, read by tools/test-gate/src/infrastructure/work-policy.ts. They decide where a
  scenario or a mutant runs, never whether it is judged.

  Scenario: the committed file loads, without its prose
    Then the committed work policy is:
      | jobMs  | jobStartMs | scenarioMs | mutantMs | runStartMs | runnerRatio | runners | maxJobs |
      | 260000 | 90000      | 114        | 34000    | 1940       | 1.995       | 20      | 256     |

  Scenario: what the committed file says of each number is the number it holds
    Then the share of a job is the best one for the run its source gives, to the nearest ten seconds
    And the estimate of a mutant is the mean of the lanes that were measured, for three runs where they made two, to the next second
    And a lane stops taking mutants after the share of a job on the slowest runner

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

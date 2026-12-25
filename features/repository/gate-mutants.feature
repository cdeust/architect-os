Feature: The mutation gate, with the real mutation tool and the real test runner
  The commands of the jobs of .github/workflows/gate-run.yml on a small repository of its own: Stryker plays the first
  run from the configuration of this repository, and cucumber-js plays every scenario of every mutant.
  tools/test-gate/features/hosted-gate.feature covers the same commands at scale, with a model of a suite.

  Scenario: a change is judged from its commit to its report
    Given a gate repository
    And its suite asserts a sum, and its change adds functions and values that it asserts, runs or never reaches
    When the jobs of the hosted gate judge it, Stryker playing the first run
    Then the jobs say:
      """
      suite fonctionnelle, 4 scénario(s) : 1 job(s), 1 s chacun ; le travail en demandait 40, une matrice en tient 1
      premier run, 4 scénario(s) : 1 job(s), 1 s chacun ; le travail en demandait 40, une matrice en tient 1
      premier regard, 6 mutant(s) : 1 job(s), 162 s chacun ; le travail en demandait 1280, une matrice en tient 1
      premier run : lot 1 sur 1
      premier run : 1 lot(s) réunis
      premier regard, lot 1 : 5 mutant(s) sur 6
      restes : 2 mutant(s) en 1 lot(s)
      restes, lot 1 : 2 mutant(s)
      mutants : 7 jugé(s), 1 lot(s) de regards, 1 de restes
      """
    And the mutants of its change are:
      | code                      | mutator        | status     | killed by          |
      | export const shown = true; | BooleanLiteral | Killed     | specs/b.feature:3  |
      | export const spare = true; | BooleanLiteral | Survived   |                    |
      | export function no(n) {   | BlockStatement | Killed     | specs/b.feature:5  |
      | return !n;                | BooleanLiteral | Killed     | specs/b.feature:5  |
      | export function ran(n) {  | BlockStatement | Survived   |                    |
      | export function lost(n) { | BlockStatement | NoCoverage |                    |

Feature: a job of the loop reads the files a repository commits (§510)
  The rules of the files are in features/descriptive/target-templates.feature. Here `scripts/place-target.mjs` reads them,
  beside a launcher whose commit it asks Git: these scenarios need a checkout, which the copy of the mutation run is not.

  Scenario: settled at a commit, they are the ones a job of the loop accepts
    When the files of a target are settled at the commit of the launcher
    Then a job of the loop places that target, whose pull requests are opened by "aos-livraison-cdeust"

  Scenario: left as they are, a job of the loop refuses them
    When the files of a target are committed as they are
    Then a job of the loop refuses that target with "TARGET_LAUNCHER_NOT_FROZEN"

Feature: A workspace package imported by its name loads the sources of the tree that imports it

  The mutation tool runs the suite in a copy of the tree whose `node_modules` is a link to the one of the checkout.
  A specifier `@architect-os/<package>[/<subpath>]` that Node resolves through `node_modules` therefore loads, in that
  copy, the file of the checkout: a second instance of the module, without the mutant. On 9 December 2026 a mutant of
  `packages/sandbox/src/step-admission-issuer.ts` survived that way while the independent replay, which writes the
  mutant in the tree itself, saw a scenario fail on it (journal, §172). The `paths` of `tsconfig.base.json`, which tsx
  applies before Node resolves anything (`cucumber.mjs`, `TSX_TSCONFIG_PATH`), are what keeps a specifier inside the
  tree that imports it: every export of a workspace package that names one of its sources has its entry there, and
  the table names nothing else, so the suite loads by name no module that plain Node would refuse.

  Scenario: Every export of a workspace package that names a source is mapped to that source by the paths of the base configuration
    Given the exports of the workspace packages and the paths of the base TypeScript configuration
    Then every export that names a source of its package is mapped to that source, and nothing else is

  Scenario: The module a workspace specifier loads is the module its source file loads
    Given the exports of the workspace packages and the paths of the base TypeScript configuration
    Then importing each mapped specifier gives the module that importing its source file gives

  Scenario Outline: A table that lets a specifier leave the tree, or names what no package exports, is rejected by name: <change>
    Given the exports of the workspace packages and the paths of the base TypeScript configuration
    When the paths are changed: <change>
    Then the first specifier the rule refuses is "<specifier>"

    Examples:
      | change                                                   | specifier                             |
      | without the entry of one subpath of the sandbox          | @architect-os/sandbox/runtime-context |
      | with one subpath of the sandbox aimed at the build       | @architect-os/sandbox/runtime-context |
      | with a second target after the source of the contracts   | @architect-os/contracts               |
      | without the entry of the sandbox                         | @architect-os/sandbox                 |
      | with one subpath of the sandbox mapped to another source | @architect-os/sandbox/step-admission  |
      | with a pattern in place of the entry of one subpath      | @architect-os/sandbox/runtime-context |
      | with an entry for a module the sandbox does not export   | @architect-os/sandbox/authority-floor |

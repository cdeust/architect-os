---
paths:
  - 'features/**'
  - '**/features/**'
  - 'tools/test-gate/**'
  - 'stryker.config.mjs'
---

# Testing rules

- Run targeted scenarios first with `./aos -- npm run test:files -- <file.feature>[:line]`. Never run bare `npx cucumber-js` (it adds the whole suite).
- Inside an `srt` build sandbox, only `npx cucumber-js --profile replay <file>...` can run; report nested `features/sandbox/`, `@postgres`, and Stryker as not run.
- Write Gherkin scenarios per layer touched, a `Scenario Outline` port contract with one `Examples` row per adapter (in-memory included), an end-to-end case in `features/integration/` for changed call paths (with a named `error.code` failure case), and load/schema/broken-copy tests for every descriptive file.
- Forbidden in Cucumber: `tags`, `name`, `retry`, skipped/pending/undefined steps, computed examples, or real network/API calls in the default suite.
- Changed production lines must have zero surviving mutants in `./aos -- npm run gate`. The only allowed exclusion is `// Stryker disable next-line <Mutator>: équivalent: <invariant>`.
- Consult `docs/testing.md` only for a specific section rather than reading it whole.

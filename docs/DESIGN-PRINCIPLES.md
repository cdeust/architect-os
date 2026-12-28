# Design principles

Current architectural and engineering principles for Architect OS. Historical skeleton ADRs from the initial Docker realisation stay archived in `docs/design.md`; use this page and `docs/architecture.md` for how the repository works today.

## System shape

- **One process tree, trusted host children and isolated ones:** `./aos -- node gateway/dist/src/serve.js` starts the gateway. `data` and `modules/broker` are its trusted children, outside any sandbox, started from a closed list of commands and variables: the first holds the database URL, the second the API key. The other modules and the per-task workers run under `srt` (`packages/sandbox/src/srt-runner.ts`), never through the removed Docker daemon architecture.
- **Loop and gateway are separate:** the Step loop (`packages/sandbox/`, `tools/define/`, `tools/plan/`, `tools/deliver/`, `tools/loop/`) drives approved changes into pull requests; the MCP gateway (`gateway/`, `modules/`, `services/`, `data/`) serves runtime tools.
- **One composition root per component:** wire dependencies in `src/main.ts` only with constructor injection. No service locator, no hidden singleton.

## Layer and boundary discipline

- `domain` imports only `domain` and `@architect-os/contracts`; ports live here.
- `application` imports `domain` only.
- `infrastructure` implements ports (always with an in-memory double alongside real adapters).
- `presentation` translates MCP or HTTP to `application` use cases.
- Components never import each other; `@architect-os/contracts` is the only shared package and holds schemas, types, and shared human-text rules only.
- Enforcement is deterministic via `./aos -- npm run arch` (`.dependency-cruiser.cjs`) and fixture cases in `features/arch/guard.feature`.

## Error and data discipline

- **Parse once at the boundary:** validate untrusted inputs (client payloads, worker outputs, model JSON, target descriptions, GitHub responses) against closed Zod/JSON schemas where they enter.
- **Failures are values:** return a `Result` with a named `error.code` instead of throwing across component boundaries.
- **Typed SQL only:** only `data` imports `pg`, and SQL lives in `data/sql/` and `data/migrations/` declared in `data/sql/operations.json`.

## Descriptive files before code

Express behavior in validated descriptive files whenever a schema and generic loader suffice:

- Sandbox profiles (`packages/sandbox/profiles/`), prompts (`packages/sandbox/prompts/`), review rubrics (`packages/sandbox/rubrics/`), and task profiles (`agents/`).
- Tool topology (`topology/`), watch register (`tools/watch/watch.json`), scan areas (`tools/watch/scans.json`), and model presets (`tools/plan/models.json`, `.github/claude/models.json`).
- Repository agent steering (`.claude/`), review bar (`REVIEW.md`), and one-page contract (`CLAUDE.md`).

Every descriptive file requires a load, schema, valid-case, and broken-copy refusal test.

## Proved decisions and generated views

- High-impact CI and gating decisions live as proved programs in `rattle/` and emit `rattle/tables/*.tsv`. Callers read the table; never hand-edit generated tables.
- Architecture views (`docs/diagrams/`), `.github/workflows/gate-push.yml`, and `plugins/architect-os/templates/intent.md` are generated from single sources and verified by scenarios.

## Scope and context hygiene

- Keep `CLAUDE.md` to one page (`features/descriptive/review-policy.feature`) and load specialized guidance lazily via `.claude/rules/` instead of importing massive docs up front.
- Keep production files under 500 lines when changing or adding code; split by concern rather than growing monoliths.

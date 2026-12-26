# Plan: `delivery`

The plan the operator reads and approves before any work starts. Architect OS laid out this page without a model. Each text the plan quotes is shown as written, in an indented code block, and an invisible character shows as a code.

The requirements, criteria and work items, the goal, how it will be checked, the files and the risks on this page were drafted by the model `anthropic claude-fable-5-2` and reviewed by the model `anthropic claude-opus-5-5`; no model reviewed a text it drafted.

The questions for the scouts and the settings of how the work is carried out, the skills of the target apart, come from the operator's policy file, or the host's defaults where the file sets nothing; no review receipt binds them.

- Plan fingerprint (SHA-256): `f517f2dd77cf10d9de7ecce56168a1f0900526d07eff4984c579a1bedbbb0f7b`
- Planning run: `run_human_demo`

## What will be done

The goal of the change, in the words of the plan.

    Deliver human-readable plan validation.

## How it will be checked

How the team will know that the change works.

    Verify Markdown summary and sealed approval flow.

## What is required

Each requirement the change must meet. Only what is listed here is part of the change: anything else is out of scope and will not be done.

- `FR-001`

      Render readable plan summaries.
- `NFR-002`

      Seal explicit operator approval.

## Work items

How the work is split: each item, its size, the items it waits for and the acceptance criteria it covers.

| Work item | Size (story points) | Waits for | Acceptance criteria it covers |
| --- | --- | --- | --- |
| `TICKET-001` | 3 | nothing | `AC-001` |
| `TICKET-002` | 5 | `TICKET-001` | `AC-001` and `AC-002` |
| `TICKET-003` | 2 | `TICKET-001` and `TICKET-002` | `AC-002` |

## Acceptance criteria (2)

The statements a reviewer checks one by one before the change is accepted, each with the requirements it proves.

- `AC-001` (proves `FR-001`)

      Show a scannable Markdown summary without raw JSON.
- `AC-002` (proves `NFR-002`)

      Write a sealed decision file only after explicit confirmation.

## Files that will change

The files the plan expects to change. The plan names each file but not its role: the reviewers judge every change against the acceptance criteria above.

None stated in the plan.

## Risks

What could go wrong, in the words of the plan.

None stated in the plan.

## How the work is carried out

Who builds the change, which checks run on it and who reviews it, followed by the exact settings the host applies.

The change is written by the model `claude-sonnet-5-5` of `anthropic`, with `medium` effort, for at most 1 minute.

Scouts before the build: none.

Checks after the build, each of which must pass:

- `lint`: runs `npm run lint`, for at most 1 minute.
- `arch`: runs `npm run arch`, for at most 1 minute.

Reviews after the checks:

- `correctness`: the model `claude-opus-5-5` of `anthropic`, with `medium` effort, for at most 2 minutes.
- `security`: the model `claude-opus-5-5` of `anthropic`, with `high` effort, for at most 2 minutes.

A review reads the worktree, the change and what the checks printed, and it can change, compile and run a copy of the worktree, with no network. No review can find that a criterion is met when only a person, the network, a database, a sandbox or another machine can show it: the change is then refused.

At most 2 sessions of the same kind run at the same time.

The exact settings:

- `build`:
  - `model`: `claude-sonnet-5-5`
  - `effort`: `medium`
  - `limitSeconds`: 60
  - `provider` (host default): `anthropic`
- `scouts` (host default): none
- `checks`:
  - item 1:
    - `name`: `lint`
    - `command`: `npm run lint`
    - `limitSeconds`: 60
  - item 2:
    - `name`: `arch`
    - `command`: `npm run arch`
    - `limitSeconds`: 60
- `reviews`:
  - item 1:
    - `model`: `claude-opus-5-5`
    - `effort`: `medium`
    - `limitSeconds`: 120
    - `name`: `correctness`
    - `provider` (host default): `anthropic`
  - item 2:
    - `model`: `claude-opus-5-5`
    - `effort`: `high`
    - `limitSeconds`: 120
    - `name`: `security`
    - `provider` (host default): `anthropic`
- `parallel` (host default): 2

## Questions answered before building

Each question a scout answers from the code before the build starts, without changing anything.

None stated in the plan.

## Independent review of this plan

Which model drafted the specification and the plan's own text, and which other model reviewed each of them, as the receipt of their review records it.

- The requirements, criteria and work items were drafted by `anthropic claude-fable-5-2` and reviewed by `anthropic claude-opus-5-5`: clear, no finding left open.
- The goal, how it will be checked, the files and the risks were drafted by `anthropic claude-fable-5-2` and reviewed by `anthropic claude-opus-5-5`: clear, no finding left open.

## Words used on this page

- **Requirement**: Something the change must do. Its label starts with FR for a feature, or with NFR for a quality such as speed, safety or reliability.
- **Acceptance criteria**: Statements that are each either true or false once the work is done. Their labels start with AC.
- **Work item**: A part of the work with its own label, which starts with TICKET, its size and its acceptance criteria.
- **Story points**: The relative size of a work item, not a number of hours.
- **Scout**: A model session that reads the code and answers one question before the build. It changes nothing.
- **Build**: The model session that writes the change, inside an isolated copy of the repository.
- **Check**: A command the host runs on the changed code, such as the tests. It passes or it fails.
- **Review**: A model session, other than the one that built the change, that reads it and judges each acceptance criterion.
- **Effort**: How much reasoning a model session may spend, from low to max.
- **Host**: The Architect OS program that runs on the operator's machine, starts every session and commits the result. No model can change what it does.
- **Fingerprint**: A SHA-256 digest of the data this page was laid out from. Changing a single character of that data changes the fingerprint, so the fingerprint proves which data the page shows.
- **Planning run**: The label of the planning session that produced the specification.
- **Exact settings**: The same choices written field by field, as the host reads them. A field named limitSeconds is a time limit in seconds.

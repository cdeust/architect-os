# Plan: delivery

This is the plan the operator reads and approves before any work starts. Architect OS laid out this page from the approved plan data without a model: the text of each part is the plan's own, unchanged, and nothing on this page was written or reworded by a model.

- Plan fingerprint (SHA-256): `df6a76249dd932bec093e7a770fbd1b88415c5caf50dec031aaed61bca12cd59`
- Planning run: `run_human_demo`

## What will be done

The goal of the change, in the words of the plan.

Deliver human-readable plan validation.

## How it will be checked

How the team will know that the change works.

Verify Markdown summary and sealed approval flow.

## What is required

Each requirement the change must meet. Only what is listed here is part of the change: anything else is out of scope and will not be done.

- **FR-001**: Render readable plan summaries.
- **NFR-002**: Seal explicit operator approval.

## Work items

How the work is split: each item, its size, the items it waits for and the acceptance criteria it covers.

None stated in the plan.

## Acceptance criteria (2)

The statements a reviewer checks one by one before the change is accepted, each with the requirements it proves.

- **AC-001** (proves FR-001): Show a scannable Markdown summary without raw JSON.
- **AC-002** (proves NFR-002): Write a sealed decision file only after explicit confirmation.

## Files that will change

The files the plan expects to change. The plan names each file but not its role: the reviewers judge every change against the acceptance criteria above.

None stated in the plan.

## Risks

What could go wrong, in the words of the plan.

None stated in the plan.

## How the work is carried out

Who builds the change, which checks run on it and who reviews it, followed by the exact settings the host applies.

The change is written by the model **claude-sonnet-5-5**, with medium effort, for at most 1 minute.

Scouts before the build: none.

Checks after the build: none.

Reviews after the checks: none.

At most 2 sessions of the same kind run at the same time.

The exact settings:

- build:
  - model: `claude-sonnet-5-5`
  - effort: `medium`
  - limitSeconds: 60
- scouts: none
- checks: none
- reviews: none
- parallel: 2

## Questions answered before building

Each question a scout answers from the code before the build starts, without changing anything.

None stated in the plan.

## Independent review of this plan

Which model drafted the specification and the plan, and which other model reviewed each of them.

None: no independent model reviewed this plan.

## Words used on this page

- **Requirement**: Something the change must do. Its label starts with FR for a feature, or with NFR for a quality such as speed, safety or reliability.
- **Acceptance criterion**: A statement that is either true or false once the work is done. Its label starts with AC.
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

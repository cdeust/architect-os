# Report: `demo`

What the step built, how it was checked and who reviewed it, written by the host once the last review was over. Architect OS laid out this page without a model, from the record of the step and the receipts of its reviews. Each text a model wrote is shown as written, in an indented code block, and an invisible character shows as a code.

Each quoted text stands under the session that wrote it: the build for its departures from the plan, each review for its verdict. The host reworded none of them, and a reason of the host that refused a verdict may quote one.

- Admission receipt (SHA-256): `4444444444444444444444444444444444444444444444444444444444444444`

## Outcome

Whether the step passed and, when it did not, each reason the host recorded.

The step passed: the build completed, the plan sets no check and the plan sets no review.

## What was built

Who wrote the change, the plan the operator approved for it, and each departure from that plan the build declared, in its own words.

The change was written by the model `claude-sonnet-5-5` of `anthropic`, with `medium` effort, in 5 minutes; the session completed.

The build was given `brief.md`, next to this page; the step holds no approved plan document.

The departures from the plan the build declared:

The build declared no departure from the plan.

## Acceptance criteria and their proof

For each acceptance criterion of the approved plan, whose text is in the specification next to this page, what each review decided and the lines of the change it cites as proof. The host checked that each cited line exists; judging that it proves the criterion is the review's.

None: the step carries no acceptance criteria.

## Checks played

Each command the host ran on the changed code after the build, in the order of the plan, and its result.

None: the plan sets no check.

## Reviews

Each review of the change: its model, its verdict and each of its findings. Every finding is left open: no session acted on it after the review.

None: the plan sets no review.

## What is not proved or left to do

What the reviews left undecided or did not check, then what this page never establishes.

- No review judged the change.
- The host checked that each line a review cites exists in the change; it did not judge that the line proves what the review says.
- The gate of the repository, continuous integration and mutation testing run at delivery, after this page was written: this page holds none of their results, and no count of surviving mutants is recorded for the step.
- The transcripts of the sessions and the files the host kept stay on the operator's machine: their SHA-256 is below, their text is not published.

## Receipts this page is bound to

The SHA-256 of each file the host laid out this page from. The record of the step, record.json next to this page, holds the SHA-256 of this page in turn.

- The admission receipt of the step, in the host authority of the operator: `4444444444444444444444444444444444444444444444444444444444444444`.
- `brief.md`, next to this page: `752b014e4d90f9f6d33a625abd7211e5685d59a9402342053da44d37a569bb1b`.
- `step.json`, next to this page: `ca3d163bab055381827226140568f3bef7eaac187cebd76878e0b63e9e442356`.

## Words used on this page

- **Acceptance criteria**: Statements that are each either true or false once the work is done. Their labels start with AC.
- **Build**: The model session that writes the change, inside an isolated copy of the repository.
- **Check**: A command the host runs on the changed code, such as the tests. It passes or it fails.
- **Review**: A model session, other than the one that built the change, that reads it and judges each acceptance criterion.
- **Effort**: How much reasoning a model session may spend, from low to max.
- **Host**: The Architect OS program that runs on the operator's machine, starts every session and commits the result. No model can change what it does.
- **Verdict**: What a review returns: accept, or request changes, with a status for each acceptance criterion and each declared departure. The host refuses a verdict that cites a line the change does not hold.
- **Finding**: A problem a review reports, at a file and a line. A finding of the level proposal never blocks; any other blocks the step.
- **Departure**: A point where the build says it did not follow the brief, and what it did instead. Each review verifies or refutes it.
- **Receipt**: A file the host wrote at a moment of the work, named here by its SHA-256, so anyone holding it can check it is the one this page was laid out from.

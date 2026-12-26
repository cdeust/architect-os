# Report: `demo`

What the step built, how it was checked and who reviewed it, written by the host once the last review was over. Architect OS laid out this page without a model, from the record of the step and the receipts of its reviews. Each text a model wrote is shown as written, in an indented code block.

Each quoted text stands under the session that wrote it: the build for its departures from the plan, each review for its verdict. The host reworded none of them, and a reason of the host that refused a verdict may quote one.

A character a person cannot see shows in a quoted text as its code, `\u{…}`, and a backslash a text holds before `u{` shows as `\u{5c}`: each code stands for one character the host coded.

- Admission receipt (SHA-256): `4444444444444444444444444444444444444444444444444444444444444444`

## Outcome

Whether the step passed and, when it did not, each reason the host recorded.

The step was refused, for these reasons:

- The review `correctness` accepted with a finding that blocks, a criterion not met or a departure not verified.
- The review `secure` requested changes.

## What was built

Who wrote the change, the plan the operator approved for it, and each departure from that plan the build declared, in its own words.

The change was written by the model `claude-sonnet-5-5` of `anthropic`, with `medium` effort, in 10 minutes; the session completed.

The plan the operator approved is `plan.md`, next to this page, and its specification `spec.md`; the build was given `brief.md`, laid out from the same plan.

The departures from the plan the build declared:

- The departure `CL-1` leaves this item of the brief:

      Keep the list in one file

  and does this instead:

      Two files, one per kind

  It cites:

      src/a.ts:1

  The review `correctness` did not check it:

      The kinds are split as the departure says.

  The review `secure` verified it:

      The kinds are split as the departure says.

  The review `style` verified it:

      The kinds are split as the departure says.

- The departure `CL-2` leaves this item of the brief:

      Keep the list in one file

  and does this instead:

      Two files, one per kind

  It cites:

      src/a.ts:1

  The review `correctness` verified it:

      The kinds are split as the departure says.

  The review `secure` refuted it:

      The kinds are split as the departure says.

  The review `style` verified it:

      The kinds are split as the departure says.

## Acceptance criteria and their proof

For each acceptance criterion of the step, what each review decided and the lines it cites as proof. The host found each cited line, as quoted, in the worktree the build left, or, for a line the page says so of, at the commit the build or the step started from; judging that it proves the criterion is the review's.

The text of each criterion is in `spec.md`, next to this page.

### `AC-1`

- The review `correctness` could not establish it.

  Its reason:

      The kinds are split as the departure says.

- The review `secure` found it met.

  It cites these lines, each found as quoted by the host:

      src/a.ts:1: export const kinds = ['a', 'b'];

  Its reason:

      The kinds are split as the departure says.

- The review `style` found it met.

  It cites these lines, each found as quoted by the host:

      src/a.ts:1: export const kinds = ['a', 'b'];

  Its reason:

      The kinds are split as the departure says.

## Checks played

Each command the host ran on the changed code after the build, in the order of the plan, and its result.

- `types`: runs `npm run typecheck`, for at most 10 minutes: passed in 42 seconds.

## Reviews

Each review of the change: its model, its verdict and each of its findings. Every finding is left open: no session acted on it after the review.

### `correctness`

Made by the model `claude-opus-5-5` of `anthropic`, with `high` effort, in 2 minutes, on every dimension. Its verdict: `accept`.

Its findings (1):

- a breach of a rule of the repository, which blocks the step, at this line:

      src/a.ts:1

  Its reason:

      The kinds are split as the departure says.

What it says it did not check:

- Item 1:

      The kinds are split as the departure says.

- Item 2:

      The second kind.

### `secure`

Made by the model `claude-opus-5-5` of `anthropic`, with `high` effort, in 90 seconds, on every dimension. Its verdict: `request_changes`.

Its findings (1):

- a contradiction of a written decision, which blocks the step, at this line:

      src/a.ts:1
      export const kinds = ['a', 'b'];

  Its reason:

      The kinds are split as the departure says.

It names nothing it did not check.

### `style`

Made by the model `claude-opus-5-5` of `anthropic`, with `high` effort, in 1 minute, on every dimension. Its verdict: `accept`.

No finding.

What it says it did not check:

- Item 1:

      The kinds are split as the departure says.

## What is not proved or left to do

What the reviews left undecided or did not check, then what this page never establishes.

- `AC-1`: the review `correctness` could not establish it.
- The departure `CL-1`: the review `correctness` did not check it.
- The departure `CL-2`: the review `secure` refuted it.
- The review `correctness` names 2 things it did not check, quoted under its verdict.
- The review `style` names 1 thing it did not check, quoted under its verdict.
- The target description admitted for this step asks the delivery for no gate of the host, and for no continuous integration.
- The delivery applies the description it reads when it runs, and its part of the pull request says what it required.
- The host found each line a review cites, as quoted, in the worktree the build left or at the commit the build or the step started from; it did not judge that the line proves what the review says. A line found only at such a commit, a line removed since, may be all a met criterion cites: right for a criterion that asks to remove it, and the host does not tell that case from another.
- This page does not show the text of the files the host kept: their SHA-256 is below. They stay in the private state of the host, and a hosted Build also uploads those of its passes that were not accepted with its run on GitHub. The transcripts of the sessions are not kept: the host writes them under the run, which the first admission after the run has ended removes, and no SHA-256 binds them.

## Receipts this page is bound to

The SHA-256 of each file the host laid out this page from. The record of the step, record.json next to this page, holds the SHA-256 of this page in turn.

- The admission receipt of the step, in the host authority of the operator: `4444444444444444444444444444444444444444444444444444444444444444`.
- `brief.md`, next to this page: `752b014e4d90f9f6d33a625abd7211e5685d59a9402342053da44d37a569bb1b`.
- `step.json`, next to this page: `ca3d163bab055381827226140568f3bef7eaac187cebd76878e0b63e9e442356`.
- `spec.md`, next to this page: `603c828a03383f98b82bf9c6787deeb5c40c02871a1b8d6ba14b0d538020a02b`.
- `plan.md`, next to this page: `c3964bb3b70a957ec9b233c7dd3653f6ba17701ab00facf88ae1393dc6155577`.
- `tools/plan/plan-form.json`, the words of this page, in the launcher: `7847b245261a728661273aabfe4e584adf040b0b9b03f4e91464231b360af29d`.
- `build.claims.json`, kept by the host under the run `r0fixture`: `9ab10f0f885c9c17b9bb160e685330f8e0891ef8f13bba2ae0d86091e62bb844`.
- `check.types.json`, kept by the host under the run `r0fixture`: `cf4eea5f62e851636c7e2eb7827ee84fd6944e1a0fb501afb6ceb7670f5073c2`.
- `review.correctness.verdict.json`, kept by the host under the run `r0fixture`: `207ac71b6f7a14bb4c4d4ffb36630320735b3df08165cc89b3229fd430f879c3`.
- `review.secure.verdict.json`, kept by the host under the run `r0fixture`: `4ee21b5189f03d22d57ff3bdf85be7b72d59d8522f1893fc86f3c4953712974e`.
- `review.style.verdict.json`, kept by the host under the run `r0fixture`: `da6cd8cf2c9d13af1ca26a1540c5db9f1586fba9869815a0ba1bd831a4f6d713`.

## Words used on this page

- **Acceptance criteria**: Statements that are each either true or false once the work is done. Their labels start with AC.
- **Build**: The model session that writes the change, inside an isolated copy of the repository.
- **Check**: A command the host runs on the changed code, such as the tests. It passes or it fails.
- **Review**: A model session, other than the one that built the change, that reads it and judges each acceptance criterion.
- **Effort**: How much reasoning a model session may spend, from low to max.
- **Host**: The Architect OS program that runs on the operator's machine, starts every session and commits the result. No model can change what it does.
- **Verdict**: What a review returns: accept, or request changes, with a status for each acceptance criterion and each declared departure. The host refuses a verdict that cites a line it finds, as quoted, neither in the worktree the build left nor at the commit the build or the step started from.
- **Finding**: A problem a review reports, at a file and a line. A finding of the level proposal never blocks; any other blocks the step.
- **Departure**: A point where the build says it did not follow the brief, and what it did instead. Each review verifies it, refutes it or says it did not check it.
- **Receipt**: A file the host wrote at a moment of the work, named here by its SHA-256, so anyone holding it can check it is the one this page was laid out from.

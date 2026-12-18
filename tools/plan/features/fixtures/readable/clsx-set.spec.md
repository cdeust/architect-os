# Specification: `clsx-set`

The specification the plan was built from: what the change must do and how each part will be accepted. Architect OS laid out this page without a model. Each text it quotes stands as written on lines of its own, between two lines of backticks that GitHub draws as a box, and an invisible character shows as a code.

The requirements, criteria and work items on this page were drafted by the model `anthropic claude-sonnet-5-5` and reviewed by the model `anthropic claude-opus-5-5`; no model reviewed a text it drafted.

- Specification fingerprint (SHA-256): `2017b07952fc6f3f6ff064c31097d3a5ee7f9bd7c968dd5f99f23ad4dcca1cb6`
- Planning run: `run_clsx_set01`

## What is required

Each requirement the change must meet. Only what is listed here is part of the change: anything else is out of scope and will not be done.

- `FR-1`
  ```text
  clsx accepts a Set of class names and joins its truthy string entries in insertion order.
  ```
- `NFR-1`
  ```text
  The minified size of clsx grows by at most 40 bytes.
  ```

## Work items

How the work is split: each item, its size, the items it waits for and the acceptance criteria it covers.

| Work item | Size (story points) | Waits for | Acceptance criteria it covers |
| --- | --- | --- | --- |
| `TICKET-001` | 2 | nothing | `AC-1` and `AC-2` |
| `TICKET-002` | 1 | `TICKET-001` | `AC-3` |

## Acceptance criteria (3)

The statements a reviewer checks one by one before the change is accepted, each with the requirements it proves.

- `AC-1` (proves `FR-1`)
  ```text
  clsx(new Set(['a', 'b'])) returns 'a b'.
  ```
- `AC-2` (proves `FR-1`)
  ```text
  clsx(new Set(['a', '', null, 'b']), 'c') returns 'a b c': empty and null entries are skipped.
  ```
- `AC-3` (proves `NFR-1`)
  ```text
  The size check of the repository passes with a growth of at most 40 bytes.
  ```

## Words used on this page

- **Requirement**: Something the change must do. Its label starts with FR for a feature, or with NFR for a quality such as speed, safety or reliability.
- **Acceptance criteria**: Statements that are each either true or false once the work is done. Their labels start with AC.
- **Work item**: A part of the work with its own label, which starts with TICKET, its size and its acceptance criteria.
- **Story points**: The relative size of a work item, not a number of hours.
- **Check**: A command the host runs on the changed code, such as the tests. It passes or it fails.
- **Fingerprint**: A SHA-256 digest of the data this page was laid out from. Changing a single character of that data changes the fingerprint, so the fingerprint proves which data the page shows.
- **Planning run**: The label of the planning session that produced the specification.

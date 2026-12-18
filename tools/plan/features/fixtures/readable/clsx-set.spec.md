# Specification: clsx-set

This is the specification the plan was built from: what the change must do and how each part of it will be accepted. Architect OS laid out this page from the specification data without a model: the text of each part is the specification's own, unchanged.

- Specification fingerprint (SHA-256): `2017b07952fc6f3f6ff064c31097d3a5ee7f9bd7c968dd5f99f23ad4dcca1cb6`
- Planning run: `run_clsx_set01`

## What is required

Each requirement the change must meet. Only what is listed here is part of the change: anything else is out of scope and will not be done.

- **FR-1**: clsx accepts a Set of class names and joins its truthy string entries in insertion order.
- **NFR-1**: The minified size of clsx grows by at most 40 bytes.

## Work items

How the work is split: each item, its size, the items it waits for and the acceptance criteria it covers.

| Work item | Size (story points) | Waits for | Acceptance criteria it covers |
| --- | --- | --- | --- |
| TICKET-001 | 2 | nothing | AC-1 and AC-2 |
| TICKET-002 | 1 | TICKET-001 | AC-3 |

## Acceptance criteria (3)

The statements a reviewer checks one by one before the change is accepted, each with the requirements it proves.

- **AC-1** (proves FR-1): clsx(new Set(\['a', 'b'\])) returns 'a b'.
- **AC-2** (proves FR-1): clsx(new Set(\['a', '', null, 'b'\]), 'c') returns 'a b c': empty and null entries are skipped.
- **AC-3** (proves NFR-1): The size check of the repository passes with a growth of at most 40 bytes.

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

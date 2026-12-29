---
paths:
  - 'rattle/**'
  - 'docs/diagrams/**'
  - 'docs/design/journal/**'
---

# Rattle, diagrams, and journal rules

- **Rattle (`rattle/`):** update `specs`, `src`, and `proofs` together, then regenerate and commit the table in `rattle/tables/*.tsv`. Never edit a `.tsv` table by hand. Register new decision readers in `rattle/surface.json`.
- **Diagrams (`docs/diagrams/`):** edit sources in `docs/diagrams/architecture/`, then run `./aos -- npm run diagram:architecture` (or `./aos -- npm run diagram:isolation` for sandbox profiles). Do not hand-edit generated SVGs or `docs/catalogue.md`.
- **Journal (`docs/design/journal/`):** existing files and `docs/design/journal.md` are sealed — never rewrite, rename, or delete them. Add a fresh file named `<number>.md` (no slug, no leading zero, strictly above the highest used number) starting with `## <number>. <title> (<day> <month> <year>)` (lowercase French month) and containing no second `## <number>.` heading.

import '../../scripts/require-run.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ArchitectureRefused, writeArchitectureImages } from '../support/architecture-image.js';
import { writePlaybookImage } from '../support/playbook-image.js';
import { writeTogetherImage } from '../support/three-repositories-image.js';

// `npm run diagram:architecture`: writes the views of docs/diagrams/ whole (overview.svg, explain/<id>.svg, the
// contents of the catalogue architecture.svg and its parts catalogue/<anchor>.svg) and docs/catalogue.md, from docs/diagrams/architecture/ and the roadmap of docs/technical-reference.md, each
// only when it differs, and prints the paths it wrote (features/arch/architecture-diagram.feature runs
// writeArchitectureImages on a copy of them); then the view of the playbook, playbook.svg, from playbook.json and the
// same bricks (features/arch/playbook-diagram.feature runs writePlaybookImage on a copy); then the view the three
// repositories share, three-repositories.svg (features/arch/three-repositories-diagram.feature).

try {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  for (const path of [
    ...writeArchitectureImages(root),
    ...writePlaybookImage(root),
    ...writeTogetherImage(root),
  ])
    process.stdout.write(`${path}\n`);
} catch (error) {
  if (!(error instanceof ArchitectureRefused)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 2;
}

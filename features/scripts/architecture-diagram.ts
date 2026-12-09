import '../../scripts/require-run.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ArchitectureRefused, writeArchitectureImages } from '../support/architecture-image.js';

// `npm run diagram:architecture`: writes the three views of docs/diagrams/ whole (overview.svg, explain/<id>.svg and the
// catalogue architecture.svg), from docs/diagrams/architecture/ and the roadmap of docs/technical-reference.md, each
// only when it differs, and prints the paths it wrote (features/arch/architecture-diagram.feature runs
// writeArchitectureImages on a copy of them).

try {
  for (const path of writeArchitectureImages(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')))
    process.stdout.write(`${path}\n`);
} catch (error) {
  if (!(error instanceof ArchitectureRefused)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 2;
}

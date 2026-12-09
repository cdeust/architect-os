import '../../scripts/require-run.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ArchitectureRefused, writeArchitectureImage } from '../support/architecture-image.js';

// `npm run diagram:architecture`: writes docs/diagrams/architecture.svg whole, from docs/diagrams/architecture/
// (frame.json and one file per brick) and the roadmap of docs/technical-reference.md, when it differs
// (features/arch/architecture-diagram.feature runs writeArchitectureImage on a copy of them).

try {
  writeArchitectureImage(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'));
} catch (error) {
  if (!(error instanceof ArchitectureRefused)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 2;
}

import '../../scripts/require-run.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeIsolationImage } from '../support/isolation-image.js';

// `npm run diagram:isolation`, after a build (it imports the built @architect-os/sandbox): writes
// docs/diagrams/isolation-profiles.svg whole, from the six files of packages/sandbox/profiles, when it differs
// (features/arch/isolation-diagram.feature runs writeIsolationImage on a copy of them).

writeIsolationImage(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'));

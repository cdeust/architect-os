import '../../scripts/require-run.mjs';
import { diagramCommand } from '../support/diagram-command.js';
import { ISOLATION_IMAGE, writeIsolationImage } from '../support/isolation-image.js';

// `npm run diagram:isolation`, after a build (it imports the built @architect-os/sandbox): writes
// docs/diagrams/isolation-profiles.svg whole, from the six files of packages/sandbox/profiles, when it differs
// (features/arch/isolation-diagram.feature runs writeIsolationImage on a copy of them).

diagramCommand((root) => (writeIsolationImage(root) ? [ISOLATION_IMAGE] : []));

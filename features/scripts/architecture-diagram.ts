import '../../scripts/require-run.mjs';
import { writeArchitectureImages } from '../support/architecture-image.js';
import { diagramCommand } from '../support/diagram-command.js';
import { writeHeroImage } from '../support/hero-image.js';
import { writePlaybookImage } from '../support/playbook-image.js';
import { writeTogetherImage } from '../support/three-repositories-image.js';

// `npm run diagram:architecture`: writes the views of docs/diagrams/ whole (overview.svg, explain/<id>.svg, the
// contents of the catalogue architecture.svg and its parts catalogue/<anchor>.svg) and docs/catalogue.md, from docs/diagrams/architecture/ and the roadmap of docs/technical-reference.md, each
// only when it differs, and prints the paths it wrote (features/arch/architecture-diagram.feature runs
// writeArchitectureImages on a copy of them); then the view of the playbook, playbook.svg, from playbook.json and the
// same bricks (features/arch/playbook-diagram.feature runs writePlaybookImage on a copy); then the view the three
// repositories share, three-repositories.svg (features/arch/three-repositories-diagram.feature), and the hero of the
// README, hero.svg, from hero.json and the files of that view (features/arch/hero-diagram.feature).

diagramCommand((root) => [
  ...writeArchitectureImages(root),
  ...writePlaybookImage(root),
  ...writeTogetherImage(root),
  ...writeHeroImage(root),
]);

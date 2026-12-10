import '../../scripts/require-run.mjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { renderIntentTemplate } from '../../tools/plan/src/application/intent.js';
import { loadIntentForm, pluginIntentTemplatePath } from '../../tools/plan/src/infrastructure/forms.js';

// `npm run intent:template`: writes plugins/architect-os/templates/intent.md whole, from tools/plan/intent-form.json,
// when it differs (tools/plan/features/intent-form.feature requires the committed file to equal it). No second source.

const file = pluginIntentTemplatePath();
const next = renderIntentTemplate(loadIntentForm());
let current: string | undefined;
try {
  current = readFileSync(file, 'utf8');
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}
if (next !== current) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, next);
}
process.stdout.write(`${next === current ? 'unchanged' : 'written'}: ${file}\n`);

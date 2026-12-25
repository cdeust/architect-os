import './require-run.mjs';
import { resolve } from 'node:path';
import { isUnanswered, SILENCE } from '@architect-os/contracts';
import producer from '../tools/define/producer.json' with { type: 'json' };
import { installSpec } from './spec-producer.mjs';

try {
  await installSpec(resolve('.spec-producer'), producer);
} catch (error) {
  // The word for which job-retry.yml starts the job again (docs/design/journal/445.md).
  if (isUnanswered(error)) console.log(SILENCE);
  console.error('SPEC_PROVISION_FAILED');
  process.exitCode = 1;
}

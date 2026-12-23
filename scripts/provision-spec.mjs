import './require-run.mjs';
import { resolve } from 'node:path';
import producer from '../tools/define/producer.json' with { type: 'json' };
import { installSpec } from './spec-producer.mjs';

try {
  await installSpec(resolve('.spec-producer'), producer);
} catch {
  console.error('SPEC_PROVISION_FAILED');
  process.exitCode = 1;
}

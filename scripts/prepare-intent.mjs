// The first job of stage-delivery.yml runs only the main checkout. The App runs on a separate runner.
import './require-run.mjs';
import { appendFileSync, readFileSync } from 'node:fs';
import { INTENT_MAX_BYTES, intentProvider, IntentRefusal, parseIntent } from '@architect-os/contracts';
import { loadIntentForm } from '@architect-os/sandbox';
import { hasHostedProviderJob } from './spec-attempt.mjs';
import { prepareStage } from './stage-git.mjs';

try {
  const { GITHUB_EVENT_PATH, GITHUB_OUTPUT, GITHUB_SHA, GITHUB_TOKEN } = process.env;
  if (!GITHUB_TOKEN || !GITHUB_OUTPUT) throw Error('INTENT_ENVIRONMENT_INVALID');
  const { step, intent } = JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8')).inputs;
  const { head } = prepareStage('intent', step, GITHUB_SHA, GITHUB_TOKEN, () => {
    if (typeof intent !== 'string' || Buffer.byteLength(intent) > INTENT_MAX_BYTES || !intent.isWellFormed())
      throw Error('INTENT_FILE_INVALID');
    const provider = intentProvider(parseIntent(loadIntentForm(), intent));
    if (!hasHostedProviderJob(provider, process.env)) throw Error('INTENT_PROVIDER_RUNNER_UNAVAILABLE');
    return { 'intent.md': Buffer.from(intent) };
  });
  appendFileSync(GITHUB_OUTPUT, 'name=' + step + '\nhead=' + head + '\n');
} catch (error) {
  const code = error instanceof IntentRefusal ? error.code : error.message;
  console.error(/^INTENT_[A-Z_]+$/.test(code) ? code : 'INTENT_PREPARATION_FAILED');
  process.exitCode = 1;
}

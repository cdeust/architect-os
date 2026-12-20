import './require-run.mjs';
import { checkSpecBase } from './stage-git.mjs';

try {
  const { STEP, EXECUTION_SHA, GITHUB_TOKEN } = process.env;
  if (!GITHUB_TOKEN) throw Error('SPEC_ENVIRONMENT_INVALID');
  checkSpecBase(STEP, EXECUTION_SHA, GITHUB_TOKEN);
} catch (error) {
  console.error(/^SPEC_[A-Z_]+$/.test(error.message) ? error.message : 'SPEC_PREFLIGHT_FAILED');
  process.exitCode = 1;
}

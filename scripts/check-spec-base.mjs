import './require-run.mjs';
import { checkStageBase, reviewedStage } from './stage-git.mjs';

try {
  const { STEP, EXECUTION_SHA, GITHUB_TOKEN, STAGE = 'spec' } = process.env;
  const kind = reviewedStage(STAGE);
  if (!GITHUB_TOKEN) throw Error(kind.toUpperCase() + '_ENVIRONMENT_INVALID');
  checkStageBase(kind, STEP, EXECUTION_SHA, GITHUB_TOKEN);
} catch (error) {
  console.error(
    /^(?:SPEC|PLAN)_[A-Z_]+$|^STAGE_INVALID$/.test(error.message) ? error.message : 'STAGE_PREFLIGHT_FAILED',
  );
  process.exitCode = 1;
}

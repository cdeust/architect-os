import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import {
  canonicalIntent,
  INTENT_MAX_BYTES,
  parseIntent,
  STEP_ARTIFACT_MAX_BYTES,
} from '@architect-os/contracts';
import { sha256 } from '@architect-os/sandbox/step-record';
import { packPlanStage, readPlanStage } from '../../src/application/plan-stage.js';
import { readBuildStage, type BuildStageReader } from '../../src/infrastructure/build-stage.js';
import { loadIntentForm } from '../../src/infrastructure/forms.js';
import { reviewedPlanExample } from './plan-stage.js';

const intentText =
  '# Intent: Set a class\nAuthor: Team\nStatus: ready\n\n## Problem\nAn input is missing.\n\n## Proposed outcome\nAllow a set.\n\n## Affected users and systems\nReaders.\n\n## Constraints\nLow.\n';
const base = 'a'.repeat(40);
const execution = 'b'.repeat(40);
const scope = 'c'.repeat(40);
const intent = 'd'.repeat(40);
const previous = 'e'.repeat(40);
const revert = 'f'.repeat(40);
const reportCommit = '2'.repeat(40);
const code = 'src/main.ts';
const dir = 'steps/_review/clsx-set/';
const page = dir + 'intent.md';
const report = dir + 'reports/pass.json';

function fixture(trial: string) {
  let source = intentText;
  if (trial === 'intent at byte limit') source += '\n'.repeat(INTENT_MAX_BYTES - Buffer.byteLength(source));
  if (trial === 'final spaces in intent') source = source.replace('Low.\n', 'Low.  \n');
  const intentForm = loadIntentForm();
  const binding = {
    source_sha256: sha256(source),
    feature_sha256: sha256(canonicalIntent(intentForm, parseIntent(intentForm, source)).trim()),
  };
  // Match even a forged review binding to the supplied digests. Only re-reading the intent can detect the mismatch.
  if (trial === 'bad intent source') binding.source_sha256 = sha256('other');
  if (trial === 'bad intent feature') binding.feature_sha256 = sha256('other');
  const { expected, plan, form } = reviewedPlanExample(
    trial === 'repository skills',
    trial === 'other intent receipt' ? undefined : binding,
  );
  const proposal = packPlanStage(expected, plan, form);
  const approved = readPlanStage(expected, proposal, form);
  const decision = {
    step: trial === 'invalid step' ? '../other' : expected.step,
    execution_sha: trial === 'invalid execution' ? 'HEAD' : execution,
    base_sha: trial === 'invalid base' ? 'main' : trial === 'same base' ? execution : base,
    accepted_intent_v1: binding,
    policy:
      trial === 'substituted policy'
        ? Buffer.from(expected.policy.toString().replace('"test"', '"other"'))
        : expected.policy,
    drafter: expected.drafter,
    reviewer: trial === 'changed route' ? { ...expected.reviewer, model: 'other' } : expected.reviewer,
    ...(expected.policy_skills && { policy_skills: expected.policy_skills }),
  };
  const files: Record<string, Uint8Array> = { [page]: Buffer.from(source), ...expected.spec, ...proposal };
  if (trial === 'prefixed revision') decision.execution_sha = 'x' + execution;
  if (trial === 'suffixed revision') decision.base_sha = base + 'x';
  const entries = Object.keys(files);
  const baseTree = [code];
  const reports = ['report', 'report alias', 'executable report'].includes(trial) ? [report] : [];
  if (trial === 'execution report') reports.push('steps/clsx-set/reports/pass.json');
  if (trial === 'unrelated report') reports.push('reports/clsx-set/pass.json');
  if (trial === 'report alias') reports.push(dir + 'reports/PASS.json');
  if (trial === 'shared report directory') reports.push(dir + 'reports/run/a', dir + 'reports/run/b');
  if (trial === 'ancestor alias') reports.push(dir + 'reports/Log/a', dir + 'reports/log/b');
  if (trial === 'Unicode alias') reports.push(dir + 'reports/Straße', dir + 'reports/STRASSE');
  if (trial === 'parent file') reports.push(report, report + '/a');
  if (trial === 'parent alias') reports.push(report, dir + 'reports/PASS.json/a');
  const spec = Object.keys(expected.spec);
  // Keep the pre-existing files in both trees. Otherwise a plain deletion check could hide a missing
  // test for occupancy of the review or execution folder.
  const occupied: Record<string, string> = {
    'occupied execution': 'steps/clsx-set/step.json',
    'occupied review': dir + 'other.md',
    'folded execution': 'steps/CLSX-set/step.json',
    'folded review': 'steps/_REVIEW/CLSX-set/intent.md',
    'review parent file': 'steps/_review',
    'root file': 'steps',
    'review path is a file': 'steps/_review/clsx-set',
    'execution path is a file': 'steps/clsx-set',
    'existing sibling': 'steps/_review/clsx-set-other/intent.md',
  };
  if (occupied[trial]) baseTree.push(occupied[trial]);
  const head = [...baseTree, ...entries, ...reports];
  if (trial === 'base file removed') head.shift();
  if (trial === 'duplicate path') head.push(page);
  if (trial === 'unlisted change') head.push('run.sh');
  if (trial === 'replaced source path') head[0] = 'src/other.ts';
  if (trial === 'replacement delta') spec[0] = code;
  if (trial === 'occupied base') baseTree.push(page);
  if (trial === 'alias in base') baseTree.push('Steps/_review/CLSX-set/intent.md');
  if (trial === 'extra step path') spec.push(dir + 'note.md');
  if (trial === 'another step') spec.push('steps/_review/other/intent.md');
  if (trial === 'folded step') spec.push('steps/_review/CLSX-SET/brief.md');
  if (trial === 'unreported input') spec.pop();
  const modes = head.filter(
    (path) =>
      !(trial === 'linked policy' && path === dir + 'policy.json') &&
      !(trial === 'executable report' && path === report),
  );
  if (trial === 'duplicate mode') modes.push(page);
  if (trial === 'empty mode path') modes.push('');
  const planPaths = Object.keys(proposal);
  if (trial === 'missing plan change') planPaths.pop();
  if (trial === 'code added in merge') planPaths.push(code);
  if (trial === 'intent edited in Plan') planPaths.push(page);
  const replay = trial === 'reverted Plan' || trial === 'code then revert';
  const earlier = trial === 'code then revert' ? [code] : planPaths;
  const history: Record<string, { parents: string[]; paths: string[] }> = {
    [execution]: {
      parents: [replay ? revert : reports.length ? reportCommit : scope, '1'.repeat(40)],
      paths: planPaths,
    },
    [reportCommit]: { parents: [scope], paths: reports },
    [revert]: { parents: [previous], paths: earlier },
    [previous]: { parents: [scope], paths: earlier },
    [scope]: { parents: [trial === 'cycle' ? execution : intent], paths: spec },
    [intent]: {
      parents: trial === 'second parent only' ? [previous, base] : [base],
      paths: [page],
    },
  };
  if (trial === 'second parent only') history[previous]!.parents = [];
  if (trial === 'invalid parent') history[scope]!.parents = ['main'];
  if (trial === 'wrong merge paths') {
    planPaths[0] = page;
    spec.push(dir + 'plan.md');
  }
  if (trial.startsWith('missing ') && trial !== 'missing plan change')
    delete files[dir + trial.slice('missing '.length)];
  if (trial.startsWith('changed ') && trial !== 'changed route')
    files[dir + trial.slice('changed '.length)] = Buffer.from('other\n');
  if (trial === 'invalid intent UTF-8') files[page] = Buffer.from([255]);
  if (trial === 'oversized intent') files[page] = Buffer.alloc(INTENT_MAX_BYTES + 1);
  if (trial === 'oversized document') files[dir + 'define.json'] = Buffer.alloc(STEP_ARTIFACT_MAX_BYTES + 1);
  const reads: string[] = [];
  const trees: string[] = [];
  const commits: string[] = [];
  const reader: BuildStageReader = {
    async tree(sha) {
      trees.push(sha);
      if (sha === base) return trial === 'truncated base' ? 'truncated' : baseTree;
      assert.equal(sha, execution);
      return trial === 'truncated tree' ? 'truncated' : head;
    },
    async regularFiles(sha) {
      assert.equal(sha, execution);
      return trial === 'truncated modes' ? 'truncated' : modes;
    },
    async commit(sha) {
      const repeated = commits.includes(sha);
      commits.push(sha);
      if (repeated) throw Error('duplicate forge request');
      const commit = history[sha]!;
      if (trial === 'forge failure') throw Error('private data');
      return {
        sha: trial === 'substituted commit' ? base : sha,
        parents: commit.parents,
        paths: trial === 'truncated commit' ? 'truncated' : commit.paths,
      };
    },
    async file(sha, path, limit) {
      assert.equal(sha, execution);
      assert.equal(limit, path === page ? INTENT_MAX_BYTES : STEP_ARTIFACT_MAX_BYTES);
      reads.push(path);
      return files[path];
    },
  };
  return { decision, reader, reads, trees, commits, entries, approved, proposal };
}

Then('Build refuses the cycle before requesting the same commit twice', async function () {
  const { decision, reader, commits } = fixture('cycle');
  await assert.rejects(readBuildStage(decision, reader), { message: 'BUILD_STAGE_INVALID' });
  assert.deepEqual(commits, [execution, scope]);
});

Then('Build refuses {string} before asking the forge for a tree', async function (trial: string) {
  const { decision, reader, trees } = fixture(trial);
  await assert.rejects(readBuildStage(decision, reader), { message: 'BUILD_STAGE_INVALID' });
  assert.deepEqual(trees, []);
});

Then('Build refuses the oversized Define before fetching another document', async function () {
  const { decision, reader, reads } = fixture('oversized document');
  await assert.rejects(readBuildStage(decision, reader), { message: 'BUILD_STAGE_INVALID' });
  assert.equal(reads.at(-1), dir + 'define.json');
});

Then('reading Build inputs with {string} yields {string}', async function (trial: string, result: string) {
  const { decision, reader, reads, entries, approved, proposal } = fixture(trial);
  const reading = readBuildStage(decision, reader);
  if (result === 'refused') {
    await assert.rejects(reading, { message: 'BUILD_STAGE_INVALID' });
    return;
  }
  assert.deepEqual(await reading, {
    ...approved,
    execution_sha: execution,
    base_sha: base,
    inputs: { ...approved.prepared.files, 'plan.md': Buffer.from(proposal[dir + 'plan.md']!).toString() },
  });
  assert.deepEqual(reads.sort(), entries.sort());
});

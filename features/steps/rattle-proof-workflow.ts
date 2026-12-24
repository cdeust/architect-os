import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { CALLER, READER, RECORD } from '../support/rattle-proof.js';
import { ROOT, Then } from './helpers.js';

/** The workflow that calls the proof, gate-proof.yml (docs/design/journal/430.md). */

const OUTPUTS = ['commit', 'judge', 'surface', 'record', 'run', 'attempt', 'proved'];
/** What a pull request that changes it runs its own proof for: the files that judge, and the workflow. */
const PATHS = [
  READER,
  CALLER,
  ...[
    'MODULE.bazel',
    'MODULE.bazel.lock',
    'pins.json',
    'prove.sh',
    'record.py',
    'surface.py',
    `tables/${RECORD}.tsv`,
  ].map((path) => `rattle/${path}`),
];
const expression = (said: string): string => `\${{ ${said} }}`;
/** The whole of the job is compared: what it may do is what is written here. */
function assertProof(text: string): void {
  const { name, on, permissions, jobs, ...others } = parse(text) as Record<string, unknown> & {
    on: Record<string, unknown> & { workflow_call: { outputs?: Record<string, { description?: string }> } };
    jobs: Record<string, Record<string, unknown> & { steps: Record<string, unknown>[] }>;
  };
  assert.deepEqual([name, others], ['gate proof', {}]);
  const said = on.workflow_call.outputs ?? {};
  for (const output of OUTPUTS) assert.ok(said[output]?.description, `the output ${output} says what it is`);
  assert.deepEqual(on, {
    workflow_call: {
      outputs: Object.fromEntries(
        OUTPUTS.map((output) => [
          output,
          { description: said[output]?.description, value: expression(`jobs.proof.outputs.${output}`) },
        ]),
      ),
    },
    pull_request: { paths: PATHS },
  });
  assert.deepEqual(permissions, { contents: 'read', attestations: 'read' });
  assert.deepEqual(Object.keys(jobs), ['proof']);
  const { steps, 'timeout-minutes': limit, ...job } = jobs['proof']!;
  assert.deepEqual(job, {
    name: 'proof',
    'runs-on': 'ubuntu-24.04',
    // Nothing of the step that runs programs of the judged commit, but that it succeeded.
    outputs: {
      commit: expression('steps.name.outputs.commit'),
      judge: expression('steps.name.outputs.judge'),
      surface: expression('steps.name.outputs.surface'),
      record: expression('steps.name.outputs.record'),
      run: expression("steps.name.outputs.run || (steps.proof.outcome == 'success' && github.run_id) || ''"),
      attempt: expression(
        "steps.name.outputs.attempt || (steps.proof.outcome == 'success' && github.run_attempt) || ''",
      ),
      proved: expression("steps.proof.outcome == 'success'"),
    },
  });
  assert.ok(Number.isInteger(limit), 'the job of the proof says how long a machine may hang');
  const [refusal, judged, judge, named, proof, ...more] = steps;
  assert.deepEqual(more, []);
  // An empty name would check out the commit of the event, which is the one that is judged.
  assert.deepEqual(refusal, {
    name: 'Refuse a run that does not say which commit this file is of',
    env: { JUDGE: expression('job.workflow_sha') },
    run: `printf '%s' "$JUDGE" | grep -Eqx '[0-9a-f]{40}'`,
  });
  for (const checkout of [judged, judge])
    assert.match(String(checkout?.['uses']), /^actions\/checkout@[0-9a-f]{40}$/);
  assert.deepEqual([judged?.['if'], judge?.['if']], [undefined, undefined]);
  assert.deepEqual(judged?.['with'], { path: 'judged', 'persist-credentials': false });
  assert.deepEqual(judge?.['with'], {
    ref: expression('job.workflow_sha'),
    path: 'judge',
    'persist-credentials': false,
  });
  assert.deepEqual(named, {
    name: 'Name what is to be proved, and the run that proved it',
    id: 'name',
    env: { GH_TOKEN: expression('github.token') },
    run: 'bash judge/rattle/prove.sh name judged "$RUNNER_TEMP/rattle"',
  });
  assert.deepEqual(proof, {
    name: 'Prove the decisions',
    id: 'proof',
    if: "steps.name.outputs.run == ''",
    run: 'bash judge/rattle/prove.sh prove "$RUNNER_TEMP/rattle"',
  });
}
const swap =
  (from: string, to: string) =>
  (text: string): string => {
    assert.ok(text.includes(from), `the committed file no longer has: ${from}`);
    return text.replace(from, () => to);
  };
const BREAKS: Record<string, (text: string) => string> = {
  'that a pull request may leave out of its own judgement': swap(
    '      - .github/workflows/gate-proof.yml\n',
    '',
  ),
  'that does not run for a change of what judges': swap('      - rattle/record.py\n', ''),
  'that judges with the files of the judged commit': swap('          ref: ${{ job.workflow_sha }}\n', ''),
  'that judges with the files of a branch': swap('ref: ${{ job.workflow_sha }}', 'ref: main'),
  'that goes on without the commit of its own file': swap(
    "        run: printf '%s' \"$JUDGE\" | grep -Eqx '[0-9a-f]{40}'\n",
    "        run: 'true'\n",
  ),
  'that names its record by the script of the judged commit': swap(
    'judge/rattle/prove.sh name',
    'judged/rattle/prove.sh name',
  ),
  'that proves by the script of the judged commit': swap(
    'judge/rattle/prove.sh prove',
    'judged/rattle/prove.sh prove',
  ),
  'that gives the token to the programs of the judged commit': swap(
    '        id: proof\n',
    '        id: proof\n        env:\n          GH_TOKEN: ${{ github.token }}\n',
  ),
  'that lets the programs of the judged commit say what was proved': swap(
    'surface: ${{ steps.name.outputs.surface }}',
    'surface: ${{ steps.proof.outputs.surface }}',
  ),
  'that names a run when the proof failed': swap(
    "(steps.proof.outcome == 'success' && github.run_id)",
    'github.run_id',
  ),
  'that says it proved what a record says': swap(
    "proved: ${{ steps.proof.outcome == 'success' }}",
    "proved: ${{ steps.name.outputs.run != '' }}",
  ),
  'that keeps the token in the judged repository': swap(
    'persist-credentials: false',
    'persist-credentials: true',
  ),
  'that does not name the run that proved': swap('steps.name.outputs.run || (', '('),
  'that takes an input': swap(
    '  workflow_call:\n',
    '  workflow_call:\n    inputs:\n      programs:\n        type: string\n',
  ),
  'that names the commit of the event and not the one it proved': swap(
    'steps.name.outputs.commit',
    'github.sha',
  ),
  'with another permission': swap('  attestations: read\n', '  attestations: write\n'),
  'that goes on after a failed proof': swap(
    '        id: proof\n',
    '        id: proof\n        continue-on-error: true\n',
  ),
  'that proves on a condition': swap(
    '    name: proof\n',
    "    name: proof\n    if: github.event_name == 'push'\n",
  ),
  'that runs another command': swap(
    'prove.sh prove "$RUNNER_TEMP/rattle"',
    'prove.sh prove "$RUNNER_TEMP/rattle" || true',
  ),
  'with a second job': swap(
    'jobs:\n',
    "jobs:\n  other:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: 'true'\n",
  ),
};
const committed = (): string => readFileSync(join(ROOT, CALLER), 'utf8');
Then('the workflow "gate-proof.yml" follows the rules of the proof', () => {
  assertProof(committed());
});
Then(/^a copy of "gate-proof.yml" (.+) breaks the rules of the proof$/, (fault: string) => {
  const broken = BREAKS[fault];
  assert.ok(broken !== undefined, `no copy of the workflow ${fault}`);
  const changed = broken(committed());
  assert.throws(() => {
    assertProof(changed);
  }, assert.AssertionError);
});

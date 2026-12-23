import assert from 'node:assert/strict';

/** What bands.yml may do with the delivery key and with the model (docs/design/journal/406.md), and its broken copies. */

interface Job {
  if?: string;
  needs?: string | string[];
  outputs?: Record<string, string>;
  secrets?: unknown;
}
/** The return to the version before (docs/design/journal/422.md): never a deployment, and only from the commit named. */
export const RELEASE_CALL = './.github/workflows/release.yml';
export const PULL_REQUEST_CALL = './.github/workflows/pull-request-delivery.yml';
/** A breach due a diagnosis. GitHub runs this job again alone when it failed, never when it answered. */
const DUE = "needs.detect.outputs.breach != ''";

/**
 * The control bands: from main alone, by its schedule or by hand, and every job after the detection, whose condition
 * holds the repository and the branch. One job hands the delivery key to the local delivery workflow, for a draft whose branch, commit and
 * title come from the script that reverted, and whose body is the intent the queue holds.
 */
export function checkBandsCaller(
  events: Record<string, unknown>,
  jobs: Record<string, Job>,
  main: string,
  secret: Record<string, string>,
): void {
  assert.deepEqual(Object.keys(events).sort(), ['schedule', 'workflow_dispatch']);
  assert.equal(events['workflow_dispatch'], null, 'a run by hand takes no input');
  const { detect, ...others } = jobs;
  const { propose, rollback } = jobs;
  assert.equal(detect?.if, main, 'the detection runs elsewhere than on main');
  assert.deepEqual(
    Object.entries(others).map(([id, job]) => [id, [job.needs].flat(), job.if]),
    [
      ['diagnose', ['detect'], DUE],
      ['hold', ['detect', 'diagnose'], "needs.diagnose.result == 'success'"],
      ['revert', ['detect', 'hold'], "needs.hold.outputs.revert != ''"],
      ['propose', ['hold', 'revert'], "needs.revert.result == 'success'"],
      ['rollback', ['hold'], "needs.hold.outputs.rollback != ''"],
      ['report', ['detect'], "!cancelled() && needs.detect.outputs.reading != ''"],
      [
        'explain',
        ['detect', 'diagnose', 'hold', 'report'],
        "!cancelled() && needs.detect.outputs.alert != ''",
      ],
      ['returned', ['hold', 'rollback', 'explain'], "!cancelled() && needs.hold.outputs.rollback != ''"],
    ],
  );
  assert.deepEqual(rollback, {
    name: 'Go back to the version before',
    needs: 'hold',
    if: "needs.hold.outputs.rollback != ''",
    permissions: { contents: 'write', deployments: 'write', actions: 'read' },
    uses: RELEASE_CALL,
    with: {
      operation: 'rollback',
      environment: 'production',
      suspect: '${{ needs.hold.outputs.rollback }}',
      from: '',
    },
  });
  assert.deepEqual(
    { ...propose },
    {
      name: 'Propose the revert as a draft',
      needs: ['hold', 'revert'],
      if: "needs.revert.result == 'success'",
      permissions: {},
      uses: PULL_REQUEST_CALL,
      with: {
        branch: '${{ needs.revert.outputs.branch }}',
        head_sha: '${{ needs.revert.outputs.head }}',
        title: '${{ needs.revert.outputs.title }}',
        body: '${{ needs.hold.outputs.body }}',
        draft: true,
      },
      secrets: secret,
    },
  );
  delete propose!.secrets;
}

const at = (yaml: string, find: string, replace: string): string => {
  assert.ok(yaml.includes(find), `the committed file no longer has: ${find}`);
  return yaml.replace(find, () => replace);
};

export const BANDS_BREAKS: Record<string, (yaml: string) => string> = {
  'that proposes a request ready to merge': (yaml) => at(yaml, '      draft: true\n', '      draft: false\n'),
  'that proposes a title of the model': (yaml) =>
    at(yaml, 'title: ${{ needs.revert.outputs.title }}', 'title: ${{ needs.diagnose.outputs.diagnosis }}'),
  'that hands the delivery key to a job of its own': (yaml) =>
    at(
      yaml,
      'BREACH: ${{ needs.detect.outputs.breach }}',
      'KEY: ${{ secrets.AOS_DELIVERY_APP_PRIVATE_KEY }}',
    ),
  'that runs on another branch': (yaml) => at(yaml, " && github.ref == 'refs/heads/main'", ''),
  'that never asks again about a breach the model did not answer': (yaml) =>
    at(yaml, `    if: ${DUE}\n`, `    if: ${DUE} && github.run_attempt == 1\n`),
  'that diagnoses without a breach': (yaml) => at(yaml, `    if: ${DUE}\n`, '    if: always()\n'),
  'whose diagnosis names another environment': (yaml) =>
    at(yaml, '    environment: claude-bot\n', '    environment: delivery\n'),
  'that deploys what a diagnosis asks for': (yaml) =>
    at(yaml, '      operation: rollback\n', '      operation: deploy\n'),
  'that goes back whatever the live version holds': (yaml) =>
    at(yaml, 'suspect: ${{ needs.hold.outputs.rollback }}', "suspect: ''"),
  'that tells of an alert once the model answered': (yaml) =>
    at(yaml, '    name: Report\n    needs: detect\n', '    name: Report\n    needs: [detect, diagnose]\n'),
  'that goes back without a word in the thread': (yaml) =>
    at(
      yaml,
      'if: "!cancelled() && needs.hold.outputs.rollback != \'\'"',
      "if: needs.report.result == 'success'",
    ),
  'started by a push too': (yaml) => at(yaml, '\non:\n', '\non:\n  push:\n'),
};

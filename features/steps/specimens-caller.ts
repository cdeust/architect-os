import assert from 'node:assert/strict';

/**
 * Who may replay the specimens of a branch, and what each job of specimens.yml holds (docs/design/journal/433.md); and
 * the broken copies. The branch is a text: its name, its commit and what it owes reach a program by its environment.
 */
interface Step {
  id?: string;
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}
interface Document {
  on: Record<string, unknown>;
  concurrency?: unknown;
  permissions?: unknown;
  jobs: Record<
    string,
    {
      if?: string;
      needs?: string | string[];
      environment?: unknown;
      permissions?: unknown;
      steps?: Step[];
    }
  >;
}
export const SPECIMENS = 'specimens.yml';
const KEY = '${{ secrets.AOS_DELIVERY_APP_PRIVATE_KEY }}';
const TOKEN = '${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}';
const OWNER =
  ' && github.actor == github.repository_owner && github.triggering_actor == github.repository_owner';

export function checkSpecimensCaller(doc: Document, main: string): void {
  assert.deepEqual(Object.keys(doc.on), ['workflow_dispatch']);
  assert.deepEqual(doc.concurrency, {
    group: 'specimens-${{ inputs.branch }}',
    'cancel-in-progress': false,
  });
  assert.deepEqual(doc.permissions, {});
  const jobs = Object.entries(doc.jobs);
  assert.deepEqual(
    Object.fromEntries(
      jobs.map(([id, job]) => [id, [[job.needs ?? []].flat(), job.if, job.environment, job.permissions]]),
    ),
    {
      plan: [[], main + OWNER, undefined, { contents: 'read' }],
      replay: [['plan'], "needs.plan.outputs.jobs != '[]'", 'claude-bot', { contents: 'read' }],
      deliver: [
        ['plan', 'replay'],
        "${{ !cancelled() && needs.plan.result == 'success' }}",
        'delivery',
        { contents: 'read' },
      ],
    },
  );
  for (const [id, { steps = [] }] of jobs) {
    const [checkout] = steps;
    assert.deepEqual(
      checkout?.with,
      { ref: '${{ github.sha }}', 'persist-credentials': false },
      `${id} runs the programs of another commit than that of main`,
    );
    for (const { run = '', name } of steps)
      assert.ok(!run.includes('${{'), `${id}: a text of the branch is a part of the command "${name}"`);
  }
  // The token pays in the one step that plays, and the key mints a token that writes files and nothing else.
  const holding = (secret: string) =>
    jobs.flatMap(([id, { steps = [] }]) =>
      steps.filter((step) => JSON.stringify(step).includes(secret)).map((step) => [id, step] as const),
    );
  const [[player, play], ...others] = holding(TOKEN) as [readonly [string, Step], ...unknown[]];
  assert.deepEqual([player, play.env?.['CLAUDE_CODE_OAUTH_TOKEN'], others], ['replay', TOKEN, []]);
  assert.deepEqual(
    holding(KEY).map(([id, step]) => [id, step.uses?.split('@')[0], step.with]),
    [
      [
        'deliver',
        'actions/create-github-app-token',
        {
          'client-id': '${{ vars.AOS_DELIVERY_APP_CLIENT_ID }}',
          'private-key': KEY,
          owner: 'cdeust',
          repositories: 'architect-os',
          'permission-contents': 'write',
        },
      ],
    ],
  );
}

const at = (text: string, find: string, replacement: string): string => {
  assert.ok(text.includes(find), `the committed file no longer has: ${find}`);
  return text.replace(find, () => replacement);
};
export const SPECIMENS_BREAKS: Record<string, (yaml: string) => string> = {
  'that anyone may ask to replay a branch': (yaml) =>
    at(yaml, '      && github.triggering_actor == github.repository_owner\n', ''),
  'that replays a branch from another branch than main': (yaml) =>
    at(yaml, "      && github.ref == 'refs/heads/main'\n", ''),
  'that runs the programs of the branch it replays': (yaml) =>
    at(yaml, '          ref: ${{ github.sha }}\n', '          ref: ${{ inputs.branch }}\n'),
  'that makes the name of the branch a part of a command': (yaml) =>
    at(yaml, 'scripts/hosted-specimens.mjs plan', 'scripts/hosted-specimens.mjs plan ${{ inputs.branch }}'),
  'that gives the subscription to the job that writes the branch': (yaml) =>
    at(
      yaml,
      '          GH_TOKEN: ${{ steps.app.outputs.token }}\n',
      '          GH_TOKEN: ${{ steps.app.outputs.token }}\n' +
        `          CLAUDE_CODE_OAUTH_TOKEN: ${TOKEN}\n`,
    ),
  'that writes more than files with the App': (yaml) =>
    at(
      yaml,
      '          permission-contents: write\n',
      '          permission-contents: write\n          permission-pull-requests: write\n',
    ),
  'that may replay one branch twice at once': (yaml) =>
    at(yaml, '  group: specimens-${{ inputs.branch }}\n', '  group: specimens-${{ github.run_id }}\n'),
};

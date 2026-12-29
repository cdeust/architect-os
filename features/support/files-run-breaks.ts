import { FX_GATE, rewrite, type Copy } from './architecture-copy.js';

// Broken copies of a job said to run the files of main, which starts a file of the change (`runsOf`, workflow-jobs.ts).

const CHECKOUT = '        uses: actions/checkout@0000000000000000000000000000000000000000\n        with:\n';
/** What such a job may do: a script of main reads the change. */
const READS = 'bash judge/read.sh judged';

/**
 * The job of main in the gate of the model takes the change too, each in its folder, and starts `command`; `change` is
 * then made to the text of the workflow.
 */
const takesBoth =
  (command: string, change: (text: string) => string = (text) => text) =>
  (c: Copy) =>
    rewrite(c, FX_GATE, (text) =>
      change(
        text.replace(
          / {6}- name: Take the files of main\n[^]*$/,
          () =>
            `      - name: Take the change\n${CHECKOUT}          path: judged\n` +
            `      - name: Take the files of main\n${CHECKOUT}          ref: \${{ job.workflow_sha }}\n          path: judge\n` +
            `      - run: ${command}\n`,
        ),
      ),
    );

/** Every form the jobs of the gate that take both have, and none that starts a file of the change. */
export const readsTheChange = takesBoth(
  `${READS} "$RUNNER_TEMP/record"
        id: read
        if: always()
        env:
          GH_TOKEN: \${{ github.token }}
      - run: python3 -I judge/read.py
      - run: printf '%s' "$JUDGE" | grep -Eqx '[0-9a-f]{40}'
        env:
          JUDGE: \${{ job.workflow_sha }}
      - uses: actions/attest@v4
        with:
          subject-path: record`,
);

const JOB = '  gate-macos:\n';

/** By what the job does with the change. */
const WAYS: Record<string, (c: Copy) => void> = {
  'starts a script of it': takesBoth('python3 -I judged/play.py'),
  'starts a script of it by a path through main': takesBoth('python3 -I judge/../judged/play.py'),
  'starts a command after its script': takesBoth('python3 -I judge/read.py judged; ./judged/play'),
  'starts a command inside its script': takesBoth('bash judge/read.sh $(judged/play)'),
  'writes a text of the change in its command': takesBoth(`${READS} \${{ github.head_ref }}`),
  'writes a quoted text of the change in its command': takesBoth(
    `bash judge/read.sh "\${{ github.event.pull_request.title }}"`,
  ),
  'goes into its folder': takesBoth('|\n          cd judged\n          npm test'),
  'starts a script of it on a second line': takesBoth(
    '|\n          bash judge/read.sh\n          judged/play',
  ),
  'works in its folder': takesBoth(`${READS}\n        working-directory: judged`),
  'names a script of it in the environment': takesBoth(
    `${READS}\n        env:\n          BASH_ENV: judged/play`,
  ),
  'names a script of it as the shell': takesBoth(`${READS}\n        shell: bash judged/play {0}`),
  'starts a script of it by a name cut in two': takesBoth("jud''ged/play"),
  'starts it from an action that runs a text': takesBoth(
    "bash judge/read.sh\n      - uses: actions/github-script@v8\n        with:\n          script: exec('judged/play')",
  ),
  'has the folder of its commands changed': takesBoth(READS, (text) =>
    text.replace(JOB, `${JOB}    defaults:\n      run:\n        working-directory: judged\n`),
  ),
  'has the folder of every command changed by its workflow': takesBoth(READS, (text) =>
    text.replace('jobs:\n', 'defaults:\n  run:\n    working-directory: judged\njobs:\n'),
  ),
  'names a script of it in its own environment': takesBoth(READS, (text) =>
    text.replace(JOB, `${JOB}    env:\n      BASH_ENV: judged/play\n`),
  ),
  'names a script of it in the environment of its workflow': takesBoth(READS, (text) =>
    text.replace('jobs:\n', 'env:\n  BASH_ENV: judged/play\njobs:\n'),
  ),
  'starts a service': takesBoth(READS, (text) =>
    text.replace(JOB, `${JOB}    services:\n      any:\n        image: any\n`),
  ),
  'takes the files of main at another commit': takesBoth(READS, (text) =>
    text.replace('${{ job.workflow_sha }}\n          path: judge', 'v1\n          path: judge'),
  ),
  'runs in a container': takesBoth(READS, (text) => text.replace(JOB, `${JOB}    container: any\n`)),
  'takes it a second time in the folder of main': takesBoth(
    `${READS}\n      - uses: Actions/Checkout@v5\n        with:\n          path: judge`,
  ),
  'takes it by a name in capitals, and starts it': takesBoth('judged/play', (text) =>
    text.replace(
      'Take the change\n        uses: actions/checkout',
      'Take the change\n        uses: Actions/Checkout',
    ),
  ),
  'takes another repository in the folder of main': takesBoth(READS, (text) =>
    text.replace('path: judge\n', 'path: judge\n          repository: any/other\n'),
  ),
};

export const STARTS_THE_CHANGE = Object.fromEntries(
  Object.entries(WAYS).map(([way, change]) => [
    `a job of main that also takes the change, and ${way}`,
    change,
  ]),
);

import assert from 'node:assert/strict';
import { WHOLE_STEP } from '../../tools/watch/src/application/scan.js';

/**
 * Who starts the recurring scan, and the one way a finding travels (docs/design/journal/421.md); and the broken copies
 * of its four files: the choice of the parts, the reading of one, the judgement and the publication of what it found.
 */

interface Job {
  name?: string;
  if?: string;
  needs?: string | string[];
  outputs?: Record<string, string>;
  permissions?: unknown;
  concurrency?: unknown;
  secrets?: unknown;
  steps?: {
    name?: string;
    id?: string;
    if?: string;
    run?: string;
    uses?: string;
    env?: Record<string, string>;
  }[];
}
interface Document {
  on: Record<string, unknown>;
  concurrency?: unknown;
  jobs: Record<string, Job>;
}
export const SCAN = 'codebase-scan.yml';
export const SCAN_PART = 'codebase-scan-part.yml';
export const SCAN_REPORT = 'codebase-scan-report.yml';
export const SCAN_PUBLISH = 'codebase-scan-publish.yml';
/** The step of the choice that a rerun of all the jobs has more than the first attempt. */
export const OLD_COMMIT = 'Refuse to read again a commit main has left';
export const callOf = (file: string): string => `./.github/workflows/${file}`;
/** What names the flaws. The repository is public, so the logs of its runs are. */
const ANSWER = 'steps.pack.outputs.candidates';
const CANDIDATES = '${{ needs.scan.outputs.candidates }}';
const TOKEN = '${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}';
/** What the caller gives: the part, its area, and the artifact that lists the paths of both. */
const INPUTS = {
  part: { type: 'string', required: true },
  area: { type: 'string', required: true },
  list: { type: 'string', required: true },
};
const PASSED = { part: '${{ inputs.part }}', area: '${{ inputs.area }}', list: '${{ inputs.list }}' };
const fromScan = (main: string): string =>
  `${main} && github.workflow_ref == 'cdeust/architect-os/.github/workflows/${SCAN}@refs/heads/main'`;

const READ = "steps.due.outputs.read == 'true'";
const ASKED = "inputs.none == 'false'";
/** The second session is asked only when the first one found something: a workflow input of type string. */
const NONE = {
  description: 'Whether the first session found nothing, true or false',
  type: 'string',
  required: true,
};
/**
 * GitHub starts a run again for 30 days, without the job that chose the part. So each job of a model first asks whether
 * the part is still to read, reads nothing if not, and says so to the job after it. No condition skips the question.
 */
function assertAdmitted(job: Job): void {
  const steps = job.steps ?? [];
  assert.equal(job.outputs?.['read'], '${{ steps.due.outputs.read }}');
  const asks = steps.findIndex(({ id }) => id === 'due');
  const model = steps.findIndex(({ uses }) => uses?.startsWith('anthropics/') === true);
  assert.ok(asks !== -1 && asks < model, 'the model is asked before the question is');
  const { name: _, id: __, ...asked } = steps[asks]!;
  assert.deepEqual(asked, {
    env: {
      GH_TOKEN: '${{ github.token }}',
      PARTS: '${{ runner.temp }}/scan/scan-parts.json',
      PART: '${{ inputs.part }}',
    },
    run: 'python3 -I .github/claude-scan/report.py admit',
  });
  assert.ok(steps[model]!.if?.startsWith(`${READ} && `), 'the model is asked whatever the answer is');
}

/** Every expression of the document: between its markers in any text, and the whole of a condition. */
function expressions(value: unknown, key = ''): string[] {
  if (typeof value === 'string')
    return key === 'if' ? [value] : [...value.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].map((m) => m[1]!.trim());
  return typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([name, held]) => expressions(held, name))
    : [];
}
/** Those that read one of these jobs or steps, or a whole context that holds them. */
const naming = (doc: Document, ...ids: string[]): string[] => {
  const held = new RegExp(`\\b(?:needs|steps)\\b\\s*(?:\\.\\s*(?:${ids.join('|')})\\b|(?!\\s*\\.))`, 'i');
  return expressions(doc).filter((text) => held.test(text));
};

/** From main alone, by its schedule or by hand; every part that is due, side by side, each by the same called file. */
export function checkScanCaller(doc: Document, main: string): void {
  assert.deepEqual(Object.keys(doc.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.equal(doc.on['workflow_dispatch'], null, 'a run by hand takes no input');
  const { select, part, ...others } = doc.jobs;
  assert.deepEqual(others, {}, 'the scan holds another job');
  assert.equal(select?.if, main, 'the choice of the parts runs elsewhere than on main');
  const old = select.steps?.find(({ name }) => name === OLD_COMMIT);
  assert.equal(old?.if, 'github.run_attempt > 1', 'a rerun may read a commit main has left');
  // The list belongs to the attempt that made it: a rerun of the failed parts alone reads the one they were given.
  assert.deepEqual(select.outputs, {
    parts: '${{ steps.select.outputs.parts }}',
    list: 'scan-parts-${{ github.run_attempt }}',
  });
  assert.deepEqual(
    { ...part },
    {
      name: '${{ matrix.part.name }}',
      needs: 'select',
      if: "needs.select.outputs.parts != '[]'",
      // No `max-parallel`: the parts run side by side, so that a run lasts what one part does.
      strategy: {
        'fail-fast': false,
        matrix: { part: '${{ fromJSON(needs.select.outputs.parts) }}' },
      },
      permissions: { actions: 'read', contents: 'read', 'security-events': 'write' },
      uses: callOf(SCAN_PART),
      with: {
        part: '${{ matrix.part.name }}',
        area: '${{ matrix.part.area }}',
        list: '${{ needs.select.outputs.list }}',
      },
      secrets: { CLAUDE_CODE_OAUTH_TOKEN: TOKEN },
    },
  );
  delete part!.secrets;
}

/**
 * Started by the scan of main alone. What names the flaws is named twice: as the output of its job and as the secret
 * given to the called file; nowhere in an `if`, an `env`, a `with` or a command of this one.
 */
export function checkScanPart(doc: Document, main: string): void {
  assert.deepEqual(doc.on, {
    workflow_call: { inputs: INPUTS, secrets: { CLAUDE_CODE_OAUTH_TOKEN: { required: true } } },
  });
  const { scan, report, whole, unsent, hold, ...others } = doc.jobs;
  assert.deepEqual(others, {}, 'the part holds another job');
  assert.equal(scan?.if, fromScan(main), 'another workflow may ask for the reading of a part');
  assertAdmitted(scan);
  assert.deepEqual(scan.outputs, {
    read: '${{ steps.due.outputs.read }}',
    candidates: `\${{ ${ANSWER} }}`,
    none: '${{ steps.pack.outputs.none }}',
    left: '${{ steps.pack.outputs.left }}',
    unsent: '${{ steps.pack.outputs.unsent }}',
  });
  assert.deepEqual(
    { ...report },
    {
      name: 'Report',
      needs: 'scan',
      if: "needs.scan.outputs.read == 'true'",
      permissions: { actions: 'read', contents: 'read', 'security-events': 'write' },
      uses: callOf(SCAN_REPORT),
      with: { ...PASSED, none: '${{ needs.scan.outputs.none }}' },
      secrets: { CANDIDATES, CLAUDE_CODE_OAUTH_TOKEN: TOKEN },
    },
  );
  // Whatever became of the jobs it needs, this one decides on what they said, and its last step runs for one answer.
  const [decides, says, ...rest] = (whole?.steps ?? []).filter(({ run }) => run !== undefined);
  assert.deepEqual(
    [whole?.needs, whole?.if, whole?.permissions, rest, decides, says?.name, says?.if],
    [
      ['scan', 'report'],
      '${{ !cancelled() }}',
      { contents: 'read' },
      [],
      {
        name: 'Decide whether the part was read whole',
        id: 'end',
        env: {
          PART: '${{ inputs.part }}',
          SCAN: '${{ needs.scan.result }}',
          LEFT: '${{ needs.scan.outputs.left }}',
          REPORT: '${{ needs.report.result }}',
          AGAIN: '${{ needs.report.outputs.again }}',
        },
        run: 'python3 -I .github/claude-scan/report.py end',
      },
      WHOLE_STEP,
      "steps.end.outputs.end == 'whole'",
    ],
    'a part that was not read whole counts as one that was',
  );
  // A flaw no variable holds is in no alert, whatever became of the others: the run ends red beside their publication.
  assert.deepEqual(
    [unsent?.needs, unsent?.if, unsent?.permissions],
    ['scan', "needs.scan.outputs.unsent == 'true'", {}],
    'a flaw that is in no alert ends as a clean part',
  );
  assert.match(
    unsent?.steps?.at(-1)?.run ?? '',
    /\nexit 1\n$/,
    'a flaw that is in no alert ends as a clean part',
  );
  // Empty when nothing was published.
  assert.deepEqual(
    [hold?.needs, hold?.if],
    ['report', "needs.report.outputs.alerts != '' && needs.report.outputs.alerts != '[]'"],
  );
  assert.deepEqual(
    naming(doc, 'scan', 'pack'),
    // How the session ended, and the path of the file the action wrote, for the step that packs it, are no text of it.
    [
      ANSWER,
      'steps.pack.outputs.none',
      'steps.pack.outputs.left',
      'steps.pack.outputs.unsent',
      "failure() && steps.scan.outcome == 'failure'",
      'steps.scan.outputs.execution_file',
      report!.if,
      'needs.scan.outputs.none',
      'needs.scan.outputs.candidates',
      'needs.scan.result',
      'needs.scan.outputs.left',
      unsent!.if,
    ],
    'a finding travels another way than the masked one',
  );
  delete (doc.on['workflow_call'] as Record<string, unknown>)['secrets'];
  delete report!.secrets;
}

/** What the publication gives back, from the job of the file it goes through. */
const published = (job: string) => ({
  alerts: {
    description: 'The numbers of the new alerts, as a JSON list',
    value: `\${{ jobs.${job}.outputs.alerts }}`,
  },
  again: {
    description: 'Whether the part has to be read again, true or false',
    value: `\${{ jobs.${job}.outputs.again }}`,
  },
});

/**
 * The called file: started by the scan of main alone; the candidates come as a secret, and the verdicts, which say how
 * many there were, leave as one.
 */
export function checkScanReport(doc: Document, main: string): void {
  assert.deepEqual(doc.on, {
    workflow_call: {
      inputs: { ...INPUTS, none: NONE },
      secrets: { CANDIDATES: { required: true }, CLAUDE_CODE_OAUTH_TOKEN: { required: true } },
      outputs: published('publish'),
    },
  });
  const { validate, publish, ...others } = doc.jobs;
  assert.deepEqual(others, {}, 'the report holds another job');
  assert.equal(validate?.if, fromScan(main), 'another workflow may ask for the report');
  assert.equal(validate.name, 'Validate');
  assertAdmitted(validate);
  const [session, judged] = ['validation', 'judge'].map((id) =>
    validate.steps?.find((step) => step.id === id),
  );
  assert.ok(session?.if?.startsWith(`${READ} && ${ASKED}`), 'the second session is asked about nothing');
  assert.equal(judged?.env?.['NONE'], '${{ inputs.none }}', 'an answer nobody asked for is waited for');
  assert.deepEqual(validate.outputs, {
    read: '${{ steps.due.outputs.read }}',
    verdicts: '${{ steps.judge.outputs.verdicts }}',
  });
  assert.deepEqual(
    { ...publish },
    {
      name: 'Publish',
      needs: 'validate',
      if: "needs.validate.outputs.read == 'true'",
      permissions: { actions: 'read', contents: 'read', 'security-events': 'write' },
      uses: callOf(SCAN_PUBLISH),
      with: PASSED,
      secrets: {
        CANDIDATES: '${{ secrets.CANDIDATES }}',
        VERDICTS: '${{ needs.validate.outputs.verdicts }}',
      },
    },
  );
  assert.deepEqual(
    naming(doc, 'validate', 'validation', 'judge'),
    [
      'steps.judge.outputs.verdicts',
      "failure() && steps.validation.outcome == 'failure'",
      'steps.validation.outputs.execution_file',
      publish!.if,
      'needs.validate.outputs.verdicts',
    ],
    'the verdicts travel another way than the masked one',
  );
  // Held above to the letter: what is left names the subscription in the job of the model alone.
  delete (doc.on['workflow_call'] as Record<string, unknown>)['secrets'];
}

/** The publication, called by the report in a run of the scan of main: both lists come as secrets. */
export function checkScanPublish(doc: Document, main: string): void {
  assert.deepEqual(doc.on, {
    workflow_call: {
      inputs: INPUTS,
      secrets: { CANDIDATES: { required: true }, VERDICTS: { required: true } },
      outputs: published('alerts'),
    },
  });
  const { alerts, ...others } = doc.jobs;
  assert.deepEqual(others, {}, 'the publication holds another job');
  assert.equal(alerts?.if, fromScan(main), 'another workflow may ask for the publication');
  assert.deepEqual(alerts.outputs, {
    alerts: '${{ steps.publish.outputs.alerts }}',
    again: '${{ steps.publish.outputs.again }}',
  });
  // Two parts of an area write the same analysis: one after the other, and none of those that wait is dropped.
  assert.deepEqual(alerts.concurrency, {
    group: 'codebase-scan-publish-${{ inputs.area }}',
    'cancel-in-progress': false,
    queue: 'max',
  });
}

/** The check of each file of the scan, by its name. */
export const SCAN_CHECKS: Record<string, (doc: Document, main: string) => void> = {
  [SCAN]: checkScanCaller,
  [SCAN_PART]: checkScanPart,
  [SCAN_REPORT]: checkScanReport,
  [SCAN_PUBLISH]: checkScanPublish,
};

const at = (yaml: string, find: string, replace: string): string => {
  assert.ok(yaml.includes(find), `the committed file no longer has: ${find}`);
  return yaml.replace(find, () => replace);
};
const HOLD_ENV = '          ALERTS: ${{ needs.report.outputs.alerts }}\n';
const PART_INPUT = '    with:\n      part: ${{ inputs.part }}\n';
const PACKED = '        run: python3 -I .github/claude-scan/report.py judge\n';

export const SCAN_BREAKS: Record<string, (yaml: string) => string> = {
  'that scans another branch': (yaml) => at(yaml, " && github.ref == 'refs/heads/main'", ''),
  'that scans when no part is due': (yaml) => at(yaml, "    if: needs.select.outputs.parts != '[]'\n", ''),
  'that reads the parts one after the other': (yaml) =>
    at(yaml, '      fail-fast: false\n', '      fail-fast: false\n      max-parallel: 1\n'),
  'whose failed part stops the others': (yaml) => at(yaml, '      fail-fast: false\n', ''),
  'whose rerun of one part reads the list of another attempt': (yaml) =>
    at(yaml, 'list: scan-parts-${{ github.run_attempt }}', 'list: scan-parts'),
  'whose rerun of all its jobs may read an old commit': (yaml) =>
    at(yaml, 'if: github.run_attempt > 1', 'if: github.run_attempt > 2'),
  'that asks the model again though another run read the part': (yaml) =>
    yaml.includes(ASKED)
      ? at(yaml, `${READ} && ${ASKED}`, ASKED)
      : at(yaml, `          ${READ}\n          && steps`, '          steps'),
  'that asks the second session about nothing': (yaml) => at(yaml, ` && ${ASKED}`, ''),
  'that waits for an answer when there is nothing to judge': (yaml) =>
    at(yaml, '          NONE: ${{ inputs.none }}\n', ''),
  'that may leave out the question whether another run read the part': (yaml) =>
    at(yaml, '        id: due\n', '        id: due\n        if: github.run_attempt > 1\n'),
  'that publishes without a verdict': (yaml) =>
    at(yaml, "    if: needs.validate.outputs.read == 'true'\n", ''),
  'that holds an intent when nothing was published': (yaml) =>
    at(yaml, "needs.report.outputs.alerts != '' && ", ''),
  'that puts the findings in the environment of a step': (yaml) =>
    at(yaml, HOLD_ENV, `${HOLD_ENV}          FOUND: \${{ needs.scan.outputs.candidates }}\n`),
  'that puts every output of the scan in the environment of a step': (yaml) =>
    at(yaml, HOLD_ENV, `${HOLD_ENV}          FOUND: \${{ toJSON(needs.scan.outputs) }}\n`),
  'that decides a job on the findings': (yaml) =>
    at(yaml, "if: needs.scan.outputs.unsent == 'true'", "if: needs.scan.outputs.candidates != ''"),
  'that gives the findings as an input': (yaml) =>
    at(yaml, PART_INPUT, PART_INPUT.replace('inputs.part', 'needs.scan.outputs.candidates')),
  'that forgets what a pass left out': (yaml) =>
    at(yaml, 'LEFT: ${{ needs.scan.outputs.left }}', "LEFT: 'false'"),
  'that counts a part as read whole after a job that failed': (yaml) =>
    at(yaml, 'REPORT: ${{ needs.report.result }}', 'REPORT: success'),
  'that counts a part as read whole though something new was found': (yaml) =>
    at(yaml, "if: steps.end.outputs.end == 'whole'", "if: needs.report.result == 'success'"),
  'that ends green with a flaw in no alert': (yaml) => at(yaml, '\n          exit 1\n', '\n'),
  'that says a flaw is in no alert only when none was published': (yaml) =>
    at(
      yaml,
      'needs: scan\n    if: needs.scan.outputs.unsent',
      'needs: report\n    if: needs.scan.outputs.unsent',
    ),
  'that any workflow of main may ask for': (yaml) =>
    at(
      yaml,
      "\n      && github.workflow_ref == 'cdeust/architect-os/.github/workflows/codebase-scan.yml@refs/heads/main'",
      '',
    ),
  'whose verdicts leave with the findings': (yaml) =>
    at(yaml, 'steps.judge.outputs.verdicts', 'secrets.CANDIDATES'),
  'that publishes two parts of an area at once': (yaml) =>
    at(yaml, '-publish-${{ inputs.area }}', '-publish-${{ inputs.part }}'),
  'that drops a part that waits to be published': (yaml) => at(yaml, '      queue: max\n', ''),
  'that takes the findings as an input': (yaml) =>
    at(
      yaml,
      '    secrets:\n      CANDIDATES:\n        required: true\n',
      '      candidates:\n        type: string\n    secrets:\n',
    ),
  'that takes the verdicts as an input': (yaml) =>
    at(
      yaml,
      'required: true\n      VERDICTS:\n        required: true\n',
      'required: true\n    # verdicts\n',
    ).replace('    secrets:\n', '      verdicts:\n        type: string\n    secrets:\n'),
  'that puts the verdicts in the environment of a step': (yaml) =>
    at(
      yaml,
      PACKED,
      `${PACKED}      - env:\n          HELD: \${{ steps.judge.outputs.verdicts }}\n        run: 'true'\n`,
    ),
  'that puts every output of the judge in the environment of a step': (yaml) =>
    at(yaml, PACKED, `${PACKED}      - env:\n          HELD: \${{ toJSON(steps) }}\n        run: 'true'\n`),
  'that gives the verdicts as an input': (yaml) =>
    at(yaml, PART_INPUT, PART_INPUT.replace('inputs.part', 'needs.validate.outputs.verdicts')),
};

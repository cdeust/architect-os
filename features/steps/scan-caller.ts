import assert from 'node:assert/strict';

/** Who starts the recurring scan, and the one way a finding travels (docs/design/journal/421.md); and its broken copies. */

interface Job {
  name?: string;
  if?: string;
  needs?: string | string[];
  outputs?: Record<string, string>;
  secrets?: unknown;
}
interface Document {
  on: Record<string, unknown>;
  jobs: Record<string, Job>;
}
export const SCAN = 'codebase-scan.yml';
export const SCAN_REPORT = 'codebase-scan-report.yml';
export const SCAN_REPORT_CALL = `./.github/workflows/${SCAN_REPORT}`;
/** The answer of the model that names the flaws. The repository is public, so the logs of its runs are. */
const ANSWER = 'steps.scan.outputs.structured_output';
const CANDIDATES = '${{ needs.scan.outputs.candidates }}';
const TOKEN = '${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}';

/** Every expression of the document: between its markers in any text, and the whole of a condition. */
function expressions(value: unknown, key = ''): string[] {
  if (typeof value === 'string')
    return key === 'if' ? [value] : [...value.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].map((m) => m[1]!.trim());
  return typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([name, held]) => expressions(held, name))
    : [];
}
/** Those that read the job or the step that found the flaws, or a whole context that holds them. */
const naming = (doc: Document): string[] =>
  expressions(doc).filter((text) => /\b(?:needs|steps)\b\s*(?:\.\s*scan\b|(?!\s*\.))/i.test(text));

/**
 * From main alone, by its schedule or by hand. The answer is named twice: as the output of its job and as the secret
 * given to the called workflow; nowhere in an `if`, an `env`, a `with` or a command of this file.
 */
export function checkScanCaller(doc: Document, main: string): void {
  assert.deepEqual(Object.keys(doc.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.equal(doc.on['workflow_dispatch'], null, 'a run by hand takes no input');
  const { select, ...others } = doc.jobs;
  assert.equal(select?.if, main, 'the choice of the area runs elsewhere than on main');
  assert.equal(select?.outputs?.['attempt'], '${{ github.run_attempt }}');
  assert.deepEqual(
    Object.entries(others).map(([id, job]) => [id, [job.needs].flat(), job.if]),
    [
      [
        'scan',
        ['select'],
        "needs.select.outputs.area != '' && needs.select.outputs.attempt == github.run_attempt",
      ],
      ['report', ['select', 'scan'], "needs.scan.result == 'success'"],
      [
        'hold',
        ['select', 'report'],
        "needs.report.outputs.alerts != '' && needs.report.outputs.alerts != '[]'",
      ],
    ],
  );
  const { report } = doc.jobs;
  assert.deepEqual(
    { ...report },
    {
      name: 'Report ${{ needs.select.outputs.area }}',
      needs: ['select', 'scan'],
      if: "needs.scan.result == 'success'",
      permissions: { contents: 'read', 'security-events': 'write' },
      uses: SCAN_REPORT_CALL,
      with: { area: '${{ needs.select.outputs.area }}', files: '${{ needs.select.outputs.files }}' },
      secrets: { CANDIDATES, CLAUDE_CODE_OAUTH_TOKEN: TOKEN },
    },
  );
  assert.deepEqual(
    naming(doc),
    [ANSWER, "needs.scan.result == 'success'", 'needs.scan.outputs.candidates'],
    'a finding travels another way than the masked one',
  );
  delete report!.secrets;
}

/**
 * The called file: started by the scan of main alone; the candidates come as a secret, and what its job of the model
 * gives the next holds no text of them.
 */
export function checkScanReport(doc: Document, main: string): void {
  assert.deepEqual(doc.on, {
    workflow_call: {
      inputs: { area: { type: 'string', required: true }, files: { type: 'string', required: true } },
      secrets: { CANDIDATES: { required: true }, CLAUDE_CODE_OAUTH_TOKEN: { required: true } },
      outputs: {
        alerts: {
          description: 'The numbers of the new alerts, as a JSON list',
          value: '${{ jobs.publish.outputs.alerts }}',
        },
      },
    },
  });
  const { validate, publish, ...others } = doc.jobs;
  assert.deepEqual(others, {}, 'the report holds another job');
  assert.equal(
    validate?.if,
    `${main} && github.workflow_ref == 'cdeust/architect-os/.github/workflows/${SCAN}@refs/heads/main'`,
    'another workflow may ask for the report',
  );
  assert.deepEqual([validate.name, publish?.name, publish?.needs], ['Validate', 'Publish', 'validate']);
  assert.deepEqual(validate.outputs, { verdicts: '${{ steps.validation.outputs.structured_output }}' });
  assert.deepEqual(publish?.outputs, { alerts: '${{ steps.publish.outputs.alerts }}' });
  // Held above to the letter: what is left names the subscription in the job of the model alone.
  delete (doc.on['workflow_call'] as Record<string, unknown>)['secrets'];
}

const at = (yaml: string, find: string, replace: string): string => {
  assert.ok(yaml.includes(find), `the committed file no longer has: ${find}`);
  return yaml.replace(find, () => replace);
};
const HOLD_ENV = '          AREA: ${{ needs.select.outputs.area }}\n';

export const SCAN_BREAKS: Record<string, (yaml: string) => string> = {
  'that scans another branch': (yaml) => at(yaml, " && github.ref == 'refs/heads/main'", ''),
  'that scans when no area is due': (yaml) => at(yaml, "needs.select.outputs.area != '' && ", ''),
  'that scans again when its failed jobs alone are run again': (yaml) =>
    at(yaml, ' && needs.select.outputs.attempt == github.run_attempt', ''),
  'that puts the findings in the environment of a step': (yaml) =>
    at(yaml, HOLD_ENV, `${HOLD_ENV}          FOUND: \${{ needs.scan.outputs.candidates }}\n`),
  'that puts every output of the scan in the environment of a step': (yaml) =>
    at(yaml, HOLD_ENV, `${HOLD_ENV}          FOUND: \${{ toJSON(needs.scan.outputs) }}\n`),
  'that decides a job on the findings': (yaml) =>
    at(yaml, "if: needs.scan.result == 'success'", "if: needs.scan.outputs.candidates != ''"),
  'that gives the findings as an input': (yaml) =>
    at(
      yaml,
      '      area: ${{ needs.select.outputs.area }}\n      files',
      '      area: ${{ needs.scan.outputs.candidates }}\n      files',
    ),
  'that any workflow of main may ask for': (yaml) =>
    at(
      yaml,
      "\n      && github.workflow_ref == 'cdeust/architect-os/.github/workflows/codebase-scan.yml@refs/heads/main'",
      '',
    ),
  'whose verdicts leave with the findings': (yaml) =>
    at(yaml, 'steps.validation.outputs.structured_output', 'secrets.CANDIDATES'),
  'that takes the findings as an input': (yaml) =>
    at(
      yaml,
      '    secrets:\n      CANDIDATES:\n        required: true\n',
      '      candidates:\n        type: string\n    secrets:\n',
    ),
};

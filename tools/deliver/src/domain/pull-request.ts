// The title and the body of the pull request a delivery opens (docs/design/exigences-spec.md, §4, « Le corps »): the
// report the Step laid out after its last review, `steps/<name>/report.md`, at the SHA-256 its record binds (journal,
// §287), then what the delivery alone knows, rendered by the host from the typed Step record, closed Git listings and
// the delivery requirements. Pure: the record is read and checked by its schema before it reaches here (`ParseRecord`).

import { createHash } from 'node:crypto';
import { eachValue, REPORT_DOCUMENT, unseenCharacters } from '@architect-os/contracts';
import type { Reason } from './ports.js';
import type { Target } from './target.js';

/** A recorded model session in `record.json` (`packages/sandbox/src/step-record.ts`). */
export interface StepSessionView {
  role: string;
  name?: string | undefined;
  model: string;
  effort: string;
  durationSeconds: number;
  costUsd: number | null;
}

/** What the body takes of a Step record (packages/sandbox/src/step-record.ts, `StepRecord`). */
export interface StepRecordView {
  step: string;
  tree: { commit: string; tree: string; clean: boolean };
  /** The SHA-256 digest of the Step admission receipt that authorized this run. */
  admission_sha256?: string | undefined;
  /** The SHA-256 of the report the Step laid out after its last review (journal, §287); absent from older records. */
  report_sha256?: string | undefined;
  launcher: Readonly<Record<string, string>>;
  sessions: readonly StepSessionView[];
  checks: readonly { name: string; passed: boolean; stopped: boolean; durationSeconds: number }[];
  outcome: string;
}

/** The record of the bytes of a file, UTF-8 and checked by the schema of the Step record; undefined otherwise. */
export type ParseRecord = (bytes: Uint8Array) => StepRecordView | undefined;

/**
 * What the body names besides the record: where the record is, in the commit that holds it, what the delivery required
 * before it opened the pull request (`requires` and `appendOnly` of the target description, which an operator wrote),
 * the target digests (admitted vs applied), the verified check commands from `step.json`, and the files under
 * `steps/<name>/` in the delivered commit.
 */
export interface Delivered {
  /** `owner/name`. */
  repository: string;
  hash: string;
  name: string;
  requires: Target['requires'];
  appendOnly: readonly string[];
  targetDigests: { readonly admittedSha256: string; readonly appliedSha256: string };
  /** Paths the commit holds under `steps/<name>/`, sorted. */
  stepFiles: readonly string[];
  /** Sorted paths outside this Step's dossier, from the admitted parent to this exact pass commit. */
  changedFiles?: readonly string[];
}

// The patterns are built inside functions: a literal at module level is evaluated once, when the file loads, and the
// mutation run would replay the whole suite for each of its mutants.
function keywords(): RegExp {
  // The words by which a pull request closes an issue (GitHub, « Linking a pull request to an issue »).
  return /\b(close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\b/gi;
}

/** The most characters GitHub takes in the body of a pull request. */
export const BODY_LIMIT = 65_536;

/** Whether the forge takes a body of that length. */
export function bodyFits(body: string): boolean {
  return body.length <= BODY_LIMIT;
}

/**
 * A value made inert as text: no control character (a line break would end a row of a table), no other character a
 * person cannot see (the one class of the contract, journal §282: a bidirectional override or a zero-width character
 * could reorder what is read or hide a keyword, a variation selector carry hidden text; each becomes U+FFFD, seen), no `@` that mentions an account, no `#` that names an issue, no `:` that starts an address, no keyword that
 * closes an issue. A zero-width space is put after each `@`, `#` and `:` and after the first letter of each keyword:
 * what is read stays the same, what GitHub links is gone. `|` would split a cell of a table, and a backtick end a code
 * span: both are replaced.
 */
export function inert(value: string): string {
  return value
    .replace(/\p{Cc}/gu, ' ')
    .replace(unseenCharacters(), '\ufffd')
    .replace(/`/g, "'")
    .replace(/\|/g, '¦')
    .replace(/[@#:]/g, (sign) => `${sign}​`)
    .replace(keywords(), (word) => `${word.slice(0, 1)}​${word.slice(1)}`);
}

/** A value, inert, in a code span: GitHub renders no mention, no reference and no emphasis inside one. */
export function code(value: string): string {
  return `\`${inert(value)}\``;
}

/** The title: the template of the target description, its `${name}` replaced by the name, made inert. */
export function pullRequestTitle(template: string, name: string): string {
  return inert(template.replace('${name}', name));
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ];
}

/** The files and their SHA-256, in the order of the record. */
function digests(title: string, files: Readonly<Record<string, string>>): string[] {
  const rows = Object.entries(files).map(([file, digest]) => [code(file), code(digest)]);
  return ['', `### ${title}`, '', ...(rows.length === 0 ? ['None.'] : table(['File', 'SHA-256'], rows))];
}

function sessions(record: StepRecordView): string[] {
  const head = ['', '### Sessions', ''];
  if (record.sessions.length === 0) return [...head, 'No session is recorded.'];
  const totalSeconds = record.sessions.reduce((sum, session) => sum + session.durationSeconds, 0);
  const knownCost = record.sessions.reduce((sum, session) => sum + (session.costUsd ?? 0), 0);
  const totalCost = record.sessions.some((session) => session.costUsd === null)
    ? `partial (${knownCost.toFixed(4)} known)`
    : knownCost.toFixed(4);
  const rows = record.sessions.map((session) => [
    code(session.name === undefined ? session.role : `${session.role} (${session.name})`),
    code(session.model),
    code(session.effort),
    String(session.durationSeconds),
    session.costUsd === null ? 'unknown' : session.costUsd.toFixed(4),
  ]);
  rows.push(['Total', '', '', String(totalSeconds), totalCost]);
  return [...head, ...table(['Role', 'Model', 'Effort', 'Seconds', 'Cost (USD)'], rows)];
}

/**
 * What the delivery required before it opened this pull request: the pull request exists only because each declared
 * requirement held. One the target does not make is said, `none declared`, never left out.
 */
function requirements(delivered: Delivered): string[] {
  const { step, gate, ci, identity } = delivered.requires;
  const none = 'none declared';
  const each = (values: readonly string[]): string => values.map(code).join(', ');
  const lines = [
    '',
    '### What the delivery required',
    '',
    ...table(
      ['Requirement', 'Declared'],
      [
        ['Outcome of the step', code(step.outcome)],
        ['Checks of the step, passed', step.checks === 'none' ? none : each(step.checks)],
        ['Gate of the host, green for this commit', gate === 'none' ? none : code(gate.command.join(' '))],
        [
          'Continuous integration, green for this commit before the work branch was pushed',
          ci === 'none' ? none : `workflow ${code(ci.workflow)}, jobs ${each(ci.jobs)}`,
        ],
        ['Append-only paths', delivered.appendOnly.length === 0 ? none : each(delivered.appendOnly)],
        [
          'Identity of the delivery',
          identity === 'operator'
            ? code('operator')
            : `the GitHub App ${code(identity.app)}, answered for by the forge before any push`,
        ],
      ],
    ),
  ];
  const { admittedSha256, appliedSha256 } = delivered.targetDigests;
  if (admittedSha256 !== appliedSha256) {
    lines.push(
      '',
      `Requirements changed after admission: admitted target SHA-256 ${code(admittedSha256)}, applied target SHA-256 ${code(appliedSha256)}.`,
    );
  }
  return lines;
}

function notEstablished(requires: Target['requires']): string[] {
  const items: string[] = [];
  if (requires.ci === 'none') {
    items.push('- No continuous integration run was required or waited for by this delivery.');
  }
  if (requires.gate === 'none') {
    items.push('- No host gate was required or run by this delivery.');
  }
  if (requires.identity === 'operator') {
    items.push(
      '- The delivery acted with the credential of the operator: the forge attributes the work branch and this pull request to the operator, not to an identity of the agent.',
    );
  }
  items.push(
    '- Branch protection and repository rulesets were not read from the forge.',
    "- Step checks ran on the operator's machine, not on hosted CI.",
    "- The admission receipt and session transcripts stay on the operator's host and are not published here.",
  );
  return ['', '### What this does not establish', '', ...items];
}

/** Preserve the exact path under decodeURIComponent, including spaces, literal percent signs and newlines. */
function passPath(file: string): string {
  const encoded = file.split('/').map(encodeURIComponent).join('/');
  // Encode the first ASCII letter of closing words before inert() would insert a zero-width space.
  return code(encoded.replace(keywords(), (word) => `%${word.charCodeAt(0).toString(16)}${word.slice(1)}`));
}

function passFiles(delivered: Delivered): string[] {
  if (!delivered.changedFiles?.length) return [];
  return [
    '',
    `### Files changed by this pass outside ${code(`steps/${delivered.name}/`)}`,
    '',
    ...delivered.changedFiles.map((file) => `- ${passPath(file)}`),
  ];
}

function addedStepFiles(delivered: Delivered): string[] {
  const head = ['', `### Files added under ${code(`steps/${delivered.name}/`)}`, ''];
  if (delivered.stepFiles.length === 0) return [...head, 'None.'];
  return [...head, ...delivered.stepFiles.map((file) => `- ${code(file)}`)];
}

/** Each segment of an address, encoded: a value can neither leave its segment nor start a mention or a fragment. */
function blobAddress(delivered: Delivered, file: string): string {
  const segments = [
    ...delivered.repository.split('/'),
    'blob',
    delivered.hash,
    'steps',
    delivered.name,
    file,
  ];
  // `encodeURIComponent` leaves `(`, `)`, `'`, `*` and `!`: a `)` would end the address of the link.
  const encode = (segment: string): string =>
    encodeURIComponent(segment).replace(
      /[!'()*]/g,
      (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  return `https://github.com/${segments.map(encode).join('/')}`;
}

/**
 * The report of the step as the commit holds it, at the SHA-256 its record binds (journal, §287): strict UTF-8, or the
 * reason it is refused. The delivery never lays it out again and never reads a digest in it: the host that ran the step
 * laid it out from the texts of its reviews, which stay on its machine; the record, which the commit holds, binds it.
 */
export function committedReport(
  bytes: Uint8Array | undefined,
  expectedSha256: string | undefined,
): { report: string } | { reason: Reason } {
  if (bytes === undefined || expectedSha256 === undefined) return { reason: "rapport d'étape absent" };
  if (createHash('sha256').update(bytes).digest('hex') !== expectedSha256)
    return { reason: "rapport d'étape refusé" };
  try {
    return { report: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) };
  } catch {
    return { reason: "rapport d'étape refusé" };
  }
}

/**
 * The report as the body shows it (journal, §287): in each value the report holds, a zero-width space after the first
 * letter of each word by which GitHub ends an issue at merge, and nothing else changed. GitHub's documentation
 * (« Linking a pull request to an issue ») reads those words in the description of a pull request and says nothing of a
 * code block or a code span, where the report puts what the sessions wrote and every value the host took from the
 * step (a command, a path, a name): without this, a check that runs `npm test -- 'fixes #12'` could end that issue. The
 * literal words of the host's form are copied as they are (`eachValue`). The committed page keeps its values as they
 * were given, every character readable: the space is put in the body only, which GitHub reads.
 */
export function shownReport(report: string): string {
  return report
    .split('\n')
    .map((line) =>
      eachValue(line, (value) =>
        value.replace(keywords(), (word) => `${word.slice(0, 1)}\u200b${word.slice(1)}`),
      ),
    )
    .join('\n');
}

/**
 * The body for a stranger: the report of the step as it stands (journal, §287), each keyword made inert (`shownReport`), then what the delivery alone knows:
 * what opened the pull request, what was asked, the paths of this pass, the sessions and costs, the launcher digests,
 * the tree the step saw, what the delivery required (including any post-admission change), what this does not
 * establish and the files under `steps/<name>/`. Every value of that part is inert; its fixed text holds no keyword that
 * closes an issue.
 */
export function pullRequestBody(report: string, record: StepRecordView, delivered: Delivered): string {
  return [
    shownReport(report),
    '## Delivery',
    '',
    `This pull request was opened by Architect OS (\`npm run deliver\`) for the step ${code(record.step)} at the commit ${code(delivered.hash)}. Outcome of the step: ${code(record.outcome)}.`,
    '',
    `The report above is [${code(`steps/${delivered.name}/${REPORT_DOCUMENT}`)}](${blobAddress(delivered, REPORT_DOCUMENT)}) of this commit, at the SHA-256 that [${code(`steps/${delivered.name}/record.json`)}](${blobAddress(delivered, 'record.json')}) binds, with one difference: in each value the report holds, quoted in a block or in a code span, a zero-width space follows the first letter of each word by which GitHub ends an issue at merge, so that none ends one; the words of the host's form are as the report holds them. No model wrote this part: the host rendered it from typed fields of that record${delivered.changedFiles?.length ? ' and the change from its first parent' : ' alone'}.`,
    '',
    '### What was asked',
    '',
    `Brief of this step: [${code(`steps/${delivered.name}/brief.md`)}](${blobAddress(delivered, 'brief.md')}).`,
    ...passFiles(delivered),
    ...sessions(record),
    ...digests('Launcher', record.launcher),
    '',
    '### Tree the step saw',
    '',
    ...table(
      ['Commit', 'Tree', 'Clean'],
      [[code(record.tree.commit), code(record.tree.tree), code(String(record.tree.clean))]],
    ),
    ...requirements(delivered),
    ...notEstablished(delivered.requires),
    ...addedStepFiles(delivered),
    '',
  ].join('\n');
}

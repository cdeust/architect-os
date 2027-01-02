// The title and the body of the pull request a delivery opens (docs/design/exigences-spec.md, §4, « Le corps »): the
// report the Step laid out after its last review, `steps/<name>/report.md`, at the SHA-256 its record binds (journal,
// §287), then what the delivery alone knows, rendered by the host from the typed Step record, closed Git listings and
// the delivery requirements. Pure: the record is read and checked by its schema before it reaches here (`ParseRecord`).

import { createHash } from 'node:crypto';
import {
  PLAN_DOCUMENT,
  REPORT_DOCUMENT,
  reviewFolder,
  SPEC_DOCUMENT,
  unseenCharacters,
} from '@architect-os/contracts';
import { inertAddress, inertWords } from './closing-words.js';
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
  /** The run whose host-owned commit proof must match a local OpenAI draft. */
  kept?: { readonly run: string } | undefined;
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
  /**
   * Sorted paths outside this Step's dossier, to this exact pass commit: from its admitted parent, or from the start of a
   * hosted Build, whose refused passes are delivered with the accepted one.
   */
  changedFiles?: readonly string[];
  /** The Build job, the Step whose folder holds the pages a person accepted, and the commit that accepted the last. */
  hosted?: { run: number; attempt: number; step: string; start: string } | undefined;
  draft?: true | undefined;
}

/**
 * The most characters GitHub takes in the body of a pull request ("body is too long (maximum is 65536 characters)").
 * A longer description says where the commit holds what it leaves out.
 */
const GITHUB_BODY = 65_536;

/**
 * A value made inert as text: no control character (a line break would end a row of a table), no other character a
 * person cannot see (the one class of the contract, journal §282: a bidirectional override or a zero-width character
 * could reorder what is read or hide a keyword, a variation selector carry hidden text; each becomes U+FFFD, seen), no `@` that mentions an account, no `#` that names an issue, no `:` that starts an address, no keyword that
 * closes an issue. A zero-width space is put after each `@`, `#` and `:` and after the first letter of each keyword:
 * what is read stays the same, what GitHub links is gone. `|` would split a cell of a table, and a backtick end a code
 * span: both are replaced.
 */
export function inert(value: string): string {
  return inertWords(
    value
      .replace(/\p{Cc}/gu, ' ')
      .replace(unseenCharacters(), '\ufffd')
      .replace(/`/g, "'")
      .replace(/\|/g, '¦')
      .replace(/[@#:]/g, (sign) => `${sign}​`),
  );
}

/** A value, inert, in a code span: GitHub renders no mention, no reference and no emphasis inside one. */
export function code(value: string): string {
  return `\`${inert(value)}\``;
}

/** GitHub refuses a longer title: `title is too long (maximum is 256 characters)`. */
const GITHUB_TITLE = 256;

/**
 * The title: the template of the target description, its `${name}` replaced by the name, made inert. A longer one than
 * GitHub takes ends with `…`: the work branch is already pushed when GitHub reads it, and the body names the step whole.
 */
export function pullRequestTitle(template: string, name: string): string {
  const letters = [...inert(template.replace('${name}', name))];
  return letters.length <= GITHUB_TITLE
    ? letters.join('')
    : letters.slice(0, GITHUB_TITLE - 1).join('') + '…';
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
 * requirement held. One the target does not make is said, `none declared`, never left out. `counted`: each list is
 * replaced by its length and by where it is written.
 */
function requirements(delivered: Delivered, counted = false): string[] {
  const { step, gate, ci, identity } = delivered.requires;
  const none = 'none declared';
  const target = `in the target description at the SHA-256 ${code(delivered.targetDigests.appliedSha256)}`;
  const each = (values: readonly string[]): string =>
    counted ? `${values.length}, ${target}` : values.map(code).join(', ');
  const lines = [
    '',
    '### What the delivery required',
    '',
    ...table(
      ['Requirement', 'Declared'],
      [
        ['Outcome of the step', code(step.outcome)],
        ['Checks of the step, passed', step.checks === 'none' ? none : each(step.checks)],
        delivered.hosted
          ? ['Gate of the host', 'none played: the workflow below judged this commit on its trial branch']
          : [
              'Gate of the host, green for this commit',
              gate === 'none' ? none : counted ? `the command ${target}` : code(gate.command.join(' ')),
            ],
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

function notEstablished(delivered: Delivered): string[] {
  const { requires, hosted } = delivered;
  const items: string[] = [];
  if (requires.ci === 'none') {
    items.push('- No continuous integration run was required or waited for by this delivery.');
  }
  if (refusedPasses(delivered).length) {
    items.push(
      '- The trial compared this commit with its parent alone: what the Gate checks of a change, its mutants among others, is checked for the refused passes by the Gate of this pull request.',
    );
  }
  if (requires.gate === 'none') {
    items.push('- No host gate was required or run by this delivery.');
  }
  if (requires.identity === 'operator') {
    items.push(
      '- The delivery acted with the credential of the operator: the forge attributes the work branch and this pull request to the operator, not to an identity of the agent.',
    );
  }
  items.push('- Branch protection and repository rulesets were not read from the forge.');
  if (hosted) items.push('- Step review does not establish a pull request review or owner approval.');
  else
    items.push(
      "- Step checks ran on the operator's machine, not on hosted CI.",
      "- The admission receipt stays on the operator's host and is not published here; the transcripts of the sessions are not kept.",
    );
  return ['', '### What this does not establish', '', ...items];
}

/** Preserve the exact path under decodeURIComponent, including spaces, literal percent signs and newlines. */
function passPath(file: string): string {
  return code(inertAddress(file.split('/').map(encodeURIComponent).join('/')));
}

/** The passes a hosted Build refused before the one it delivers: each published its record in the same change. */
function refusedPasses({ hosted, changedFiles }: Delivered): string[] {
  const records = (hosted && changedFiles)?.map((file) => /^steps\/([^/]+)\/record\.json$/.exec(file)?.[1]);
  return records?.filter((name) => name !== undefined) ?? [];
}

function passFiles(delivered: Delivered): string[] {
  if (!delivered.changedFiles?.length) return [];
  return [
    '',
    `### Files changed by ${refusedPasses(delivered).length ? 'these passes' : 'this pass'} outside ${code(`steps/${delivered.name}/`)}`,
    '',
    ...delivered.changedFiles.map((file) => `- ${passPath(file)}`),
  ];
}

function addedStepFiles(delivered: Delivered): string[] {
  const head = ['', `### Files added under ${code(`steps/${delivered.name}/`)}`, ''];
  if (delivered.stepFiles.length === 0) return [...head, 'None.'];
  return [...head, ...delivered.stepFiles.map((file) => `- ${code(file)}`)];
}

function blobAddress(delivered: Delivered, file: string, name = delivered.name): string {
  return address(delivered.repository, 'blob', delivered.hash, 'steps', name, file);
}

/** Each segment of an address, encoded: a value can neither leave its segment nor start a mention or a fragment. */
function address(repository: string, ...path: readonly string[]): string {
  const segments = [...repository.split('/'), ...path];
  // `encodeURIComponent` leaves `(`, `)`, `'`, `*` and `!`: a `)` would end the address of the link.
  const encode = (segment: string): string =>
    encodeURIComponent(segment).replace(
      /[!'()*]/g,
      (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  return `https://github.com/${inertAddress(segments.map(encode).join('/'))}`;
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
 * The body for a stranger: the report of the step as it stands (journal, §287), then what the delivery alone knows:
 * what opened the pull request, the passes refused before this one, what was asked, the paths of this pass, the
 * sessions and costs, the launcher digests, the tree the step saw, what the delivery required (including any
 * post-admission change), what this does not establish and the files under `steps/<name>/`. Every value of that part is
 * inert. Then the whole body, the report and the words of the host included, has each word by which GitHub ends an
 * issue at merge made inert (`inertWords`): GitHub reads those words in the description of a pull request and says
 * nothing of a code block or a code span, and this is the one place where no such word can pass, whatever wrote it, a
 * model, a check or the host. The addresses of its links have theirs encoded first (`inertAddress`), so the space never
 * breaks one. The committed report keeps its text. When the whole is longer than GitHub takes, the description says where
 * the commit holds each part (`shortBody`): nothing is cut.
 */
export function pullRequestBody(report: string, record: StepRecordView, delivered: Delivered): string {
  const whole = wholeBody(report, record, delivered);
  return whole.length <= GITHUB_BODY ? whole : shortBody(record, delivered);
}

/** What asked for this pull request, in one sentence. */
function origin(record: StepRecordView, { repository, hash, hosted, draft }: Delivered): string {
  const outcome = `Outcome of the step: ${code(record.outcome)}.`;
  if (hosted)
    return `Architect OS requested a draft for the owner's decision after [hosted Build and Step review](https://github.com/${repository}/actions/runs/${hosted.run}/attempts/${hosted.attempt}) for ${code(record.step)} at ${code(hash)}. ${outcome}`;
  return draft
    ? `Architect OS requested a draft on the workstation for the owner's decision for step ${code(record.step)} at ${code(hash)}. ${outcome}`
    : `This pull request was opened by Architect OS (\`npm run deliver\`) for the step ${code(record.step)} at the commit ${code(hash)}. ${outcome}`;
}

/** A file of the step in the delivered commit, linked. */
function stepLink(delivered: Delivered, file: string, name = delivered.name): string {
  return `[${code(`steps/${name}/${file}`)}](${blobAddress(delivered, file, name)})`;
}

/**
 * The way back from a hosted Build to what a person accepted: the intent, the spec and the plan at the commit the Build
 * started from, and the history of their folder, whose commits are the merges of the pull requests that hold each approval.
 * Linked, never copied: no name of a person and no number is written here.
 */
function accepted({ repository, hosted }: Delivered): string[] {
  if (!hosted) return [];
  const folder = reviewFolder(hosted.step);
  const page = (file: string): string =>
    `[${code(`${folder}/${file}`)}](${address(repository, 'blob', hosted.start, ...folder.split('/'), file)})`;
  const history = address(repository, 'commits', hosted.start, ...folder.split('/'));
  return [
    `What a person accepted before the Build: ${page('intent.md')}, then ${page(SPEC_DOCUMENT)}, then ${page(PLAN_DOCUMENT)}, each in a pull request of its own. [The commits of that folder](${history}) are their merges, and each pull request holds who approved it and at which commit.`,
  ];
}

/**
 * The description of a change whose whole body is longer than GitHub takes: the report, the lists of files, the sessions
 * and the digests are all in the delivered commit, and it says where. What the commit does not hold stays written here.
 */
function shortBody(record: StepRecordView, delivered: Delivered): string {
  const refused = refusedPasses(delivered).length;
  const body = [
    '## Delivery',
    '',
    origin(record, delivered),
    '',
    'The whole description is longer than GitHub takes. This commit holds each part of it:',
    '',
    `- the report of the step: ${stepLink(delivered, REPORT_DOCUMENT)}`,
    `- its sessions and their costs, the digests of the launcher and the tree the step saw: ${stepLink(delivered, 'record.json')}, which binds the SHA-256 of the report`,
    `- what was asked: ${stepLink(delivered, 'brief.md')}`,
    ...accepted(delivered).map((line) => `- ${line}`),
    '- the files changed: the "Files changed" page of this pull request',
    ...(refused
      ? [
          `- the ${refused === 1 ? 'pass' : `${refused} passes`} the checks or the reviews refused before this one: the other folders this change adds under ${code('steps/')}, each with its report and its record`,
        ]
      : []),
    ...requirements(delivered, true),
    ...notEstablished(delivered),
    '',
  ].join('\n');
  return inertWords(body);
}

function wholeBody(report: string, record: StepRecordView, delivered: Delivered): string {
  const refused = refusedPasses(delivered);
  const reports = refused.map((name) => stepLink(delivered, REPORT_DOCUMENT, name));
  const change = refused.length
    ? ` and the change from ${code(delivered.hosted!.start)}`
    : ' and the change from its first parent';
  const body = [
    report,
    '## Delivery',
    '',
    origin(record, delivered),
    '',
    `The report above is ${stepLink(delivered, REPORT_DOCUMENT)} of this commit, at the SHA-256 that ${stepLink(delivered, 'record.json')} binds, with one difference: everywhere in this description, a zero-width space follows the first letter of each word by which GitHub ends an issue at merge, so that none ends one. No model wrote this part: the host rendered it from typed fields of that record${delivered.changedFiles?.length ? change : ' alone'}.`,
    ...(refused.length
      ? [
          '',
          `The checks or the reviews refused ${refused.length} ${refused.length === 1 ? 'pass' : 'passes'} before this one. The commit holds what each gave and why it was refused, with its sessions in its record: ${reports.join(', ')}.`,
        ]
      : []),
    '',
    '### What was asked',
    '',
    `Brief of this step: ${stepLink(delivered, 'brief.md')}.`,
    ...accepted(delivered).flatMap((line) => ['', line]),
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
    ...notEstablished(delivered),
    ...addedStepFiles(delivered),
    '',
  ].join('\n');
  return inertWords(body);
}

// The title and the body of the pull request a delivery opens (docs/design/exigences-spec.md, §4, « Le corps »): the
// report the Step laid out after its last review, `steps/<name>/report.md`, at the SHA-256 its record binds (journal,
// §287), then what the delivery alone knows, rendered by the host from the typed Step record, closed Git listings and
// the delivery requirements. Pure: the record is read and checked by its schema before it reaches here (`ParseRecord`).

import { createHash } from 'node:crypto';
import { REPORT_DOCUMENT, unseenCharacters } from '@architect-os/contracts';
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
  hosted?: { run: number; attempt: number; start: string } | undefined;
}

/** The most characters GitHub takes in the body of a pull request: a longer one is written short (`pullRequestBody`). */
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

/**
 * A list, or what a body the forge would not take whole says in its place when that is shorter: how many items it has,
 * and where on the forge each one is. Nothing is left out unsaid.
 */
function listed(whole: boolean, list: string[], count: string): string[] {
  return whole || list.join('\n').length <= count.length ? list : [count];
}

/** The files of the launcher and their SHA-256, in the order of the record. */
function launcherFiles(record: StepRecordView, delivered: Delivered, whole: boolean): string[] {
  const rows = Object.entries(record.launcher).map(([file, digest]) => [code(file), code(digest)]);
  const head = ['', '### Launcher', ''];
  if (rows.length === 0) return [...head, 'None.'];
  const count = `Files: ${rows.length}. Each is in ${committed(delivered, 'record.json')}.`;
  return [...head, ...listed(whole, table(['File', 'SHA-256'], rows), count)];
}

function sessions(record: StepRecordView, delivered: Delivered, whole: boolean): string[] {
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
  const count = `Sessions: ${record.sessions.length}. Each is in ${committed(delivered, 'record.json')}. In all: ${totalSeconds} seconds, cost in USD ${totalCost}.`;
  return [
    ...head,
    ...listed(whole, table(['Role', 'Model', 'Effort', 'Seconds', 'Cost (USD)'], rows), count),
  ];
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

function notEstablished({ requires, hosted }: Delivered): string[] {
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
function refusedPasses({ hosted, changedFiles }: Delivered): string[] | undefined {
  const files = hosted && changedFiles;
  return files
    ?.map((file) => /^steps\/([^/]+)\/record\.json$/.exec(file)?.[1])
    .filter((name) => name !== undefined);
}

function passFiles(delivered: Delivered, whole: boolean): string[] {
  if (!delivered.changedFiles?.length) return [];
  const commit = `[this commit](${address(delivered, 'commit', delivered.hash)})`;
  return [
    '',
    `### Files changed by ${refusedPasses(delivered)?.length ? 'these passes' : 'this pass'} outside ${code(`steps/${delivered.name}/`)}`,
    '',
    ...listed(
      whole,
      delivered.changedFiles.map((file) => `- ${passPath(file)}`),
      `Files: ${delivered.changedFiles.length}. Each is in ${commit}.`,
    ),
  ];
}

function addedStepFiles(delivered: Delivered, whole: boolean): string[] {
  const head = ['', `### Files added under ${code(`steps/${delivered.name}/`)}`, ''];
  if (delivered.stepFiles.length === 0) return [...head, 'None.'];
  const folder = `[this folder](${address(delivered, 'tree', delivered.hash, 'steps', delivered.name)})`;
  const files = delivered.stepFiles.map((file) => `- ${code(file)}`);
  return [...head, ...listed(whole, files, `Files: ${files.length}. Each is in ${folder}.`)];
}

/** Each segment of an address, encoded: a value can neither leave its segment nor start a mention or a fragment. */
function address(delivered: Delivered, ...below: readonly string[]): string {
  const segments = [...delivered.repository.split('/'), ...below];
  // `encodeURIComponent` leaves `(`, `)`, `'`, `*` and `!`: a `)` would end the address of the link.
  const encode = (segment: string): string =>
    encodeURIComponent(segment).replace(
      /[!'()*]/g,
      (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  return `https://github.com/${inertAddress(segments.map(encode).join('/'))}`;
}

/** A document of the step, named and linked in the delivered commit. */
function committed(delivered: Delivered, file: string, name = delivered.name): string {
  const { hash } = delivered;
  return `[${code(`steps/${name}/${file}`)}](${address(delivered, 'blob', hash, 'steps', name, file)})`;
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
 * what opened the pull request, what was asked, the paths of this pass, the sessions and costs, the launcher digests,
 * the tree the step saw, what the delivery required (including any post-admission change), what this does not
 * establish and the files under `steps/<name>/`. Every value of that part is inert. Then the whole body, the report and
 * the words of the host included, has each word by which GitHub ends an issue at merge made inert (`inertWords`): GitHub
 * reads those words in the description of a pull request and says nothing of a code block or a code span, and this is
 * the one place where no such word can pass, whatever wrote it, a model, a check or the host. The addresses of its links
 * have theirs encoded first (`inertAddress`), so the space never breaks one. The committed report keeps its text.
 *
 * GitHub takes `BODY_LIMIT` characters, and a report or a list has no bound: a longer body is written short. A long
 * list is then its count and the place on the forge that holds it, and the report, when it still does not fit, stops at the
 * last whole line that does, with the number of its lines and the file that holds it whole. The host quotes a text of a
 * session by indenting it, so no cut leaves a block open.
 */
export function pullRequestBody(report: string, record: StepRecordView, delivered: Delivered): string {
  const whole = inertWords([report, ...deliveryPart(record, delivered, true, false)].join('\n'));
  if (bodyFits(whole)) return whole;
  const lines = inertWords(report).split('\n');
  const listsCounted = [...lines, inertWords(deliveryPart(record, delivered, false, false).join('\n'))].join(
    '\n',
  );
  if (bodyFits(listsCounted)) return listsCounted;
  const stop = `**The report stops here**, short of its ${lines.length} lines: GitHub takes at most ${BODY_LIMIT} characters in a description. It is whole in ${committed(delivered, REPORT_DOCUMENT)}.`;
  const after = inertWords(['', stop, '', ...deliveryPart(record, delivered, false, true)].join('\n'));
  let length = after.length;
  const kept = lines.findIndex((line) => (length += line.length + 1) > BODY_LIMIT);
  return [...lines.slice(0, kept), after].join('\n');
}

/** What the delivery alone knows, its lists whole or counted, after a report it says is `cut` or not. */
function deliveryPart(record: StepRecordView, delivered: Delivered, whole: boolean, cut: boolean): string[] {
  const refused = refusedPasses(delivered);
  const reports = whole
    ? refused?.map((name) => committed(delivered, REPORT_DOCUMENT, name)).join(', ')
    : `[this folder](${address(delivered, 'tree', delivered.hash, 'steps')})`;
  const change = refused?.length
    ? ` and the change from ${code(delivered.hosted!.start)}`
    : ' and the change from its first parent';
  return [
    '## Delivery',
    '',
    delivered.hosted
      ? `Architect OS requested a draft for the owner's decision after [hosted Build and Step review](https://github.com/${delivered.repository}/actions/runs/${delivered.hosted.run}/attempts/${delivered.hosted.attempt}) for ${code(record.step)} at ${code(delivered.hash)}. Outcome of the step: ${code(record.outcome)}.`
      : `This pull request was opened by Architect OS (\`npm run deliver\`) for the step ${code(record.step)} at the commit ${code(delivered.hash)}. Outcome of the step: ${code(record.outcome)}.`,
    '',
    `The report above is ${committed(delivered, REPORT_DOCUMENT)} of this commit, at the SHA-256 that ${committed(delivered, 'record.json')} binds, with ${cut ? 'two differences: it stops where it says so, and' : 'one difference:'} everywhere in this description, a zero-width space follows the first letter of each word by which GitHub ends an issue at merge, so that none ends one. No model wrote this part: the host rendered it from typed fields of that record${delivered.changedFiles?.length ? change : ' alone'}.`,
    ...(refused?.length
      ? [
          '',
          `The checks or the reviews refused ${refused.length} ${refused.length === 1 ? 'pass' : 'passes'} before this one. The commit holds what each gave and why it was refused, with its sessions in its record: ${reports}.`,
        ]
      : []),
    '',
    '### What was asked',
    '',
    `Brief of this step: ${committed(delivered, 'brief.md')}.`,
    ...passFiles(delivered, whole),
    ...sessions(record, delivered, whole),
    ...launcherFiles(record, delivered, whole),
    '',
    '### Tree the step saw',
    '',
    ...table(
      ['Commit', 'Tree', 'Clean'],
      [[code(record.tree.commit), code(record.tree.tree), code(String(record.tree.clean))]],
    ),
    ...requirements(delivered),
    ...notEstablished(delivered),
    ...addedStepFiles(delivered, whole),
    '',
  ];
}

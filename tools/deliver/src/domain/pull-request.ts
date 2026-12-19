// The title and the body of the pull request a delivery opens (docs/design/exigences-spec.md, §4, « Le corps »): rendered
// by the host from the typed Step record, verified commands, closed Git listings and the delivery requirements.
// Pure: the record is read and checked by its schema before it reaches here (`ParseRecord`).

import { createHash } from 'node:crypto';
import { unseenCharacters } from '@architect-os/contracts';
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

/** Invented inputs recorded in `record.json` (`packages/sandbox/src/step-record.ts`), when the step had them. */
export interface StepFreshInputsView {
  runnerChanged: boolean;
  received: boolean;
  reasons: readonly string[];
  inputs: readonly { id: string; outcome: string; durationSeconds: number }[];
}

/** What the body takes of a Step record (packages/sandbox/src/step-record.ts, `StepRecord`). */
export interface StepRecordView {
  step: string;
  tree: { commit: string; tree: string; clean: boolean };
  inputs: Readonly<Record<string, string>>;
  /** Ticket identifiers as recorded by Step, never inferred from the brief or from file contents. */
  tickets?: readonly { readonly id: string }[];
  /** The departures the build declared: refused as a block (`valid` false), or each with the SHA-256 of its line. */
  claims?: { valid: boolean; given: readonly { id: string; sha256: string }[] } | undefined;
  /** The SHA-256 digest of the Step admission receipt that authorized this run. */
  admission_sha256?: string | undefined;
  launcher: Readonly<Record<string, string>>;
  sessions: readonly StepSessionView[];
  checks: readonly { name: string; passed: boolean; stopped: boolean; durationSeconds: number }[];
  freshInputs?: StepFreshInputsView | undefined;
  reviews: readonly {
    name: string;
    verdict: string;
    findings: number;
    criteria?: readonly { id: string; status: string }[] | undefined;
    claims?: readonly { id: string; status: string }[] | undefined;
  }[];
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
  /** Check commands from `steps/<name>/step.json`, accepted only when its SHA-256 matches `record.inputs['step.json']`. */
  checkCommands?: Readonly<Record<string, readonly string[]>> | undefined;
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

function reviews(record: StepRecordView): string[] {
  if (record.reviews.length === 0) return ['', '### Reviews', '', 'No review is recorded.'];
  const lines = [
    '',
    '### Reviews',
    '',
    ...table(
      ['Review', 'Verdict', 'Findings'],
      record.reviews.map((review) => [code(review.name), code(review.verdict), String(review.findings)]),
    ),
  ];
  for (const review of record.reviews) {
    lines.push(...statuses(`Acceptance criteria of ${code(review.name)}`, 'Criterion', review.criteria));
    lines.push(...statuses(`Declared departures judged by ${code(review.name)}`, 'Departure', review.claims));
  }
  return lines;
}

/** A table of the status a review gave each item, under its title; nothing when it gave none. */
function statuses(
  title: string,
  item: string,
  given: readonly { id: string; status: string }[] | undefined,
): string[] {
  const rows = (given ?? []).map(({ id, status }) => [code(id), code(status)]);
  if (rows.length === 0) return [];
  return ['', `#### ${title}`, '', ...table([item, 'Status'], rows)];
}

/** The departures the build declared, as the host gave them to the reviews. */
function departures(record: StepRecordView): string[] {
  const head = ['', '### Declared departures', ''];
  if (record.claims?.valid === false) {
    return [...head, 'The declared departures were refused by the host: none was given to the reviews.'];
  }
  const rows = (record.claims?.given ?? []).map(({ id, sha256 }) => [code(id), code(sha256)]);
  if (rows.length === 0) return [...head, 'No departure is declared.'];
  return [...head, ...table(['Departure', 'SHA-256 of its line'], rows)];
}

/**
 * Extracts check commands from `steps/<name>/step.json` of the commit, accepted only when its SHA-256 matches
 * `record.inputs['step.json']`. Undefined when absent, mismatched, or malformed.
 */
export function stepCheckCommands(
  bytes: Uint8Array | undefined,
  expectedSha256: string | undefined,
): Readonly<Record<string, readonly string[]>> | undefined {
  if (bytes === undefined || createHash('sha256').update(bytes).digest('hex') !== expectedSha256) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    // Invalid UTF-8 or malformed JSON leaves `parsed` undefined.
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const list = (parsed as Record<string, unknown>)['checks'];
  if (list === undefined) return {};
  if (!Array.isArray(list)) return undefined;
  const commands: Record<string, readonly string[]> = {};
  for (const entry of list) {
    if (entry === null) return undefined;
    const item = entry as Record<string, unknown>;
    if (
      typeof item['name'] !== 'string' ||
      !Array.isArray(item['command']) ||
      !item['command'].every((arg) => typeof arg === 'string')
    ) {
      return undefined;
    }
    commands[item['name']] = item['command'];
  }
  return commands;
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

function checks(record: StepRecordView, delivered: Delivered): string[] {
  const head = ['', '### Checks', ''];
  if (record.checks.length === 0) return [...head, 'No check is recorded.'];
  const rows = record.checks.map((check) => {
    const command = delivered.checkCommands?.[check.name];
    return [
      code(check.name),
      command === undefined ? 'unavailable' : code(command.join(' ')),
      code(String(check.passed)),
      code(String(check.stopped)),
      String(check.durationSeconds),
    ];
  });
  const lines = [...head, ...table(['Check', 'Command', 'Passed', 'Stopped', 'Seconds'], rows)];
  if (delivered.checkCommands === undefined) {
    lines.push(
      '',
      `Check commands omitted: ${code(`steps/${delivered.name}/step.json`)} is absent or its digest does not match the record.`,
    );
  }
  return lines;
}

function freshInputs(record: StepRecordView): string[] {
  if (record.freshInputs === undefined) return [];
  const { inputs, reasons } = record.freshInputs;
  const lines = ['', '### Invented inputs', ''];
  if (inputs.length === 0) {
    lines.push('No invented input ran.');
  } else {
    lines.push(
      ...table(
        ['Input', 'Outcome', 'Seconds'],
        inputs.map((input) => [code(input.id), code(input.outcome), String(input.durationSeconds)]),
      ),
    );
  }
  if (reasons.length > 0) {
    lines.push('', `Reasons: ${reasons.map(code).join(', ')}.`);
  }
  return lines;
}

function admission(record: StepRecordView): string[] {
  return [
    '',
    '### Admission',
    '',
    `Admission receipt SHA-256: ${record.admission_sha256 === undefined ? 'none recorded' : code(record.admission_sha256)}.`,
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
 * The body for a stranger: what opened the pull request, what was asked, the sessions and costs, departures, reviews,
 * checks with their verified commands, invented inputs when present, inputs and launcher digests, the tree the step saw,
 * the admission digest, what the delivery required (including any post-admission change), what this does not establish,
 * the tickets as recorded and the paths of this pass, with `steps/<name>/` listed separately. Every value is inert; the fixed text holds no keyword
 * that closes an issue.
 */
export function pullRequestBody(record: StepRecordView, delivered: Delivered): string {
  return [
    `This pull request was opened by Architect OS (\`npm run deliver\`) for the step ${code(record.step)} at the commit ${code(delivered.hash)}. Outcome of the step: ${code(record.outcome)}.`,
    '',
    `No model wrote this text: the host rendered it from typed fields of [${code(`steps/${delivered.name}/record.json`)}](${blobAddress(delivered, 'record.json')}) of this commit${delivered.changedFiles?.length ? ' and the change from its first parent' : ' alone'}.`,
    '',
    '### What was asked',
    '',
    `Brief of this step: [${code(`steps/${delivered.name}/brief.md`)}](${blobAddress(delivered, 'brief.md')}).`,
    ...(record.tickets
      ? ['', 'Tickets recorded by this step: ' + record.tickets.map(({ id }) => code(id)).join(', ') + '.']
      : []),
    ...passFiles(delivered),
    ...sessions(record),
    ...departures(record),
    ...reviews(record),
    ...checks(record, delivered),
    ...freshInputs(record),
    ...digests('Inputs', record.inputs),
    ...digests('Launcher', record.launcher),
    '',
    '### Tree the step saw',
    '',
    ...table(
      ['Commit', 'Tree', 'Clean'],
      [[code(record.tree.commit), code(record.tree.tree), code(String(record.tree.clean))]],
    ),
    ...admission(record),
    ...requirements(delivered),
    ...notEstablished(delivered.requires),
    ...addedStepFiles(delivered),
    '',
  ].join('\n');
}

// `report.md`, the report of a Step once its last review is over (journal, §287): what was built against the approved
// plan, the proof each review gave for each acceptance criterion, the checks played, who reviewed with which model and
// verdict, the findings left open, what is not proved, and the SHA-256 of each receipt it was laid out from. The host
// lays it out without a model, from the record and the texts it kept, in the words of the Plan form
// (`tools/plan/plan-form.json`, `report`), by the rule of the Plan's documents (journal, §282): no text a model wrote is
// ever Markdown, it is quoted in an indented code block. The record binds the SHA-256 of the page (`report_sha256`),
// and the delivery makes it the body of the pull request at that digest alone.
import {
  codeSpan,
  commandLine,
  duration,
  glossary,
  inWords,
  host,
  pageText,
  textBlock,
  textItem,
  type PageLine,
  type PlanForm,
  type ReportSectionKey,
} from '@architect-os/contracts';
import type { GivenClaim } from './build-claims.js';
import { blocks, type ReviewVerdict } from './review-verdict.js';
import { DEFAULT_SESSION_PROVIDER, type StepFile } from './step-file.js';
import type { StepRecord } from './step-record.js';

/** What a review's verdict file holds: the verdict the host received, or the reason it refused it. */
export type KeptVerdict = ReviewVerdict | { readonly invalid: string };

/** What the report is laid out from: all of it data the host holds once the last review is over. */
export interface ReportSource {
  /** The record of the step, without the digest of this page, which it binds once the page is laid out. */
  readonly record: StepRecord;
  /** The step file: the checks of the plan and their commands, the reviews it sets, its acceptance criteria. */
  readonly step: StepFile;
  /** The departures the build declared, as the host gave them to the reviews: none when it gave none. */
  readonly claims: readonly GivenClaim[];
  /** The verdict file of each review that ran, by its name. */
  readonly verdicts: Readonly<Record<string, KeptVerdict>>;
}

type Review = StepRecord['reviews'][number];
type Session = StepRecord['sessions'][number];

/** One part: its title, the sentence that says what it holds, then its lines. */
function part(form: PlanForm, key: ReportSectionKey, lines: readonly PageLine[]): PageLine[] {
  // The form lists every key once (its schema): each part has its words.
  const { title, lead } = form.report.sections.find((entry) => entry.key === key)!;
  return [...host(['## ' + title, '', lead, '']), ...lines];
}

/** A model session in words: its model, its provider, its effort and how long it ran. */
function session({ model, provider, effort, durationSeconds }: Session): string {
  return (
    'the model ' +
    codeSpan(model) +
    ' of ' +
    codeSpan(provider ?? DEFAULT_SESSION_PROVIDER) +
    ', with ' +
    codeSpan(effort) +
    ' effort, in ' +
    duration(durationSeconds)
  );
}

/** Whether a recorded session ran to its end: completed, not stopped, with exit code 0 when it was kept. */
const succeeded = ({ completed, stopped, exitCode }: Session): boolean =>
  completed && !stopped && (exitCode ?? 0) === 0;

/** The verdict a review received, when the host received it. */
function received(source: ReportSource, name: string): ReviewVerdict | undefined {
  const kept = source.verdicts[name];
  return kept === undefined || 'invalid' in kept ? undefined : kept;
}

/** Why the step was refused, each reason the record gives, in the order the step met them. */
function refusals(source: ReportSource): string[] {
  const { record } = source;
  const build = record.sessions.find(({ role }) => role === 'build')!;
  const reasons = [
    ...(succeeded(build) ? [] : ['The build session did not complete.']),
    ...record.checks
      .filter(({ passed }) => !passed)
      .map(
        ({ name, stopped }) =>
          'The check ' + codeSpan(name) + (stopped ? ' was stopped at its time limit.' : ' failed.'),
      ),
    ...(record.freshInputs?.reasons.length
      ? ['The invented inputs stopped the step: ' + inWords(record.freshInputs.reasons) + '.']
      : []),
    ...(source.claims.length > 0 && source.step.reviews.length === 0
      ? ['The build declared departures from the plan, and the plan sets no review to verify them.']
      : []),
    ...record.reviews.flatMap(({ name, verdict }) => {
      const given = received(source, name);
      if (given === undefined) return ['The host refused the verdict of the review ' + codeSpan(name) + '.'];
      if (verdict === 'request_changes') return ['The review ' + codeSpan(name) + ' requested changes.'];
      return blocks(given)
        ? [
            'The review ' +
              codeSpan(name) +
              ' accepted with a finding that blocks, a criterion not met or a departure not verified.',
          ]
        : [];
    }),
  ];
  return ['The step was refused, for these reasons:', '', ...reasons.map((reason) => '- ' + reason)];
}

function outcome(source: ReportSource): string[] {
  const { record, step, claims } = source;
  if (record.outcome === 'refused') return refusals(source);
  const reviewed =
    'every review accepted the change' +
    (step.acceptance === undefined ? '' : ', found each acceptance criterion met') +
    (claims.length === 0 ? '' : ' and verified each departure');
  return [
    'The step passed: the build completed, ' +
      (record.checks.length ? 'every check passed' : 'the plan sets no check') +
      ' and ' +
      (record.reviews.length ? reviewed : 'the plan sets no review') +
      '.',
  ];
}

/** The statuses of a criterion or a departure across the reviews that received a verdict. */
function statuses<Status extends string>(
  source: ReportSource,
  pick: (verdict: ReviewVerdict) => readonly { id: string; status: Status }[],
  id: string,
): { review: string; status: Status }[] {
  return source.record.reviews.flatMap(({ name }) => {
    const given = received(source, name);
    const entry = given && pick(given).find((item) => item.id === id);
    return entry ? [{ review: name, status: entry.status }] : [];
  });
}

/** What each work item's criteria came to: met by every review, not met by one, or judged by none. */
function ticketRows(source: ReportSource): PageLine[] {
  const tickets = source.record.tickets;
  if (tickets === undefined) return [];
  const state = (ids: readonly string[]) => {
    const given = ids.flatMap((id) => statuses(source, (verdict) => verdict.criteria, id));
    if (given.length === 0) return 'not judged';
    return given.every(({ status }) => status === 'met') ? 'met' : 'not all met';
  };
  return host([
    '',
    'The work items of the plan, and what their acceptance criteria came to:',
    '',
    '| Work item | Size (story points) | Acceptance criteria | Their status |',
    '| --- | --- | --- | --- |',
    ...tickets.map(
      (ticket) =>
        '| ' +
        [
          codeSpan(ticket.id),
          String(ticket.story_points),
          inWords(ticket.acceptance_ids),
          state(ticket.acceptance_ids),
        ]
          .map((cell) => cell.replaceAll('|', '\\|'))
          .join(' | ') +
        ' |',
    ),
  ]);
}

/** The words of a departure's status. */
const DEPARTURE: Record<'verified' | 'refuted' | 'not_checked', string> = {
  verified: 'verified it',
  refuted: 'refuted it',
  not_checked: 'did not check it',
};

/** Each declared departure, in the build's words, then what each review decided of it, in its own. */
function departures(source: ReportSource): PageLine[] {
  const { claims } = source.record;
  if (claims === undefined) return host(['The build declared no departure from the plan.']);
  if (!claims.valid)
    return host(['The build declared departures in a form the host refused: none was given to the reviews.']);
  return source.claims.flatMap((claim, index) => [
    ...host([
      ...(index ? [''] : []),
      '- The departure ' + codeSpan(claim.id) + ' leaves this item of the brief:',
      '',
    ]),
    ...textBlock(claim.brief_item, '  '),
    ...host(['', '  and does this instead:', '']),
    ...textBlock(claim.instead, '  '),
    ...host(['', '  It cites:', '']),
    ...textBlock(
      claim.evidence
        .map((cited) => ('command' in cited ? cited.command : cited.file + ':' + cited.line))
        .join('\n'),
      '  ',
    ),
    ...source.record.reviews.flatMap(({ name }) => {
      const judged = received(source, name)?.claims.find(({ id }) => id === claim.id);
      return judged
        ? [
            ...host(['', '  The review ' + codeSpan(name) + ' ' + DEPARTURE[judged.status] + ':', '']),
            ...textBlock(judged.reason, '  '),
          ]
        : [];
    }),
  ]);
}

function built(source: ReportSource): PageLine[] {
  const { record } = source;
  const build = record.sessions.find(({ role }) => role === 'build')!;
  const documents = 'plan.md' in record.inputs && 'spec.md' in record.inputs;
  return [
    ...host([
      'The change was written by ' +
        session(build) +
        (succeeded(build) ? '; the session completed.' : '; the session did not complete.'),
      '',
      documents
        ? 'The plan the operator approved is ' +
          codeSpan('plan.md') +
          ', next to this page, and its specification ' +
          codeSpan('spec.md') +
          '; the build was given ' +
          codeSpan('brief.md') +
          ', laid out from the same plan.'
        : 'The build was given ' +
          codeSpan('brief.md') +
          ', next to this page; the step holds no approved plan document.',
    ]),
    ...ticketRows(source),
    ...host(['', 'The departures from the plan the build declared:', '']),
    ...departures(source),
  ];
}

/** The words of a criterion's status. */
const CRITERION: Record<'met' | 'unmet' | 'not_established', string> = {
  met: 'found it met',
  unmet: 'found it not met',
  not_established: 'could not establish it',
};

function acceptance(source: ReportSource): PageLine[] {
  const ids = source.step.acceptance;
  if (ids === undefined) return host(['None: the step carries no acceptance criteria.']);
  return ids.flatMap((id, index) => {
    const judged = source.record.reviews.flatMap(({ name }) => {
      const criterion = received(source, name)?.criteria.find((entry) => entry.id === id);
      if (criterion === undefined) return [];
      return [
        ...host(['- The review ' + codeSpan(name) + ' ' + CRITERION[criterion.status] + '.']),
        ...(criterion.evidence.length
          ? [
              ...host(['', '  It cites these lines of the change:', '']),
              ...textBlock(
                criterion.evidence
                  .map(({ file, line, quote }) => file + ':' + line + ': ' + quote)
                  .join('\n'),
                '  ',
              ),
            ]
          : []),
        ...host(['', '  Its reason:', '']),
        ...textBlock(criterion.reason, '  '),
        ...host(['']),
      ];
    });
    return [
      ...host([...(index ? [''] : []), '### ' + codeSpan(id), '']),
      ...(judged.length ? judged.slice(0, -1) : host(['No review judged it.'])),
    ];
  });
}

function checks(source: ReportSource): PageLine[] {
  const { record, step } = source;
  const build = record.sessions.find(({ role }) => role === 'build')!;
  const lines = step.checks.length
    ? step.checks.map(({ name, command, limitSeconds }) => {
        const played = record.checks.find((check) => check.name === name);
        const result =
          played === undefined
            ? succeeded(build)
              ? 'did not run, since an earlier check did not pass'
              : 'did not run, since the build did not complete'
            : played.passed
              ? 'passed in ' + duration(played.durationSeconds)
              : played.stopped
                ? 'was stopped at its time limit, after ' + duration(played.durationSeconds)
                : 'failed after ' + duration(played.durationSeconds);
        return (
          '- ' +
          codeSpan(name) +
          ': runs ' +
          commandLine(command) +
          ', for at most ' +
          duration(limitSeconds) +
          ': ' +
          result +
          '.'
        );
      })
    : ['None: the plan sets no check.'];
  const fresh = record.freshInputs;
  return host([
    ...lines,
    ...(fresh === undefined
      ? []
      : [
          '',
          fresh.inputs.length
            ? 'Inputs a fresh session invented, each played by the host:'
            : 'Inputs a fresh session was to invent: none was played.',
          ...(fresh.inputs.length ? [''] : []),
          ...fresh.inputs.map(
            ({ id, outcome, durationSeconds }) =>
              '- ' + codeSpan(id) + ': ' + codeSpan(outcome) + ', in ' + duration(durationSeconds) + '.',
          ),
        ]),
  ]);
}

/** The words of a finding's level: what it means for the step. */
const LEVEL: Record<ReviewVerdict['findings'][number]['level'], string> = {
  correctness: 'a defect, which blocks the step',
  rule: 'a breach of a rule of the repository, which blocks the step',
  contradiction: 'a contradiction of a written decision, which blocks the step',
  proposal: 'a proposal, which never blocks',
};

function findings(verdict: ReviewVerdict): PageLine[] {
  if (verdict.findings.length === 0) return host(['No finding.']);
  return [
    ...host(['Its findings (' + verdict.findings.length + '):']),
    ...verdict.findings.flatMap(({ level, file, line, quote, reason, scenario }) => [
      ...host(['', '- ' + LEVEL[level] + ', at this line:', '']),
      ...textBlock(file + ':' + line + (quote === '' ? '' : '\n' + quote), '  '),
      ...host(['', '  Its reason:', '']),
      ...textBlock(reason, '  '),
      ...(scenario === undefined
        ? []
        : [
            ...host(['', '  The scenario it says fails, which the host replayed and saw fail:', '']),
            ...textBlock(scenario.file + ':' + scenario.line + '\n' + scenario.step, '  '),
          ]),
    ]),
  ];
}

function review(source: ReportSource, { name, dimension, verdict }: Review): PageLine[] {
  const ran = source.record.sessions.find((entry) => entry.role === 'review' && entry.name === name)!;
  const kept = source.verdicts[name]!;
  const head =
    'Made by ' +
    session(ran) +
    ', ' +
    (dimension === undefined ? 'on every dimension' : 'on the dimension ' + codeSpan(dimension)) +
    (verdict === 'invalid' ? '. The host refused its verdict.' : '. Its verdict: ' + codeSpan(verdict) + '.');
  if ('invalid' in kept)
    return [
      ...host([head, '', 'The reason the host gave, which may quote the verdict:', '']),
      ...textBlock(kept.invalid),
    ];
  return [
    ...host([head, '']),
    ...findings(kept),
    ...host(['']),
    ...(kept.not_checked.length
      ? [
          ...host(['What it says it did not check:']),
          ...kept.not_checked.flatMap((text, index) => [
            ...host(['']),
            ...textItem('Item ' + (index + 1) + ':', text),
          ]),
        ]
      : host(['It names nothing it did not check.'])),
  ];
}

function reviews(source: ReportSource): PageLine[] {
  const { record, step } = source;
  if (record.reviews.length === 0)
    return host([
      step.reviews.length === 0
        ? 'None: the plan sets no review.'
        : 'No review ran: the reviews run once the build completed and every check passed.',
    ]);
  return record.reviews.flatMap((entry, index) => [
    ...host([...(index ? [''] : []), '### ' + codeSpan(entry.name), '']),
    ...review(source, entry),
  ]);
}

/** What the reviews left undecided or did not check, then what no report establishes. */
function open(form: PlanForm, source: ReportSource): string[] {
  const { record, step } = source;
  const items = [
    ...(record.reviews.length === 0 ? ['No review judged the change.'] : []),
    ...(step.acceptance ?? []).flatMap((id) =>
      statuses(source, (verdict) => verdict.criteria, id)
        .filter(({ status }) => status !== 'met')
        .map(
          ({ review, status }) =>
            codeSpan(id) + ': the review ' + codeSpan(review) + ' ' + CRITERION[status] + '.',
        ),
    ),
    ...source.claims.flatMap(({ id }) =>
      statuses(source, (verdict) => verdict.claims, id)
        .filter(({ status }) => status !== 'verified')
        .map(
          ({ review, status }) =>
            'The departure ' +
            codeSpan(id) +
            ': the review ' +
            codeSpan(review) +
            ' ' +
            DEPARTURE[status] +
            '.',
        ),
    ),
    ...record.reviews.flatMap(({ name }) => {
      const given = received(source, name);
      if (given === undefined)
        return [
          'The verdict of the review ' + codeSpan(name) + ' was refused: nothing it judged is counted.',
        ];
      const count = given.not_checked.length;
      return count
        ? [
            'The review ' +
              codeSpan(name) +
              ' names ' +
              count +
              (count === 1 ? ' thing' : ' things') +
              ' it did not check, quoted under its verdict.',
          ]
        : [];
    }),
    ...step.checks
      .filter(({ name }) => !record.checks.some((check) => check.name === name))
      .map(({ name }) => 'The check ' + codeSpan(name) + ' did not run.'),
    ...form.report.limits,
  ];
  return items.map((item) => '- ' + item);
}

/** The SHA-256 of each receipt the page was laid out from, and where it is. */
function receipts(source: ReportSource): string[] {
  const { record } = source;
  return [
    '- The admission receipt of the step, in the host authority of the operator: ' +
      (record.admission_sha256 === undefined ? 'none recorded.' : codeSpan(record.admission_sha256) + '.'),
    ...Object.entries(record.inputs).map(
      ([file, digest]) => '- ' + codeSpan(file) + ', next to this page: ' + codeSpan(digest) + '.',
    ),
    ...Object.entries(record.kept?.files ?? {}).map(
      ([file, digest]) =>
        '- ' +
        codeSpan(file) +
        ", kept on the operator's machine under the run " +
        codeSpan(record.kept!.run) +
        ': ' +
        codeSpan(digest) +
        '.',
    ),
  ];
}

/**
 * The lines of `report.md`, each with whose it is: the host's own, or a line of a text a session wrote, which the page
 * quotes (`PageLine`). Its glossary is last, from the host's lines alone.
 */
export function reportLines(form: PlanForm, source: ReportSource): PageLine[] {
  const { report } = form;
  const parts: Record<ReportSectionKey, readonly PageLine[]> = {
    outcome: host(outcome(source)),
    built: built(source),
    acceptance: acceptance(source),
    checks: checks(source),
    reviews: reviews(source),
    open: host(open(form, source)),
    receipts: host(receipts(source)),
  };
  const lines: PageLine[] = [
    ...host([
      '# ' + report.heading + ': ' + codeSpan(source.record.step),
      '',
      report.preface,
      '',
      report.quoted,
      '',
      '- ' +
        report.fingerprint +
        ' (SHA-256): ' +
        (source.record.admission_sha256 === undefined
          ? 'none recorded'
          : codeSpan(source.record.admission_sha256)),
      '',
    ]),
    ...report.sections.flatMap(({ key }, index) => [
      ...host(index ? [''] : []),
      ...part(form, key, parts[key]),
    ]),
  ];
  return [...lines, ...glossary(form.glossary.title, [...form.glossary.terms, ...report.terms], lines)];
}

/** `report.md`: the whole page, as the host commits it beside the record. */
export const renderReport = (form: PlanForm, source: ReportSource): string =>
  pageText(reportLines(form, source));

// The parts of the report of a Step that say how the change was judged (journal, §287): the proof each review gave for
// each acceptance criterion, the checks played, each review with its findings, what is left open, and the receipts.
import {
  codeSpan,
  commandLine,
  duration,
  host,
  inWords,
  textBlock,
  textItem,
  type PageLine,
  type PlanForm,
} from '@architect-os/contracts';
import type { DeliveryDemands } from './delivery-target.js';
import type { ReviewVerdict } from './review-verdict.js';
import {
  atBase,
  CRITERION,
  DEPARTURE,
  PLAN_FORM_FILE,
  received,
  session,
  statuses,
  succeeded,
  type ReportSource,
  type Review,
} from './report-source.js';

/** Where the text of the criteria is: the specification of the approved plan, or the brief when the step has none. */
function criteriaText(source: ReportSource): PageLine[] {
  const file = 'spec.md' in source.record.inputs ? 'spec.md' : 'brief.md';
  return host(['The text of each criterion is in ' + codeSpan(file) + ', next to this page.', '']);
}

export function acceptance(source: ReportSource): PageLine[] {
  const ids = source.step.acceptance;
  if (ids === undefined) return host(['None: the step carries no acceptance criteria.']);
  return [...criteriaText(source), ...ids.flatMap((id, index) => criterion(source, id, index))];
}

type Evidence = ReviewVerdict['criteria'][number]['evidence'];

/** Lines a review cites, under the words that say where the host found them; nothing when there are none. */
function citedLines(lead: string, evidence: Evidence): PageLine[] {
  if (evidence.length === 0) return [];
  const cited = evidence.map(({ file, line, quote }) => file + ':' + line + ': ' + quote).join('\n');
  return [...host(['', '  ' + lead, '']), ...textBlock(cited, '  ')];
}

/**
 * What one review decided of a criterion: its status, the lines it cites, its reason, in its own words. The lines the
 * host found only at the commit the pass started from come apart, under words that say so.
 */
function decided(source: ReportSource, name: string, given: ReviewVerdict['criteria'][number]): PageLine[] {
  const based = given.evidence.filter((cited) => atBase(source, cited));
  return [
    ...host(['- The review ' + codeSpan(name) + ' ' + CRITERION[given.status] + '.']),
    ...citedLines(
      'It cites these lines, each found as quoted by the host:',
      given.evidence.filter((cited) => !based.includes(cited)),
    ),
    ...citedLines(
      'It cites these lines, each found as quoted by the host at the commit the build started from, and not in the worktree it left:',
      based,
    ),
    ...host(['', '  Its reason:', '']),
    ...textBlock(given.reason, '  '),
    ...host(['']),
  ];
}

/** Each review's decision on one criterion, under its identifier. */
function criterion(source: ReportSource, id: string, index: number): PageLine[] {
  const judged = source.record.reviews.flatMap(({ name }) => {
    const given = received(source, name)?.criteria.find((entry) => entry.id === id);
    return given === undefined ? [] : decided(source, name, given);
  });
  return [
    ...host([...(index ? [''] : []), '### ' + codeSpan(id), '']),
    ...(judged.length ? judged.slice(0, -1) : host(['No review judged it.'])),
  ];
}

export function checks(source: ReportSource): PageLine[] {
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

/** Where the host found the line a finding cites: in the worktree the build left, or only before the build. */
const AT_LINE = {
  built: ', at this line:',
  base: ', at this line of the commit the build started from, not in the worktree it left:',
};

function findings(source: ReportSource, name: string, verdict: ReviewVerdict): PageLine[] {
  if (verdict.findings.length === 0) return host(['No finding.']);
  return [
    ...host(['Its findings (' + verdict.findings.length + '):']),
    ...verdict.findings.flatMap(({ level, file, line, quote, reason, scenario }) => [
      ...host([
        '',
        '- ' + LEVEL[level] + AT_LINE[atBase(source, { file, line, quote }) ? 'base' : 'built'],
        '',
      ]),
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
    ...findings(source, name, kept),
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

export function reviews(source: ReportSource): PageLine[] {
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

/** Each judgment of a criterion or a departure that did not find it met or verified. */
function undecided(source: ReportSource): string[] {
  const criteria = (source.step.acceptance ?? []).flatMap((id) =>
    statuses(source, (verdict) => verdict.criteria, id)
      .filter(({ status }) => status !== 'met')
      .map(
        ({ review, status }) =>
          codeSpan(id) + ': the review ' + codeSpan(review) + ' ' + CRITERION[status] + '.',
      ),
  );
  const departures = source.claims.flatMap(({ id }) =>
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
  );
  return [...criteria, ...departures];
}

/** What each review left out: its verdict, when the host refused it, or the things it says it did not check. */
function leftOut(source: ReportSource, name: string): string[] {
  const given = received(source, name);
  if (given === undefined)
    return ['The verdict of the review ' + codeSpan(name) + ' was refused: nothing it judged is counted.'];
  const count = given.not_checked.length;
  if (count === 0) return [];
  const things = count === 1 ? ' thing' : ' things';
  return [
    'The review ' +
      codeSpan(name) +
      ' names ' +
      count +
      things +
      ' it did not check, quoted under its verdict.',
  ];
}

/** What the reviews left undecided or did not check, then what no report establishes. */
export function open(form: PlanForm, source: ReportSource): string[] {
  const { record, step } = source;
  const items = [
    ...(record.reviews.length === 0 ? ['No review judged the change.'] : []),
    ...undecided(source),
    ...record.reviews.flatMap(({ name }) => leftOut(source, name)),
    ...step.checks
      .filter(({ name }) => !record.checks.some((check) => check.name === name))
      .map(({ name }) => 'The check ' + codeSpan(name) + ' did not run.'),
    ...demanded(source.demands),
    ...form.report.limits,
  ];
  return items.map((item) => '- ' + item);
}

/**
 * What the target description the admission bound asks of the delivery, from its fields alone: a gate of the host and
 * continuous integration run after this page, which holds no result of either.
 */
function demanded({ gate, ci }: DeliveryDemands): string[] {
  const gateWords =
    gate === 'none' ? 'no gate of the host' : 'a gate of the host, green for the delivered commit';
  const ciWords =
    ci === 'none'
      ? 'no continuous integration'
      : 'the jobs ' +
        inWords(ci.jobs) +
        ' of the workflow ' +
        codeSpan(ci.workflow) +
        ' of continuous integration, green for the delivered commit before the work branch is pushed';
  return [
    'The target description admitted for this step asks the delivery for ' +
      gateWords +
      ', and for ' +
      ciWords +
      '.' +
      (gate === 'none' && ci === 'none'
        ? ''
        : ' This page, laid out before the delivery, holds none of its results.'),
    'The delivery applies the description it reads when it runs, and its part of the pull request says what it required.',
  ];
}

/** The SHA-256 of each receipt the page was laid out from, and where it is. */
export function receipts(source: ReportSource): string[] {
  const { record } = source;
  return [
    '- The admission receipt of the step, in the host authority of the operator: ' +
      (record.admission_sha256 === undefined ? 'none recorded.' : codeSpan(record.admission_sha256) + '.'),
    ...Object.entries(record.inputs).map(
      ([file, digest]) => '- ' + codeSpan(file) + ', next to this page: ' + codeSpan(digest) + '.',
    ),
    ...(record.launcher[PLAN_FORM_FILE] === undefined
      ? []
      : [
          '- ' +
            codeSpan(PLAN_FORM_FILE) +
            ', the words of this page, in the launcher: ' +
            codeSpan(record.launcher[PLAN_FORM_FILE]) +
            '.',
        ]),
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

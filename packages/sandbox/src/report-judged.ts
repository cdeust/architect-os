// The parts of the report of a Step that say how the change was judged (journal, §287): the proof each review gave for
// each acceptance criterion, the checks played, each review with its findings, what is left open, and the receipts.
import {
  codeSpan,
  commandLine,
  duration,
  host,
  textBlock,
  textItem,
  type PageLine,
  type PlanForm,
} from '@architect-os/contracts';
import type { ReviewVerdict } from './review-verdict.js';
import {
  CRITERION,
  DEPARTURE,
  received,
  session,
  statuses,
  succeeded,
  type ReportSource,
  type Review,
} from './report-source.js';

export function acceptance(source: ReportSource): PageLine[] {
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

/** What the reviews left undecided or did not check, then what no report establishes. */
export function open(form: PlanForm, source: ReportSource): string[] {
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
export function receipts(source: ReportSource): string[] {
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

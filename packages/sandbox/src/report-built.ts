// The first parts of the report of a Step (journal, §287): its outcome, and what was built against the approved plan,
// with each departure the build declared, quoted in its own words.
import { codeSpan, host, inWords, textBlock, type PageLine } from '@architect-os/contracts';
import { blocks } from './review-verdict.js';
import { DEPARTURE, received, session, statuses, succeeded, type ReportSource } from './report-source.js';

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

export function outcome(source: ReportSource): string[] {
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

/**
 * What the reviews found of each work item's criteria: of the judgments they gave (one review's status for one of
 * those criteria), how many found the criterion met.
 */
function ticketRows(source: ReportSource): PageLine[] {
  const tickets = source.record.tickets;
  if (tickets === undefined) return [];
  const found = (ids: readonly string[]) => {
    const given = ids.flatMap((id) => statuses(source, (verdict) => verdict.criteria, id));
    if (given.length === 0) return 'no judgment';
    const met = given.filter(({ status }) => status === 'met').length;
    return met + ' of ' + given.length + (given.length === 1 ? ' judgment' : ' judgments');
  };
  const row = (cells: readonly string[]) =>
    '| ' + cells.map((cell) => cell.replaceAll('|', '\\|')).join(' | ') + ' |';
  return host([
    '',
    'The work items of the plan, and how many judgments of their acceptance criteria by the reviews found them met:',
    '',
    '| Work item | Size (story points) | Acceptance criteria | Judgments that found them met |',
    '| --- | --- | --- | --- |',
    ...tickets.map((ticket) =>
      row([
        codeSpan(ticket.id),
        String(ticket.story_points),
        inWords(ticket.acceptance_ids),
        found(ticket.acceptance_ids),
      ]),
    ),
  ]);
}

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

export function built(source: ReportSource): PageLine[] {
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

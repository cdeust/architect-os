// The first parts of the report of a Step (journal, §287): its outcome, and what was built against the approved plan,
// with each departure the build declared, quoted in its own words.
import {
  codeSpan,
  host,
  inWords,
  say,
  tableRow,
  textBlock,
  type PageLine,
  type Said,
} from '@architect-os/contracts';
import { blocks } from './review-verdict.js';
import { DEPARTURE, received, session, statuses, succeeded, type ReportSource } from './report-source.js';

/** Why the host refused or did not count each review, in the order the record holds them. */
function reviewRefusals(source: ReportSource): Said[] {
  return source.record.reviews.flatMap(({ name, verdict }) => {
    const given = received(source, name);
    if (given === undefined) return [say`The host refused the verdict of the review ${codeSpan(name)}.`];
    if (verdict === 'request_changes') return [say`The review ${codeSpan(name)} requested changes.`];
    return blocks(given)
      ? [
          say`The review ${codeSpan(name)} accepted with a finding that blocks, a criterion not met or a departure not verified.`,
        ]
      : [];
  });
}

/** Why the step was refused, each reason the record gives, in the order the step met them. */
function refusals(source: ReportSource): Said[] {
  const { record } = source;
  const build = record.sessions.find(({ role }) => role === 'build')!;
  const reasons = [
    ...(succeeded(build) ? [] : [say`The build session did not complete.`]),
    ...record.checks
      .filter(({ passed }) => !passed)
      .map(({ name, stopped }) =>
        stopped
          ? say`The check ${codeSpan(name)} was stopped at its time limit.`
          : say`The check ${codeSpan(name)} failed.`,
      ),
    ...(record.freshInputs?.reasons.length
      ? [say`The invented inputs stopped the step: ${inWords(record.freshInputs.reasons)}.`]
      : []),
    ...(source.claims.length > 0 && source.step.reviews.length === 0
      ? [say`The build declared departures from the plan, and the plan sets no review to verify them.`]
      : []),
    ...reviewRefusals(source),
  ];
  return [say`The step was refused, for these reasons:`, say``, ...reasons.map((reason) => say`- ${reason}`)];
}

/** Why the host says nothing of the change: a check of the launcher that ended without an answer (pass-end.ts). */
function notEstablished({ record }: ReportSource): Said[] {
  const { name, stopped } = record.checks.find(({ established }) => established === false)!;
  const how = stopped ? say`was stopped at its time limit` : say`ended`;
  return [
    say`The step was neither accepted nor refused: the check ${codeSpan(name)} ${how} before it could judge the change. Nothing says that the change is at fault, and no review read it.`,
  ];
}

export function outcome(source: ReportSource): Said[] {
  const { record, step, claims } = source;
  if (record.outcome === 'not_established') return notEstablished(source);
  if (record.outcome === 'refused') return refusals(source);
  const criteria = step.acceptance === undefined ? say`` : say`, found each acceptance criterion met`;
  const departed = claims.length === 0 ? say`` : say` and verified each departure`;
  const reviewed = record.reviews.length
    ? say`every review accepted the change${criteria}${departed}`
    : say`the plan sets no review`;
  const checked = record.checks.length ? say`every check passed` : say`the plan sets no check`;
  return [say`The step passed: the build completed, ${checked} and ${reviewed}.`];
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
    if (given.length === 0) return say`no judgment`;
    const met = given.filter(({ status }) => status === 'met').length;
    return given.length === 1
      ? say`${met} of ${given.length} judgment`
      : say`${met} of ${given.length} judgments`;
  };
  return host([
    say``,
    say`The work items of the plan, and how many judgments of their acceptance criteria by the reviews found them met:`,
    say``,
    say`| Work item | Size (story points) | Acceptance criteria | Judgments that found them met |`,
    say`| --- | --- | --- | --- |`,
    ...tickets.map((ticket) =>
      tableRow([
        codeSpan(ticket.id),
        say`${ticket.story_points}`,
        inWords(ticket.acceptance_ids),
        found(ticket.acceptance_ids),
      ]),
    ),
  ]);
}

/** Each declared departure, in the build's words, then what each review decided of it, in its own. */
function departures(source: ReportSource): PageLine[] {
  const { claims } = source.record;
  if (claims === undefined) return host([say`The build declared no departure from the plan.`]);
  if (!claims.valid)
    return host([
      say`The build declared departures in a form the host refused: none was given to the reviews.`,
    ]);
  return source.claims.flatMap((claim, index) => [
    ...host([
      ...(index ? [say``] : []),
      say`- The departure ${codeSpan(claim.id)} leaves this item of the brief:`,
      say``,
    ]),
    ...textBlock(claim.brief_item, '  '),
    ...host([say``, say`  and does this instead:`, say``]),
    ...textBlock(claim.instead, '  '),
    ...host([say``, say`  It cites:`, say``]),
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
            ...host([say``, say`  The review ${codeSpan(name)} ${DEPARTURE[judged.status]}:`, say``]),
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
  const completed = succeeded(build) ? say`; the session completed.` : say`; the session did not complete.`;
  return [
    ...host([
      say`The change was written by ${session(build)}${completed}`,
      say``,
      documents
        ? say`The plan the operator approved is ${codeSpan('plan.md')}, next to this page, and its specification ${codeSpan('spec.md')}; the build was given ${codeSpan('brief.md')}, laid out from the same plan.`
        : say`The build was given ${codeSpan('brief.md')}, next to this page; the step holds no approved plan document.`,
    ]),
    ...ticketRows(source),
    ...host([say``, say`The departures from the plan the build declared:`, say``]),
    ...departures(source),
  ];
}

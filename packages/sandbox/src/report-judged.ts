// The parts of the report of a Step that say how the change was judged (journal, §287): the proof each review gave for
// each acceptance criterion, the checks played, each review with its findings, what is left open, and the receipts.
import {
  codeSpan,
  commandLine,
  duration,
  host,
  inWords,
  say,
  textBlock,
  textItem,
  type PageLine,
  type PlanForm,
  type Said,
} from '@architect-os/contracts';
import type { CitedTree } from './cited-trees.js';
import type { DeliveryDemands } from './delivery-target.js';
import type { ReviewVerdict } from './review-verdict.js';
import {
  CRITERION,
  DEPARTURE,
  foundIn,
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
  return host([say`The text of each criterion is in ${codeSpan(file)}, next to this page.`, say``]);
}

export function acceptance(source: ReportSource): PageLine[] {
  const ids = source.step.acceptance;
  if (ids === undefined) return host([say`None: the step carries no acceptance criteria.`]);
  return [...criteriaText(source), ...ids.flatMap((id, index) => criterion(source, id, index))];
}

type Evidence = ReviewVerdict['criteria'][number]['evidence'];

/** Lines a review cites, under the words that say where the host found them; nothing when there are none. */
function citedLines(lead: Said, evidence: Evidence): PageLine[] {
  if (evidence.length === 0) return [];
  const cited = evidence.map(({ file, line, quote }) => file + ':' + line + ': ' + quote).join('\n');
  return [...host([say``, say`  ${lead}`, say``]), ...textBlock(cited, '  ')];
}

/** Where the host found the lines a criterion cites, the worktree the build left first. */
const CITED: Record<CitedTree, Said> = {
  built: say`It cites these lines, each found as quoted by the host:`,
  base: say`It cites these lines, each found as quoted by the host at the commit the build started from, and not in the worktree it left:`,
  origin: say`It cites these lines, each found as quoted by the host at the commit the step started from, before its first pass, and neither at the one this build started from nor in the worktree it left:`,
};

/**
 * What one review decided of a criterion: its status, the lines it cites, its reason, in its own words. The lines the
 * host found only at a commit come apart, under words that say so.
 */
function decided(source: ReportSource, name: string, given: ReviewVerdict['criteria'][number]): PageLine[] {
  return [
    ...host([say`- The review ${codeSpan(name)} ${CRITERION[given.status]}.`]),
    ...(Object.keys(CITED) as CitedTree[]).flatMap((tree) =>
      citedLines(
        CITED[tree],
        given.evidence.filter((cited) => foundIn(source, cited) === tree),
      ),
    ),
    ...host([say``, say`  Its reason:`, say``]),
    ...textBlock(given.reason, '  '),
    ...host([say``]),
  ];
}

/** Each review's decision on one criterion, under its identifier. */
function criterion(source: ReportSource, id: string, index: number): PageLine[] {
  const judged = source.record.reviews.flatMap(({ name }) => {
    const given = received(source, name)?.criteria.find((entry) => entry.id === id);
    return given === undefined ? [] : decided(source, name, given);
  });
  return [
    ...host([...(index ? [say``] : []), say`### ${codeSpan(id)}`, say``]),
    ...(judged.length ? judged.slice(0, -1) : host([say`No review judged it.`])),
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
              ? say`did not run, since an earlier check did not pass`
              : say`did not run, since the build did not complete`
            : played.passed
              ? say`passed in ${duration(played.durationSeconds)}`
              : played.established === false
                ? say`${played.stopped ? say`was stopped at its time limit` : say`ended`} before it could judge the change, after ${duration(played.durationSeconds)}`
                : played.stopped
                  ? say`was stopped at its time limit, after ${duration(played.durationSeconds)}`
                  : say`failed after ${duration(played.durationSeconds)}`;
        return say`- ${codeSpan(name)}: runs ${commandLine(command)}, for at most ${duration(limitSeconds)}: ${result}.`;
      })
    : [say`None: the plan sets no check.`];
  const fresh = record.freshInputs;
  return host([
    ...lines,
    ...(step.acceptanceChecks ?? []).map(
      ({ id, check }) => say`- ${codeSpan(id)} requires ${codeSpan(check)}.`,
    ),
    ...(fresh === undefined
      ? []
      : [
          say``,
          fresh.inputs.length
            ? say`Inputs a fresh session invented, each played by the host:`
            : say`Inputs a fresh session was to invent: none was played.`,
          ...(fresh.inputs.length ? [say``] : []),
          ...fresh.inputs.map(
            ({ id, outcome, durationSeconds }) =>
              say`- ${codeSpan(id)}: ${codeSpan(outcome)}, in ${duration(durationSeconds)}.`,
          ),
        ]),
  ]);
}

/** The words of a finding's level: what it means for the step. */
const LEVEL: Record<ReviewVerdict['findings'][number]['level'], Said> = {
  correctness: say`a defect, which blocks the step`,
  rule: say`a breach of a rule of the repository, which blocks the step`,
  contradiction: say`a contradiction of a written decision, which blocks the step`,
  proposal: say`a proposal, which never blocks`,
};

/** Where the host found the line a finding cites: in the worktree the build left, or only at a commit before it. */
const AT_LINE: Record<CitedTree, Said> = {
  built: say`, at this line:`,
  base: say`, at this line of the commit the build started from, not in the worktree it left:`,
  origin: say`, at this line of the commit the step started from, before its first pass, neither in the one this build started from nor in the worktree it left:`,
};

function findings(source: ReportSource, name: string, verdict: ReviewVerdict): PageLine[] {
  if (verdict.findings.length === 0) return host([say`No finding.`]);
  return [
    ...host([say`Its findings (${verdict.findings.length}):`]),
    ...verdict.findings.flatMap(({ level, file, line, quote, reason, scenario }) => [
      ...host([say``, say`- ${LEVEL[level]}${AT_LINE[foundIn(source, { file, line, quote })]}`, say``]),
      ...textBlock(file + ':' + line + (quote === '' ? '' : '\n' + quote), '  '),
      ...host([say``, say`  Its reason:`, say``]),
      ...textBlock(reason, '  '),
      ...(scenario === undefined
        ? []
        : [
            ...host([say``, say`  The scenario it says fails, which the host replayed and saw fail:`, say``]),
            ...textBlock(scenario.file + ':' + scenario.line + '\n' + scenario.step, '  '),
          ]),
    ]),
  ];
}

function review(source: ReportSource, { name, dimension, verdict }: Review): PageLine[] {
  const ran = source.record.sessions.find((entry) => entry.role === 'review' && entry.name === name)!;
  const kept = source.verdicts[name]!;
  const on = dimension === undefined ? say`on every dimension` : say`on the dimension ${codeSpan(dimension)}`;
  const judged =
    verdict === 'invalid' ? say`. The host refused its verdict.` : say`. Its verdict: ${codeSpan(verdict)}.`;
  const head = say`Made by ${session(ran)}, ${on}${judged}`;
  if ('invalid' in kept)
    return [
      ...host([head, say``, say`The reason the host gave, which may quote the verdict:`, say``]),
      ...textBlock(kept.invalid),
    ];
  return [
    ...host([head, say``]),
    ...findings(source, name, kept),
    ...host([say``]),
    ...(kept.not_checked.length
      ? [
          ...host([say`What it says it did not check:`]),
          ...kept.not_checked.flatMap((text, index) => [
            ...host([say``]),
            ...textItem(say`Item ${index + 1}:`, text),
          ]),
        ]
      : host([say`It names nothing it did not check.`])),
  ];
}

export function reviews(source: ReportSource): PageLine[] {
  const { record, step } = source;
  if (record.reviews.length === 0)
    return host([
      step.reviews.length === 0
        ? say`None: the plan sets no review.`
        : say`No review ran: the reviews run once the build completed and every check passed.`,
    ]);
  return record.reviews.flatMap((entry, index) => [
    ...host([...(index ? [say``] : []), say`### ${codeSpan(entry.name)}`, say``]),
    ...review(source, entry),
  ]);
}

/** Each judgment of a criterion or a departure that did not find it met or verified. */
function undecided(source: ReportSource): Said[] {
  const criteria =
    source.step.acceptance?.flatMap((id) =>
      statuses(source, (verdict) => verdict.criteria, id)
        .filter(({ status }) => status !== 'met')
        .map(
          ({ review, status }) => say`${codeSpan(id)}: the review ${codeSpan(review)} ${CRITERION[status]}.`,
        ),
    ) ?? [];
  const departures = source.claims.flatMap(({ id }) =>
    statuses(source, (verdict) => verdict.claims, id)
      .filter(({ status }) => status !== 'verified')
      .map(
        ({ review, status }) =>
          say`The departure ${codeSpan(id)}: the review ${codeSpan(review)} ${DEPARTURE[status]}.`,
      ),
  );
  return [...criteria, ...departures];
}

/** What each review left out: its verdict, when the host refused it, or the things it says it did not check. */
function leftOut(source: ReportSource, name: string): Said[] {
  const given = received(source, name);
  if (given === undefined)
    return [say`The verdict of the review ${codeSpan(name)} was refused: nothing it judged is counted.`];
  const count = given.not_checked.length;
  if (count === 0) return [];
  const things = count === 1 ? say`thing` : say`things`;
  return [
    say`The review ${codeSpan(name)} names ${count} ${things} it did not check, quoted under its verdict.`,
  ];
}

/** What the reviews left undecided or did not check, then what no report establishes. */
export function open(form: PlanForm, source: ReportSource): Said[] {
  const { record, step } = source;
  const items = [
    ...(record.reviews.length === 0 ? [say`No review judged the change.`] : []),
    ...undecided(source),
    ...record.reviews.flatMap(({ name }) => leftOut(source, name)),
    ...step.checks
      .filter(({ name }) => !record.checks.some((check) => check.name === name))
      .map(({ name }) => say`The check ${codeSpan(name)} did not run.`),
    ...demanded(source.demands),
    ...form.report.limits,
  ];
  return items.map((item) => say`- ${item}`);
}

/**
 * What the target description the admission bound asks of the delivery, from its fields alone: a gate of the host and
 * continuous integration run after this page, which holds no result of either.
 */
function demanded({ gate, ci }: DeliveryDemands): Said[] {
  const gateWords =
    gate === 'none' ? say`no gate of the host` : say`a gate of the host, green for the delivered commit`;
  const ciWords =
    ci === 'none'
      ? say`no continuous integration`
      : say`the jobs ${inWords(ci.jobs)} of the workflow ${codeSpan(ci.workflow)} of continuous integration, green for the delivered commit before the work branch is pushed`;
  const results =
    gate === 'none' && ci === 'none'
      ? say``
      : say` This page, laid out before the delivery, holds none of its results.`;
  return [
    say`The target description admitted for this step asks the delivery for ${gateWords}, and for ${ciWords}.${results}`,
    say`The delivery applies the description it reads when it runs, and its part of the pull request says what it required.`,
  ];
}

/**
 * The SHA-256 of each receipt the page was laid out from, and where it is. The record is the one the step has just
 * built (`ReportSource`): it holds the admission receipt, the Plan form among the files of the launcher, and the kept
 * files.
 */
export function receipts(source: ReportSource): Said[] {
  const { record } = source;
  return [
    say`- The admission receipt of the step, in the host authority of the operator: ${codeSpan(record.admission_sha256!)}.`,
    ...Object.entries(record.inputs).map(
      ([file, digest]) => say`- ${codeSpan(file)}, next to this page: ${codeSpan(digest)}.`,
    ),
    say`- ${codeSpan(PLAN_FORM_FILE)}, the words of this page, in the launcher: ${codeSpan(record.launcher[PLAN_FORM_FILE]!)}.`,
    ...Object.entries(record.kept!.files).map(
      ([file, digest]) =>
        say`- ${codeSpan(file)}, kept by the host under the run ${codeSpan(record.kept!.run)}: ${codeSpan(digest)}.`,
    ),
  ];
}

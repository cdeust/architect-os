// `watch maintain` (journal, §238): the results of the detector jobs of a scheduled run, taken through the tiers of
// `tools/watch/maintain.json`. Every detector gets its dated line (record); a failure climbs to the tier the file
// names: a diagnosis the operator owes, or an intent held in the queue for the operator's triage.
import {
  evidenceOf,
  MaintainRefusal,
  queuedIntent,
  tierOf,
  type Finding,
  type FormView,
  type Parsed,
  type Result,
  type RunFacts,
  type Tiers,
} from '../domain/maintain.js';
import type { Files } from '../domain/ports.js';

export const tiersPath = (): string => 'tools/watch/maintain.json';
/** The one source of the intent form (journal §191), read where its owner puts it. */
export const intentFormPath = (): string => 'tools/plan/intent-form.json';

function readJson<T>(repository: Files, path: string, parse: (raw: unknown) => Parsed<T>, absent: string): T {
  const text = repository.read(path);
  if (text === undefined) throw new MaintainRefusal(absent);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new MaintainRefusal('MAINTAIN_FILE_NOT_JSON', path);
  }
  const parsed = parse(raw);
  if (!parsed.ok) throw new MaintainRefusal('MAINTAIN_FILE_REFUSED', path);
  return parsed.value;
}

/** The committed tiers, refused when a fixed text carries the shape of a credential (named by the detector, not the text). */
export function loadTiers(
  repository: Files,
  parse: (raw: unknown) => Parsed<Tiers>,
  credential: (text: string) => string | undefined,
): Tiers {
  const tiers = readJson(repository, tiersPath(), parse, 'MAINTAIN_TIERS_MISSING');
  const check = (id: string, text: string) => {
    if (credential(text) !== undefined) throw new MaintainRefusal('MAINTAIN_TEXT_CREDENTIAL', id);
  };
  for (const detector of tiers.detectors) {
    if (detector.failure === 'diagnose') check(detector.id, detector.diagnosis);
    if (detector.failure === 'queue') {
      const { title, fields, sections } = detector.intent;
      for (const text of [title, ...Object.values(fields), ...Object.values(sections)])
        check(detector.id, text);
    }
  }
  return tiers;
}

export interface MaintainRun {
  readonly repository: Files;
  /** The folder of the queue: new, outside the repository, so no file of it is ever replaced. */
  readonly queue: Files;
  readonly tiers: Tiers;
  readonly parseForm: (raw: unknown) => Parsed<FormView>;
  readonly results: ReadonlyMap<string, Result>;
  /** Keyed by this detector's configured id; not inferred from its job conclusion. */
  readonly findings: ReadonlyMap<string, Finding>;
  /** Diagnostic sink, distinct from the artifact writer. Called before rendering or writing. */
  readonly record: (line: string) => void;
  readonly facts: RunFacts;
}

/** Records every detector, then renders validated drafts. Receipts follow each successful sink write. */
export function maintain(run: MaintainRun): void {
  const { detectors } = run.tiers;
  const unknownResult = [...run.results.keys()].find((id) => !detectors.some((d) => d.id === id));
  const unknownFinding = [...run.findings.keys()].find(
    (id) => !detectors.some((d) => d.failure === 'queue' && d.id === id),
  );
  const missing = detectors.find((d) => !run.results.has(d.id));

  // Raw detector outcomes are recorded first, in configuration order, even when a later form or write fails.
  // Never claim a draft has been held before the existing artifact writer has succeeded.
  const scheduled = recorded(run);
  if (unknownResult !== undefined) throw new MaintainRefusal('MAINTAIN_DETECTOR_UNKNOWN', unknownResult);
  if (unknownFinding !== undefined) throw new MaintainRefusal('MAINTAIN_FINDING_UNKNOWN', unknownFinding);
  if (missing !== undefined) throw new MaintainRefusal('MAINTAIN_DETECTOR_MISSING', missing.id);
  if (scheduled.length === 0) return;
  const form = loadForm(run.repository, run.parseForm);
  const prepared = scheduled.map((detector) => ({
    id: detector.id,
    path: `${detector.id}.intent.md`,
    text: queuedIntent(form, detector.intent, evidenceOf(detector, run.facts)),
  }));
  for (const { id, path, text } of prepared) {
    run.queue.write(path, text);
    run.record(`queue ${id} held for the operator's triage: ${path}`);
  }
}

/** The intent form of the Plan, refused by name when it is absent or not in its shape. */
export function loadForm(repository: Files, parse: (raw: unknown) => Parsed<FormView>): FormView {
  return readJson(repository, intentFormPath(), parse, 'MAINTAIN_FORM_MISSING');
}

/** Records the outcome of every detector, in configuration order, and returns those whose intent is queued. */
function recorded(run: MaintainRun): Extract<Tiers['detectors'][number], { failure: 'queue' }>[] {
  const attempt = run.facts.attempt === undefined ? '' : ` attempt ${run.facts.attempt}`;
  const scheduled: Extract<Tiers['detectors'][number], { failure: 'queue' }>[] = [];
  for (const detector of run.tiers.detectors) {
    const result = run.results.get(detector.id);
    if (result === undefined) {
      run.record(`record ${detector.id} not-reported record ${run.facts.day} run ${run.facts.run}${attempt}`);
      continue;
    }
    const finding = run.findings.get(detector.id);
    const tier = tierOf(detector, result, finding);
    run.record(
      `record ${detector.id} ${result} ${tier === 'queue' ? 'queue-eligible' : tier} ${run.facts.day} run ${run.facts.run}${attempt}`,
    );
    switch (detector.failure) {
      case 'diagnose':
        if (tier === 'diagnose')
          run.record(`diagnose ${detector.id} owed to the operator, read-only: ${detector.diagnosis}`);
        break;
      case 'queue':
        if (tier === 'queue') scheduled.push(detector);
        else if (result === 'failure') run.record(`finding ${detector.id} not confirmed; no intent`);
        break;
    }
  }
  return scheduled;
}

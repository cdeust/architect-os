import type { Decide } from '@architect-os/contracts';
import { checkSource, readText } from '../domain/check.js';
import { afterRegistry, answerRefusals, beforeRegistry } from '../domain/decide.js';
import {
  parseAnswer,
  type Answer,
  type Parsed,
  type Question,
  type Rejection,
  type Source,
  type Verified,
} from '../domain/contract.js';
import type { Clock, Lookup, Registry, Store } from '../domain/ports.js';

export interface VerifyDependencies {
  readonly store: Store;
  readonly registry: Registry;
  readonly clock: Clock;
  /** Hexadecimal SHA-256 of a text. */
  readonly sha256: (text: string) => string;
  /** The proved decisions of the desk. */
  readonly decide: Decide;
}

/** Identifiers, each list sorted (the store lists them sorted and they are taken in that order). */
export interface VerifyReport {
  /** Verified during this run. */
  verified: string[];
  /** Rejected now, whether the rejection is new or unchanged. */
  rejected: string[];
  /** The registry was unreachable, or a text changed while it was judged: the next run takes them again. */
  deferred: string[];
  /** Asked, not verified, and without an answer file. */
  pending: string[];
}

type Reasons = Rejection['reasons'];
type Reachable = Exclude<Lookup, { kind: 'unavailable' }>;
type FoundLookup = Extract<Lookup, { kind: 'found' }>;

const MISSING = 'not a plain file, or too large to read';

/** The sources of an answer, by the text they cite. */
function citations(sources: readonly Source[]): Map<string, Source[]> {
  const citing = new Map<string, Source[]>();
  for (const source of sources) {
    const group = citing.get(source.text);
    if (group === undefined) citing.set(source.text, [source]);
    else group.push(source);
  }
  return citing;
}

/**
 * Every answer of the desk whose question is not verified yet, in the order of the store (docs/design/evidence-desk.md
 * §5 and §7). One lookup per DOI for the whole run, made one after the other.
 */
export async function verify(deps: VerifyDependencies): Promise<VerifyReport> {
  const { store, registry, clock, sha256, decide } = deps;
  const alreadyVerified = new Set(store.verifiedIds());
  const answered = store.answerIds();
  const lookups = new Map<string, Lookup>();
  const verified: string[] = [];
  const rejected: string[] = [];
  const deferred: string[] = [];

  const reject = (id: string, fingerprint: string, reasons: Reasons): void => {
    store.saveRejection({
      id,
      rejected_at: clock().toISOString(),
      answer_sha256: fingerprint,
      reasons,
    });
    rejected.push(id);
  };

  for (const id of answered.filter((answerId) => !alreadyVerified.has(answerId))) {
    const raw = store.answer(id);
    const parsed: Parsed<Answer> = raw === undefined ? { ok: false, issues: MISSING } : parseAnswer(raw);
    const sources = parsed.ok ? parsed.value.claims.flatMap((claim) => claim.sources) : [];
    const citing = citations(sources);
    const names = [...citing.keys()];
    // A text belongs to the fingerprint of the answer: a rejection repaired by replacing a text alone, the answer
    // untouched, is looked at again. Each text is let go before the next is read.
    const hashes = new Map(names.map((name) => [name, store.sourceText(name, (text = '') => sha256(text))]));
    const hashOf = (name: string) => hashes.get(name) as string;
    const fingerprint = sha256([raw ?? '', ...sources.map(({ text }) => hashOf(text))].join('\n'));

    const question = store.question(id);
    const { value, issues }: { value?: { id: string }; issues?: string } = parsed;
    const details: Partial<Record<Reasons[number]['code'], string | undefined>> = {
      ANSWER_INVALID: issues,
      ANSWER_ID_MISMATCH: `the answer is for ${value?.id}`,
      QUESTION_UNKNOWN: `${id} was never asked`,
    };
    const whole: Reasons = answerRefusals(decide, {
      valid: parsed.ok,
      ownId: value?.id === id,
      asked: question !== undefined,
    }).map((code) => ({ code, claim: null, source: null, detail: details[code] as string }));
    const before = beforeRegistry(decide, {
      rejectedAsIs: store.rejection(id)?.answer_sha256 === fingerprint,
      refused: whole.length > 0,
    });
    if (before === 'kept') rejected.push(id);
    if (before === 'rejected') reject(id, fingerprint, whole);
    if (before !== 'asked') continue;

    // Nothing refused the answer whole: it was parsed, and its question is in the ledger.
    const { claims, not_found } = (parsed as Extract<typeof parsed, { ok: true }>).value;
    for (const { doi } of sources) {
      if (!lookups.has(doi)) lookups.set(doi, await registry.lookup(doi));
    }
    const lookupOf = (doi: string): Lookup => lookups.get(doi) as Lookup;
    const reached = sources.every(({ doi }) => lookupOf(doi).kind !== 'unavailable');
    // The titles come from the registry, so each text is read again to be judged, then once more to be kept.
    let sameTexts = true;
    const again = <Found>(name: string, use: (text: string | undefined) => Found): Found | undefined =>
      store.sourceText(name, (text) => {
        if (sha256(text ?? '') === hashOf(name)) return use(text);
        sameTexts = false;
        return undefined;
      });
    const reasons: Reasons = [];
    if (reached) {
      const held = new Map(
        [...citing].map(([name, group]) => {
          const titles = group
            .map(({ doi }) => lookupOf(doi))
            .filter((lookup) => lookup.kind === 'found')
            .map(({ title }) => title);
          const quotes = group.map(({ quote }) => quote);
          return [
            name,
            again(name, (text) => (text === undefined ? undefined : readText(text, titles, quotes))),
          ];
        }),
      );
      claims.forEach((claim, claimRank) =>
        claim.sources.forEach((source, sourceRank) => {
          for (const { code, detail } of checkSource(
            decide,
            source,
            lookupOf(source.doi) as Reachable,
            held.get(source.text),
          ))
            reasons.push({ code, claim: claimRank, source: sourceRank, detail });
        }),
      );
    }
    const fate = () => afterRegistry(decide, { answered: reached, sameTexts, sound: reasons.length === 0 });
    if (fate() === 'verified')
      for (const name of names) again(name, (text) => store.saveText(hashOf(name), text as string));
    const after = fate();
    if (after === 'deferred') deferred.push(id);
    if (after === 'rejected') reject(id, fingerprint, reasons);
    if (after !== 'verified') continue;

    const record: Verified = {
      id,
      question: (question as Question).question,
      verified_at: clock().toISOString(),
      level: 'quote_in_supplied_text',
      claims: claims.map((claim) => ({
        statement: claim.statement,
        sources: claim.sources.map(({ doi, quote, text }) => {
          const { title, year } = lookupOf(doi) as FoundLookup;
          return { doi, title, year, quote, text_sha256: hashOf(text) };
        }),
      })),
      not_found,
    };
    store.saveVerified(record);
    verified.push(id);
  }

  const pending = store.askedIds().filter((id) => !alreadyVerified.has(id) && !answered.includes(id));
  return { verified, rejected, deferred, pending };
}

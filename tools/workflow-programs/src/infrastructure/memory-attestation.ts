// The AttestationVerifier in memory: one scripted answer per predicate type, or per `type subject` where an answer is of
// one subject alone, each call recorded as `[subject, identity, predicateType]`. An answer `{ "(refusal)": words }` is a
// refusal with those words, and `{ "(lost)": words }` an answer that did not come; a type it does not answer is refused as
// GitHub refuses a subject that has no attestation.
import { isRecord } from '#workflow-programs/domain/json.js';
import type { AttestationVerifier } from '#workflow-programs/domain/ports.js';
import { LostAnswer, PostMergeError } from '#workflow-programs/domain/refusal.js';

export class MemoryAttestation implements AttestationVerifier {
  readonly calls: (readonly [subject: string, identity: string, predicateType: string])[] = [];
  readonly #answers: ReadonlyMap<string, unknown>;

  constructor(answers: Readonly<Record<string, unknown>>) {
    this.#answers = new Map(Object.entries(answers));
  }

  verify(subject: string, identity: string, predicateType: string): Promise<unknown> {
    this.calls.push([subject, identity, predicateType]);
    const answer = this.#answers.get(`${predicateType} ${subject}`) ?? this.#answers.get(predicateType);
    if (answer === undefined)
      return Promise.reject(new PostMergeError('gh attestation verify refused the receipt'));
    if (isRecord(answer) && Object.hasOwn(answer, '(refusal)')) {
      return Promise.reject(new PostMergeError(String(answer['(refusal)'])));
    }
    if (isRecord(answer) && Object.hasOwn(answer, '(lost)')) {
      return Promise.reject(new LostAnswer(String(answer['(lost)'])));
    }
    return Promise.resolve(structuredClone(answer));
  }
}

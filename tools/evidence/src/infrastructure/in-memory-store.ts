import { createHash } from 'node:crypto';
import type { Question, Rejection, Verified } from '../domain/contract.js';
import { CHANGED, NOT_A_PLAIN_FILE, PUBLISHED_NAME, type Store } from '../domain/ports.js';
import type { SourceText, Unread } from '../domain/reading.js';

const sorted = (keys: Iterable<string>): string[] => [...keys].sort();

/** Same observable behaviour as FsStore; the desk is seeded by `putAnswer` and `putSource`, as Science would. */
export class InMemoryStore implements Store {
  private readonly asked = new Map<string, Question>();
  private readonly verifiedRecords = new Map<string, Verified>();
  private readonly answers = new Map<string, string>();
  private readonly sources = new Map<string, string>();
  private readonly rejections = new Map<string, Rejection>();
  private readonly ledgerSources = new Map<string, string>();
  private readonly published = new Map<string, string>();

  saveQuestion(question: Question): void {
    this.asked.set(question.id, question);
  }
  question(id: string): Question | undefined {
    return this.asked.get(id);
  }
  askedIds(): string[] {
    return sorted(this.asked.keys());
  }
  answerIds(): string[] {
    return sorted(this.answers.keys());
  }
  answer(id: string): { readonly raw: string } | Unread {
    const raw = this.answers.get(id);
    return raw === undefined ? { unread: NOT_A_PLAIN_FILE } : { raw };
  }
  sourceText(name: string): SourceText | Unread {
    const text = this.sources.get(name);
    if (text === undefined) return { unread: NOT_A_PLAIN_FILE };
    return { sha256: createHash('sha256').update(text).digest('hex'), chunks: () => [text] };
  }
  rejection(id: string): Rejection | undefined {
    return this.rejections.get(id);
  }
  saveRejection(rejection: Rejection): void {
    this.rejections.set(rejection.id, rejection);
  }
  saveVerified(record: Verified, texts: ReadonlyMap<string, string>): Unread | undefined {
    for (const [sha256, name] of texts) {
      const text = this.sourceText(name);
      if ('unread' in text) return text;
      if (text.sha256 !== sha256) return { unread: CHANGED };
      this.ledgerSources.set(sha256, [...text.chunks()].join(''));
    }
    this.verifiedRecords.set(record.id, record);
    this.rejections.delete(record.id);
    return undefined;
  }
  verified(id: string): Verified | undefined {
    return this.verifiedRecords.get(id);
  }
  verifiedIds(): string[] {
    return sorted(this.verifiedRecords.keys());
  }
  publish(name: string, content: string): void {
    if (!PUBLISHED_NAME.test(name)) throw new Error(`not a name of a published file: ${name}`);
    this.published.set(name, content);
  }

  putAnswer(id: string, raw: string): void {
    this.answers.set(id, raw);
  }
  putSource(name: string, text: string): void {
    this.sources.set(name, text);
  }
  /** The text kept in the ledger under its hash. */
  ledgerSource(sha256: string): string | undefined {
    return this.ledgerSources.get(sha256);
  }
  /** What the host published in `out`. */
  publishedFile(name: string): string | undefined {
    return this.published.get(name);
  }
}

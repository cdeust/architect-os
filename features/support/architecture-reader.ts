import { COMMIT_HASH, MOVING_COUNT } from './svg-kit.js';
import { NO_FACTS, type Facts } from './view-facts.js';

// What the readers of the descriptive files of docs/diagrams/architecture/ share: the sources they read, the small
// reader that refuses an unknown key, a missing one or a text of several lines by the name of its file, and the facts no
// text may state (a count that moves, a commit, a page of the playbook). A text names a number or a model as a fact of
// facts.json, which this reader writes in its place (journal §447).

/** The practices of the playbook a brick, a station or a ledger entry may cite: their names and nothing else. */
export const PRACTICES = [
  'Capture intent',
  'Requirements & design',
  'Plan mode',
  'Auto mode',
  'CLAUDE.md',
  'Skills',
  'Subagents',
  'Feedback loop',
  'Evals',
  'PR review',
  'Hooks',
  'CI/CD',
  'Closing the loop',
  'Claude on call',
  'none',
] as const;

export type PracticeName = (typeof PRACTICES)[number];

const PAGES = /^p\. \d+(-\d+)?$/;

export const PAGE = /\bp\. \d+/;

export interface Practice {
  name: PracticeName;
  pages: string;
  reason: string;
}

/** The words a practice is drawn with: its name and pages, or « none » with its reason. */
export function practiceWords(p: Practice): string {
  return p.name === 'none' ? `none, ${p.reason}` : `${p.name}, ${p.pages}`;
}

export interface RoadmapRow {
  mark: 'next' | 'gap';
  id: string;
  label: string;
}

/** What the generator reads, apart from the files themselves: what the tree holds at a path. */
export type PathKind = 'file' | 'directory' | undefined;

export interface Sources {
  frame: unknown;
  /** The brick files, by name (`<id>.json`), with their parsed JSON, or the text that failed to parse. */
  bricks: ReadonlyMap<string, unknown>;
  overview: unknown;
  /** The facts a text may name: facts.json, parsed. */
  facts: unknown;
  /** The explanation files, by name (`<id>.json`), as the bricks. */
  explanations: ReadonlyMap<string, unknown>;
  roadmap: readonly RoadmapRow[];
  kindOf: (path: string) => PathKind;
  /** The text of a file of the tree, undefined when it holds none at that path. */
  readText: (path: string) => string | undefined;
  /** The regular files under a directory of the tree, recursively, as paths from the root, in order. */
  listFiles: (dir: string) => string[];
}

/** What the reader of a file is given besides that file: the tree, the facts, the scripts, and where a refusal goes. */
export interface Reading {
  sources: Sources;
  facts: Facts;
  /** The scripts of package.json. */
  scripts: ReadonlySet<string>;
  reasons: string[];
}

// A small reader: each object is checked against its closed list of keys, each refusal names its file and key.
export class Reader {
  constructor(
    private readonly file: string,
    private readonly reasons: string[],
    private readonly facts: Facts = NO_FACTS,
  ) {}
  fail(message: string): void {
    this.reasons.push(`${this.file}: ${message}`);
  }
  object(
    value: unknown,
    where: string,
    keys: { required: string[]; optional?: string[] },
  ): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      this.fail(`${where} is not an object`);
      return {};
    }
    const record = value as Record<string, unknown>;
    const allowed = new Set([...keys.required, ...(keys.optional ?? [])]);
    for (const key of Object.keys(record))
      if (!allowed.has(key)) this.fail(`${where} has an unknown key "${key}"`);
    for (const key of keys.required) if (!(key in record)) this.fail(`${where} has no key "${key}"`);
    return record;
  }
  /** A text a view draws, or the name of something: the facts it names are written, and a count typed in it refused. */
  string(value: unknown, where: string): string {
    const content = this.label(value, where);
    return this.facts.write(content, (why) => this.fail(`${where} ${why}`));
  }
  /** A text as another file writes it, such as the name of a row of the roadmap: nothing in it is written or refused. */
  label(value: unknown, where: string): string {
    if (
      typeof value !== 'string' ||
      value.trim() === '' ||
      value !== value.trim() ||
      /[\n\r\t]/.test(value)
    ) {
      this.fail(`${where} is not a one-line text`);
      return '';
    }
    return value;
  }
  integer(value: unknown, where: string, min: number): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min) {
      this.fail(`${where} is not an integer of at least ${min}`);
      return min;
    }
    return value;
  }
  oneOf<T extends string>(value: unknown, where: string, allowed: readonly T[]): T {
    if (typeof value !== 'string' || !allowed.includes(value as T)) {
      this.fail(`${where} is not one of ${allowed.join(', ')}`);
      return allowed[0]!;
    }
    return value as T;
  }
  list(value: unknown, where: string): unknown[] {
    if (!Array.isArray(value)) {
      this.fail(`${where} is not a list`);
      return [];
    }
    return value;
  }
  strings(value: unknown, where: string, as: 'string' | 'label' = 'string'): string[] {
    const items = this.list(value, where).map((item, i) => this[as](item, `${where}[${i}]`));
    if (new Set(items).size !== items.length) this.fail(`${where} names an item twice`);
    return items;
  }
  practice(value: unknown, where: string, allowNone: boolean): Practice {
    const o = this.object(value, where, { required: ['name'], optional: ['pages', 'reason'] });
    const name = this.oneOf(
      o['name'],
      `${where}.name`,
      allowNone ? PRACTICES : PRACTICES.filter((p) => p !== 'none'),
    );
    if (name === 'none') {
      if (o['pages'] !== undefined) this.fail(`${where} is none and gives pages`);
      if (o['reason'] === undefined) this.fail(`${where} is none and gives no reason`);
      return {
        name,
        pages: '',
        reason: o['reason'] === undefined ? '' : this.string(o['reason'], `${where}.reason`),
      };
    }
    if (o['reason'] !== undefined) this.fail(`${where} gives a reason, which belongs to none`);
    const pages = o['pages'] === undefined ? '' : this.string(o['pages'], `${where}.pages`);
    if (!PAGES.test(pages)) this.fail(`${where}.pages is not p. N or p. N-M`);
    return { name, pages, reason: '' };
  }
}

export const ID = /^[a-z0-9][a-z0-9-]*$/;

/** Refuses, in the text `key`, a count that every pull request moves and a commit. */
export function movingFacts(r: Reader, key: string, content: string): void {
  if (MOVING_COUNT.test(content))
    r.fail(`${key} states a count that moves: "${MOVING_COUNT.exec(content)![0]}"`);
  if (COMMIT_HASH.test(content)) r.fail(`${key} names a commit: ${COMMIT_HASH.exec(content)![0]}`);
}

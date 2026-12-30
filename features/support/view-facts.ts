import type { Sources } from './architecture-reader.js';
import { jobsHolding } from './workflow-jobs.js';

// docs/diagrams/architecture/facts.json: each number and each model name a picture states about the code, with the place
// that holds it (journal §447). A text of a view writes {name-of-the-fact}, and the generator writes the value it reads
// there. A number typed in a text is refused, so none can stay on a picture once the code has changed. A fact that holds in
// one place only says it with `only`, and the sentence that names the fact must hold those words.

export const FACTS_FILE = 'docs/diagrams/architecture/facts.json';

type Json = Record<string, unknown>;
type Tree = Pick<Sources, 'readText' | 'listFiles'>;

const ONES = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const NUMBERS = [
  ...ONES,
  ...['eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'],
  'twenty',
];
/** The words of a count past the ones a fact can be written in. */
const MORE = [
  'thirty',
  'forty',
  'fifty',
  'sixty',
  'seventy',
  'eighty',
  'ninety',
  'hundred',
  'thousand',
  'dozen',
];
/** What a number counts when it is written against it: `2-hour`, `16GiB`. */
const UNITS = [
  'second',
  'minute',
  'hour',
  'day',
  'week',
  'month',
  'year',
  'time',
  'line',
  'file',
  'job',
  'part',
];
const SHORT = ['[KMGT]i?B', 'ms', 's', 'px', 'x', '%'];
const UNIT = `-?(?:(?:${UNITS.join('|')})s?|${SHORT.join('|')})`;
/** The families of the models, by the names their identifiers hold. */
export const FAMILIES = ['Fable', 'Haiku', 'Opus', 'Sonnet'];
/** A count, a version or a model typed in a text. An item of the journal, a page and the id of a point of the roadmap are not one. */
const TYPED = new RegExp(
  `\\b(?:${[...NUMBERS.slice(2), ...MORE, ...FAMILIES].join('|')}|twice|thrice)\\b|` +
    `(?<![\\w§.\\-/#$])\\d[\\d,]*(?:\\.\\d+)*(?:${UNIT})?(?![\\w-])`,
  'i',
);

/** A number in words, as a text writes it. */
export const inWords = (n: number) => NUMBERS[n] ?? String(n);

export const capital = (word: string) => word[0]!.toUpperCase() + word.slice(1);
/**
 * The family of a model, which a view draws without its version: `claude-fable-5-2` is Fable. The run a view follows
 * may have used an older version than the loop does now.
 */
function modelFamily(id: unknown): string | undefined {
  const m = /^claude-([a-z]+)-\d+-\d+$/.exec(String(id));
  return m ? capital(m[1]!) : undefined;
}

/** The forms a fact is written in. A number past the words this list holds has no word, and is refused. */
const FORMS: Record<string, (value: unknown) => string | undefined> = {
  digits: (n) => (typeof n === 'number' ? n.toLocaleString('en-US') : undefined),
  word: (n) => NUMBERS[Number(n)],
  Word: (n) => (NUMBERS[Number(n)] === undefined ? undefined : capital(NUMBERS[Number(n)]!)),
  WORD: (n) => NUMBERS[Number(n)]?.toUpperCase(),
  times: (n) => ['never', 'once', 'twice'][Number(n)] ?? `${NUMBERS[Number(n)] ?? n} times`,
  model: modelFamily,
  GiB: (n) => (Number.isInteger(Number(n) / 2 ** 30) ? `${Number(n) / 2 ** 30} GiB` : undefined),
};

/** A value of a parsed JSON file at `a.b.c`; the length of a list, for a count. */
function valueAt(text: string | undefined, path: string): unknown {
  let value: unknown;
  try {
    value = JSON.parse(text ?? '');
  } catch {
    return undefined;
  }
  for (const key of path.split('.')) value = (value as Json | null | undefined)?.[key];
  return Array.isArray(value) ? value.length : value;
}

/** The number a constant of a source file holds, where its declaration writes it. */
function constantOf(text: string | undefined, symbol: string): number | undefined {
  const found = new RegExp(`^(?:export )?const ${symbol}(?:: \\w+)? = (\\d+);`, 'm').exec(text ?? '');
  return found ? Number(found[1]) : undefined;
}

/** The labels of the `case '<label>':` of a file, in their order. */
export function caseLabels(text: string): string[] {
  return [...text.matchAll(/^\s*case '([a-z][a-z0-9-]*)':/gm)].map((m) => m[1]!);
}

/** Where a fact is read, by the word `read` says: the keys it takes, then its value; undefined when it is not there. */
const READERS: Record<string, { keys: string[]; read: (f: Record<string, string>, tree: Tree) => unknown }> =
  {
    constant: { keys: ['file', 'symbol'], read: (f, t) => constantOf(t.readText(f['file']!), f['symbol']!) },
    json: { keys: ['file', 'at'], read: (f, t) => valueAt(t.readText(f['file']!), f['at']!) },
    files: {
      keys: ['folder', 'ending'],
      read: (f, t) => {
        const depth = f['folder']!.split('/').length + 1;
        const files = t.listFiles(f['folder']!).filter((p) => p.endsWith(f['ending']!));
        return files.filter((p) => p.split('/').length === depth).length || undefined;
      },
    },
    cases: { keys: ['file'], read: (f, t) => caseLabels(t.readText(f['file']!) ?? '').length || undefined },
    jobs: { keys: ['secret'], read: (f, t) => jobsHolding(f['secret']!, t).length || undefined },
  };

/**
 * A fact another repository holds: its value was read at one commit of it, and it stands only while `pin` names that
 * commit. A new pin makes the views refused until somebody reads the value again.
 */
const PINNED = ['pin', 'at', 'commit', 'file', 'symbol', 'value'];

function pinnedValue(f: Json, tree: Tree, fail: (why: string) => void): unknown {
  if (valueAt(tree.readText(String(f['pin'])), String(f['at'])) === f['commit']) return f['value'];
  fail(`was read at ${String(f['commit'])}, which ${String(f['pin'])} no longer pins: read it there again`);
  return undefined;
}

/** What a text writes for a fact, and the words its sentence must hold; empty when the fact holds everywhere. */
interface Written {
  word: string;
  only: string;
}

/** Whether a sentence of `text` names a fact without `only`: said in another sentence, it is lost on the reader of this one. */
const saysItBare = (text: string, name: string, only: string) =>
  text.split(/(?<=[.!?]) /).some((sentence) => sentence.includes(`{${name}}`) && !sentence.includes(only));

/** The facts of the views, as the words a text writes; every refusal goes to `reasons`. */
export class Facts {
  constructor(private readonly written: ReadonlyMap<string, Written>) {}

  /** These facts, and those one view counts itself. */
  and(more: Record<string, string>): Facts {
    const counted = Object.entries(more).map(([name, word]) => [name, { word, only: '' }] as const);
    return new Facts(new Map([...this.written, ...counted]));
  }

  /** `text` with each {fact} written; what is wrong with it goes to `fail`. */
  write(text: string, fail: (why: string) => void): string {
    const typed = TYPED.exec(text.replace(/\{[^{}]*\}|\bp\. \d+(-\d+)?/g, ''));
    if (typed) fail(`types "${typed[0]}": name a fact of facts.json, which reads it from the code`);
    return text.replace(/(?<!\$)\{([a-zA-Z][a-zA-Z0-9-]*)\}/g, (_, name: string) => {
      const fact = this.written.get(name);
      if (fact === undefined) fail(`names the fact ${name}, which facts.json does not hold`);
      else if (saysItBare(text, name, fact.only))
        fail(`names the fact ${name} in a sentence without "${fact.only}", where alone it holds`);
      return fact?.word ?? '';
    });
  }
}

/** What a reader is given for a file no fact is named in. */
export const NO_FACTS = new Facts(new Map());

/** The facts of facts.json, each read where it says. */
export function readFacts(value: unknown, tree: Tree, reasons: string[]): Facts {
  const words = new Map<string, Written>();
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    reasons.push('facts.json: is not an object of facts');
    return new Facts(words);
  }
  for (const [name, given] of Object.entries(value as Json)) {
    const fail = (why: string) => void reasons.push(`facts.json: ${name} ${why}`);
    const word = readFact(given as Json, tree, fail);
    if (word !== undefined) words.set(name, { word, only: String((given as Json)['only'] ?? '') });
  }
  return new Facts(words);
}

function readFact(f: Json, tree: Tree, fail: (why: string) => void): string | undefined {
  const reader = READERS[String(f?.['read'])];
  const pinned = f?.['read'] === 'pinned';
  if (!reader && !pinned) return void fail(`reads none of ${[...Object.keys(READERS), 'pinned'].join(', ')}`);
  const keys = ['read', 'as', ...(reader?.keys ?? PINNED)];
  const extra =
    [...Object.keys(f), ...keys].find((k) => !keys.includes(k) && k !== 'less' && k !== 'only') ?? '';
  const missing = keys.find((k) => !(k in f)) ?? '';
  if (extra + missing !== '') return void fail(`does not hold the keys ${keys.join(', ')}`);
  const value = pinned ? pinnedValue(f, tree, fail) : reader!.read(f as Record<string, string>, tree);
  if (value === undefined) return void (pinned || fail('is no longer where it was read'));
  const less = typeof f['less'] === 'number' ? f['less'] : 0;
  const word = FORMS[String(f['as'])]?.(less === 0 ? value : Number(value) - less);
  if (word === undefined) fail(`cannot be written as ${String(f['as'])}`);
  return word;
}

const SOURCE = /\.(?:ts|mjs)$/;
const escaped = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What is wrong with a place of the tree a view names, `path` or `path#symbol`: a path the tree does not hold, or a name
 * the file no longer holds (one it declares, in a source file; one it writes, in any other). Undefined when it is there.
 */
export function placeDefect(place: string, tree: Pick<Sources, 'kindOf' | 'readText'>): string | undefined {
  const [path, symbol] = place.split('#') as [string, string | undefined];
  if (tree.kindOf(path.replace(/\/$/, '')) === undefined)
    return `names ${path}, which the tree does not hold`;
  if (symbol === undefined) return undefined;
  const declared = SOURCE.test(path) ? '\\b(?:function|const|class|interface|type|enum)\\s+' : '(?<![\\w-])';
  const held = new RegExp(`${declared}${escaped(symbol)}(?![\\w-])`).test(tree.readText(path) ?? '');
  return held ? undefined : `names ${symbol}, which ${path} does not hold`;
}

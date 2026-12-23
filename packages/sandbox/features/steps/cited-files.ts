// How the host reads what an answer cites (cited-files.feature; journal 427): each file once, by pieces, and all the
// quotes of a line together.
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  citedPlaces,
  readCitations,
  textFiles,
  type CitedLine,
  type CitedPlaces,
  type CitedScenario,
  type SourceFiles,
  type TreeAnswers,
  sameLine,
} from '../../src/cited-trees.js';
import { readCitedFile, type Asked } from '../../src/cited-file.js';
import { quoteSearch } from '../../src/quote-search.js';
import { worktreeFiles } from '../../src/worktree-files.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

/** The files of a tree, and what was read of them: the names opened, in order, and the size of the largest piece. */
interface Watched extends SourceFiles {
  readonly opened: string[];
  /** How many times a path was given its name. */
  named: number;
  largest: number;
}

function watch(files: SourceFiles): Watched {
  const watched: Watched = {
    opened: [],
    named: 0,
    largest: 0,
    file(path) {
      watched.named += 1;
      return files.file(path);
    },
    pieces(file) {
      const pieces = files.pieces(file);
      if (pieces === undefined) return undefined;
      watched.opened.push(file);
      return (function* () {
        for (const piece of pieces) {
          watched.largest = Math.max(watched.largest, piece.length);
          yield piece;
        }
      })();
    },
  };
  return watched;
}

interface Scene {
  root: string;
  files: Watched;
  base: Watched;
  cited: CitedLine[];
  answers: TreeAnswers;
  places: CitedPlaces;
  scenarios: CitedScenario[];
}
const scene = (world: SandboxWorld) => (world.state['citedFiles'] ??= {}) as Scene;

const numbered = (line: number) => `line ${line} `.padEnd(49, '.') + '\n';

function realWorktree(world: SandboxWorld, path: string, text: string): void {
  const root = mkdtempSync(join(tmpdir(), 'aos-cited-'));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
  Object.assign(scene(world), { root, files: watch(worktreeFiles(root)) });
}

Given(
  'a real worktree whose file {string} has {int} numbered lines of 50 characters',
  function (path: string, lines: number) {
    realWorktree(this, path, Array.from({ length: lines }, (_, at) => numbered(at + 1)).join(''));
  },
);

Given('the link {string} of that worktree leads to {string}', function (link: string, target: string) {
  symlinkSync(target, join(scene(this).root, link));
});

/** Looks up all the citations together, as one answer. */
function cite(world: SandboxWorld, cited: CitedLine[], scenarios: CitedScenario[] = []): void {
  const state = scene(world);
  state.cited = cited;
  state.scenarios = scenarios;
  state.answers = readCitations(cited, scenarios, state.files);
}

When(
  'an answer cites its lines from 1 to 1000, then the line {int} and the line {int}',
  function (last: number, past: number) {
    const lines = [...Array.from({ length: 1000 }, (_, at) => at + 1), last, past];
    cite(
      this,
      lines.map((line) => ({ file: 'big.txt', line, quote: `line ${line} .` })),
    );
  },
);

When(
  /^an answer cites the line (\d+) by ("[^"]*"(?:, "[^"]*")*(?: and "[^"]*")?)(?: alone)?$/,
  function (line: string, paths: string) {
    cite(
      this,
      [...paths.matchAll(/"([^"]*)"/g)].map(([, file]) => ({
        file: file!,
        line: Number(line),
        quote: `line ${line}`,
      })),
    );
  },
);

const standing = ({ cited, answers }: Scene) => cited.filter((one) => answers.line(one) === undefined).length;

Then(
  /^(\d+) citations stand, and the (line|path) "?([^" ]+)"? is refused with "([^"]+)"$/,
  function (count: string, key: 'line' | 'path', value: string, reason: string) {
    const state = scene(this);
    assert.equal(standing(state), Number(count));
    const refused = state.cited.filter((one) => state.answers.line(one) !== undefined);
    assert.deepEqual(
      refused.map((one) => [String(key === 'line' ? one.line : one.file), state.answers.line(one)]),
      [[value, reason]],
    );
  },
);

Then('{int} citations stand', function (count: number) {
  assert.equal(standing(scene(this)), count);
});

Then('that citation is refused with {string}', function (reason: string) {
  const { cited, answers } = scene(this);
  assert.equal(answers.line(cited[0]!), reason);
});

Then(
  /^the file was opened (\d+) times?, and never more than (\d+) bytes of it were given at once$/,
  function (times: string, bytes: string) {
    const { files } = scene(this);
    assert.equal(files.opened.length, Number(times));
    assert.ok(files.largest <= Number(bytes), String(files.largest));
  },
);

Given(
  'a worktree that holds {string} and {string} of {int} lines, and a starting commit that holds them with other lines past {int}',
  function (one: string, other: string, lines: number, past: number) {
    const text = (mark: string) =>
      Array.from({ length: lines }, (_, at) => `${at < past ? 'kept' : mark} ${at + 1};\n`).join('');
    const tree = (mark: string) =>
      new Map([
        [one, text(mark)],
        [other, text(mark)],
        ['a.feature', 'Scenario: s\nThen t\n'],
      ]);
    const [built, base] = [tree('new'), tree('old')];
    Object.assign(scene(this), {
      files: watch(textFiles((path) => built.get(path))),
      base: watch(textFiles((path) => base.get(path))),
    });
  },
);

When(
  'a verdict cites the lines 1 to {int} of each, as the starting commit holds them, and a scenario of {string}',
  function (last: number, feature: string) {
    const state = scene(this);
    state.cited = ['a.ts', 'b.ts'].flatMap((file) =>
      Array.from({ length: last }, (_, at) => ({
        file,
        line: at + 1,
        quote: `${at < 400 ? 'kept' : 'old'} ${at + 1};`,
      })),
    );
    const scenario = { file: feature, line: 1, step: 'Then t' };
    state.places = citedPlaces(state.cited, [scenario], { built: state.files, base: state.base });
    assert.deepEqual([...state.files.opened, ...state.base.opened], [], 'read before a place is asked for');
    assert.deepEqual(state.places.scenario(scenario), { file: feature });
  },
);

When(
  'a verdict cites the lines 1 to {int} of the first and the lines {int} to {int} of the second, as the starting commit holds them',
  function (last: number, from: number, to: number) {
    const state = scene(this);
    const quoted = (file: string, line: number) => ({
      file,
      line,
      quote: `${line <= 400 ? 'kept' : 'old'} ${line};`,
    });
    state.cited = [
      ...Array.from({ length: last }, (_, at) => quoted('a.ts', at + 1)),
      ...Array.from({ length: to - from + 1 }, (_, at) => quoted('b.ts', from + at)),
    ];
    state.places = citedPlaces(state.cited, [], { built: state.files, base: state.base });
  },
);

When('an answer cites its line {int} twice, counting what is decoded', function (line: number) {
  const decode = TextDecoder.prototype.decode;
  let decoded = 0;
  TextDecoder.prototype.decode = function (input, options) {
    decoded += input === undefined ? 0 : input.byteLength;
    return decode.call(this, input, options);
  };
  try {
    cite(this, [
      { file: 'big.txt', line, quote: `line ${line}` },
      { file: 'big.txt', line, quote: `ine ${line}` },
    ]);
  } finally {
    TextDecoder.prototype.decode = decode;
  }
  this.state['decoded'] = decoded;
});

Then(
  'both stand, the file was named {int} time, and at most {int} bytes were decoded',
  function (named: number, bytes: number) {
    const state = scene(this);
    assert.equal(standing(state), 2);
    assert.equal(state.files.named, named);
    assert.ok(stored<number>(this, 'decoded') <= bytes, String(this.state['decoded']));
  },
);

When(
  'these lines are read for the quote {string} on line {int} and the step {string} of the scenario on line {int}:',
  function (quote: string, line: number, step: string, title: number, text: string) {
    this.state['readFile'] = readCitedFile(
      [Buffer.from(text)],
      new Map([[line, new Set([quote])]]),
      new Map([[title, new Set([step])]]),
    );
  },
);

const spelledOut = (asked: Asked) =>
  [...asked].map(([line, texts]) => `${line}: ${[...texts].join(', ')}`).join('; ');

Then(
  'the reading holds {int} lines, the quotes {string} and the steps {string}',
  function (lines: number, quotes: string, steps: string) {
    const read = stored<ReturnType<typeof readCitedFile>>(this, 'readFile');
    assert.deepEqual([read.lines, spelledOut(read.quotes), spelledOut(read.steps)], [lines, quotes, steps]);
  },
);

When(
  'a verdict cites the scenario of the line {int} of {string} with the step {string}',
  function (line: number, file: string, step: string) {
    cite(this, [], [{ file, line, step }]);
  },
);

Then('that scenario is refused with {string}', function (reason: string) {
  const { scenarios, answers } = scene(this);
  assert.deepEqual(answers.scenario(scenarios[0]!), { refused: reason });
});

When(/^its file "([^"]+)" is made (\d+) bytes long$/, function (path: string, size: string) {
  truncateSync(join(scene(this).root, path), Number(size));
  this.state['namedFile'] = scene(this).files.file(path);
});

Then(/^the host (names|leaves) it$/, function (answer: string) {
  assert.equal(this.state['namedFile'], answer === 'names' ? 'big.bin' : undefined);
});

Given('a tree that names {string} and gives none of its bytes', function (path: string) {
  scene(this).files = watch({ file: () => path, pieces: () => undefined });
});

const parsedLine = (text: string): CitedLine => {
  const [file, line, quote] = text.split(':');
  return { file: file!, line: Number(line), quote: quote! };
};

When('the line {string} is compared to {string}', function (one: string, other: string) {
  this.state['sameLine'] = sameLine(parsedLine(one), parsedLine(other));
});

Then(/^they are (the same|different)$/, function (expected: string) {
  assert.equal(this.state['sameLine'], expected === 'the same');
});

Then(
  'the host finds {int} lines in the worktree and {int} at the starting commit',
  function (built: number, base: number) {
    const { cited, places } = scene(this);
    const found = cited.map((one) => places.line(one));
    assert.deepEqual(
      [found.filter((tree) => tree === 'built').length, found.filter((tree) => tree === 'base').length],
      [built, base],
    );
  },
);

Then('it read {string} in the worktree and {string} at the starting commit', function (built, base) {
  const { files, base: start } = scene(this);
  assert.deepEqual([files.opened.join(' '), start.opened.join(' ')], [built, base]);
});

/** A long line in which 300 characters stand at one place only: numbers of six digits, one after the other. */
const longLine = (length: number) =>
  Array.from({ length: Math.ceil(length / 6) }, (_, at) => String(at).padStart(6, '0'))
    .join('')
    .slice(0, length);

Given(
  'a real worktree whose second line of {string} is {int} characters long, all different at 300 characters',
  function (path: string, length: number) {
    realWorktree(this, path, `first\n${longLine(length)}\nthird\n`);
  },
);

const CHANGES: Record<string, (quote: string) => string> = {
  'nothing changed': (quote) => quote,
  'its last changed': (quote) => quote.slice(0, -1) + 'x',
  'its first changed': (quote) => 'x' + quote.slice(1),
  'one more character': (quote) => quote.padEnd(300, '0'),
};

When(
  /^an answer quotes 300 characters of it from (\d+), with (.*)$/,
  function (from: string, change: string) {
    const make = CHANGES[change];
    assert.ok(make, `no change named "${change}"`);
    const quote = make(longLine(200_000).slice(Number(from), Number(from) + 300));
    assert.equal(quote.length, 300);
    cite(this, [{ file: 'long.txt', line: 2, quote }]);
  },
);

Then(/^the quote (stands|is refused) *$/, function (expected: string) {
  const { cited, answers } = scene(this);
  assert.equal(answers.line(cited[0]!), expected === 'stands' ? undefined : 'citation absente de la ligne');
});

/** A tree of one file, whose bytes come by pieces of a given size, each through the same buffer as the last. */
function piecemeal(name: string, bytes: Uint8Array, size: number): Watched {
  return watch({
    file: (path) => (path === name ? name : undefined),
    *pieces() {
      const buffer = new Uint8Array(size);
      for (let from = 0; from < bytes.length; from += size) {
        const piece = bytes.subarray(from, from + size);
        buffer.set(piece);
        yield buffer.subarray(0, piece.length);
      }
    },
  });
}

Given('a file of the bytes {string} given in pieces of {int}', function (hex: string, size: number) {
  scene(this).files = piecemeal('a.txt', Buffer.from(hex, 'hex'), size);
});

const spelled = (text: string) =>
  text.replace('{bom}', '\ufeff').replace('{bad}', '\ufffd').replace('{cr}', '\r').replace('{lf}', '\n');

When('an answer quotes {string} on the line {int} of it', function (quote: string, line: number) {
  cite(this, [{ file: 'a.txt', line, quote: spelled(quote) }]);
});

Then('the quote is judged {string}', function (answer: string) {
  const { cited, answers } = scene(this);
  assert.equal(answers.line(cited[0]!) ?? 'found', answer);
});

When(
  'the quotes {string} are looked for in the text {string}, given in pieces of {int}',
  function (quotes: string, text: string, size: number) {
    const search = quoteSearch(quotes.split(' '));
    for (let from = 0; from < text.length; from += size) search.push(text.slice(from, from + size));
    this.state['quotesHeld'] = quotes.split(' ').filter((_quote, at) => search.found()[at]);
  },
);

Then('the quotes held are {string}', function (held: string) {
  assert.equal(stored<string[]>(this, 'quotesHeld').join(' '), held);
});

Given(
  'a file whose only line is {int} characters long, that counts how often a character of it is read',
  function (length: number) {
    scene(this).files = piecemeal('a.txt', Buffer.from(longLine(length)), 65_536);
  },
);

When('an answer quotes {int} different places of it, and {int} that are not in it', function (held, lost) {
  const line = longLine(1_000_000);
  const place = (at: number) => line.slice(at * 900, at * 900 + 300);
  cite(this, [
    ...Array.from({ length: held }, (_, at) => ({ file: 'a.txt', line: 1, quote: place(at) })),
    ...Array.from({ length: lost }, (_, at) => ({ file: 'a.txt', line: 1, quote: place(at) + 'x' })),
  ]);
});

Then('no character of the file was read twice', function () {
  assert.deepEqual(scene(this).files.opened, ['a.txt']);
  // One passage whatever the number of quotes: each unit of the text is asked for once.
  const read: number[] = [];
  const text = 'ababab';
  const counted = {
    length: text.length,
    charCodeAt: (at: number) => (read.push(at), text.charCodeAt(at)),
  } as unknown as string;
  const search = quoteSearch(['abab', 'bab', 'abb', 'b', 'ababab']);
  search.push(counted);
  assert.deepEqual(search.found(), [true, true, false, true, true]);
  assert.deepEqual(read, [0, 1, 2, 3, 4, 5]);
});

Given(
  'a feature file of these lines, given in pieces of {int} bytes:',
  function (size: number, text: string) {
    scene(this).files = piecemeal('feature.feature', Buffer.from(text), size);
  },
);

When('a verdict cites the scenarios of all its lines, each with the step {string}', function (step: string) {
  cite(
    this,
    [],
    Array.from({ length: 10 }, (_, at) => ({ file: 'feature.feature', line: at + 1, step })),
  );
});

Then('the scenario of the line {int} answers {string}', function (line: number, answer: string) {
  const { scenarios, answers } = scene(this);
  const found = answers.scenario(scenarios[line - 1]!);
  assert.equal('file' in found ? `in ${found.file}` : found.refused, answer);
});

When(
  'a verdict quotes {string} on its line {int} and cites the scenario of its line {int} with the step {string}',
  function (quote: string, line: number, title: number, step: string) {
    const file = 'feature.feature';
    cite(this, [{ file, line, quote }], [{ file, line: title, step }]);
  },
);

Then('both stand, and the file was given {int} time', function (times: number) {
  const { cited, scenarios, answers, files } = scene(this);
  assert.equal(answers.line(cited[0]!), undefined);
  assert.deepEqual(answers.scenario(scenarios[0]!), { file: 'feature.feature' });
  assert.equal(files.opened.length, times);
});

When('its file {string} is named, removed, then asked for its bytes', function (path: string) {
  const { root, files } = scene(this);
  const file = files.file(path);
  assert.equal(file, path);
  rmSync(join(root, path));
  this.state['vanished'] = { pieces: files.pieces(path) };
});

Then('it gives none', function () {
  assert.deepEqual(this.state['vanished'], { pieces: undefined });
});

/** The files this process holds open under a folder, as the system lists them. */
const openFiles = () => readdirSync('/dev/fd').length;

When('{int} readings of {string} are given up after their first piece', function (count: number, path) {
  const { files } = scene(this);
  this.state['openBefore'] = openFiles();
  for (let reading = 0; reading < count; reading++) for (const _piece of files.pieces(path)!) break;
});

Then('the process holds no more files open than before', function () {
  assert.ok(openFiles() <= stored<number>(this, 'openBefore') + 5, String(openFiles()));
});
